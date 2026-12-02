"""Backlog R10: ảnh và mô tả món (POS và trang QR), quản lý trạm bếp."""

from __future__ import annotations

import uuid

import pytest

from tests.conftest import login
from tests.test_qr_ordering import _issue, _open_table


def _sup(client, key=None):
    return {**login(client, "supervisor_test"), "Idempotency-Key": key or str(uuid.uuid4())}


def test_menu_item_image_and_description_reach_pos_and_qr(client, seed):
    headers = _sup(client)
    item_id = str(seed["menu_item_id"])
    resp = client.patch(
        f"/api/v1/menu/{item_id}",
        json={"image_url": "/menu-images/mon-thu.jpg", "description": "Nước dùng hầm 12 giờ"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["image_url"] == "/menu-images/mon-thu.jpg"

    pos = {m["id"]: m for m in client.get("/api/v1/menu", headers=headers).json()}
    assert pos[item_id]["description"] == "Nước dùng hầm 12 giờ"

    _open_table(client, seed["table_id"], headers)
    token = _issue(client, seed["table_id"], headers)["token"]
    qr_items = {m["id"]: m for m in client.get(f"/api/v1/public/qr/{token}/menu").json()["items"]}
    assert qr_items[item_id]["image_url"] == "/menu-images/mon-thu.jpg"
    assert qr_items[item_id]["description"] == "Nước dùng hầm 12 giờ"

    cleared = client.patch(f"/api/v1/menu/{item_id}", json={"image_url": None}, headers=headers)
    assert cleared.json()["image_url"] is None
    assert cleared.json()["description"] == "Nước dùng hầm 12 giờ"


def test_create_menu_item_with_https_image(client, seed):
    resp = client.post(
        "/api/v1/menu",
        json={"name": "Bún thịt nướng", "price": "55000", "image_url": "https://cdn.example.com/b.jpg"},
        headers=_sup(client),
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["image_url"] == "https://cdn.example.com/b.jpg"


@pytest.mark.parametrize(
    "bad_url",
    [
        "javascript:alert(1)",
        "http://plain-http.example.com/a.jpg",
        'https://x.com/a.jpg" onerror="alert(1)',
        "data:image/png;base64,AAAA",
        "https://x.com/" + "a" * 500,
    ],
)
def test_menu_item_rejects_unsafe_image_url(client, seed, bad_url):
    resp = client.patch(
        f"/api/v1/menu/{seed['menu_item_id']}", json={"image_url": bad_url}, headers=_sup(client)
    )
    assert resp.status_code == 422


def test_create_station_replay_and_duplicate_name(client, seed):
    headers = _sup(client, "station-1")
    first = client.post("/api/v1/kitchen/stations", json={"name": "Bar"}, headers=headers)
    assert first.status_code == 201, first.text
    assert first.json()["is_active"] is True

    replay = client.post("/api/v1/kitchen/stations", json={"name": "Bar"}, headers=headers)
    assert replay.json()["id"] == first.json()["id"]

    dup = client.post("/api/v1/kitchen/stations", json={"name": "Bar"}, headers=_sup(client))
    assert dup.status_code == 409

    names = [s["name"] for s in client.get("/api/v1/kitchen/stations", headers=headers).json()]
    assert names.count("Bar") == 1


def test_update_station_rename_and_deactivate(client, seed):
    headers = _sup(client)
    url = f"/api/v1/kitchen/stations/{seed['station_id']}"
    resp = client.patch(url, json={"name": "Bếp nóng 2", "is_active": False}, headers=headers)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"id": str(seed["station_id"]), "name": "Bếp nóng 2", "is_active": False}

    assert client.patch(url, json={}, headers=headers).status_code == 422
    assert client.patch(url, json={"name": None}, headers=headers).status_code == 422
    missing = client.patch(
        f"/api/v1/kitchen/stations/{uuid.uuid4()}", json={"is_active": True}, headers=headers
    )
    assert missing.status_code == 404


def test_station_write_forbidden_for_waiter(client, seed):
    waiter = {**login(client, "waiter_test"), "Idempotency-Key": "station-403"}
    assert (
        client.post("/api/v1/kitchen/stations", json={"name": "X"}, headers=waiter).status_code
        == 403
    )
    resp = client.patch(
        f"/api/v1/kitchen/stations/{seed['station_id']}", json={"is_active": False}, headers=waiter
    )
    assert resp.status_code == 403
