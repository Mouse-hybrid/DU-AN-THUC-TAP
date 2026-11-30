"""Phiên bản đơn, sửa số khách, hủy phiên bàn (specs/005-ban-va-don)."""

from __future__ import annotations

import json
import uuid

import pytest

from app.db.models import AuditLog, OrderVersion, TableSession
from tests.conftest import login
from tests.test_table_merge import _add_table, _key, _merge, _seat


@pytest.fixture()
def ctx(client, seed, db_session_factory):
    return {
        "waiter": login(client, "waiter_test"),
        "cashier": login(client, "cashier_test"),
        "supervisor": login(client, "supervisor_test"),
        "kitchen": login(client, "kitchen_test"),
        "t2": _add_table(db_session_factory, seed["outlet_id"], "T2"),
    }


def _order(client, ctx, order_id):
    return client.get(f"/api/v1/orders/{order_id}", headers=ctx["cashier"]).json()


def _add(client, seed, ctx, order_id, expected=None, key=None, device=None):
    url = f"/api/v1/orders/{order_id}/items"
    if expected is not None:
        url += f"?expected_version={expected}"
    headers = {**ctx["waiter"], "Idempotency-Key": key or str(uuid.uuid4())}
    if device:
        headers["X-Device-Id"] = device
    return client.post(
        url,
        json={"items": [{"menu_item_id": str(seed["menu_item_id"]), "quantity": 1}]},
        headers=headers,
    )


# ---------------------------------------------------------------------------
# expected_version
# ---------------------------------------------------------------------------


def test_matching_version_passes_and_stale_version_409(client, seed, ctx):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1)
    version = _order(client, ctx, order_id)["current_version"]

    ok = _add(client, seed, ctx, order_id, expected=version)
    assert ok.status_code == 201, ok.text
    new_version = _order(client, ctx, order_id)["current_version"]
    assert new_version == version + 1

    stale = _add(client, seed, ctx, order_id, expected=version)
    assert stale.status_code == 409
    assert stale.json()["detail"]["current_version"] == new_version
    assert _order(client, ctx, order_id)["current_version"] == new_version


def test_without_expected_version_works_as_before(client, seed, ctx):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1)
    assert _add(client, seed, ctx, order_id).status_code == 201


def test_replay_same_key_returns_old_result(client, seed, ctx):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1)
    version = _order(client, ctx, order_id)["current_version"]
    key = str(uuid.uuid4())
    first = _add(client, seed, ctx, order_id, expected=version, key=key)
    second = _add(client, seed, ctx, order_id, expected=version, key=key)
    assert first.status_code == second.status_code == 201
    assert first.json() == second.json()


def test_invalid_expected_version_422(client, seed, ctx):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1)
    assert _add(client, seed, ctx, order_id, expected=0).status_code == 422


@pytest.mark.parametrize(
    "method,path,body",
    [
        ("patch", "items/{item}", {"quantity": 2}),
        ("delete", "items/{item}", None),
        ("post", "send-to-kitchen", None),
        ("post", "split", "split"),
    ],
)
def test_other_endpoints_check_version(client, seed, ctx, method, path, body):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=2)
    detail = _order(client, ctx, order_id)
    item_id = detail["items"][0]["id"]
    stale = detail["current_version"] - 1
    if body == "split":
        body = {"items": [{"order_item_id": item_id, "quantity": 1}]}
    url = f"/api/v1/orders/{order_id}/{path.format(item=item_id)}?expected_version={stale}"
    kwargs = {"headers": {**ctx["waiter"], **_key()}}
    if body is not None:
        kwargs["json"] = body
    resp = getattr(client, method)(url, **kwargs)
    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"]["current_version"] == detail["current_version"]


def test_void_and_refire_check_version(client, seed, ctx):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1, send=True)
    detail = _order(client, ctx, order_id)
    item_id = detail["items"][0]["id"]
    url = f"/api/v1/orders/{order_id}/items/{item_id}/void?expected_version=1"
    resp = client.post(url, json={"reason": "x"}, headers={**ctx["supervisor"], **_key()})
    assert resp.status_code == 409


def test_device_id_saved_on_order_version(client, seed, ctx, db_session_factory):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1)
    client.post(
        f"/api/v1/orders/{order_id}/send-to-kitchen",
        headers={**ctx["waiter"], **_key(), "X-Device-Id": "pos-tablet-02"},
    )
    client.post(
        f"/api/v1/orders/{order_id}/send-to-kitchen",
        headers={**ctx["waiter"], **_key(), "X-Device-Id": "bad id with spaces!"},
    )
    session = db_session_factory()
    devices = [
        v.device_id
        for v in session.query(OrderVersion).filter_by(order_id=uuid.UUID(order_id)).all()
    ]
    session.close()
    assert "pos-tablet-02" in devices
    assert "bad id with spaces!" not in devices


# ---------------------------------------------------------------------------
# Sửa số khách
# ---------------------------------------------------------------------------


def _patch_guests(client, ctx, table_id, count, role="waiter"):
    return client.patch(
        f"/api/v1/tables/{table_id}/session",
        json={"guest_count": count},
        headers={**ctx[role], **_key()},
    )


def test_update_guest_count(client, seed, ctx, db_session_factory):
    _seat(client, seed, ctx["waiter"], seed["table_id"], guests=2)
    resp = _patch_guests(client, ctx, seed["table_id"], 4)
    assert resp.status_code == 200, resp.text
    assert resp.json()["guest_count"] == 4
    session = db_session_factory()
    row = session.query(AuditLog).filter_by(action="TABLE_SESSION_UPDATED").one()
    assert json.loads(row.payload)["guest_count"] == {"before": 2, "after": 4}
    session.close()


def test_update_guest_count_errors(client, seed, ctx):
    assert _patch_guests(client, ctx, seed["table_id"], 3).status_code == 409  # chưa mở
    _seat(client, seed, ctx["waiter"], seed["table_id"])
    assert _patch_guests(client, ctx, seed["table_id"], 0).status_code == 422
    assert _patch_guests(client, ctx, seed["table_id"], 101).status_code == 422
    assert _patch_guests(client, ctx, seed["table_id"], 3, role="kitchen").status_code == 403
    assert _patch_guests(client, ctx, uuid.uuid4(), 3).status_code == 404


# ---------------------------------------------------------------------------
# Hủy phiên
# ---------------------------------------------------------------------------


def _cancel(client, ctx, table_id, reason="Khách về trước khi gọi món"):
    return client.post(
        f"/api/v1/tables/{table_id}/session/cancel",
        json={"reason": reason},
        headers={**ctx["waiter"], **_key()},
    )


def test_cancel_empty_session(client, seed, ctx, db_session_factory):
    session_id, _ = _seat(client, seed, ctx["waiter"], seed["table_id"])
    client.post(
        "/api/v1/orders", json={"table_session_id": session_id}, headers={**ctx["waiter"], **_key()}
    )
    resp = _cancel(client, ctx, seed["table_id"])
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "AVAILABLE"
    session = db_session_factory()
    table_session = session.get(TableSession, uuid.UUID(session_id))
    assert table_session.status == "CLOSED"
    assert table_session.closed_at is not None
    assert session.query(AuditLog).filter_by(action="TABLE_SESSION_CANCELLED").count() == 1
    session.close()
    # Mở phiên mới được ngay.
    assert (
        client.post(
            f"/api/v1/tables/{seed['table_id']}/open-session",
            json={"guest_count": 2},
            headers={**ctx["waiter"], **_key()},
        ).status_code
        == 201
    )


def test_cancel_with_items_409(client, seed, ctx):
    _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1)
    assert _cancel(client, ctx, seed["table_id"]).status_code == 409


def test_cancel_with_only_voided_items_ok(client, seed, ctx):
    _, order_id = _seat(client, seed, ctx["waiter"], seed["table_id"], quantity=1)
    item_id = _order(client, ctx, order_id)["items"][0]["id"]
    removed = client.delete(
        f"/api/v1/orders/{order_id}/items/{item_id}", headers={**ctx["waiter"], **_key()}
    )
    assert removed.status_code == 200, removed.text
    assert _cancel(client, ctx, seed["table_id"]).status_code == 200


def test_cancel_requires_reason_and_open_session(client, seed, ctx):
    assert _cancel(client, ctx, seed["table_id"]).status_code == 409
    _seat(client, seed, ctx["waiter"], seed["table_id"])
    assert _cancel(client, ctx, seed["table_id"], reason="").status_code == 422


def test_cancel_releases_merged_tables(client, seed, ctx):
    _seat(client, seed, ctx["waiter"], seed["table_id"])
    _seat(client, seed, ctx["waiter"], ctx["t2"])
    merged = _merge(
        client, {"waiter": ctx["waiter"]}, seed["table_id"], [ctx["t2"]], headers=ctx["waiter"]
    )
    assert merged.status_code == 200, merged.text
    # Bàn phụ phải hủy ở bàn chính.
    assert _cancel(client, ctx, ctx["t2"]).status_code == 409
    assert _cancel(client, ctx, seed["table_id"]).status_code == 200
    tables = {t["code"]: t for t in client.get("/api/v1/tables", headers=ctx["waiter"]).json()}
    assert tables["T1"]["status"] == "AVAILABLE"
    assert tables["T2"]["status"] == "AVAILABLE"


def test_cancel_revokes_qr(client, seed, ctx):
    _seat(client, seed, ctx["waiter"], seed["table_id"])
    qr = client.post(
        f"/api/v1/tables/{seed['table_id']}/qr-session", headers={**ctx["waiter"], **_key()}
    )
    assert qr.status_code == 201, qr.text
    token = qr.json()["token"]
    assert _cancel(client, ctx, seed["table_id"]).status_code == 200
    assert client.get(f"/api/v1/public/qr/{token}").status_code in (401, 404, 410)
