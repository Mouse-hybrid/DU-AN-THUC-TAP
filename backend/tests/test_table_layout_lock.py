"""Bổ sung cho test_table_layout.py: quy tắc Q6 (bàn không AVAILABLE bị khóa) cho mọi trạng thái,
bàn đã ẩn, audit và trường hợp biên của kế hoạch specs/008."""

from __future__ import annotations

import uuid

import pytest

from app.db.models import AuditLog
from tests.conftest import login
from tests.test_table_layout import _actions, _add_table, _create_area, _create_table

BUSY = ["OCCUPIED", "CLEANING", "RESERVED", "BILLING"]


@pytest.mark.parametrize("status", BUSY)
@pytest.mark.parametrize(
    "body",
    [
        {"pos_x": 9},
        {"pos_y": 9},
        {"seats": 8},
        {"code": "Z9"},
        {"is_active": False},
        {"area_id": None},
    ],
    ids=lambda b: next(iter(b)),
)
def test_busy_table_rejects_every_locked_change(client, seed, db_session_factory, status, body):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    table = _add_table(
        db_session_factory, seed, "L1", status=status, pos_x=1, pos_y=1, area_id=area["id"]
    )
    resp = client.patch(f"/api/v1/tables/{table}", json=body, headers=sup)
    assert resp.status_code == 409, resp.text
    row = {t["code"]: t for t in client.get("/api/v1/tables", headers=sup).json()}["L1"]
    assert (row["pos_x"], row["pos_y"], row["seats"], row["area_id"]) == (1, 1, 4, area["id"])


@pytest.mark.parametrize("status", BUSY)
def test_busy_table_with_empty_position_can_be_placed_first_time(
    client, seed, db_session_factory, status
):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    table = _add_table(db_session_factory, seed, "L2", status=status)
    resp = client.patch(
        f"/api/v1/tables/{table}",
        json={"area_id": area["id"], "pos_x": 3, "pos_y": 4},
        headers=sup,
    )
    assert resp.status_code == 200, resp.text
    # Đã xếp chỗ rồi thì khóa.
    assert (
        client.patch(f"/api/v1/tables/{table}", json={"pos_x": 5}, headers=sup).status_code == 409
    )


def test_available_table_moves_between_areas_with_audit(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    a, b = _create_area(client, sup), _create_area(client, sup, "Tầng 2")
    table = _create_table(client, sup, a["id"]).json()
    resp = client.patch(
        f"/api/v1/tables/{table['id']}",
        json={"area_id": b["id"], "pos_x": 7, "pos_y": 8},
        headers=sup,
    )
    assert resp.status_code == 200
    actions = _actions(db_session_factory)
    assert "TABLE_AREA_CHANGED" in actions and "TABLE_UPDATED" in actions
    # area_id null = bỏ ra khỏi khu (về khay "Chưa xếp chỗ"), được với bàn AVAILABLE.
    resp = client.patch(f"/api/v1/tables/{table['id']}", json={"area_id": None}, headers=sup)
    assert resp.status_code == 200 and resp.json()["area_id"] is None


def test_noop_patch_writes_no_audit(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    table = _create_table(client, sup, area["id"]).json()
    session = db_session_factory()
    before = session.query(AuditLog).count()
    session.close()
    resp = client.patch(f"/api/v1/tables/{table['id']}", json={"pos_x": 2, "seats": 4}, headers=sup)
    assert resp.status_code == 200
    session = db_session_factory()
    assert session.query(AuditLog).count() == before
    session.close()


def test_rename_to_existing_code_is_409_but_deleted_code_is_free(client, seed, db_session_factory):
    """14/12: bàn xóa mềm nhả mã (đổi sang "C2 (đã xóa ...)"), lịch sử vẫn phân biệt được bàn cũ,
    nên đặt lại C2 cho bàn khác thì được (thay quyết định Q8 cũ là giữ mã của bàn đã ẩn)."""
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    t1 = _create_table(client, sup, area["id"], code="C1").json()
    t2 = _create_table(client, sup, area["id"], code="C2", pos_x=10).json()
    client.patch(f"/api/v1/tables/{t2['id']}", json={"is_active": False}, headers=sup)
    url = f"/api/v1/tables/{t1['id']}"
    assert client.patch(url, json={"code": "T1"}, headers=sup).status_code == 409  # bàn seed
    assert client.patch(url, json={"code": "C1"}, headers=sup).status_code == 200  # chính nó
    assert client.patch(url, json={"code": "C2"}, headers=sup).status_code == 200  # mã đã nhả
    assert _create_table(client, sup, area["id"], code="C2", pos_x=14).status_code == 409


@pytest.mark.parametrize("bad", [{"pos_x": 1001}, {"pos_y": -1}, {"is_active": True}, {"code": ""}])
def test_patch_rejects_out_of_range_values(client, seed, db_session_factory, bad):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    table = _create_table(client, sup, area["id"]).json()
    assert client.patch(f"/api/v1/tables/{table['id']}", json=bad, headers=sup).status_code == 422


@pytest.mark.parametrize("seats", [2, 4, 6, 8, 10, 12])
def test_create_accepts_allowed_seats_only(client, seed, db_session_factory, seats):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    assert _create_table(client, sup, area["id"], seats=seats).status_code == 201
    for bad in (0, 1, 3, 14):  # bàn chữ nhật không có 1 chỗ (chỉ ghế quầy STOOL)
        assert _create_table(client, sup, area["id"], seats=bad).status_code == 422


def test_create_requires_idempotency_key(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    body = {"seats": 4, "area_id": area["id"], "pos_x": 1, "pos_y": 1}
    assert client.post("/api/v1/tables", json=body, headers=sup).status_code in (400, 422)


def test_hidden_table_cannot_be_transferred_to_or_from(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    t = _create_table(client, sup, area["id"]).json()
    client.patch(f"/api/v1/tables/{t['id']}", json={"is_active": False}, headers=sup)
    key = {"Idempotency-Key": str(uuid.uuid4())}
    other = str(seed["table_id"])
    for path, body in (
        (f"/api/v1/tables/{t['id']}/transfer", {"target_table_id": other}),
        (f"/api/v1/tables/{other}/transfer", {"target_table_id": t["id"]}),
    ):
        resp = client.post(path, json=body, headers={**sup, **key})
        assert resp.status_code in (404, 409, 422), (path, resp.status_code)


def test_unplaced_legacy_table_is_listed(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    row = client.get("/api/v1/tables", headers=sup).json()[0]
    assert row["area_id"] is None and row["pos_x"] is None
