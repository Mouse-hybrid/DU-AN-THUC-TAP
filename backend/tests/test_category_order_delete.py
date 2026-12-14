"""Nhóm món kéo thả thứ tự, xóa nhóm/trạm bếp tạo nhầm (14/12)."""

from __future__ import annotations

from tests.conftest import login

CAT = "/api/v1/menu/categories"


def _create(client, headers, name, key):
    resp = client.post(CAT, json={"name": name}, headers={**headers, "Idempotency-Key": key})
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


def test_reorder_categories_sets_positions(client, seed):
    sup = login(client, "supervisor_test")
    a, b, c = (_create(client, sup, name, f"k-{name}") for name in ("A", "B", "C"))
    resp = client.put(f"{CAT}/order", json={"ids": [c, a, b]}, headers=sup)
    assert resp.status_code == 200, resp.text
    assert [x["name"] for x in resp.json()] == ["C", "A", "B"]
    listed = client.get(CAT, headers=sup).json()
    assert [(x["name"], x["sort_order"]) for x in listed] == [("C", 1), ("A", 2), ("B", 3)]
    # Thiếu nhóm, trùng id: danh sách đã cũ thì 409, không sửa gì.
    assert client.put(f"{CAT}/order", json={"ids": [a, b]}, headers=sup).status_code == 409
    assert client.put(f"{CAT}/order", json={"ids": [a, a, b]}, headers=sup).status_code == 409
    waiter = login(client, "waiter_test")
    assert client.put(f"{CAT}/order", json={"ids": [a, b, c]}, headers=waiter).status_code == 403


def test_delete_category_only_when_empty(client, seed):
    sup = login(client, "supervisor_test")
    empty = _create(client, sup, "Trống", "k-empty")
    used = _create(client, sup, "Có món", "k-used")
    item = client.post(
        "/api/v1/menu",
        json={"name": "Trà", "price": "30000", "category_id": used},
        headers={**sup, "Idempotency-Key": "k-item"},
    )
    assert item.status_code == 201, item.text
    blocked = client.delete(f"{CAT}/{used}", headers=sup)
    assert blocked.status_code == 409 and "1 món" in blocked.json()["detail"]
    assert client.delete(f"{CAT}/{empty}", headers=sup).status_code == 204
    assert [x["name"] for x in client.get(CAT, headers=sup).json()] == ["Có món"]
    assert client.delete(f"{CAT}/{empty}", headers=sup).status_code == 404


def test_delete_station_only_when_unused(client, seed):
    sup = login(client, "supervisor_test")
    url = "/api/v1/kitchen/stations"
    new = client.post(url, json={"name": "Tạo nhầm"}, headers={**sup, "Idempotency-Key": "st-1"})
    assert new.status_code == 201, new.text
    seeded = next(s for s in client.get(url, headers=sup).json() if s["name"] == "Station Test")
    assert client.delete(f"{url}/{seeded['id']}", headers=sup).status_code == 409  # còn món
    assert client.delete(f"{url}/{new.json()['id']}", headers=sup).status_code == 204
    names = [s["name"] for s in client.get(url, headers=sup).json()]
    assert "Tạo nhầm" not in names and "Station Test" in names
