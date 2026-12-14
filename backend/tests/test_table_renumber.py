"""Đánh số lại bàn sau khi xóa/gộp để mã liên tục B1..Bn (14/12)."""

from __future__ import annotations

from tests.conftest import login
from tests.test_table_layout import _add_table, _create_area, _create_table

URL = "/api/v1/tables/renumber"


def _codes(client, headers):
    return sorted(t["code"] for t in client.get("/api/v1/tables", headers=headers).json())


def test_renumber_fills_gaps_by_position_and_keeps_custom_codes(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    # B1..B5 theo hàng ngang, rồi xóa B3: còn B1 B2 B4 B5.
    xs = (0, 3, 6, 9, 12)
    made = [_create_table(client, sup, area["id"], pos_x=x, pos_y=0).json() for x in xs]
    client.patch(f"/api/v1/tables/{made[2]['id']}", json={"is_active": False}, headers=sup)
    _create_table(client, sup, area["id"], code="VIP1", pos_x=0, pos_y=6)
    resp = client.post(URL, headers=sup)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"renumbered": 2}  # B4 -> B3, B5 -> B4
    by_x = {
        t["pos_x"]: t["code"]
        for t in client.get("/api/v1/tables", headers=sup).json()
        if t.get("area_id") == area["id"] and t["pos_y"] == 0
    }
    assert by_x == {0: "B1", 3: "B2", 9: "B3", 12: "B4"}
    assert "VIP1" in _codes(client, sup) and "T1" in _codes(client, sup)
    assert client.post(URL, headers=sup).json() == {"renumbered": 0}  # chạy lại không đổi gì
    assert _create_table(client, sup, area["id"], pos_x=15, pos_y=0).json()["code"] == "B5"


def test_renumber_frees_code_held_by_old_hidden_table(client, seed, db_session_factory):
    """Bàn xóa mềm từ trước bản này vẫn giữ mã B1: đánh số lại thì nhả mã đó cho bàn đang dùng."""
    sup = login(client, "supervisor_test")
    _add_table(db_session_factory, seed, "B1", is_active=False)
    _add_table(db_session_factory, seed, "B2")
    assert client.post(URL, headers=sup).json() == {"renumbered": 1}
    assert "B1" in _codes(client, sup) and "B2" not in _codes(client, sup)


def test_renumber_blocked_while_serving_and_needs_permission(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    _add_table(db_session_factory, seed, "B7", status="OCCUPIED")
    blocked = client.post(URL, headers=sup)
    assert blocked.status_code == 409 and "trống" in blocked.json()["detail"]
    waiter = login(client, "waiter_test")
    assert client.post(URL, headers=waiter).status_code == 403
