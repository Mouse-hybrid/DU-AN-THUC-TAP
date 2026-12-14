"""Cài đặt: sửa tên và địa chỉ nhà hàng (bootstrap production có thể để lại tên mẫu)."""

from __future__ import annotations

import json

from app.db.models import AuditLog
from tests.conftest import login

URL = "/api/v1/outlet/settings"


def test_rename_outlet_and_clear_address(client, seed, db_session_factory):
    sup = login(client, "supervisor_test")
    body = {"name": "  Nhà hàng Hoa Sen ", "address": "12 Lê Lợi, Q.1"}
    resp = client.patch(URL, json=body, headers=sup)
    assert resp.status_code == 200, resp.text
    assert resp.json()["name"] == "Nhà hàng Hoa Sen"
    assert resp.json()["address"] == "12 Lê Lợi, Q.1"
    assert client.get(URL, headers=sup).json()["name"] == "Nhà hàng Hoa Sen"

    cleared = client.patch(URL, json={"address": "   "}, headers=sup)
    assert cleared.json()["address"] is None

    with db_session_factory() as session:
        audit = session.query(AuditLog).filter_by(action="OUTLET_SETTINGS_UPDATED").first()
        payload = audit.payload if isinstance(audit.payload, dict) else json.loads(audit.payload)
        assert payload["name"] == {"before": "Outlet Test", "after": "Nhà hàng Hoa Sen"}


def test_outlet_name_cannot_be_blank_and_needs_permission(client, seed):
    sup = login(client, "supervisor_test")
    assert client.patch(URL, json={"name": "   "}, headers=sup).status_code == 422
    assert client.patch(URL, json={"name": "x" * 256}, headers=sup).status_code == 422
    waiter = login(client, "waiter_test")
    assert client.patch(URL, json={"name": "Khác"}, headers=waiter).status_code == 403
