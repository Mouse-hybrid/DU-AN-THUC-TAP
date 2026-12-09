"""LDK-12B.2: KDS priority integration and characterization.

SQLite only. Characterization PASS is not policy acceptance.
"""

import json
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from app.db.models import AuditLog, KitchenQueue

from tests.test_kds_thu_gon import (
    ctx,
    _items,
    _order_with,
    _queue,
)


def detail(client, ctx, order_id):
    response = client.get(
        f"/api/v1/orders/{order_id}",
        headers=ctx["cashier"],
    )
    assert response.status_code == 200
    return response.json()


def patch(client, headers, order_id, item_id,
          priority, key=None, version=None):
    url = f"/api/v1/orders/{order_id}/items/{item_id}/priority"

    if version is not None:
        url += f"?expected_version={version}"

    return client.patch(
        url,
        json={"priority": priority},
        headers={
            **headers,
            "Idempotency-Key": key or str(uuid4()),
        },
    )


def audit_count(factory, item_id):
    with factory() as db:
        return db.query(AuditLog).filter_by(
            action="ORDER_ITEM_PRIORITY_CHANGED",
            entity_id=item_id,
        ).count()


def ticket_state(factory):
    with factory() as db:
        return sorted(
            (
                str(t.id),
                str(t.order_item_id),
                t.status,
                str(t.queued_at),
                str(t.started_at),
                str(t.done_at),
            )
            for t in db.query(KitchenQueue).all()
        )


def test_priority_downgrade_preserves_ticket(
    client, seed, ctx, db_session_factory
):
    first = _order_with(
        client, seed, ctx, seed["table_id"], ["RUSH"]
    )

    second = _order_with(
        client, seed, ctx, ctx["t2"], ["VIP"]
    )

    item = _items(client, ctx, first)[0]["id"]

    before = _queue(client, ctx)
    assert before[0]["order_id"] == first

    tickets = ticket_state(db_session_factory)
    audits = audit_count(db_session_factory, item)

    response = patch(
        client, ctx["waiter"],
        first, item, "NORMAL"
    )

    assert response.status_code == 200, response.text

    after = _queue(client, ctx)

    assert after[0]["order_id"] == second
    assert [r["priority"] for r in after] == ["VIP", "NORMAL"]

    assert _items(client, ctx, first)[0]["priority"] == "NORMAL"
    assert ticket_state(db_session_factory) == tickets
    assert audit_count(db_session_factory, item) == audits + 1


def test_priority_stale_version_and_replay_characterization(
    client, seed, ctx, db_session_factory
):
    order_id = _order_with(
        client, seed, ctx, seed["table_id"], ["NORMAL"]
    )

    initial = detail(client, ctx, order_id)

    version = initial["current_version"]
    item = initial["items"][0]["id"]

    tickets = ticket_state(db_session_factory)
    audits = audit_count(db_session_factory, item)

    key_a = str(uuid4())
    key_b = str(uuid4())

    # Two operators use the same initially read version.
    a = patch(
        client, ctx["waiter"],
        order_id, item, "RUSH",
        key=key_a, version=version
    )

    assert a.status_code == 200, a.text

    b = patch(
        client, ctx["supervisor"],
        order_id, item, "VIP",
        key=key_b, version=version
    )

    assert b.status_code in (200, 409), b.text

    actual = detail(client, ctx, order_id)

    if b.status_code == 200:
        expected_priority = "VIP"
        expected_audits = audits + 2
        behavior = "SAME_VERSION_INTENTS_ACCEPTED"
    else:
        expected_priority = "RUSH"
        expected_audits = audits + 1
        behavior = "SECOND_INTENT_REJECTED"

    assert actual["items"][0]["priority"] == expected_priority
    assert audit_count(db_session_factory, item) == expected_audits

    # Retry the first request with its original key/body.
    replay = patch(
        client, ctx["waiter"],
        order_id, item, "RUSH",
        key=key_a, version=version
    )

    assert replay.status_code == 200
    assert replay.json() == a.json()

    # Cached response must not revert live state.
    assert detail(
        client, ctx, order_id
    )["items"][0]["priority"] == expected_priority

    # Same key and different body must conflict.
    mismatch = patch(
        client, ctx["waiter"],
        order_id, item, "NORMAL",
        key=key_a, version=version
    )

    assert mismatch.status_code == 409
    assert audit_count(db_session_factory, item) == expected_audits
    assert ticket_state(db_session_factory) == tickets

    print("QA_CHARACTERIZATION " + json.dumps({
        "testcase": "QA-KDS-018",
        "behavior": behavior,
        "first_http": a.status_code,
        "second_http": b.status_code,
        "initial_version": version,
        "final_version": actual["current_version"],
        "final_priority": expected_priority,
        "audit_delta": expected_audits - audits,
        "replay_verified": True,
        "same_key_different_body": mismatch.status_code,
        "requests_parallel": False,
        "policy_confirmed": False,
    }))


def test_priority_aging_characterization(
    client, seed, ctx, db_session_factory
):
    old = _order_with(
        client, seed, ctx, seed["table_id"], ["NORMAL"]
    )

    fresh = _order_with(
        client, seed, ctx, ctx["t2"], ["RUSH"]
    )

    old_item = _items(client, ctx, old)[0]["id"]

    # Only change a local test fixture timestamp.
    # Never modify staging/server clock.
    with db_session_factory() as db:
        row = db.query(KitchenQueue).filter_by(
            order_item_id=UUID(old_item),
        ).one()

        row.queued_at = (
            datetime.now(timezone.utc)
            - timedelta(minutes=60)
        )

        db.commit()

    rows = _queue(client, ctx)

    assert len(rows) == 2
    assert len({r["id"] for r in rows}) == 2

    assert {r["order_id"] for r in rows} == {old, fresh}

    old_row = next(
        r for r in rows
        if r["order_id"] == old
    )

    assert old_row["priority"] == "NORMAL"

    print("QA_CHARACTERIZATION " + json.dumps({
        "testcase": "QA-KDS-010",
        "normal_wait_minutes_approx": 60,
        "first_priority": rows[0]["priority"],
        "rush_precedes_aged_normal": rows[0]["order_id"] == fresh,
        "aging_promotion_observed": rows[0]["order_id"] == old,
        "continuous_arrival_tested": False,
        "policy_confirmed": False,
    }))