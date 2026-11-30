"""Hóa đơn (specs/003-vat-hoa-don US3): GET /orders/{id}/invoice."""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest

from app.db.models import Outlet
from tests.conftest import login
from tests.test_vat_pricing import (
    _apply_fixed,
    _billing_order,
    _key,
    _money,
    _pay,
    _set_rates,
)


@pytest.fixture()
def ctx(client, seed):
    return {
        "supervisor": login(client, "supervisor_test"),
        "cashier": login(client, "cashier_test"),
        "waiter": login(client, "waiter_test"),
        "kitchen": login(client, "kitchen_test"),
    }


def _invoice(client, ctx, order_id, role="cashier"):
    return client.get(f"/api/v1/orders/{order_id}/invoice", headers=ctx[role])


def test_paid_invoice_has_lines_payments_and_totals(client, seed, ctx, db_session_factory):
    session = db_session_factory()
    session.get(Outlet, seed["outlet_id"]).address = "12 Lê Lợi"
    session.commit()
    session.close()
    _set_rates(client, ctx, vat_rate="8", service_charge_rate="5")
    order_id = _billing_order(client, seed, ctx)
    _apply_fixed(client, ctx, order_id)
    assert _pay(client, ctx, order_id, method="CASH", amount="200000").status_code == 201
    assert _pay(client, ctx, order_id, method="CARD", amount="106180").status_code == 201

    resp = _invoice(client, ctx, order_id)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["is_preview"] is False
    assert body["outlet"] == {"name": "Outlet Test", "address": "12 Lê Lợi"}
    assert body["table_code"] == "T1"
    assert body["paid_at"] is not None
    assert body["items"][0]["name"] == "Mon Test"
    assert body["items"][0]["quantity"] == 6
    assert _money(body["subtotal"]) == Decimal("300000")
    assert _money(body["discount_total"]) == Decimal("30000")
    assert body["discount_label"] == "Giam 30000"
    assert _money(body["service_charge"]) == Decimal("13500")
    assert _money(body["tax_total"]) == Decimal("22680")
    assert _money(body["total"]) == Decimal("306180")
    assert [p["method"] for p in body["payments"]] == ["CASH", "CARD"]
    assert sum(_money(p["amount"]) for p in body["payments"]) == _money(body["total"])
    assert body["vat_request"] is None


def test_unpaid_invoice_is_preview(client, seed, ctx):
    order_id = _billing_order(client, seed, ctx)
    body = _invoice(client, ctx, order_id).json()
    assert body["is_preview"] is True
    assert body["paid_at"] is None
    assert body["payments"] == []


def test_cancelled_payments_hidden(client, seed, ctx):
    order_id = _billing_order(client, seed, ctx)
    first = _pay(client, ctx, order_id, method="CASH", amount="100000").json()
    cancel = client.post(
        f"/api/v1/payments/{first['payment']['id']}/cancel",
        json={"reason": "Ghi nhầm"},
        headers={**ctx["supervisor"], **_key()},
    )
    assert cancel.status_code == 200, cancel.text
    assert _invoice(client, ctx, order_id).json()["payments"] == []


def test_phone_masked_and_no_buyer_email(client, seed, ctx):
    order_id = _billing_order(client, seed, ctx)
    customer = client.post(
        "/api/v1/customers",
        json={"phone": "0907654321", "consent": True},
        headers={**ctx["cashier"], **_key()},
    ).json()
    client.post(
        f"/api/v1/orders/{order_id}/customer",
        json={"customer_id": customer["id"]},
        headers={**ctx["cashier"], **_key()},
    )
    client.put(
        f"/api/v1/orders/{order_id}/vat-request",
        json={
            "buyer_tax_code": "0123456789",
            "buyer_name": "Công ty ABC",
            "buyer_address": "1 Nguyễn Huệ",
            "buyer_email": "ketoan@abc.vn",
        },
        headers={**ctx["cashier"], **_key()},
    )
    resp = _invoice(client, ctx, order_id)
    body = resp.json()
    assert body["customer_phone_masked"] == "090****321"
    assert "0907654321" not in resp.text
    assert "ketoan@abc.vn" not in resp.text
    assert body["vat_request"]["buyer_tax_code"] == "0123456789"
    assert body["vat_request"]["e_invoice_status"] == "REQUESTED"


def test_permission_and_outlet_isolation(client, seed, ctx):
    order_id = _billing_order(client, seed, ctx)
    assert _invoice(client, ctx, order_id, role="kitchen").status_code == 403
    missing = client.get(f"/api/v1/orders/{uuid.uuid4()}/invoice", headers=ctx["cashier"])
    assert missing.status_code == 404
