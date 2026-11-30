"""Supervisor duyệt bằng PIN, khóa sau nhiều lần sai (specs/004-duyet-pin)."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.core import config
from app.core.approval import is_weak_pin
from app.core.security import hash_password
from app.db.models import ApprovalGrant, AuditLog, Outlet, Staff
from tests.conftest import SEED_PASSWORD, login
from tests.test_vat_pricing import _billing_order, _key, _open_order, _pay

PIN = "481926"


@pytest.fixture()
def ctx(client, seed):
    ctx = {
        "supervisor": login(client, "supervisor_test"),
        "cashier": login(client, "cashier_test"),
        "waiter": login(client, "waiter_test"),
    }
    resp = client.put(
        "/api/v1/auth/pin",
        json={"current_password": SEED_PASSWORD, "pin": PIN},
        headers=ctx["supervisor"],
    )
    assert resp.status_code == 200, resp.text
    return ctx


def _approve(
    client, ctx, action, entity_id, *, role="cashier", username="supervisor_test", pin=PIN
):
    return client.post(
        "/api/v1/auth/approve",
        json={
            "action": action,
            "entity_id": str(entity_id),
            "approver_username": username,
            "pin": pin,
        },
        headers=ctx[role],
    )


def _sent_item(client, seed, ctx):
    """Đơn có 1 dòng món đã gửi bếp, chưa yêu cầu thanh toán; trả (order_id, item_id)."""
    order_id = _open_order(client, seed, ctx, quantity=2)
    sent = client.post(
        f"/api/v1/orders/{order_id}/send-to-kitchen", headers={**ctx["waiter"], **_key()}
    )
    assert sent.status_code == 200, sent.text
    detail = client.get(f"/api/v1/orders/{order_id}", headers=ctx["cashier"]).json()
    return order_id, detail["items"][0]["id"]


def _void(client, ctx, order_id, item_id, token=None, role="cashier"):
    headers = {**ctx[role], **_key()}
    if token:
        headers["X-Approval-Token"] = token
    return client.post(
        f"/api/v1/orders/{order_id}/items/{item_id}/void",
        json={"reason": "Khách đổi ý"},
        headers=headers,
    )


def _audits(db_session_factory, action):
    session = db_session_factory()
    rows = session.query(AuditLog).filter_by(action=action).all()
    session.close()
    return [json.loads(r.payload) if r.payload else {} for r in rows]


# ---------------------------------------------------------------------------
# PIN
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "pin,weak",
    [("000000", True), ("123456", True), ("654321", True), ("012345", True), (PIN, False)],
)
def test_weak_pin(pin, weak):
    assert is_weak_pin(pin) is weak


def test_set_pin_rules(client, seed, ctx):
    url = "/api/v1/auth/pin"
    wrong_pw = client.put(url, json={"current_password": "x", "pin": PIN}, headers=ctx["cashier"])
    assert wrong_pw.status_code == 400
    for bad in ("12345", "1234567", "abcdef", "111111", "234567"):
        resp = client.put(
            url, json={"current_password": SEED_PASSWORD, "pin": bad}, headers=ctx["cashier"]
        )
        assert resp.status_code == 422, bad
    me = client.get("/api/v1/auth/me", headers=ctx["supervisor"]).json()
    assert me["has_pin"] is True
    assert client.get("/api/v1/auth/me", headers=ctx["cashier"]).json()["has_pin"] is False


def test_reset_pin_by_other_supervisor(client, seed, ctx, db_session_factory):
    session = db_session_factory()
    other = Staff(
        outlet_id=seed["outlet_id"],
        username="supervisor_2",
        password_hash=hash_password(SEED_PASSWORD),
        full_name="Supervisor 2",
        role="SUPERVISOR",
    )
    session.add(other)
    session.commit()
    sup2 = other.id
    session.close()
    sup1 = seed["staff_ids"]["SUPERVISOR"]

    self_reset = client.post(f"/api/v1/staff/{sup1}/reset-pin", headers=ctx["supervisor"])
    assert self_reset.status_code in (400, 409)
    other_headers = login(client, "supervisor_2")
    resp = client.post(f"/api/v1/staff/{sup1}/reset-pin", headers=other_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["has_pin"] is False
    assert _audits(db_session_factory, "STAFF_PIN_RESET")
    assert client.post(f"/api/v1/staff/{sup2}/reset-pin", headers=ctx["cashier"]).status_code == 403


# ---------------------------------------------------------------------------
# Khóa đăng nhập
# ---------------------------------------------------------------------------


def _login_raw(client, username, password):
    return client.post("/api/v1/auth/login", json={"username": username, "password": password})


def test_login_locks_after_5_failures(client, seed, db_session_factory):
    for _ in range(4):
        assert _login_raw(client, "cashier_test", "sai").status_code == 401
    assert _login_raw(client, "cashier_test", SEED_PASSWORD).status_code == 200  # đếm lại
    for _ in range(5):
        assert _login_raw(client, "cashier_test", "sai").status_code == 401
    locked = _login_raw(client, "cashier_test", SEED_PASSWORD)
    assert locked.status_code == 423
    assert "phút" in locked.json()["detail"]
    assert _audits(db_session_factory, "STAFF_LOGIN_LOCKED")

    # Hết 15 phút thì đăng nhập lại được.
    session = db_session_factory()
    staff = session.get(Staff, seed["staff_ids"]["CASHIER"])
    staff.login_locked_until = datetime.now(timezone.utc) - timedelta(seconds=1)
    session.commit()
    session.close()
    assert _login_raw(client, "cashier_test", SEED_PASSWORD).status_code == 200


def test_unknown_username_never_423(client, seed):
    for _ in range(7):
        assert _login_raw(client, "khong_co", "sai").status_code == 401


def test_unlock_clears_temporary_lock(client, seed):
    supervisor = login(client, "supervisor_test")
    for _ in range(5):
        _login_raw(client, "cashier_test", "sai")
    assert _login_raw(client, "cashier_test", SEED_PASSWORD).status_code == 423
    resp = client.post(f"/api/v1/staff/{seed['staff_ids']['CASHIER']}/unlock", headers=supervisor)
    assert resp.status_code == 200, resp.text
    assert resp.json()["login_locked_until"] is None
    assert _login_raw(client, "cashier_test", SEED_PASSWORD).status_code == 200


# ---------------------------------------------------------------------------
# Mã duyệt
# ---------------------------------------------------------------------------


def test_cashier_voids_sent_item_with_supervisor_pin(client, seed, ctx, db_session_factory):
    order_id, item_id = _sent_item(client, seed, ctx)
    assert _void(client, ctx, order_id, item_id).status_code == 403  # thu ngân không có quyền

    approval = _approve(client, ctx, "ORDER_ITEM_VOID", item_id)
    assert approval.status_code == 200, approval.text
    body = approval.json()
    assert body["approved_by"]["full_name"] == "SUPERVISOR Test"
    resp = _void(client, ctx, order_id, item_id, body["approval_token"])
    assert resp.status_code == 200, resp.text

    voided = _audits(db_session_factory, "ORDER_ITEM_VOIDED")[0]
    assert voided["approved_by"] == str(seed["staff_ids"]["SUPERVISOR"])
    session = db_session_factory()
    void_row = session.query(AuditLog).filter_by(action="ORDER_ITEM_VOIDED").one()
    assert void_row.staff_id == seed["staff_ids"]["CASHIER"]
    session.close()
    # Không lưu mã dạng rõ ở đâu cả.
    assert body["approval_token"] not in json.dumps(_audits(db_session_factory, "APPROVAL_GRANTED"))


def test_token_single_use_and_bound(client, seed, ctx, db_session_factory):
    order_id, item_id = _sent_item(client, seed, ctx)
    token = _approve(client, ctx, "ORDER_ITEM_VOID", item_id).json()["approval_token"]

    other_item = str(uuid.uuid4())
    assert _void(client, ctx, order_id, other_item, token).status_code in (403, 404)
    assert _void(client, ctx, order_id, item_id, token, role="waiter").status_code == 403
    assert _void(client, ctx, order_id, item_id, "khong-hop-le").status_code == 403

    assert _void(client, ctx, order_id, item_id, token).status_code == 200
    # Mã đã tiêu. Gọi lại với Idempotency-Key khác thì món đã hủy (409); không dùng được lần hai.
    assert _void(client, ctx, order_id, item_id, token).status_code in (403, 409)
    session = db_session_factory()
    assert session.query(ApprovalGrant).one().used_at is not None
    session.close()


def test_wrong_action_token_rejected(client, seed, ctx):
    order_id, item_id = _sent_item(client, seed, ctx)
    token = _approve(client, ctx, "ORDER_ITEM_REFIRE", item_id).json()["approval_token"]
    assert _void(client, ctx, order_id, item_id, token).status_code == 403


def test_expired_token_rejected(client, seed, ctx, db_session_factory):
    order_id, item_id = _sent_item(client, seed, ctx)
    token = _approve(client, ctx, "ORDER_ITEM_VOID", item_id).json()["approval_token"]
    session = db_session_factory()
    grant = session.query(ApprovalGrant).one()
    grant.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    session.commit()
    session.close()
    assert _void(client, ctx, order_id, item_id, token).status_code == 403


def test_failed_action_keeps_token(client, seed, ctx, db_session_factory):
    order_id, item_id = _sent_item(client, seed, ctx)
    token = _approve(client, ctx, "ORDER_ITEM_VOID", item_id).json()["approval_token"]
    # Supervisor hủy trước -> thu ngân hủy bằng mã bị 409; thao tác rollback nên mã chưa bị tiêu.
    assert _void(client, ctx, order_id, item_id, role="supervisor").status_code == 200
    assert _void(client, ctx, order_id, item_id, token).status_code == 409
    session = db_session_factory()
    assert session.query(ApprovalGrant).one().used_at is None
    session.close()


def test_idempotent_replay_with_used_token(client, seed, ctx):
    order_id, item_id = _sent_item(client, seed, ctx)
    token = _approve(client, ctx, "ORDER_ITEM_VOID", item_id).json()["approval_token"]
    headers = {**ctx["cashier"], "Idempotency-Key": str(uuid.uuid4()), "X-Approval-Token": token}
    url = f"/api/v1/orders/{order_id}/items/{item_id}/void"
    first = client.post(url, json={"reason": "Khách đổi ý"}, headers=headers)
    second = client.post(url, json={"reason": "Khách đổi ý"}, headers=headers)
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()


def test_wrong_pin_counts_and_locks_pin_only(client, seed, ctx, db_session_factory):
    order_id, item_id = _sent_item(client, seed, ctx)
    for _ in range(5):
        assert _approve(client, ctx, "ORDER_ITEM_VOID", item_id, pin="999990").status_code == 401
    locked = _approve(client, ctx, "ORDER_ITEM_VOID", item_id)
    assert locked.status_code == 423
    assert _audits(db_session_factory, "STAFF_PIN_LOCKED")
    assert len(_audits(db_session_factory, "APPROVAL_PIN_FAILED")) == 5
    # Khóa PIN không khóa đăng nhập.
    assert _login_raw(client, "supervisor_test", SEED_PASSWORD).status_code == 200


def test_approver_must_have_permission_and_pin(client, seed, ctx):
    order_id, item_id = _sent_item(client, seed, ctx)
    client.put(
        "/api/v1/auth/pin",
        json={"current_password": SEED_PASSWORD, "pin": PIN},
        headers=ctx["waiter"],
    )
    resp = _approve(client, ctx, "ORDER_ITEM_VOID", item_id, username="waiter_test")
    assert resp.status_code == 403
    no_pin = _approve(client, ctx, "ORDER_ITEM_VOID", item_id, username="cashier_test")
    assert no_pin.status_code == 409
    unknown = _approve(client, ctx, "ORDER_ITEM_VOID", item_id, username="khong_co")
    assert unknown.status_code == 401


def test_approver_from_other_outlet_rejected(client, seed, ctx, db_session_factory):
    session = db_session_factory()
    other = Outlet(name="Outlet khac")
    session.add(other)
    session.flush()
    session.add(
        Staff(
            outlet_id=other.id,
            username="sup_other",
            password_hash=hash_password(SEED_PASSWORD),
            pin_hash=hash_password(PIN),
            full_name="Sup khac",
            role="SUPERVISOR",
        )
    )
    session.commit()
    session.close()
    order_id, item_id = _sent_item(client, seed, ctx)
    resp = _approve(client, ctx, "ORDER_ITEM_VOID", item_id, username="sup_other")
    assert resp.status_code == 401


def test_deactivated_approver_token_invalid(client, seed, ctx, db_session_factory):
    order_id, item_id = _sent_item(client, seed, ctx)
    token = _approve(client, ctx, "ORDER_ITEM_VOID", item_id).json()["approval_token"]
    session = db_session_factory()
    session.get(Staff, seed["staff_ids"]["SUPERVISOR"]).is_active = False
    session.commit()
    session.close()
    assert _void(client, ctx, order_id, item_id, token).status_code == 403


def test_refund_with_approval(client, seed, ctx, db_session_factory):
    order_id = _billing_order(client, seed, ctx, quantity=2)
    paid = _pay(client, ctx, order_id, method="CASH", amount="100000").json()
    payment_id = paid["payment"]["id"]
    url = f"/api/v1/payments/{payment_id}/refunds"
    body = {"amount": "10000", "reason": "Món lỗi"}

    denied = client.post(url, json=body, headers={**ctx["cashier"], **_key()})
    assert denied.status_code == 403
    token = _approve(client, ctx, "PAYMENT_REFUND", payment_id).json()["approval_token"]
    resp = client.post(
        url, json=body, headers={**ctx["cashier"], **_key(), "X-Approval-Token": token}
    )
    assert resp.status_code == 201, resp.text
    assert _audits(db_session_factory, "PAYMENT_REFUNDED")[0]["approved_by"]


def test_reward_override_with_approval(client, seed, ctx, db_session_factory):
    order_id = _billing_order(client, seed, ctx, quantity=2)
    reward = client.post(
        "/api/v1/rewards",
        json={
            "name": "Toi thieu 1 trieu",
            "reward_type": "FIXED",
            "value": "10000",
            "min_order_amount": "1000000",
        },
        headers={**ctx["supervisor"], **_key()},
    ).json()
    url = f"/api/v1/orders/{order_id}/rewards"
    body = {"reward_id": reward["id"], "override_reason": "Khách quen"}
    assert client.post(url, json=body, headers={**ctx["cashier"], **_key()}).status_code == 403
    token = _approve(client, ctx, "REWARD_OVERRIDE", order_id).json()["approval_token"]
    resp = client.post(
        url, json=body, headers={**ctx["cashier"], **_key(), "X-Approval-Token": token}
    )
    assert resp.status_code == 201, resp.text
    assert _audits(db_session_factory, "ORDER_REWARD_OVERRIDDEN")[0]["approved_by"]


def test_pin_required_flag_forces_supervisor_to_use_token(
    client, seed, ctx, monkeypatch, db_session_factory
):
    monkeypatch.setattr(config, "APPROVAL_PIN_REQUIRED", True)
    order_id, item_id = _sent_item(client, seed, ctx)
    resp = _void(client, ctx, order_id, item_id, role="supervisor")
    assert resp.status_code == 403
    assert resp.json()["detail"] == "Cần quản lý duyệt bằng PIN"
    token = _approve(client, ctx, "ORDER_ITEM_VOID", item_id, role="supervisor").json()[
        "approval_token"
    ]
    assert _void(client, ctx, order_id, item_id, token, role="supervisor").status_code == 200


def test_consume_twice_rejected(client, seed, ctx, db_session_factory):
    from fastapi import HTTPException

    from app.core.approval import Approval, consume_approval
    from app.core.deps import CurrentStaff

    order_id, item_id = _sent_item(client, seed, ctx)
    _approve(client, ctx, "ORDER_ITEM_VOID", item_id)
    session = db_session_factory()
    grant = session.query(ApprovalGrant).one()
    current = CurrentStaff(
        id=seed["staff_ids"]["CASHIER"], outlet_id=seed["outlet_id"], role="CASHIER"
    )
    approval = Approval(current, grant)
    assert consume_approval(session, approval)["approved_by"]
    with pytest.raises(HTTPException) as exc:
        consume_approval(session, approval)
    assert exc.value.status_code == 403
    session.close()
