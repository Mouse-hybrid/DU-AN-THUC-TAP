"""LDK-14A.3b: repeated layout updates must not duplicate state.

Real FastAPI requests against isolated SQLite.
Tests repeated sequential payloads, not concurrent requests.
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


def snapshot(factory):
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


def get_tables(client, headers):
    r = client.get(
        "/api/v1/tables",
        headers=headers,
    )

    assert r.status_code == 200, r.text

    rows = r.json()
    ids = [row["id"] for row in rows]

    assert len(ids) == len(set(ids))

    return {
        row["id"]: row
        for row in rows
    }


def audit_ids(factory, table_id):
    with factory() as db:
        return {
            str(row.id): row.action
            for row in db.query(AuditLog).all()
            if str(row.entity_id) == table_id
        }


@pytest.mark.parametrize(
    "key_mode",
    ["SAME_KEY", "DIFFERENT_KEYS"],
)
def test_repeated_layout_position_is_noop(
    client,
    seed,
    db_session_factory,
    key_mode,
):
    sup = login(client, "supervisor_test")

    area = _create_area(
        client, sup, "LDK14-REPLAY"
    )

    created = _create_table(
        client,
        sup,
        area["id"],
        code="LDK14-REPLAY-TABLE",
        seats=2,
        pos_x=0,
        pos_y=0,
    )

    assert created.status_code == 201

    table_id = created.json()["id"]

    before = get_tables(client, sup)
    audit_before = audit_ids(
        db_session_factory, table_id
    )

    database_before = snapshot(db_session_factory)

    payload = {
        "area_id": area["id"],
        "pos_x": 3,
        "pos_y": 2,
    }

    key = str(uuid4())

    def apply():
        headers = {
            **sup,
            "Idempotency-Key": (
                key
                if key_mode == "SAME_KEY"
                else str(uuid4())
            ),
        }

        response = client.patch(
            f"/api/v1/tables/{table_id}",
            json=payload,
            headers=headers,
        )

        assert response.status_code == 200
        assert response.json()["id"] == table_id

    # First actual layout update.
    apply()

    after = get_tables(client, sup)
    saved = after[table_id]

    assert set(after) == set(before)
    assert saved["area_id"] == area["id"]
    assert (saved["pos_x"], saved["pos_y"]) == (3, 2)
    assert saved["status"] == "AVAILABLE"
    assert saved["current_session_id"] is None

    expected = dict(before[table_id])
    expected.update(payload)

    assert saved == expected

    for other_id in before:
        if other_id != table_id:
            assert before[other_id] == after[other_id]

    database_after_first = snapshot(
        db_session_factory
    )

    for model_name in database_before:
        if model_name not in {
            "RestaurantTable",
            "AuditLog",
        }:
            assert (
                database_before[model_name] ==
                database_after_first[model_name]
            )

    audit_after = audit_ids(
        db_session_factory, table_id
    )

    new_actions = [
        action
        for audit_id, action in audit_after.items()
        if audit_id not in audit_before
    ]

    assert new_actions == ["TABLE_UPDATED"]

    # Replay identical position twice.
    for _ in range(2):
        apply()

        assert get_tables(client, sup) == after

        assert (
            snapshot(db_session_factory) ==
            database_after_first
        )

        assert (
            audit_ids(db_session_factory, table_id) ==
            audit_after
        )

    detail = client.get(
        f"/api/v1/tables/{table_id}",
        headers=sup,
    )

    assert detail.status_code == 200
    assert detail.json()["current_session"] is None
    assert detail.json()["orders"] == []

    print(
        f"QA-LAY-008 {key_mode}: "
        "3 requests, 1 effective layout update, "
        "1 audit, 0 duplicate tables, "
        "0 business-state mutations"
    )