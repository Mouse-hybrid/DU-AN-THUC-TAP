"""LDK-12B.1: layout mutation must preserve live business state.

Uses existing pytest SQLite fixtures.
No real staging requests or external payment providers.
"""

from decimal import Decimal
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


MODELS = (
    RestaurantTable,
    TableSession,
    Order,
    OrderItem,
    KitchenQueue,
    Payment,
    PaymentRefund,
    AuditLog,
)


def key():
    return {"Idempotency-Key": str(uuid4())}


def snapshot(factory):
    """Compare every mapped column, not only row counts."""

    result = {}

    with factory() as db:
        for model in MODELS:
            fields = [
                p.key
                for p in inspect(model).column_attrs
            ]

            result[model.__name__] = sorted(
                tuple(
                    str(getattr(row, field))
                    for field in fields
                )
                for row in db.query(model).all()
            )

    return result


def post(client, path, headers, expected, body=None):
    options = {
        "headers": {**headers, **key()},
    }

    if body is not None:
        options["json"] = body

    response = client.post(path, **options)

    assert response.status_code == expected, response.text

    return response.json()


def get_table(client, headers, table_id):
    response = client.get(
        "/api/v1/tables",
        headers=headers,
    )

    assert response.status_code == 200

    return next(
        t for t in response.json()
        if t["id"] == table_id
    )


@pytest.mark.parametrize(
    "state",
    ["OCCUPIED", "BILLING", "MERGED"],
)
def test_layout_rejection_preserves_business_state(
    client,
    seed,
    db_session_factory,
    state,
):
    sup = login(client, "supervisor_test")
    waiter = login(client, "waiter_test")
    cashier = login(client, "cashier_test")
    kitchen = login(client, "kitchen_test")

    area_a = _create_area(client, sup, "QA-LDK-A")
    area_b = _create_area(client, sup, "QA-LDK-B")

    a = _create_table(
        client,
        sup,
        area_a["id"],
        code="LDK-A",
        pos_x=0,
        pos_y=0,
        seats=4,
    )

    b = _create_table(
        client,
        sup,
        area_a["id"],
        code="LDK-B",
        pos_x=8,
        pos_y=0,
        seats=4,
    )

    assert a.status_code == 201, a.text
    assert b.status_code == 201, b.text

    primary = a.json()["id"]
    secondary = b.json()["id"]

    opened = post(
        client,
        f"/api/v1/tables/{primary}/open-session",
        waiter,
        201,
        {"guest_count": 2},
    )

    order = post(
        client,
        "/api/v1/orders",
        waiter,
        201,
        {"table_session_id": opened["id"]},
    )

    order_id = order["id"]

    post(
        client,
        f"/api/v1/orders/{order_id}/items",
        waiter,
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
        f"/api/v1/orders/{order_id}/send-to-kitchen",
        waiter,
        200,
    )

    queue = client.get(
        "/api/v1/kitchen/queue",
        headers=kitchen,
    )

    assert queue.status_code == 200
    assert len(queue.json()) == 1

    assert queue.json()[0]["order_id"] == order_id

    target_tables = [primary]

    if state == "BILLING":
        post(
            client,
            f"/api/v1/orders/{order_id}/request-billing",
            waiter,
            200,
        )

        payment = post(
            client,
            f"/api/v1/orders/{order_id}/payments",
            cashier,
            201,
            {
                "method": "CASH",
                "amount": "40000",
                "cash_received": "40000",
            },
        )

        assert payment["order_status"] == "BILLING"
        assert Decimal(payment["summary"]["paid"]) == 40000
        assert Decimal(payment["summary"]["remaining"]) == 60000

        assert get_table(
            client, sup, primary
        )["status"] == "BILLING"

    elif state == "MERGED":
        post(
            client,
            f"/api/v1/tables/{primary}/merge",
            waiter,
            200,
            {"table_ids": [secondary]},
        )

        child = get_table(client, sup, secondary)

        assert child["status"] == "MERGED"
        assert child["merged_into_table_id"] == primary

        target_tables.append(secondary)

    else:
        assert get_table(
            client, sup, primary
        )["status"] == "OCCUPIED"

    before = snapshot(db_session_factory)

    assert len(before["TableSession"]) >= 1
    assert len(before["Order"]) >= 1
    assert len(before["OrderItem"]) >= 1
    assert len(before["KitchenQueue"]) >= 1

    if state == "BILLING":
        assert len(before["Payment"]) == 1

    probes = [
        {"area_id": None},
        {
            "area_id": area_b["id"],
            "pos_x": 3,
            "pos_y": 3,
        },
        {"pos_x": 12},
        {"seats": 8},
        {"is_active": False},
    ]

    for table_id in target_tables:
        for payload in probes:
            response = client.patch(
                f"/api/v1/tables/{table_id}",
                json=payload,
                headers=sup,
            )

            assert response.status_code == 409, (
                state,
                payload,
                response.status_code,
                response.text,
            )

            after = snapshot(db_session_factory)

            changed = [
                model
                for model in before
                if before[model] != after[model]
            ]

            assert not changed, (
                "UNEXPECTED_STATE_MUTATION",
                state,
                payload,
                changed,
            )

    ledger = client.get(
        f"/api/v1/orders/{order_id}/payments",
        headers=cashier,
    )

    assert ledger.status_code == 200

    if state == "BILLING":
        assert len(ledger.json()["payments"]) == 1
        assert Decimal(
            ledger.json()["summary"]["remaining"]
        ) == 60000

    else:
        assert len(ledger.json()["payments"]) == 0

    assert snapshot(db_session_factory) == before

    # The existing fixture drops the isolated SQLite database
    # during pytest teardown.