"""Sơ đồ nhà hàng: chặn bàn đè lên nhau, vật trang trí (tường, cửa, cây, quầy bar) của từng khu."""

from __future__ import annotations

from tests.conftest import login
from tests.test_table_layout import _create_area, _create_table


def test_tables_cannot_overlap_in_same_area(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    big = _create_table(client, sup, area["id"], seats=8, pos_x=2, pos_y=2).json()  # ô 2..5 x 2..3
    clash = _create_table(client, sup, area["id"], seats=2, pos_x=5, pos_y=3)
    assert clash.status_code == 409
    assert big["code"] in clash.json()["detail"]
    # Sát cạnh thì được.
    beside = _create_table(client, sup, area["id"], seats=2, pos_x=6, pos_y=2)
    assert beside.status_code == 201
    # Dời bàn vào chỗ bàn khác, hoặc đổi số ghế làm bàn to ra đè lên bàn bên cạnh: 409.
    url = f"/api/v1/tables/{beside.json()['id']}"
    assert client.patch(url, json={"pos_x": 4}, headers=sup).status_code == 409
    assert client.patch(url, json={"pos_y": 6}, headers=sup).status_code == 200
    small = _create_table(client, sup, area["id"], seats=2, pos_x=3, pos_y=6).json()  # ô 3..4
    grow = client.patch(f"/api/v1/tables/{small['id']}", json={"seats": 6}, headers=sup)
    assert grow.status_code == 409  # 4 ô rộng sẽ đè lên bàn ở (6,6)


def test_same_cells_in_other_area_or_hidden_table_are_free(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    a = _create_area(client, sup)
    b = _create_area(client, sup, "Tầng 2")
    first = _create_table(client, sup, a["id"], pos_x=1, pos_y=1).json()
    assert _create_table(client, sup, b["id"], pos_x=1, pos_y=1).status_code == 201
    client.patch(f"/api/v1/tables/{first['id']}", json={"is_active": False}, headers=sup)
    assert _create_table(client, sup, a["id"], pos_x=1, pos_y=1).status_code == 201


def test_area_decor_roundtrip_and_validation(client, seed):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    url = f"/api/v1/areas/{area['id']}"
    decor = [
        {"kind": "WALL", "x": 0, "y": 0, "w": 20, "h": 1},
        {"kind": "DOOR", "x": 8, "y": 11, "w": 2, "h": 1},
        {"kind": "PLANT", "x": 19, "y": 1, "w": 1, "h": 1},
        {"kind": "BAR", "x": 2, "y": 9, "w": 6, "h": 1},
        {"kind": "DOOR", "x": 0, "y": 4, "w": 1, "h": 2, "flip": True},  # cửa dọc mở sang phải
    ]
    expected = [{"label": None, "flip": None, **item} for item in decor]
    resp = client.patch(url, json={"decor": decor}, headers=sup)
    assert resp.status_code == 200, resp.text
    assert resp.json()["decor"] == expected
    listed = {a["id"]: a for a in client.get("/api/v1/areas", headers=sup).json()}
    assert listed[area["id"]]["decor"] == expected

    assert (
        client.patch(
            url, json={"decor": [{"kind": "SOFA", "x": 0, "y": 0, "w": 1, "h": 1}]}, headers=sup
        ).status_code
        == 422
    )
    assert (
        client.patch(
            url, json={"decor": [{"kind": "WALL", "x": 0, "y": 0, "w": 0, "h": 1}]}, headers=sup
        ).status_code
        == 422
    )
    assert client.patch(url, json={"decor": None}, headers=sup).status_code == 422

    cleared = client.patch(url, json={"decor": []}, headers=sup)
    assert cleared.json()["decor"] == []

    waiter = login(client, "waiter_test")
    assert client.patch(url, json={"decor": decor}, headers=waiter).status_code == 403


def test_rotated_table_footprint_and_lock(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    # Bàn 6 người xoay dọc chiếm 2 ô ngang x 4 ô dọc: (0,0)..(1,3).
    tall = _create_table(client, sup, area["id"], seats=6, pos_x=0, pos_y=0, rotated=True)
    assert tall.status_code == 201 and tall.json()["rotated"] is True
    assert _create_table(client, sup, area["id"], seats=2, pos_x=0, pos_y=2).status_code == 409
    assert _create_table(client, sup, area["id"], seats=2, pos_x=2, pos_y=0).status_code == 201
    # Xoay lại ngang thì chiếm (0,0)..(3,1), đè lên bàn ở (2,0): 409.
    url = f"/api/v1/tables/{tall.json()['id']}"
    assert client.patch(url, json={"rotated": False}, headers=sup).status_code == 409
    listed = {t["id"]: t for t in client.get("/api/v1/tables", headers=sup).json()}
    assert listed[tall.json()["id"]]["rotated"] is True
