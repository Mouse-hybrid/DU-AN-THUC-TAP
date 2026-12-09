"""LDK-02B: supplemental KDS preparation-time regression.

Execution scope:
- Existing backend source pinned to 55ee116d.
- FastAPI TestClient with per-test SQLite in-memory DB.
- No staging menu, order, payment or station mutations.
- API branch evidence, not automatic workbook full-case PASS.
"""

from __future__ import annotations

from datetime import timedelta

import pytest

from tests.conftest import login
from tests.test_kitchen_plan import (
    _create_item,
    _send_order,
    _queue,
    _parse,
)
from tests.test_table_merge import _add_table, _key


def _headers(client):
    return login(client, "supervisor_test")


def _menu(client, headers):
    response = client.get(
        "/api/v1/menu",
        headers=headers,
    )
    assert response.status_code == 200, response.text

    rows = response.json()

    assert isinstance(rows, list)

    return {row["id"]: row for row in rows}


def _audit(client, headers, item_id, action):
    response = client.get(
        "/api/v1/audit-logs",
        params={
            "entity_type": "menu_item",
            "entity_id": item_id,
            "action": action,
            "limit": 500,
            "offset": 0,
        },
        headers=headers,
    )

    assert response.status_code == 200, response.text

    rows = response.json()

    assert isinstance(rows, list)

    assert all(
        row["entity_id"] == item_id
        and row["entity_type"] == "menu_item"
        and row["action"] == action
        for row in rows
    )

    return rows


def _create(client, seed, headers, name, prep=None, omit=False):
    body = {
        "name": name,
        "price": "10000",
        "station_id": str(seed["station_id"]),
        "course": "MAIN",
    }

    if not omit:
        body["prep_minutes"] = prep

    return client.post(
        "/api/v1/menu",
        json=body,
        headers={**headers, **_key()},
    )


# ============================================================
# QA-KDS-001: CONFIGURATION AND UNIT INTEGRITY
# ============================================================

def test_kds_001_exact_34_15_minutes(client, seed):
    sup = _headers(client)

    pho = _create(
        client, seed, sup,
        "LDK-QA Pho 34",
        prep=34,
    )

    spring_roll = _create(
        client, seed, sup,
        "LDK-QA Cha Gio 15",
        prep=15,
    )

    default = _create(
        client, seed, sup,
        "LDK-QA Default",
        omit=True,
    )

    assert pho.status_code == 201, pho.text
    assert spring_roll.status_code == 201, spring_roll.text
    assert default.status_code == 201, default.text

    pho_id = pho.json()["id"]
    roll_id = spring_roll.json()["id"]
    default_id = default.json()["id"]

    menu = _menu(client, sup)

    assert menu[pho_id]["prep_minutes"] == 34
    assert menu[roll_id]["prep_minutes"] == 15
    assert menu[default_id]["prep_minutes"] == 10

    assert type(menu[pho_id]["prep_minutes"]) is int
    assert type(menu[roll_id]["prep_minutes"]) is int

    order_id = _send_order(
        client,
        seed["table_id"],
        [pho_id, roll_id],
    )

    queue = [
        row for row in _queue(client)
        if row["order_id"] == order_id
    ]

    assert len(queue) == 2

    by_name = {
        row["menu_item_name"]: row
        for row in queue
    }

    assert by_name["LDK-QA Pho 34"]["prep_minutes"] == 34
    assert by_name["LDK-QA Cha Gio 15"]["prep_minutes"] == 15

    assert len({
        row["order_item_id"] for row in queue
    }) == 2

    assert all(
        row["station_id"] == str(seed["station_id"])
        and row["status"] == "QUEUED"
        and row["quantity"] == 1
        for row in queue
    )


# ============================================================
# QA-KDS-002: INVALID VALUES MUST NOT CHANGE DATA
# ============================================================

@pytest.mark.parametrize(
    "bad",
    [None, 0, -1, "abc", "", 241],
    ids=[
        "null",
        "zero",
        "negative",
        "alphabetic",
        "empty",
        "above-max",
    ],
)
def test_kds_002_invalid_create_and_patch(
    client,
    seed,
    bad,
):
    sup = _headers(client)

    item_id = _create_item(
        client, seed, "LDK-QA Validation", 34,
    )

    before = _menu(client, sup)

    audit_before = _audit(
        client,
        sup,
        item_id,
        "MENU_ITEM_UPDATED",
    )

    invalid_create = _create(
        client, seed, sup,
        "LDK-QA Invalid",
        prep=bad,
    )

    assert invalid_create.status_code == 422, (
        bad,
        invalid_create.status_code,
        invalid_create.text,
    )

    invalid_patch = client.patch(
        f"/api/v1/menu/{item_id}",
        json={"prep_minutes": bad},
        headers={**sup, **_key()},
    )

    assert invalid_patch.status_code == 422, (
        bad,
        invalid_patch.status_code,
        invalid_patch.text,
    )

    after = _menu(client, sup)

    assert after == before
    assert after[item_id]["prep_minutes"] == 34

    audit_after = _audit(
        client,
        sup,
        item_id,
        "MENU_ITEM_UPDATED",
    )

    assert {row["id"] for row in audit_after} == {
        row["id"] for row in audit_before
    }


@pytest.mark.parametrize(
    "boundary",
    [1, 240],
    ids=["min-valid", "max-valid"],
)
def test_kds_002_valid_boundaries(
    client,
    seed,
    boundary,
):
    sup = _headers(client)

    created = _create(
        client, seed, sup,
        "LDK-QA Boundary",
        prep=boundary,
    )

    assert created.status_code == 201, created.text

    row = created.json()
    item_id = row["id"]

    assert row["prep_minutes"] == boundary

    opposite = 240 if boundary == 1 else 1

    patched = client.patch(
        f"/api/v1/menu/{item_id}",
        json={"prep_minutes": opposite},
        headers={**sup, **_key()},
    )

    assert patched.status_code == 200, patched.text

    assert patched.json()["prep_minutes"] == opposite
    assert _menu(client, sup)[item_id]["prep_minutes"] == opposite

    # An omitted prep_minutes field must preserve the value.
    omitted = client.patch(
        f"/api/v1/menu/{item_id}",
        json={"name": "LDK-QA Boundary Renamed"},
        headers={**sup, **_key()},
    )

    assert omitted.status_code == 200, omitted.text
    assert omitted.json()["prep_minutes"] == opposite


# ============================================================
# QA-KDS-003: OLD / NEW KITCHEN SNAPSHOT
# ============================================================

def test_kds_003_old_34_new_30_with_audit_and_eta(
    client,
    seed,
    db_session_factory,
):
    sup = _headers(client)

    item_id = _create_item(
        client,
        seed,
        "LDK-QA Snapshot",
        34,
    )

    old_order_id = _send_order(
        client,
        seed["table_id"],
        [item_id],
    )

    old_before = [
        row for row in _queue(client)
        if row["order_id"] == old_order_id
    ]

    assert len(old_before) == 1
    assert old_before[0]["prep_minutes"] == 34

    old_ticket_id = old_before[0]["id"]
    old_item_id = old_before[0]["order_item_id"]

    audit_before = _audit(
        client,
        sup,
        item_id,
        "MENU_ITEM_UPDATED",
    )

    edited = client.patch(
        f"/api/v1/menu/{item_id}",
        json={"prep_minutes": 30},
        headers={**sup, **_key()},
    )

    assert edited.status_code == 200, edited.text
    assert edited.json()["prep_minutes"] == 30
    assert _menu(client, sup)[item_id]["prep_minutes"] == 30

    audit_after = _audit(
        client,
        sup,
        item_id,
        "MENU_ITEM_UPDATED",
    )

    existing_ids = {
        row["id"] for row in audit_before
    }

    delta = [
        row for row in audit_after
        if row["id"] not in existing_ids
    ]

    assert len(delta) == 1

    change = delta[0]

    assert change["staff_id"] == str(
        seed["staff_ids"]["SUPERVISOR"]
    )

    assert change["staff_role"] == "SUPERVISOR"

    assert str(
        change["payload"]["before"]["prep_minutes"]
    ) == "34"

    assert str(
        change["payload"]["after"]["prep_minutes"]
    ) == "30"

    # Confirm old ticket after menu change.
    old_after = [
        row for row in _queue(client)
        if row["order_id"] == old_order_id
    ]

    assert len(old_after) == 1
    assert old_after[0]["id"] == old_ticket_id
    assert old_after[0]["order_item_id"] == old_item_id
    assert old_after[0]["prep_minutes"] == 34

    second_table = _add_table(
        db_session_factory,
        seed["outlet_id"],
        "LDK-SNAPSHOT-T2",
    )

    new_order_id = _send_order(
        client,
        second_table,
        [item_id],
    )

    queue = _queue(client)

    old_rows = [
        row for row in queue
        if row["order_id"] == old_order_id
    ]

    new_rows = [
        row for row in queue
        if row["order_id"] == new_order_id
    ]

    assert len(old_rows) == 1
    assert len(new_rows) == 1

    old, new = old_rows[0], new_rows[0]

    assert old["id"] == old_ticket_id
    assert old["order_item_id"] == old_item_id
    assert old["prep_minutes"] == 34

    assert new["id"] != old["id"]
    assert new["order_item_id"] != old["order_item_id"]
    assert new["prep_minutes"] == 30

    # Verify ETA uses each stored snapshot, not live menu value.
    kitchen = login(client, "kitchen_test")

    for row in [old, new]:
        started = client.post(
            f"/api/v1/orders/{row['order_id']}"
            f"/items/{row['order_item_id']}/start-cooking",
            headers={**kitchen, **_key()},
        )

        assert started.status_code == 200, started.text

    active = {
        row["id"]: row
        for row in _queue(client, status="IN_PROGRESS")
    }

    assert old["id"] in active
    assert new["id"] in active

    for ticket_id, minutes in [
        (old["id"], 34),
        (new["id"], 30),
    ]:
        row = active[ticket_id]

        assert row["prep_minutes"] == minutes
        assert row["started_at"] is not None
        assert row["eta_at"] is not None

        assert (
            _parse(row["eta_at"])
            - _parse(row["started_at"])
        ) == timedelta(minutes=minutes)
