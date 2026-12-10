"""LDK-14A.3a: layout inventory and historical business invariance.

Real FastAPI endpoints using the existing isolated SQLite fixtures.
No staging traffic. No external payment provider.
"""

from uuid import uuid4

import pytest
from sqlalchemy import inspect

from app.db.models import (
    AuditLog,
    KitchenQueue,
    Order,
    OrderItem,
    Payment,
    PaymentRefund,
    RestaurantTable,
    TableSession,
)

from tests.conftest import login
from tests.test_table_layout import (
    _create_area,
    _create_table,
)


BUSINESS_MODELS = (
    TableSession,
    Order,
    OrderItem,
    KitchenQueue,
    Payment,
    PaymentRefund,
)


def business_snapshot(factory):
    result = {}

    with factory() as db:
        for model in BUSINESS_MODELS:
            fields = [
                p.key for p in inspect(model).column_attrs
            ]

            result[model.__name__] = sorted(
                tuple(str(getattr(row, field)) for field in fields)
                for row in db.query(model).all()
            )

    return result


def get(client, headers, path):
    response = client.get(path, headers=headers)

    assert response.status_code == 200, response.text

    return response.json()


def post(client, headers, path, expected, body=None):
    options = {
        "headers": {
            **headers,
            "Idempotency-Key": str(uuid4()),
        }
    }

    if body is not None:
        options["json"] = body

    response = client.post(path, **options)

    assert response.status_code == expected, response.text

    return response.json()


def patch(client, headers, table_id, payload):
    response = client.patch(
        f"/api/v1/tables/{table_id}",
        headers={
            **headers,
            "Idempotency-Key": str(uuid4()),
        },
        json=payload,
    )

    assert response.status_code == 200, response.text

    assert response.json()["id"] == table_id

    return response.json()


def inventory(client, headers):
    rows = get(client, headers, "/api/v1/tables")

    ids = [row["id"] for row in rows]

    assert len(ids) == len(set(ids))

    return {row["id"]: row for row in rows}


def tray_ids(rows):
    return {
        row["id"]
        for row in rows.values()
        if row["area_id"] is None
        or row["pos_x"] is None
        or row["pos_y"] is None
    }


def area_ids(client, headers, area):
    return {
        row["id"]
        for row in get(
            client,
            headers,
            f"/api/v1/tables?area_id={area}",
        )
    }


def audit_rows(factory, table_id):
    with factory() as db:
        rows = db.query(AuditLog).all()

        return {
            str(row.id): row.action
            for row in rows
            if str(row.entity_id) == table_id
        }


def assert_available(client, headers, table_id):
    row = inventory(client, headers)[table_id]

    assert row["status"] == "AVAILABLE"
    assert row["current_session_id"] is None
    assert row["merged_into_table_id"] is None

    detail = get(
        client,
        headers,
        f"/api/v1/tables/{table_id}",
    )

    assert detail["current_session"] is None
    assert detail["orders"] == []


def assert_other_tables_unchanged(before, after, table_id):
    assert set(before) == set(after)

    assert {
        k: v for k, v in before.items()
        if k != table_id
    } == {
        k: v for k, v in after.items()
        if k != table_id
    }


def create_history(client, seed, table_id):
    waiter = login(client, "waiter_test")
    cashier = login(client, "cashier_test")

    session = post(
        client,
        waiter,
        f"/api/v1/tables/{table_id}/open-session",
        201,
        {"guest_count": 2},
    )

    order = post(
        client,
        waiter,
        "/api/v1/orders",
        201,
        {"table_session_id": session["id"]},
    )

    order_id = order["id"]

    post(
        client,
        waiter,
        f"/api/v1/orders/{order_id}/items",
        201,
        {
            "items": [{
                "menu_item_id": str(seed["menu_item_id"]),
                "quantity": 2,
            }]
        },
    )

    post(
        client,
        waiter,
        f"/api/v1/orders/{order_id}/send-to-kitchen",
        200,
    )

    post(
        client,
        waiter,
        f"/api/v1/orders/{order_id}/request-billing",
        200,
    )

    payment = post(
        client,
        cashier,
        f"/api/v1/orders/{order_id}/payments",
        201,
        {
            "method": "CASH",
            "amount": "100000",
            "cash_received": "100000",
        },
    )

    assert payment["order_status"] == "PAID"

    closed = post(
        client,
        cashier,
        f"/api/v1/orders/{order_id}/close",
        200,
    )

    assert closed["status"] == "CLOSED"

    current = inventory(client, waiter)[table_id]

    if current["status"] == "CLEANING":
        post(
            client,
            waiter,
            f"/api/v1/tables/{table_id}/mark-clean",
            200,
        )

    assert_available(client, waiter, table_id)

    ledger = get(
        client,
        cashier,
        f"/api/v1/orders/{order_id}/payments",
    )

    assert ledger["order_status"] == "CLOSED"
    assert len(ledger["payments"]) == 1

    return order_id, cashier, ledger


@pytest.mark.parametrize(
    "case_id",
    ["QA-LAY-002", "QA-LAY-007", "QA-LAY-011"],
)
def test_layout_lifecycle(
    client,
    seed,
    db_session_factory,
    case_id,
):
    sup = login(client, "supervisor_test")

    area_a = _create_area(
        client, sup, "LDK14-HALL-A"
    )["id"]

    area_b = _create_area(
        client, sup, "LDK14-HALL-B"
    )["id"]

    # Control table must remain unchanged.
    control = _create_table(
        client,
        sup,
        area_b,
        code="LDK14-CONTROL",
        seats=4,
        pos_x=8,
        pos_y=8,
    )

    assert control.status_code == 201

    history = None

    if case_id == "QA-LAY-002":
        # Existing seeded table is in inventory without a layout position.
        table_id = str(seed["table_id"])

        before = inventory(client, sup)

        assert table_id in tray_ids(before)

        payload = {
            "area_id": area_a,
            "pos_x": 2,
            "pos_y": 2,
        }

    else:
        created = _create_table(
            client,
            sup,
            area_a,
            code="LDK14-TARGET",
            seats=4,
            pos_x=2,
            pos_y=2,
        )

        assert created.status_code == 201

        table_id = created.json()["id"]

        # Generate real historical business data locally.
        history = create_history(
            client, seed, table_id
        )

        if case_id == "QA-LAY-007":
            payload = {"area_id": None}
        else:
            payload = {
                "area_id": area_b,
                "pos_x": 2,
                "pos_y": 2,
            }

    assert_available(client, sup, table_id)

    before = inventory(client, sup)
    business_before = business_snapshot(db_session_factory)
    audit_before = audit_rows(db_session_factory, table_id)

    original = before[table_id]
    tray_before = tray_ids(before)

    if history is not None:
        assert len(business_before["TableSession"]) >= 1
        assert len(business_before["Order"]) >= 1
        assert len(business_before["OrderItem"]) >= 1
        assert len(business_before["Payment"]) >= 1

    patch(client, sup, table_id, payload)

    after = inventory(client, sup)
    moved = after[table_id]

    assert_other_tables_unchanged(before, after, table_id)

    assert moved["id"] == original["id"]
    assert moved["code"] == original["code"]
    assert moved["seats"] == original["seats"]
    assert moved["shape"] == original["shape"]

    assert_available(client, sup, table_id)

    if case_id == "QA-LAY-002":

        assert moved["area_id"] == area_a
        assert (moved["pos_x"], moved["pos_y"]) == (2, 2)

        assert tray_ids(after) == tray_before - {table_id}

        assert table_id in area_ids(client, sup, area_a)

        assert table_id not in area_ids(client, sup, area_b)

    elif case_id == "QA-LAY-007":

        assert moved["area_id"] is None

        assert tray_ids(after) == tray_before | {table_id}

        assert table_id not in area_ids(client, sup, area_a)

        assert table_id not in area_ids(client, sup, area_b)

    elif case_id == "QA-LAY-011":

        assert moved["area_id"] == area_b

        assert (moved["pos_x"], moved["pos_y"]) == (2, 2)

        assert tray_ids(after) == tray_before

        assert table_id not in area_ids(client, sup, area_a)

        assert table_id in area_ids(client, sup, area_b)

    # No business record may be added, removed or modified.

    assert business_snapshot(db_session_factory) == business_before

    if history is not None:
        order_id, cashier, ledger_before = history

        ledger_after = get(
            client,
            cashier,
            f"/api/v1/orders/{order_id}/payments",
        )

        assert ledger_after == ledger_before

    # Verify that returning to inventory is not soft deletion.

    with db_session_factory() as db:
        rows = [
            row for row in db.query(RestaurantTable).all()
            if str(row.id) == table_id
        ]

        assert len(rows) == 1
        assert rows[0].is_active is True

    audit_after = audit_rows(
        db_session_factory, table_id
    )

    assert set(audit_before).issubset(audit_after)

    new_actions = [
        action
        for key, action in audit_after.items()
        if key not in audit_before
    ]

    assert new_actions.count("TABLE_AREA_CHANGED") == 1

    assert set(new_actions).issubset({
        "TABLE_AREA_CHANGED",
        "TABLE_UPDATED",
    })

    assert "TABLE_DEACTIVATED" not in new_actions

    # The existing pytest fixture drops the entire
    # isolated in-memory SQLite database at teardown.

    print(
        f"{case_id}: inventory, identity, history, "
        "ledger, business state and audit verified"
    )