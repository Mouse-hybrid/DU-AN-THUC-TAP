"""Bộ dựng layout nhà hàng (specs/008): POST /tables, PATCH /tables/{id} (vị trí, số ghế, mã,
xóa mềm), khóa bàn đang có khách."""

from __future__ import annotations

import uuid

from app.core.security import hash_password
from app.db.models import AuditLog, Outlet, RestaurantTable, Staff
from tests.conftest import SEED_PASSWORD, login


def _create_area(client, headers, name="Tầng 1"):
    resp = client.post(
        "/api/v1/areas",
        json={"name": name},
        headers={**headers, "Idempotency-Key": str(uuid.uuid4())},
    )
    return resp.json()


def _create_table(client, headers, area_id, key=None, **extra):
    body = {"seats": 4, "area_id": area_id, "pos_x": 2, "pos_y": 3, **extra}
    return client.post(
        "/api/v1/tables",
        json=body,
        headers={**headers, "Idempotency-Key": key or str(uuid.uuid4())},
    )


def _add_table(db_session_factory, seed, code, status="AVAILABLE", **extra):
    session = db_session_factory()
    table = RestaurantTable(outlet_id=seed["outlet_id"], code=code, seats=4, status=status, **extra)
    session.add(table)
    session.commit()
    table_id = table.id
    session.close()
    return table_id


def _actions(db_session_factory):
    session = db_session_factory()
    actions = [log.action for log in session.query(AuditLog).all()]
    session.close()
    return actions


def test_create_table_is_idempotent_and_listed(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    key = str(uuid.uuid4())
    first = _create_table(client, sup, area["id"], key=key, code="V1", seats=6)
    assert first.status_code == 201, first.text
    again = _create_table(client, sup, area["id"], key=key, code="V1", seats=6)
    assert again.json()["id"] == first.json()["id"]

    rows = {t["code"]: t for t in client.get("/api/v1/tables", headers=sup).json()}
    assert set(rows) == {"T1", "V1"}
    assert (rows["V1"]["pos_x"], rows["V1"]["pos_y"], rows["V1"]["seats"]) == (2, 3, 6)
    assert rows["T1"]["pos_x"] is None
    assert "TABLE_CREATED" in _actions(db_session_factory)


def test_create_table_auto_code_reuses_number_of_deleted_table(client, seed, db_session_factory):
    """Xóa bàn thì nhả mã (đổi sang "B1 (đã xóa ...)"): bàn mới, hoặc hoàn tác, dùng lại B1."""
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    b1 = _create_table(client, sup, area["id"]).json()
    assert b1["code"] == "B1"
    hidden = client.patch(f"/api/v1/tables/{b1['id']}", json={"is_active": False}, headers=sup)
    assert hidden.json()["code"].startswith("B1 (đã xóa ")
    assert _create_table(client, sup, area["id"]).json()["code"] == "B1"


def test_create_table_rejects_bad_input(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    assert _create_table(client, sup, area["id"], code="X1").status_code == 201
    assert _create_table(client, sup, area["id"], code="X1", pos_x=10).status_code == 409
    assert _create_table(client, sup, str(uuid.uuid4())).status_code == 404
    assert _create_table(client, sup, area["id"], seats=3).status_code == 422
    assert _create_table(client, sup, area["id"], pos_x=-1).status_code == 422

    client.patch(f"/api/v1/areas/{area['id']}", json={"is_active": False}, headers=sup)
    # Khu còn bàn nên chưa ẩn được; chuyển bàn ra rồi ẩn.
    other = _create_area(client, sup, "Tầng 2")
    for row in client.get(f"/api/v1/tables?area_id={area['id']}", headers=sup).json():
        client.patch(f"/api/v1/tables/{row['id']}", json={"area_id": other["id"]}, headers=sup)
    hidden = client.patch(f"/api/v1/areas/{area['id']}", json={"is_active": False}, headers=sup)
    assert hidden.status_code == 200
    assert _create_table(client, sup, area["id"]).status_code == 409


def test_patch_position_and_seats(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    table = _create_table(client, sup, area["id"]).json()
    url = f"/api/v1/tables/{table['id']}"
    resp = client.patch(url, json={"pos_x": 10, "pos_y": 11, "seats": 8}, headers=sup)
    assert resp.status_code == 200, resp.text
    assert (resp.json()["pos_x"], resp.json()["pos_y"], resp.json()["seats"]) == (10, 11, 8)
    assert "TABLE_UPDATED" in _actions(db_session_factory)
    assert client.patch(url, json={}, headers=sup).status_code == 422
    assert client.patch(url, json={"seats": None}, headers=sup).status_code == 422
    assert client.patch(url, json={"seats": 5}, headers=sup).status_code == 422


def test_soft_delete_available_table(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    table = _create_table(client, sup, area["id"]).json()
    assert client.get("/api/v1/areas", headers=sup).json()[0]["table_count"] == 1

    resp = client.patch(f"/api/v1/tables/{table['id']}", json={"is_active": False}, headers=sup)
    assert resp.status_code == 200
    assert "TABLE_DEACTIVATED" in _actions(db_session_factory)
    assert table["id"] not in [t["id"] for t in client.get("/api/v1/tables", headers=sup).json()]
    opened = client.post(
        f"/api/v1/tables/{table['id']}/open-session",
        json={},
        headers={**sup, "Idempotency-Key": str(uuid.uuid4())},
    )
    assert opened.status_code == 404
    assert (
        client.patch(f"/api/v1/tables/{table['id']}", json={"pos_x": 1}, headers=sup).status_code
        == 404
    )
    assert client.get("/api/v1/areas", headers=sup).json()[0]["table_count"] == 0
    hidden = client.patch(f"/api/v1/areas/{area['id']}", json={"is_active": False}, headers=sup)
    assert hidden.status_code == 200


def test_cannot_delete_busy_or_merge_primary_table(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    busy = _add_table(db_session_factory, seed, "T2", status="OCCUPIED")
    assert (
        client.patch(f"/api/v1/tables/{busy}", json={"is_active": False}, headers=sup).status_code
        == 409
    )

    primary = _add_table(db_session_factory, seed, "T3")
    _add_table(db_session_factory, seed, "T4", status="MERGED", merged_into_table_id=primary)
    resp = client.patch(f"/api/v1/tables/{primary}", json={"is_active": False}, headers=sup)
    assert resp.status_code == 409


def test_busy_table_is_locked(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    busy = _add_table(db_session_factory, seed, "T2", status="OCCUPIED", pos_x=1, pos_y=1)
    url = f"/api/v1/tables/{busy}"
    for body in ({"pos_x": 5}, {"seats": 8}, {"code": "Z9"}):
        assert client.patch(url, json=body, headers=sup).status_code == 409, body
    # Bàn đã có vị trí trên mặt bằng thì không gán tầng được khi đang dùng, kể cả khi tầng đang
    # trống (đường vòng: gỡ tầng lúc bàn trống rồi gán tầng khác lúc có khách).
    assert client.patch(url, json={"area_id": area["id"]}, headers=sup).status_code == 409
    # Gửi lại đúng giá trị hiện tại không phải thay đổi.
    assert client.patch(url, json={"pos_x": 1}, headers=sup).status_code == 200


def test_permissions_and_other_outlet(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    area = _create_area(client, sup)
    waiter = login(client, "waiter_test")
    assert _create_table(client, waiter, area["id"]).status_code == 403
    url = f"/api/v1/tables/{seed['table_id']}"
    assert client.patch(url, json={"pos_x": 1}, headers=waiter).status_code == 403

    session = db_session_factory()
    outlet = Outlet(name="Outlet Khac")
    session.add(outlet)
    session.flush()
    session.add(
        Staff(
            outlet_id=outlet.id,
            username="sup_khac",
            password_hash=hash_password(SEED_PASSWORD),
            full_name="Sup Khac",
            role="SUPERVISOR",
        )
    )
    session.commit()
    session.close()
    outsider = login(client, "sup_khac")
    assert client.patch(url, json={"pos_x": 1}, headers=outsider).status_code == 404
    assert _create_table(client, outsider, area["id"]).status_code == 404
