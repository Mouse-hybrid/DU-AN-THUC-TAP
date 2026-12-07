"""Stub ERP: doanh thu đã thu theo ngày giờ VN, đúng outlet, chỉ thanh toán đã thu."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from decimal import Decimal

from app.db.models import Order, OrderItem, Outlet, Payment, RestaurantTable, TableSession
from tests.conftest import login

URL = "/api/v1/erp/sales"


def _paid_order(db, outlet_id, code, paid_at, menu_item_id):
    table = RestaurantTable(outlet_id=outlet_id, code=code, seats=4)
    db.add(table)
    db.flush()
    table_session = TableSession(table_id=table.id)
    db.add(table_session)
    db.flush()
    order = Order(table_session_id=table_session.id, status="PAID", paid_at=paid_at)
    db.add(order)
    db.flush()
    for qty, status in ((2, "SERVED"), (1, "SERVED"), (5, "VOIDED")):
        db.add(
            OrderItem(
                order_id=order.id,
                menu_item_id=menu_item_id,
                quantity=qty,
                unit_price=Decimal("50000"),
                status=status,
            )
        )
    db.flush()
    return order


def test_erp_sales_day_outlet_and_collected_only(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    db = db_session_factory()
    order = _paid_order(db, seed["outlet_id"], "E1", now, seed["menu_item_id"])
    db.add(
        Payment(
            order_id=order.id,
            outlet_id=seed["outlet_id"],
            method="CASH",
            amount=Decimal("150000"),
            status="SUCCEEDED",
        )
    )
    db.add(
        Payment(
            order_id=order.id,
            outlet_id=seed["outlet_id"],
            method="VNPAY",
            amount=Decimal("150000"),
            status="FAILED",
        )
    )
    _paid_order(
        db, seed["outlet_id"], "E2", now - timedelta(days=2), seed["menu_item_id"]
    )  # ngày khác
    other = Outlet(name="Outlet khác")
    db.add(other)
    db.flush()
    _paid_order(db, other.id, "X1", now, seed["menu_item_id"])  # outlet khác
    db.commit()
    db.close()

    resp = client.get(URL, headers=login(client, "supervisor_test"))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["orders"] == 1
    sale = body["sales"][0]
    assert sale["table_code"] == "E1"
    assert Decimal(sale["subtotal"]) == Decimal("150000")  # món VOIDED không tính
    assert [(p["method"], Decimal(p["amount"])) for p in sale["payments"]] == [
        ("CASH", Decimal("150000"))
    ]
    assert [(line["quantity"], Decimal(line["amount"])) for line in sale["lines"]] == [
        (3, Decimal("150000"))
    ]


def test_erp_sales_needs_audit_read(client, seed):
    assert client.get(URL, headers=login(client, "waiter_test")).status_code == 403
