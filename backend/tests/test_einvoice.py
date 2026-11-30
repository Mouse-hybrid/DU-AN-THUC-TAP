"""Hóa đơn điện tử (specs/003-vat-hoa-don US4): yêu cầu VAT, hàng chờ, gửi qua stub, gửi lại,
không chặn thanh toán."""

from __future__ import annotations

import importlib.util
import json
import sys
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest

from app.core import einvoice as einvoice_core
from app.core.einvoice import StubProvider, retry_delay
from app.db.models import AuditLog, EInvoice, Order, Outlet
from tests.conftest import login
from tests.test_vat_pricing import _billing_order, _key, _open_order, _pay

_SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "send_einvoices.py"
_spec = importlib.util.spec_from_file_location("send_einvoices", _SCRIPT)
send_einvoices = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = send_einvoices
_spec.loader.exec_module(send_einvoices)

BUYER = {
    "buyer_tax_code": "0123456789-001",
    "buyer_name": "Công ty TNHH ABC",
    "buyer_address": "12 Lê Lợi, Q1, TP.HCM",
    "buyer_email": "ketoan@abc.vn",
}


@pytest.fixture()
def ctx(client, seed):
    return {
        "supervisor": login(client, "supervisor_test"),
        "cashier": login(client, "cashier_test"),
        "waiter": login(client, "waiter_test"),
    }


def _request_vat(client, ctx, order_id, body=None, key=None, role="cashier"):
    return client.put(
        f"/api/v1/orders/{order_id}/vat-request",
        json=body or BUYER,
        headers={**ctx[role], "Idempotency-Key": key or str(uuid.uuid4())},
    )


def _status(client, ctx, order_id):
    return client.get(f"/api/v1/orders/{order_id}/e-invoice", headers=ctx["cashier"])


def _paid_order(client, seed, ctx):
    order_id = _billing_order(client, seed, ctx)
    assert _pay(client, ctx, order_id, method="CASH", amount="300000").status_code == 201
    return order_id


def _run_job(db_session_factory, provider, now=None):
    session = db_session_factory()
    try:
        return send_einvoices.run(session, now or datetime.now(timezone.utc), provider)
    finally:
        session.close()


def _row(db_session_factory, order_id):
    session = db_session_factory()
    row = session.query(EInvoice).filter_by(order_id=uuid.UUID(order_id)).one()
    session.close()
    return row


def _actions(db_session_factory):
    session = db_session_factory()
    rows = session.query(AuditLog).order_by(AuditLog.created_at).all()
    session.close()
    return [r.action for r in rows]


def test_vat_request_on_paid_order_queues_and_stub_issues(client, seed, ctx, db_session_factory):
    order_id = _paid_order(client, seed, ctx)
    resp = _request_vat(client, ctx, order_id)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "PENDING"

    counts = _run_job(db_session_factory, StubProvider())
    assert counts == {"ISSUED": 1}
    body = _status(client, ctx, order_id).json()
    assert body["status"] == "ISSUED"
    assert body["provider_invoice_no"].startswith("STUB-")
    assert body["attempts"] == 1
    assert body["issued_at"] is not None
    actions = _actions(db_session_factory)
    assert "VAT_REQUEST_SAVED" in actions and "EINVOICE_QUEUED" in actions
    assert "EINVOICE_ISSUED" in actions


def test_request_before_paid_waits_then_queues_on_payment(client, seed, ctx, db_session_factory):
    order_id = _billing_order(client, seed, ctx)
    assert _request_vat(client, ctx, order_id).json()["status"] == "REQUESTED"
    assert _run_job(db_session_factory, StubProvider()) == {}

    assert _pay(client, ctx, order_id, method="CASH", amount="300000").json()["order_status"] == (
        "PAID"
    )
    assert _status(client, ctx, order_id).json()["status"] == "PENDING"
    assert _run_job(db_session_factory, StubProvider()) == {"ISSUED": 1}


def test_provider_failure_retries_with_backoff_then_fails(client, seed, ctx, db_session_factory):
    order_id = _paid_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    failing = StubProvider(fail=True)
    now = datetime.now(timezone.utc)

    assert _run_job(db_session_factory, failing, now) == {"RETRYING": 1}
    row = _row(db_session_factory, order_id)
    assert row.attempts == 1
    assert row.last_error
    # Chưa tới hạn thì job không gửi lại.
    assert _run_job(db_session_factory, failing, now + timedelta(minutes=4)) == {}

    for attempt in range(2, einvoice_core.config.EINVOICE_MAX_ATTEMPTS + 1):
        now = now + retry_delay(attempt - 1) + timedelta(seconds=1)
        expected = "FAILED" if attempt == einvoice_core.config.EINVOICE_MAX_ATTEMPTS else "RETRYING"
        assert _run_job(db_session_factory, failing, now) == {expected: 1}

    row = _row(db_session_factory, order_id)
    assert row.status == "FAILED"
    assert row.next_attempt_at is None
    assert "EINVOICE_FAILED" in _actions(db_session_factory)
    assert "ketoan@abc.vn" not in (row.last_error or "")


def test_retry_delay_grows_and_caps():
    assert retry_delay(1) == timedelta(minutes=5)
    assert retry_delay(2) == timedelta(minutes=10)
    assert retry_delay(3) == timedelta(minutes=20)
    assert retry_delay(10) == timedelta(hours=2)


def test_provider_exception_does_not_break_job(client, seed, ctx, db_session_factory):
    class Broken:
        name = "broken"

        def issue(self, request, *, timeout):
            raise TimeoutError("ketoan@abc.vn")

    order_id = _paid_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    assert _run_job(db_session_factory, Broken()) == {"RETRYING": 1}
    row = _row(db_session_factory, order_id)
    assert row.last_error == "TimeoutError: không gửi được"


def test_payment_never_calls_provider(client, seed, ctx, monkeypatch):
    def explode(*_args, **_kwargs):
        raise AssertionError("thanh toán không được gọi nhà cung cấp")

    monkeypatch.setattr(StubProvider, "issue", explode)
    order_id = _billing_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    resp = _pay(client, ctx, order_id, method="CASH", amount="300000")
    assert resp.status_code == 201, resp.text
    assert resp.json()["order_status"] == "PAID"


def test_manual_retry(client, seed, ctx, db_session_factory, monkeypatch):
    order_id = _paid_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    _run_job(db_session_factory, StubProvider(fail=True))

    url = f"/api/v1/orders/{order_id}/e-invoice/retry"
    denied = client.post(url, json={"reason": "x"}, headers={**ctx["cashier"], **_key()})
    assert denied.status_code == 403
    blank = client.post(url, json={"reason": "  "}, headers={**ctx["supervisor"], **_key()})
    assert blank.status_code == 422

    monkeypatch.setattr(einvoice_core.config, "EINVOICE_STUB_FAIL", False)
    key = str(uuid.uuid4())
    resp = client.post(
        url,
        json={"reason": "Nhà cung cấp đã hoạt động lại"},
        headers={**ctx["supervisor"], "Idempotency-Key": key},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "ISSUED"
    assert resp.json()["attempts"] == 1
    again = client.post(
        url,
        json={"reason": "Nhà cung cấp đã hoạt động lại"},
        headers={**ctx["supervisor"], "Idempotency-Key": key},
    )
    assert again.status_code == 200 and again.json() == resp.json()
    assert _actions(db_session_factory).count("EINVOICE_ISSUED") == 1

    issued = client.post(url, json={"reason": "lần nữa"}, headers={**ctx["supervisor"], **_key()})
    assert issued.status_code == 409
    assert "EINVOICE_RETRY_MANUAL" in _actions(db_session_factory)


def test_edit_after_issued_conflicts(client, seed, ctx, db_session_factory):
    order_id = _paid_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    _run_job(db_session_factory, StubProvider())
    resp = _request_vat(client, ctx, order_id, {**BUYER, "buyer_name": "Công ty khác"})
    assert resp.status_code == 409


def test_edit_before_issued_updates_buyer(client, seed, ctx):
    order_id = _billing_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    resp = _request_vat(client, ctx, order_id, {**BUYER, "buyer_name": "Công ty XYZ"})
    assert resp.status_code == 200
    assert resp.json()["buyer_name"] == "Công ty XYZ"
    assert resp.json()["status"] == "REQUESTED"


@pytest.mark.parametrize(
    "field,value",
    [
        ("buyer_tax_code", "12345"),
        ("buyer_tax_code", "0123456789-01"),
        ("buyer_tax_code", "01234567AB"),
        ("buyer_email", "khong-phai-email"),
        ("buyer_name", "   "),
        ("buyer_address", ""),
    ],
)
def test_validation(client, seed, ctx, field, value):
    order_id = _billing_order(client, seed, ctx)
    assert _request_vat(client, ctx, order_id, {**BUYER, field: value}).status_code == 422


def test_tax_code_13_digits_accepted(client, seed, ctx):
    order_id = _billing_order(client, seed, ctx)
    resp = _request_vat(client, ctx, order_id, {**BUYER, "buyer_tax_code": "0123456789"})
    assert resp.status_code == 200, resp.text


def test_idempotent_vat_request(client, seed, ctx, db_session_factory):
    order_id = _billing_order(client, seed, ctx)
    key = str(uuid.uuid4())
    first = _request_vat(client, ctx, order_id, key=key)
    second = _request_vat(client, ctx, order_id, key=key)
    assert first.json() == second.json()
    assert _actions(db_session_factory).count("VAT_REQUEST_SAVED") == 1


def test_audit_has_no_buyer_email(client, seed, ctx, db_session_factory):
    order_id = _paid_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    _run_job(db_session_factory, StubProvider())
    session = db_session_factory()
    payloads = [r.payload or "" for r in session.query(AuditLog).all()]
    session.close()
    assert not any("ketoan@abc.vn" in p for p in payloads)
    assert not any("Công ty TNHH ABC" in json.loads(p or "{}").values() for p in payloads if p)


def test_zero_total_order_not_queued(client, seed, ctx, db_session_factory):
    """Trần giảm 50% nên API không tạo được đơn 0đ; kiểm hàm với đơn có mọi món đã hủy."""
    order_id = _billing_order(client, seed, ctx, quantity=2)
    session = db_session_factory()
    order = session.get(Order, uuid.UUID(order_id))
    e_invoice = EInvoice(order_id=order.id, outlet_id=seed["outlet_id"], **BUYER)
    session.add(e_invoice)
    for item in order.items:
        item.status = "VOIDED"
    session.flush()
    einvoice_core.queue_on_paid(session, order, None, e_invoice)
    assert e_invoice.status == "REQUESTED"
    session.rollback()
    session.close()


def test_order_without_vat_request_404_and_outlet_isolation(client, seed, ctx, db_session_factory):
    order_id = _paid_order(client, seed, ctx)
    assert _status(client, ctx, order_id).status_code == 404
    assert _request_vat(client, ctx, str(uuid.uuid4())).status_code == 404

    # Thu ngân outlet khác không thấy phiếu của outlet này.
    from app.core.security import hash_password
    from app.db.models import Staff
    from tests.conftest import SEED_PASSWORD

    _request_vat(client, ctx, order_id)
    session = db_session_factory()
    other = Outlet(name="Outlet khac")
    session.add(other)
    session.flush()
    session.add(
        Staff(
            outlet_id=other.id,
            username="cashier_other",
            password_hash=hash_password(SEED_PASSWORD),
            full_name="Cashier khac",
            role="CASHIER",
        )
    )
    session.commit()
    session.close()
    other_cashier = login(client, "cashier_other")
    assert (
        client.get(f"/api/v1/orders/{order_id}/e-invoice", headers=other_cashier).status_code == 404
    )
    assert client.get(f"/api/v1/orders/{order_id}/invoice", headers=other_cashier).status_code == (
        404
    )


def test_provider_none_skips(client, seed, ctx, db_session_factory, monkeypatch):
    monkeypatch.setattr(einvoice_core.config, "EINVOICE_PROVIDER", "none")
    assert einvoice_core.get_provider() is None
    order_id = _paid_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    assert _status(client, ctx, order_id).json()["status"] == "PENDING"
    resp = client.post(
        f"/api/v1/orders/{order_id}/e-invoice/retry",
        json={"reason": "thử"},
        headers={**ctx["supervisor"], **_key()},
    )
    assert resp.status_code == 409


def test_open_order_vat_request_allowed(client, seed, ctx):
    order_id = _open_order(client, seed, ctx)
    assert _request_vat(client, ctx, order_id).status_code == 200
    assert _status(client, ctx, order_id).json()["buyer_email"] == "ketoan@abc.vn"


def test_total_includes_vat_in_request(client, seed, ctx, db_session_factory):
    client.patch(
        "/api/v1/outlet/settings",
        json={"vat_rate": "8", "service_charge_rate": "5"},
        headers=ctx["supervisor"],
    )
    order_id = _billing_order(client, seed, ctx)
    _request_vat(client, ctx, order_id)
    assert _pay(client, ctx, order_id, method="CASH", amount="340200").status_code == 201

    captured = {}

    class Capture(StubProvider):
        def issue(self, request, *, timeout):
            captured["request"] = request
            return super().issue(request, timeout=timeout)

    _run_job(db_session_factory, Capture())
    request = captured["request"]
    assert request.total == Decimal("340200")
    assert request.tax_total == Decimal("25200")
    assert request.vat_rate == Decimal("8")
    assert [line.name for line in request.lines] == ["Mon Test", "Phí phục vụ"]
    assert request.buyer_tax_code == "0123456789-001"
