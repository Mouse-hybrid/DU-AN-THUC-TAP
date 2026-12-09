"""LDK-03C recovery, RBAC and priority replay.

Local SQLite in-memory API regression.
No staging requests or real server clock changes.

The stale-read test is sequential characterization,
not proof of PostgreSQL concurrency correctness.
"""

from __future__ import annotations

import json
import uuid

from datetime import timedelta

import pytest

from app.db.models import AuditLog, KitchenQueue

from tests.test_kds_thu_gon import (
    ctx,
    _order_with,
    _items,
    _queue,
    _step,
)

from tests.test_table_merge import _key


def order_detail(client, ctx, order_id, role="cashier"):
    response = client.get(
        f"/api/v1/orders/{order_id}",
        headers=ctx[role],
    )
    assert response.status_code == 200, response.text
    return response.json()


def menu_detail(client, ctx, menu_id):
    response = client.get(
        "/api/v1/menu?available_only=false",
        headers=ctx["supervisor"],
    )
    assert response.status_code == 200, response.text

    matches = [
        row for row in response.json()
        if row["id"] == str(menu_id)
    ]

    assert len(matches) == 1
    return matches[0]


def ticket_snapshot(db_session_factory, item_id):
    with db_session_factory() as session:
        tickets = (
            session.query(KitchenQueue)
            .filter_by(order_item_id=uuid.UUID(item_id))
            .all()
        )

        return {
            str(row.id): {
                "status": row.status,
                "station_id": str(row.station_id),
                "prep_minutes": row.prep_minutes,
                "queued_at": row.queued_at,
                "started_at": row.started_at,
                "done_at": row.done_at,
            }
            for row in tickets
        }


def audit_rows(db_session_factory, entity_id, action):
    with db_session_factory() as session:
        rows = (
            session.query(AuditLog)
            .filter_by(
                entity_id=str(entity_id),
                action=action,
            )
            .all()
        )

        return [
            {
                "id": str(row.id),
                "staff_id": str(row.staff_id),
                "payload": (
                    json.loads(row.payload)
                    if row.payload else None
                ),
            }
            for row in rows
        ]


def setup_sent(client, seed, ctx):
    order_id = _order_with(
        client,
        seed,
        ctx,
        seed["table_id"],
        ["NORMAL"],
    )

    items = _items(client, ctx, order_id)

    assert len(items) == 1
    assert items[0]["status"] == "SENT"
    assert items[0]["priority"] == "NORMAL"

    return order_id, items[0]["id"]


# ============================================================
# QA-KDS-017: forbidden preparation-time update
# ============================================================

@pytest.mark.parametrize(
    "role",
    ["kitchen", "waiter", "cashier"],
)
def test_kds_017_menu_duration_denied(
    client,
    seed,
    ctx,
    db_session_factory,
    role,
):
    order_id, item_id = setup_sent(
        client, seed, ctx,
    )

    menu_id = seed["menu_item_id"]

    before_menu = menu_detail(
        client, ctx, menu_id,
    )

    before_order = order_detail(
        client, ctx, order_id,
    )

    before_tickets = ticket_snapshot(
        db_session_factory, item_id,
    )

    before_audit = audit_rows(
        db_session_factory,
        menu_id,
        "MENU_ITEM_UPDATED",
    )

    response = client.patch(
        f"/api/v1/menu/{menu_id}",
        json={"prep_minutes": 240},
        headers={**ctx[role], **_key()},
    )

    assert response.status_code == 403, response.text

    assert menu_detail(
        client, ctx, menu_id,
    ) == before_menu

    assert order_detail(
        client, ctx, order_id,
    ) == before_order

    assert ticket_snapshot(
        db_session_factory, item_id,
    ) == before_tickets

    assert audit_rows(
        db_session_factory,
        menu_id,
        "MENU_ITEM_UPDATED",
    ) == before_audit

    print(
        f"RBAC_MENU_DENIED role={role} "
        "http=403 snapshot_unchanged=true "
        "business_audit_delta=0"
    )


# ============================================================
# QA-KDS-017: forbidden priority update
# ============================================================

def test_kds_017_kitchen_priority_denied(
    client,
    seed,
    ctx,
    db_session_factory,
):
    order_id, item_id = setup_sent(
        client, seed, ctx,
    )

    before_order = order_detail(
        client, ctx, order_id,
    )

    before_tickets = ticket_snapshot(
        db_session_factory, item_id,
    )

    before_audit = audit_rows(
        db_session_factory,
        item_id,
        "ORDER_ITEM_PRIORITY_CHANGED",
    )

    response = client.patch(
        f"/api/v1/orders/{order_id}/items/{item_id}/priority",
        json={"priority": "RUSH"},
        headers={**ctx["kitchen"], **_key()},
    )

    assert response.status_code == 403, response.text

    assert order_detail(
        client, ctx, order_id,
    ) == before_order

    assert ticket_snapshot(
        db_session_factory, item_id,
    ) == before_tickets

    assert audit_rows(
        db_session_factory,
        item_id,
        "ORDER_ITEM_PRIORITY_CHANGED",
    ) == before_audit

    print(
        "RBAC_PRIORITY_DENIED role=kitchen "
        "http=403 priority=NORMAL "
        "snapshot_unchanged=true "
        "business_audit_delta=0"
    )


# ============================================================
# QA-KDS-018: sequential stale read and idempotent replay
# ============================================================

def test_kds_018_priority_stale_read_replay(
    client,
    seed,
    ctx,
    db_session_factory,
):
    order_id, item_id = setup_sent(
        client, seed, ctx,
    )

    path = (
        f"/api/v1/orders/{order_id}"
        f"/items/{item_id}/priority"
    )

    read_a = order_detail(
        client, ctx, order_id, "waiter",
    )

    read_b = order_detail(
        client, ctx, order_id, "cashier",
    )

    assert read_a["current_version"] == read_b["current_version"]
    assert read_a["items"][0]["priority"] == "NORMAL"
    assert read_b["items"][0]["priority"] == "NORMAL"

    baseline_version = read_a["current_version"]

    before_tickets = ticket_snapshot(
        db_session_factory, item_id,
    )

    key_a = _key()
    key_b = _key()

    headers_a = {
        **ctx["waiter"],
        **key_a,
    }

    headers_b = {
        **ctx["cashier"],
        **key_b,
    }

    first = client.patch(
        path,
        json={"priority": "RUSH"},
        headers=headers_a,
    )

    assert first.status_code == 200, first.text

    assert order_detail(
        client, ctx, order_id,
    )["items"][0]["priority"] == "RUSH"

    # B uses the earlier logical read.
    # The current priority endpoint does not accept
    # an expected_version precondition.
    second = client.patch(
        path,
        json={"priority": "VIP"},
        headers=headers_b,
    )

    assert second.status_code == 200, second.text

    current = order_detail(
        client, ctx, order_id,
    )

    assert current["items"][0]["priority"] == "VIP"

    before_replay = audit_rows(
        db_session_factory,
        item_id,
        "ORDER_ITEM_PRIORITY_CHANGED",
    )

    assert len(before_replay) == 2

    # Same key and same payload replays the original result,
    # but must not apply RUSH again.
    replay = client.patch(
        path,
        json={"priority": "RUSH"},
        headers=headers_a,
    )

    assert replay.status_code == 200, replay.text
    assert replay.json() == first.json()

    assert order_detail(
        client, ctx, order_id,
    )["items"][0]["priority"] == "VIP"

    conflict = client.patch(
        path,
        json={"priority": "ALLERGY"},
        headers=headers_a,
    )

    assert conflict.status_code == 409, conflict.text

    final_order = order_detail(
        client, ctx, order_id,
    )

    assert final_order == current

    final_audit = audit_rows(
        db_session_factory,
        item_id,
        "ORDER_ITEM_PRIORITY_CHANGED",
    )

    assert {
        row["id"] for row in final_audit
    } == {
        row["id"] for row in before_replay
    }

    changes = [
        row["payload"]["priority"]
        for row in final_audit
    ]

    assert {
        (row["before"], row["after"])
        for row in changes
    } == {
        ("NORMAL", "RUSH"),
        ("RUSH", "VIP"),
    }

    assert ticket_snapshot(
        db_session_factory, item_id,
    ) == before_tickets

    queue = [
        row for row in _queue(client, ctx)
        if row["order_item_id"] == item_id
    ]

    assert len(queue) == 1
    assert queue[0]["priority"] == "VIP"

    print(
        "PRIORITY_STALE_READ_DIAGNOSTIC "
        f"version_before={baseline_version} "
        f"version_after={final_order['current_version']} "
        "first_http=200 second_http=200 "
        "replay_http=200 conflict_http=409 "
        "final_priority=VIP audit_count=2 "
        "ticket_count=1 "
        "execution=SEQUENTIAL "
        "concurrency_verified=false "
        "contract_review=REQUIRED"
    )


# ============================================================
# QA-KDS-016: Recall and Refire history
# ============================================================

def test_kds_016_recall_refire_history(
    client,
    seed,
    ctx,
    db_session_factory,
):
    order_id, item_id = setup_sent(
        client, seed, ctx,
    )

    # Move only the local fixture queued_at back two minutes.
    # This makes old/new attempt ordering deterministic.
    # No machine or staging server clock is changed.
    with db_session_factory() as session:
        ticket = (
            session.query(KitchenQueue)
            .filter_by(order_item_id=uuid.UUID(item_id))
            .one()
        )

        ticket.queued_at -= timedelta(minutes=2)
        session.commit()

    initial = ticket_snapshot(
        db_session_factory, item_id,
    )

    assert len(initial) == 1
    original_id = next(iter(initial))

    response = _step(
        client, ctx, order_id, item_id,
        "mark-ready",
    )

    assert response.status_code == 200, response.text

    ready = ticket_snapshot(
        db_session_factory, item_id,
    )

    assert len(ready) == 1

    first_ready = ready[original_id]

    assert first_ready["status"] == "DONE"
    assert first_ready["done_at"] is not None
    assert first_ready["started_at"] == first_ready["queued_at"]

    recall = _step(
        client, ctx, order_id, item_id,
        "recall",
        body={"reason": "LDK QA local recall"},
    )

    assert recall.status_code == 200, recall.text

    recalled = ticket_snapshot(
        db_session_factory, item_id,
    )

    assert len(recalled) == 1

    active = recalled[original_id]

    assert active["status"] == "IN_PROGRESS"
    assert active["done_at"] is None
    assert active["started_at"] == first_ready["started_at"]
    assert active["queued_at"] == first_ready["queued_at"]
    assert active["prep_minutes"] == first_ready["prep_minutes"]

    assert _items(
        client, ctx, order_id,
    )[0]["status"] == "PREPARING"

    recalls = audit_rows(
        db_session_factory,
        item_id,
        "ORDER_ITEM_RECALLED",
    )

    assert len(recalls) == 1

    assert recalls[0]["payload"]["reason"] == "LDK QA local recall"

    for action, role in [
        ("mark-ready", "kitchen"),
        ("pickup", "waiter"),
        ("served", "waiter"),
    ]:
        result = _step(
            client, ctx, order_id, item_id,
            action, role,
        )

        assert result.status_code == 200, result.text

    old_done = ticket_snapshot(
        db_session_factory, item_id,
    )[original_id]

    before_refire = order_detail(
        client, ctx, order_id,
    )

    response = _step(
        client, ctx, order_id, item_id,
        "refire", "supervisor",
    )

    assert response.status_code == 200, response.text

    refired_order = order_detail(
        client, ctx, order_id,
    )

    assert len(refired_order["items"]) == 1
    assert refired_order["items"][0]["id"] == item_id
    assert refired_order["items"][0]["status"] == "REFIRED"
    assert refired_order["items"][0]["priority"] == "RUSH"

    assert (
        refired_order["current_version"]
        == before_refire["current_version"] + 1
    )

    refired = ticket_snapshot(
        db_session_factory, item_id,
    )

    assert len(refired) == 2
    assert refired[original_id] == old_done

    new_id = next(
        key for key in refired if key != original_id
    )

    new_ticket = refired[new_id]

    assert new_ticket["status"] == "QUEUED"
    assert new_ticket["started_at"] is None
    assert new_ticket["done_at"] is None
    assert new_ticket["queued_at"] > old_done["queued_at"]

    assert len(audit_rows(
        db_session_factory,
        item_id,
        "ORDER_ITEM_REFIRED",
    )) == 1

    active_queue = [
        row for row in _queue(client, ctx)
        if row["order_item_id"] == item_id
    ]

    assert len(active_queue) == 1
    assert active_queue[0]["id"] == new_id

    response = _step(
        client, ctx, order_id, item_id,
        "mark-ready",
    )

    assert response.status_code == 200, response.text

    final_tickets = ticket_snapshot(
        db_session_factory, item_id,
    )

    assert len(final_tickets) == 2
    assert final_tickets[original_id] == old_done

    assert final_tickets[new_id]["status"] == "DONE"

    assert (
        final_tickets[new_id]["started_at"]
        == final_tickets[new_id]["queued_at"]
    )

    ready_queue = [
        row for row in _queue(
            client, ctx, item_status="READY",
        )
        if row["order_item_id"] == item_id
    ]

    assert len(ready_queue) == 1
    assert ready_queue[0]["id"] == new_id

    for action in ["pickup", "served"]:
        response = _step(
            client, ctx, order_id, item_id,
            action, "waiter",
        )

        assert response.status_code == 200, response.text

    assert not [
        row for row in _queue(
            client, ctx, item_status="READY",
        )
        if row["order_item_id"] == item_id
    ]

    assert not [
        row for row in _queue(client, ctx)
        if row["order_item_id"] == item_id
    ]

    print(
        "RECALL_REFIRE_HISTORY "
        "recall_same_ticket=true "
        "recall_started_at_preserved=true "
        "refire_new_ticket=true "
        "historical_ticket_unchanged=true "
        "refire_version_increment=1 "
        "refire_priority=RUSH "
        "historical_ticket_count=2 "
        "active_ticket_count=0 "
        "duplicate_ready_rows=0"
    )
