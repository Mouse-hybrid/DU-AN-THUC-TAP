"""Sơ đồ nhà hàng: cỡ mặt bằng theo tầng, kiểu bàn (tròn, sofa, ghế quầy), khu có tên."""

from __future__ import annotations

from tests.conftest import login
from tests.test_table_layout import _create_area, _create_table


def test_area_size_default_resize_and_shrink_guard(client, seed):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    assert (area["cols"], area["rows"]) == (20, 12)
    url = f"/api/v1/areas/{area['id']}"

    bigger = client.patch(url, json={"cols": 30, "rows": 18}, headers=sup)
    assert bigger.status_code == 200, bigger.text
    assert (bigger.json()["cols"], bigger.json()["rows"]) == (30, 18)
    # Giới hạn cỡ: 8..40 x 6..30.
    assert client.patch(url, json={"cols": 41}, headers=sup).status_code == 422
    assert client.patch(url, json={"rows": 5}, headers=sup).status_code == 422

    # Bàn đứng ở cột 24..25: thu về 24 cột sẽ cắt mất bàn.
    table = _create_table(client, sup, area["id"], seats=2, pos_x=24, pos_y=0).json()
    shrink = client.patch(url, json={"cols": 24}, headers=sup)
    assert shrink.status_code == 409 and table["code"] in shrink.json()["detail"]
    assert client.patch(url, json={"cols": 26}, headers=sup).status_code == 200
    # Vật trang trí ở mép dưới cũng chặn thu nhỏ.
    wall = [{"kind": "WALL", "x": 0, "y": 17, "w": 4, "h": 1}]
    assert client.patch(url, json={"decor": wall}, headers=sup).status_code == 200
    assert client.patch(url, json={"rows": 17}, headers=sup).status_code == 409
    # Đặt vật trang trí ra ngoài mặt bằng hiện tại: 409.
    outside = [{"kind": "PLANT", "x": 26, "y": 0, "w": 1, "h": 1}]
    assert client.patch(url, json={"decor": outside}, headers=sup).status_code == 409


def test_table_shapes_footprint_and_seat_rules(client, seed):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    # Bàn tròn 12 chỗ chiếm 4x4 ô: (0,0)..(3,3).
    round12 = _create_table(client, sup, area["id"], seats=12, shape="ROUND", pos_x=0, pos_y=0)
    assert round12.status_code == 201 and round12.json()["shape"] == "ROUND"
    assert (
        _create_table(client, sup, area["id"], seats=1, shape="STOOL", pos_x=3, pos_y=3).status_code
        == 409
    )
    stool = _create_table(client, sup, area["id"], seats=1, shape="STOOL", pos_x=4, pos_y=3)
    assert stool.status_code == 201
    # Ghế quầy chỉ 1 chỗ, sofa tối đa 6, bàn chữ nhật không có 1 chỗ.
    assert (
        _create_table(
            client, sup, area["id"], seats=2, shape="STOOL", pos_x=10, pos_y=0
        ).status_code
        == 422
    )
    assert (
        _create_table(
            client, sup, area["id"], seats=8, shape="BOOTH", pos_x=10, pos_y=0
        ).status_code
        == 422
    )
    assert _create_table(client, sup, area["id"], seats=1, pos_x=10, pos_y=0).status_code == 422
    # Bàn chữ nhật 10 chỗ rộng 6 ô.
    long10 = _create_table(client, sup, area["id"], seats=10, pos_x=6, pos_y=6)
    assert long10.status_code == 201 and long10.json()["shape"] == "RECT"
    assert _create_table(client, sup, area["id"], seats=2, pos_x=11, pos_y=6).status_code == 409

    # Đổi kiểu bàn: phải hợp số ghế hiện có, và không được đè bàn khác.
    url = f"/api/v1/tables/{stool.json()['id']}"
    assert client.patch(url, json={"shape": "ROUND"}, headers=sup).status_code == 422
    ok = client.patch(url, json={"shape": "ROUND", "seats": 4}, headers=sup)
    assert ok.status_code == 200 and ok.json()["shape"] == "ROUND"
    dashboard = client.get("/api/v1/tables", headers=sup).json()
    assert {t["shape"] for t in dashboard if t["area_id"] == area["id"]} == {"ROUND", "RECT"}


def test_zone_decor_with_label(client, seed):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    url = f"/api/v1/areas/{area['id']}"
    zone = {"kind": "ZONE", "x": 0, "y": 0, "w": 10, "h": 6, "label": "Khu VIP"}
    resp = client.patch(url, json={"decor": [zone]}, headers=sup)
    assert resp.status_code == 200, resp.text
    assert resp.json()["decor"] == [{**zone, "flip": None}]
    too_long = {**zone, "label": "x" * 41}
    assert client.patch(url, json={"decor": [too_long]}, headers=sup).status_code == 422
