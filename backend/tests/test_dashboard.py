"""Dashboard theo vai trò (DASH-01..04): số khớp API gốc (/tables, /kitchen/queue,
/orders/{id}/payments), quyền theo Permission, cách ly outlet."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from app.api.v1.dashboard import vn_day_start
from app.core.config import KDS_SLA_DELAYED_MINUTES
from app.core.permissions import Permission
from app.core.rbac import set_roles
from app.db.models import (
    AuditLog,
    KitchenQueue,
    KitchenStation,
    MenuItem,
    Order,
    OrderItem,
    Outlet,
    Payment,
    PaymentRefund,
    RestaurantTable,
    TableSession,
)
from tests.conftest import login

URL = "/api/v1/dashboard"


def _key():
    return {"Idempotency-Key": str(uuid.uuid4())}


def _dash(client, headers, view=None):
    return client.get(URL + (f"?view={view}" if view else ""), headers=headers)


def test_vn_day_start():
    utc = timezone.utc
    assert vn_day_start(datetime(2026, 12, 2, 17, 30, tzinfo=utc)) == datetime(
        2026, 12, 2, 17, 0, tzinfo=utc
    )
    assert vn_day_start(datetime(2026, 12, 2, 16, 59, tzinfo=utc)) == datetime(
        2026, 12, 1, 17, 0, tzinfo=utc
    )


# ---------------------------------------------------------------- waiter


def _add_table(db_session_factory, outlet_id, code):
    session = db_session_factory()
    table = RestaurantTable(outlet_id=outlet_id, code=code, seats=4)
    session.add(table)
    session.commit()
    table_id = table.id
    session.close()
    return table_id


def _open(client, waiter, table_id):
    return client.post(
        f"/api/v1/tables/{table_id}/open-session",
        json={"guest_count": 2},
        headers={**waiter, **_key()},
    ).json()["id"]


def _waiter_numbers(client, waiter):
    body = _dash(client, waiter).json()
    assert body["view"] == "waiter" and body["kitchen"] is None and body["cashier"] is None
    return body["waiter"]


def test_waiter_numbers_follow_tables_api(client, seed, db_session_factory):
    waiter = login(client, "waiter_test")
    kitchen = login(client, "kitchen_test")
    t1, t2 = seed["table_id"], _add_table(db_session_factory, seed["outlet_id"], "T2")
    t3 = _add_table(db_session_factory, seed["outlet_id"], "T3")
    session_id = _open(client, waiter, t1)
    _open(client, waiter, t2)
    order_id = client.post(
        "/api/v1/orders", json={"table_session_id": session_id}, headers={**waiter, **_key()}
    ).json()["id"]
    menu = str(seed["menu_item_id"])
    client.post(
        f"/api/v1/orders/{order_id}/items",
        json={
            "items": [
                {"menu_item_id": menu, "quantity": 2},
                {"menu_item_id": menu, "quantity": 1},
            ]
        },
        headers={**waiter, **_key()},
    )
    client.post(f"/api/v1/orders/{order_id}/send-to-kitchen", headers={**waiter, **_key()})
    item_ids = [
        i["id"] for i in client.get(f"/api/v1/orders/{order_id}", headers=waiter).json()["items"]
    ]
    assert len(item_ids) == 2
    for item_id in item_ids:
        base = f"/api/v1/orders/{order_id}/items/{item_id}"
        for step in ("start-cooking", "mark-ready"):
            resp = client.post(f"{base}/{step}", headers={**kitchen, **_key()})
            assert resp.status_code == 200, resp.text

    tables = client.get("/api/v1/tables", headers=waiter).json()
    numbers = _waiter_numbers(client, waiter)
    serving = sum(t["current_session_id"] is not None for t in tables)
    assert numbers["tables_serving"] == serving == 2
    # Dashboard đếm dòng (2), sơ đồ bàn cộng quantity (3).
    assert numbers["ready_items"] == 2
    assert sum(t["ready_items"] for t in tables) == 3

    # Chuyển bàn (T2 sang T3): số bàn phục vụ giữ nguyên. Chuyển trước khi gộp, vì bàn đã nhận
    # bàn khác gộp vào thì không chuyển được (409).
    transfer = client.post(
        f"/api/v1/tables/{t2}/transfer",
        json={"target_table_id": str(t3)},
        headers={**waiter, **_key()},
    )
    assert transfer.status_code == 200, transfer.text
    assert _waiter_numbers(client, waiter)["tables_serving"] == 2

    # Gộp bàn: bàn phụ MERGED không còn là bàn phục vụ, món không mất.
    merge = client.post(
        f"/api/v1/tables/{t1}/merge",
        json={"table_ids": [str(t3)]},
        headers={**waiter, **_key()},
    )
    assert merge.status_code == 200, merge.text
    numbers = _waiter_numbers(client, waiter)
    assert numbers["tables_serving"] == 1 and numbers["ready_items"] == 2

    # Phục vụ một món: giảm 1 dòng READY.
    base = f"/api/v1/orders/{order_id}/items/{item_ids[0]}"
    assert client.post(f"{base}/pickup", headers={**waiter, **_key()}).status_code == 200
    assert client.post(f"{base}/served", headers={**waiter, **_key()}).status_code == 200
    assert _waiter_numbers(client, waiter)["ready_items"] == 1

    # Yêu cầu thanh toán.
    resp = client.post(f"/api/v1/orders/{order_id}/request-billing", headers={**waiter, **_key()})
    assert resp.status_code == 200, resp.text
    tables = client.get("/api/v1/tables", headers=waiter).json()
    numbers = _waiter_numbers(client, waiter)
    assert numbers["billing_tables"] == sum(t["status"] == "BILLING" for t in tables) == 1


# ---------------------------------------------------------------- kitchen


def _order_with_session(db, outlet_id, code, order_status="SENT"):
    table = RestaurantTable(outlet_id=outlet_id, code=code, seats=4)
    db.add(table)
    db.flush()
    table_session = TableSession(table_id=table.id)
    db.add(table_session)
    db.flush()
    order = Order(table_session_id=table_session.id, status=order_status)
    db.add(order)
    db.flush()
    return order


def _add_item(db, order, menu_item_id, quantity=1, price="100000", status="SERVED"):
    item = OrderItem(
        order_id=order.id,
        menu_item_id=menu_item_id,
        quantity=quantity,
        unit_price=Decimal(price),
        status=status,
    )
    db.add(item)
    db.flush()
    return item


def _ticket(db, station_id, order, menu_item_id, quantity, status, started_at=None, done_at=None):
    item = _add_item(db, order, menu_item_id, quantity, status="PREPARING")
    db.add(
        KitchenQueue(
            order_item_id=item.id,
            station_id=station_id,
            status=status,
            started_at=started_at,
            done_at=done_at,
        )
    )


def test_kitchen_numbers_match_kds(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    late = timedelta(minutes=KDS_SLA_DELAYED_MINUTES + 1)
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "K1")
    args = (seed["station_id"], order, seed["menu_item_id"])
    _ticket(db, *args, 3, "QUEUED")
    _ticket(db, *args, 2, "IN_PROGRESS", started_at=now - timedelta(minutes=1))
    _ticket(db, *args, 4, "IN_PROGRESS", started_at=now - late)
    _ticket(db, *args, 1, "DONE", started_at=now - timedelta(minutes=5), done_at=now)
    _ticket(db, *args, 5, "DONE", started_at=now - late, done_at=now)
    yesterday = day_start - timedelta(minutes=1)  # hôm qua: không tính
    _ticket(db, *args, 6, "DONE", started_at=yesterday - timedelta(minutes=8), done_at=yesterday)
    _ticket(db, *args, 7, "CANCELLED")
    db.commit()
    db.close()

    kitchen = login(client, "kitchen_test")
    resp = _dash(client, kitchen)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["view"] == "kitchen" and body["waiter"] is None and body["cashier"] is None
    k = body["kitchen"]
    assert k["queued"] == {"tickets": 1, "quantity": 3}
    assert k["in_progress"] == {"tickets": 2, "quantity": 6}
    assert k["workload"] == {"tickets": 3, "quantity": 9}
    assert k["late_in_progress"] == {"tickets": 1, "quantity": 4}
    assert k["done_today"] == {"tickets": 2, "quantity": 6}
    assert k["late_done_today"] == {"tickets": 1, "quantity": 5}
    assert k["late_after_minutes"] == KDS_SLA_DELAYED_MINUTES

    delayed = client.get("/api/v1/kitchen/queue?delayed_only=true", headers=kitchen).json()
    assert k["late_in_progress"]["tickets"] == len(delayed)
    active = client.get("/api/v1/kitchen/queue", headers=kitchen).json()
    assert k["workload"]["tickets"] == len(active)


# ---------------------------------------------------------------- cashier


def _pay(db, order, outlet_id, amount, status="SUCCEEDED", created_at=None, **extra):
    payment = Payment(
        order_id=order.id,
        outlet_id=outlet_id,
        method=extra.pop("method", "CASH"),
        amount=Decimal(amount),
        status=status,
        **({"created_at": created_at} if created_at else {}),
        **extra,
    )
    db.add(payment)
    db.flush()
    return payment


def _cashier_fixture(db, seed, now, day_start):
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    orders = {}
    for code, order_status in (
        ("A", "BILLING"),
        ("B", "BILLING"),
        ("C", "BILLING"),
        ("D", "BILLING"),
        ("E", "PAID"),
        ("F", "PAID"),
        ("G", "CLOSED"),  # đơn đã đóng, thanh toán CANCELLED: không vào nhóm nào
    ):
        orders[code] = _order_with_session(db, outlet, f"C{code}", order_status)
        _add_item(db, orders[code], menu)
    empty = _order_with_session(db, outlet, "CH", "BILLING")  # T = 0: không vào nhóm nào
    assert empty.id
    yesterday = day_start - timedelta(minutes=1)
    soon, past = now + timedelta(minutes=10), now - timedelta(minutes=10)

    _pay(db, orders["B"], outlet, "40000")
    _pay(db, orders["C"], outlet, "100000", "PENDING", method="VNPAY", expires_at=soon)
    _pay(db, orders["D"], outlet, "100000", "FAILED")
    _pay(db, orders["D"], outlet, "100000", "EXPIRED")
    _pay(db, orders["D"], outlet, "100000", "PENDING", method="VNPAY", expires_at=past)
    refunded = _pay(db, orders["E"], outlet, "100000", refunded_amount=Decimal("30000"))
    db.add(
        PaymentRefund(
            payment_id=refunded.id,
            order_id=orders["E"].id,
            amount=Decimal("30000"),
            reason="hoàn một phần",
        )
    )
    _pay(db, orders["F"], outlet, "100000", created_at=yesterday, provider_paid_at=yesterday)
    # VNPay tạo 23:58 hôm qua, thành công 00:02 hôm nay: tính hôm nay.
    _pay(
        db, orders["F"], outlet, "20000", created_at=day_start - timedelta(minutes=2),
        provider_paid_at=day_start + timedelta(minutes=2), method="VNPAY",
    )
    _pay(db, orders["G"], outlet, "100000", "CANCELLED")
    db.commit()
    return orders


def test_cashier_numbers_match_ledger(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    db = db_session_factory()
    orders = _cashier_fixture(db, seed, now, day_start)
    ids = {code: order.id for code, order in orders.items()}
    db.close()

    cashier = login(client, "cashier_test")
    summary = {
        code: client.get(f"/api/v1/orders/{ids[code]}/payments", headers=cashier).json()["summary"]
        for code in "ABCD"
    }
    total = Decimal(summary["A"]["total"])
    assert Decimal(summary["B"]["paid"]) == Decimal("40000")
    assert Decimal(summary["C"]["pending"]) == Decimal("100000")
    assert Decimal(summary["D"]["pending"]) == 0 and Decimal(summary["D"]["paid"]) == 0

    resp = _dash(client, cashier)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["view"] == "cashier" and body["waiter"] is None and body["kitchen"] is None
    c = body["cashier"]
    assert c["unpaid"]["orders"] == 2
    assert Decimal(c["unpaid"]["amount"]) == 2 * total
    assert c["partially_paid"]["orders"] == 1
    assert Decimal(c["partially_paid"]["amount"]) == total - Decimal("40000")
    assert c["pending"]["orders"] == 1 and Decimal(c["pending"]["amount"]) == Decimal("100000")
    assert Decimal(c["outstanding_total"]) == 4 * total - Decimal("40000")
    # 40000 (B) + 100000 (E) + 20000 (F, VNPay 00:02); không tính PENDING/FAILED/CANCELLED/hôm qua.
    assert Decimal(c["collected_today"]) == Decimal("160000")
    assert Decimal(c["refunded_today"]) == Decimal("30000")
    assert Decimal(c["net_collected_today"]) == Decimal("130000")
    assert body["day_start"].startswith(day_start.strftime("%Y-%m-%dT%H:%M"))


# ---------------------------------------------------------------- quyền, cách ly


def test_view_permissions(client, seed):
    waiter = login(client, "waiter_test")
    kitchen = login(client, "kitchen_test")
    cashier = login(client, "cashier_test")
    supervisor = login(client, "supervisor_test")

    assert _dash(client, waiter).json()["view"] == "waiter"
    assert _dash(client, waiter, "cashier").status_code == 403
    assert _dash(client, waiter, "kitchen").status_code == 403
    assert _dash(client, kitchen, "waiter").status_code == 403
    assert _dash(client, kitchen).json()["view"] == "kitchen"
    assert _dash(client, cashier).json()["view"] == "cashier"
    assert _dash(client, cashier, "kitchen").status_code == 403
    for view in ("waiter", "kitchen", "cashier"):
        body = _dash(client, supervisor, view).json()
        assert body["view"] == view and body[view] is not None
    assert _dash(client, supervisor, "abc").status_code == 422
    assert client.get(URL).status_code == 401


def test_removing_permission_blocks_cashier(client, seed, db_session_factory):
    cashier = login(client, "cashier_test")
    assert _dash(client, cashier).status_code == 200
    db = db_session_factory()
    supervisor_id = seed["staff_ids"]["SUPERVISOR"]
    set_roles(db, seed["outlet_id"], Permission.PROCESS_PAYMENT, {"SUPERVISOR"}, supervisor_id)
    db.commit()
    db.close()
    assert _dash(client, cashier).status_code == 403


def test_other_outlet_does_not_leak(client, seed, db_session_factory):
    supervisor = login(client, "supervisor_test")
    before = {v: _dash(client, supervisor, v).json()[v] for v in ("waiter", "kitchen", "cashier")}

    now = datetime.now(timezone.utc)
    db = db_session_factory()
    other = Outlet(name="Outlet Khac")
    db.add(other)
    db.flush()
    station = KitchenStation(outlet_id=other.id, name="Station Khac")
    db.add(station)
    db.flush()
    menu = MenuItem(
        outlet_id=other.id, station_id=station.id, name="Mon Khac", price=Decimal("50000")
    )
    db.add(menu)
    db.flush()
    order = _order_with_session(db, other.id, "X1", "BILLING")
    _add_item(db, order, menu.id, 2)
    started = now - timedelta(minutes=30)
    _ticket(db, station.id, order, menu.id, 2, "IN_PROGRESS", started_at=started)
    _pay(db, order, other.id, "50000")
    db.add(RestaurantTable(outlet_id=other.id, code="X2", seats=4, status="BILLING"))
    db.commit()
    db.close()

    after = {v: _dash(client, supervisor, v).json()[v] for v in ("waiter", "kitchen", "cashier")}
    assert after == before


# ---------------------------------------------------------------- bổ sung: ca biên


def _kitchen_numbers(client, headers=None):
    headers = headers or login(client, "kitchen_test")
    resp = _dash(client, headers, "kitchen")
    assert resp.status_code == 200, resp.text
    return resp.json()["kitchen"]


def test_kitchen_refire_counts_each_ticket_separately(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "RF")
    item = _add_item(db, order, seed["menu_item_id"], 2, status="PREPARING")
    old = dict(order_item_id=item.id, station_id=seed["station_id"])
    # Phiếu cũ DONE hôm qua + phiếu cũ DONE hôm nay + phiếu mới QUEUED của cùng một dòng món.
    y = day_start - timedelta(minutes=1)
    db.add(KitchenQueue(**old, status="DONE", started_at=y - timedelta(minutes=5), done_at=y))
    db.add(KitchenQueue(**old, status="DONE", started_at=now - timedelta(minutes=5), done_at=now))
    db.add(KitchenQueue(**old, status="QUEUED"))
    db.commit()
    db.close()

    k = _kitchen_numbers(client)
    assert k["queued"] == {"tickets": 1, "quantity": 2}
    assert k["done_today"] == {"tickets": 1, "quantity": 2}
    assert k["workload"] == {"tickets": 1, "quantity": 2}
    assert k["late_done_today"] == {"tickets": 0, "quantity": 0}


def test_kitchen_midnight_and_late_boundary(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    late = timedelta(minutes=KDS_SLA_DELAYED_MINUTES)
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "BD")
    args = (seed["station_id"], order, seed["menu_item_id"])
    # done_at đúng 00:00 VN: tính hôm nay; trước 1 giây: không.
    _ticket(db, *args, 1, "DONE", started_at=day_start - timedelta(minutes=1), done_at=day_start)
    _ticket(db, *args, 10, "DONE", started_at=day_start - timedelta(minutes=9),
            done_at=day_start - timedelta(seconds=1))
    # Đúng ngưỡng trễ: trễ (>=). Thiếu 1 giây: chưa trễ.
    _ticket(db, *args, 100, "DONE", started_at=now - late, done_at=now)
    _ticket(db, *args, 1000, "DONE", started_at=now - late + timedelta(seconds=1), done_at=now)
    # Đang nấu sát ngưỡng: số trễ phải bằng tab Món trễ (delayed_only) của KDS.
    _ticket(db, *args, 1, "IN_PROGRESS", started_at=now - late + timedelta(seconds=30))
    _ticket(db, *args, 1, "IN_PROGRESS", started_at=now - late - timedelta(seconds=30))
    db.commit()
    db.close()

    kitchen = login(client, "kitchen_test")
    k = _kitchen_numbers(client, kitchen)
    assert k["done_today"] == {"tickets": 3, "quantity": 1101}
    assert k["late_done_today"] == {"tickets": 1, "quantity": 100}
    delayed = client.get("/api/v1/kitchen/queue?delayed_only=true", headers=kitchen).json()
    assert k["late_in_progress"]["tickets"] == len(delayed) == 1


def test_cashier_closed_and_empty_orders_not_in_buckets(client, seed, db_session_factory):
    db = db_session_factory()
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    closed = _order_with_session(db, outlet, "CL", "CLOSED")  # đơn đã gộp, chưa trả
    _add_item(db, closed, menu)
    paid_closed = _order_with_session(db, outlet, "CP", "CLOSED")
    _add_item(db, paid_closed, menu)
    _pay(db, paid_closed, outlet, "70000")
    _order_with_session(db, outlet, "EM", "SENT")  # đơn mở, không món: T = 0
    _order_with_session(db, outlet, "EB", "BILLING")
    db.commit()
    db.close()

    cashier = login(client, "cashier_test")
    c = _dash(client, cashier).json()["cashier"]
    for bucket in ("unpaid", "partially_paid", "pending"):
        assert c[bucket]["orders"] == 0 and Decimal(c[bucket]["amount"]) == 0
    assert Decimal(c["outstanding_total"]) == 0
    # Tiền đã thu của đơn CLOSED vẫn là tiền thu hôm nay.
    assert Decimal(c["collected_today"]) == Decimal("70000")


def test_cashier_expired_pending_is_not_waiting(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "PX", "BILLING")
    _add_item(db, order, seed["menu_item_id"])
    _pay(db, order, seed["outlet_id"], "100000", "PENDING", method="VNPAY",
         expires_at=now - timedelta(seconds=5))
    db.commit()
    db.close()

    cashier = login(client, "cashier_test")
    c = _dash(client, cashier).json()["cashier"]
    assert c["pending"]["orders"] == 0 and Decimal(c["pending"]["amount"]) == 0
    assert c["unpaid"]["orders"] == 1
    assert Decimal(c["collected_today"]) == 0


def test_cashier_refund_dates_and_collected_midnight(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    yesterday = day_start - timedelta(seconds=1)
    db = db_session_factory()
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    # P1 thu hôm qua, hoàn hôm nay: trừ hôm nay, không tính vào đã thu hôm nay.
    o1 = _order_with_session(db, outlet, "R1", "PAID")
    _add_item(db, o1, menu)
    p1 = _pay(db, o1, outlet, "50000", created_at=yesterday, provider_paid_at=yesterday,
              refunded_amount=Decimal("20000"))
    db.add(PaymentRefund(payment_id=p1.id, order_id=o1.id, amount=Decimal("20000"), reason="x"))
    # P2 thu hôm nay, hoàn hôm qua (ngày khác): không trừ hôm nay.
    o2 = _order_with_session(db, outlet, "R2", "PAID")
    _add_item(db, o2, menu)
    p2 = _pay(db, o2, outlet, "80000", refunded_amount=Decimal("5000"))
    db.add(PaymentRefund(payment_id=p2.id, order_id=o2.id, amount=Decimal("5000"), reason="y",
                         created_at=yesterday))
    # P3 thu đúng 00:00 VN: tính hôm nay.
    o3 = _order_with_session(db, outlet, "R3", "PAID")
    _add_item(db, o3, menu)
    _pay(db, o3, outlet, "3000", created_at=day_start, provider_paid_at=day_start)
    db.commit()
    db.close()

    cashier = login(client, "cashier_test")
    c = _dash(client, cashier).json()["cashier"]
    assert Decimal(c["collected_today"]) == Decimal("83000")
    assert Decimal(c["refunded_today"]) == Decimal("20000")
    assert Decimal(c["net_collected_today"]) == Decimal("63000")


def test_money_block_only_for_cashier_view(client, seed):
    waiter = login(client, "waiter_test")
    kitchen = login(client, "kitchen_test")
    supervisor = login(client, "supervisor_test")
    for headers in (waiter, kitchen):
        resp = _dash(client, headers)
        assert resp.json()["cashier"] is None
        assert "collected_today" not in resp.text and "outstanding_total" not in resp.text
    # Supervisor không truyền view: lấy view đầu tiên được phép (waiter), không lộ khối tiền.
    body = _dash(client, supervisor).json()
    assert body["view"] == "waiter" and body["cashier"] is None and body["kitchen"] is None


# ---------------------------------------------------------------- bổ sung: chi tiết, biểu đồ


def _no_customer_keys(text):
    for key in ("phone", "customer", "member"):
        assert key not in text


def test_waiter_ready_and_billing_lists(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    db = db_session_factory()
    db.get(MenuItem, menu).image_url = "/img/mon.jpg"
    for code, minutes in (("W1", 10), ("W2", 3), ("W5", None)):
        order = _order_with_session(db, outlet, code)
        item = _add_item(db, order, menu, 2, status="READY")
        if minutes is not None:  # W5 không có phiếu bếp: ready_since null, xếp cuối
            db.add(
                KitchenQueue(
                    order_item_id=item.id,
                    station_id=seed["station_id"],
                    status="DONE",
                    done_at=now - timedelta(minutes=minutes),
                )
            )
    _add_item(db, _order_with_session(db, outlet, "W6"), menu, 1, status="PICKED_UP")  # không tính
    with_audit = _order_with_session(db, outlet, "W3", "BILLING")
    no_audit = _order_with_session(db, outlet, "W4", "BILLING")
    for order in (with_audit, no_audit):
        order.table_session.table.status = "BILLING"
    db.add(
        AuditLog(
            outlet_id=outlet,
            action="ORDER_BILLING_REQUESTED",
            entity_type="order",
            entity_id=str(with_audit.id),
            created_at=now - timedelta(minutes=7),
        )
    )
    db.commit()
    db.close()

    waiter = login(client, "waiter_test")
    resp = _dash(client, waiter)
    w = resp.json()["waiter"]
    assert w["ready_items"] == len(w["ready_list"]) == 3 and not w["ready_list_truncated"]
    assert [r["table_code"] for r in w["ready_list"]] == ["W1", "W2", "W5"]
    assert [r["waited_minutes"] for r in w["ready_list"]] == [10, 3, None]
    assert w["ready_list"][2]["ready_since"] is None
    first = w["ready_list"][0]
    assert first["image_url"] == "/img/mon.jpg" and first["quantity"] == 2
    assert first["menu_item_name"] and first["order_id"] and first["order_item_id"]

    assert w["billing_tables"] == len(w["billing_list"]) == 2
    assert [b["table_code"] for b in w["billing_list"]] == ["W3", "W4"]
    assert w["billing_list"][0]["waited_minutes"] == 7
    assert w["billing_list"][1]["waited_minutes"] == 0  # không audit: dùng updated_at (vừa tạo)
    assert w["billing_list"][0]["guest_count"] == 1
    for key in ('"total"', '"paid"', '"amount"', '"remaining"'):
        assert key not in resp.text
    _no_customer_keys(resp.text)


def test_waiter_ready_list_truncated(client, seed, db_session_factory):
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "WT")
    for _ in range(31):
        _add_item(db, order, seed["menu_item_id"], 1, status="READY")
    db.commit()
    db.close()
    w = _dash(client, login(client, "waiter_test")).json()["waiter"]
    assert w["ready_items"] == 31 and len(w["ready_list"]) == 30 and w["ready_list_truncated"]


def test_kitchen_detail_blocks(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    delayed = KDS_SLA_DELAYED_MINUTES
    outlet = seed["outlet_id"]
    db = db_session_factory()
    bar = KitchenStation(outlet_id=outlet, name="Bar Dash")
    idle = KitchenStation(outlet_id=outlet, name="Zzz Idle")
    db.add_all([bar, idle])
    db.flush()
    menu2 = MenuItem(
        outlet_id=outlet,
        station_id=bar.id,
        name="Mon Hai",
        price=Decimal("30000"),
        image_url="/img/2.jpg",
    )
    db.add(menu2)
    db.flush()
    k1 = _order_with_session(db, outlet, "K1")
    k2 = _order_with_session(db, outlet, "K2")
    seed_args, bar_args = (seed["station_id"], seed["menu_item_id"]), (bar.id, menu2.id)
    _ticket(db, seed_args[0], k1, seed_args[1], 3, "QUEUED")
    _ticket(db, seed_args[0], k2, seed_args[1], 2, "IN_PROGRESS",
            started_at=now - timedelta(minutes=1))
    _ticket(db, seed_args[0], k1, seed_args[1], 4, "IN_PROGRESS",
            started_at=now - timedelta(minutes=delayed + 1))
    _ticket(db, bar_args[0], k2, bar_args[1], 5, "QUEUED")
    _ticket(db, bar_args[0], k2, bar_args[1], 1, "IN_PROGRESS",
            started_at=now - timedelta(minutes=delayed + 6))
    # Xong 00:30 giờ VN và trễ; xong lúc này, không trễ.
    done_midnight = day_start + timedelta(minutes=30)
    _ticket(db, seed_args[0], k1, seed_args[1], 2, "DONE",
            started_at=done_midnight - timedelta(minutes=delayed + 1), done_at=done_midnight)
    _ticket(db, seed_args[0], k1, seed_args[1], 1, "DONE",
            started_at=now - timedelta(minutes=1), done_at=now)
    db.commit()
    ids = {"seed": seed["station_id"], "bar": bar.id, "idle": idle.id}
    db.close()

    kitchen = login(client, "kitchen_test")
    resp = _dash(client, kitchen)
    k = resp.json()["kitchen"]
    stations = [s for s in k["by_station"] if s["station_id"] in map(str, ids.values())]
    assert [s["station_id"] for s in stations] == [str(ids[n]) for n in ("seed", "bar", "idle")]
    assert sum(
        s["queued"]["tickets"] + s["in_progress"]["tickets"] for s in k["by_station"]
    ) == k["workload"]["tickets"] == 5
    assert stations[0]["late"] == {"tickets": 1, "quantity": 4}
    assert stations[1]["late"] == {"tickets": 1, "quantity": 1}
    assert stations[2]["queued"] == stations[2]["in_progress"] == {"tickets": 0, "quantity": 0}

    late = k["late_list"]
    assert len(late) == k["late_in_progress"]["tickets"] == 2
    assert [(r["late_minutes"], r["station_name"], r["table_code"]) for r in late] == [
        (6, "Bar Dash", "K2"),
        (1, stations[0]["station_name"], "K1"),
    ]
    assert late[0]["image_url"] == "/img/2.jpg"
    delayed_queue = client.get("/api/v1/kitchen/queue?delayed_only=true", headers=kitchen).json()
    delayed_ids = {e["id"] for e in delayed_queue}
    assert {r["queue_id"] for r in late} == delayed_ids

    dishes = k["top_queued_dishes"]
    assert [(d["tickets"], d["quantity"], d["table_codes"]) for d in dishes] == [
        (3, 9, ["K1", "K2"]),
        (2, 6, ["K2"]),
    ]
    assert dishes[1]["image_url"] == "/img/2.jpg"

    assert k["done_today"]["tickets"] == 2 and k["late_done_today"]["tickets"] == 1

    # "Cần bắt đầu ngay" = đúng các phiếu QUEUED mà KDS gợi ý bắt đầu tới giờ, cùng thứ tự KDS.
    generated = datetime.fromisoformat(resp.json()["generated_at"].replace("Z", "+00:00"))
    queued = client.get("/api/v1/kitchen/queue?status=QUEUED", headers=kitchen).json()
    due = [
        e["id"]
        for e in queued
        if e["suggested_start_at"]
        and datetime.fromisoformat(e["suggested_start_at"].replace("Z", "+00:00")).replace(
            tzinfo=timezone.utc
        )
        <= generated
    ]
    assert [t["queue_id"] for t in k["start_now_list"]] == due
    assert k["start_now"]["tickets"] == len(due) >= 1
    assert all(t["overdue_minutes"] >= 0 and t["station_name"] for t in k["start_now_list"])
    for key in ('"total"', '"paid"', '"amount"', '"remaining"'):
        assert key not in resp.text
    _no_customer_keys(resp.text)


def test_cashier_detail_blocks(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    db = db_session_factory()
    orders = _cashier_fixture(db, seed, now, day_start)
    db.add(
        AuditLog(
            outlet_id=seed["outlet_id"],
            action="ORDER_BILLING_REQUESTED",
            entity_type="order",
            entity_id=str(orders["A"].id),
            created_at=now - timedelta(minutes=20),
        )
    )
    ids = {code: order.id for code, order in orders.items()}
    db.commit()
    db.close()

    cashier = login(client, "cashier_test")
    total = Decimal(
        client.get(f"/api/v1/orders/{ids['A']}/payments", headers=cashier).json()["summary"][
            "total"
        ]
    )
    resp = _dash(client, cashier)
    c = resp.json()["cashier"]
    collected = Decimal(c["collected_today"])

    by_method = {m["method"]: m for m in c["collected_by_method"]}
    assert set(by_method) == {"CASH", "VNPAY"}  # PENDING/FAILED/CANCELLED không có trong method
    assert Decimal(by_method["CASH"]["amount"]) == Decimal("140000")
    assert by_method["CASH"]["count"] == 2
    assert Decimal(by_method["VNPAY"]["amount"]) == Decimal("20000")
    assert by_method["VNPAY"]["count"] == 1
    assert sum(Decimal(m["amount"]) for m in c["collected_by_method"]) == collected
    assert [m["method"] for m in c["collected_by_method"]] == ["CASH", "VNPAY"]
    assert collected == Decimal("160000")
    # Két: tiền mặt thu hôm nay (B 40000 + E 100000) − tiền mặt hoàn (E 30000).
    assert Decimal(c["cash_expected"]) == Decimal("110000")

    # Hàng chờ thanh toán: chỉ đơn BILLING còn phải thu, chờ lâu nhất trước (A có audit 20 phút).
    queue = c["billing_queue"]
    assert {o["table_code"] for o in queue} == {"CA", "CB", "CC", "CD"}
    assert queue[0]["table_code"] == "CA" and queue[0]["waited_minutes"] == 20
    by_table = {o["table_code"]: o for o in queue}
    assert Decimal(by_table["CB"]["paid"]) == Decimal("40000")
    assert Decimal(by_table["CB"]["remaining"]) == total - Decimal("40000")
    assert Decimal(by_table["CC"]["pending"]) == Decimal("100000")
    assert by_table["CD"]["order_id"] == str(ids["D"]) and by_table["CA"]["guest_count"] == 1
    assert c["serving"] == {"tables": 0, "estimated_total": "0"} or (
        c["serving"]["tables"] == 0 and Decimal(c["serving"]["estimated_total"]) == 0
    )

    # VNPay đang chờ: chỉ link còn hạn (C); link quá hạn của D không có.
    assert [(p["table_code"], Decimal(p["amount"])) for p in c["vnpay_pending"]] == [
        ("CC", Decimal("100000"))
    ]
    assert c["vnpay_pending"][0]["minutes_left"] in (9, 10)
    # Lỗi gần đây của đơn còn mở: FAILED + EXPIRED của D; CANCELLED của G (đơn đã đóng) không có.
    assert sorted((p["table_code"], p["status"]) for p in c["failed_recent"]) == [
        ("CD", "EXPIRED"),
        ("CD", "FAILED"),
    ]
    assert [(r["table_code"], r["method"], Decimal(r["amount"])) for r in c["refunds_today"]] == [
        ("CE", "CASH", Decimal("30000"))
    ]
    assert "reason" not in resp.text
    _no_customer_keys(resp.text)


def test_waiter_qr_pending_and_cleaning(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    db = db_session_factory()
    order = _order_with_session(db, outlet, "Q1")
    qr = _add_item(db, order, menu, 2, status="CREATED")
    qr.source = "QR"
    qr.created_at = now - timedelta(minutes=4)
    _add_item(db, order, menu, 1, status="CREATED")  # món POS chưa gửi bếp: không tính
    table = RestaurantTable(outlet_id=outlet, code="D1", seats=4, status="CLEANING")
    db.add(table)
    db.flush()
    db.add(
        TableSession(
            table_id=table.id, status="CLOSED", closed_at=now - timedelta(minutes=6)
        )
    )
    db.commit()
    db.close()

    w = _dash(client, login(client, "waiter_test")).json()["waiter"]
    assert w["qr_pending_items"] == 1
    item = w["qr_pending_list"][0]
    assert (item["table_code"], item["quantity"], item["waited_minutes"]) == ("Q1", 2, 4)
    assert w["cleaning_tables"] == 1
    assert (w["cleaning_list"][0]["table_code"], w["cleaning_list"][0]["waited_minutes"]) == (
        "D1",
        6,
    )


def test_tables_ordered_items_marks_seated_without_order(client, seed, db_session_factory):
    """Bàn đã mở chưa gọi món: ordered_items 0 (sơ đồ tô màu riêng); món đã hủy không tính."""
    waiter = login(client, "waiter_test")
    t2 = _add_table(db_session_factory, seed["outlet_id"], "S2")
    _open(client, waiter, t2)
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "S3")
    _add_item(db, order, seed["menu_item_id"], 1, status="CREATED")
    _add_item(db, order, seed["menu_item_id"], 1, status="VOIDED")
    voided_only = _order_with_session(db, seed["outlet_id"], "S4")
    _add_item(db, voided_only, seed["menu_item_id"], 1, status="VOIDED")
    db.commit()
    db.close()
    tables = client.get("/api/v1/tables", headers=waiter).json()
    by_code = {t["code"]: t for t in tables}
    assert by_code["S2"]["ordered_items"] == 0 and by_code["S2"]["current_session_id"]
    # Dashboard đếm "chưa gọi món" đúng như màn Bàn tô màu (OCCUPIED, ordered_items = 0).
    seated = [t for t in tables if t["status"] == "OCCUPIED" and t["ordered_items"] == 0]
    assert _waiter_numbers(client, waiter)["tables_seated"] == len(seated) >= 1
    assert by_code["S3"]["ordered_items"] == 1
    assert by_code["S4"]["ordered_items"] == 0
    assert by_code[next(c for c in by_code if by_code[c]["current_session_id"] is None)][
        "ordered_items"
    ] == 0


# ---------------------------------------------------------------- bổ sung: góc người dùng thật


def _cashier_block(client):
    resp = _dash(client, login(client, "cashier_test"), "cashier")
    assert resp.status_code == 200, resp.text
    return resp.json()["cashier"]


def test_cashier_billing_queue_cut_at_50_oldest_first(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    db = db_session_factory()
    oldest = None
    for i in range(51):
        order = _order_with_session(db, seed["outlet_id"], f"BQ{i:02d}", "BILLING")
        _add_item(db, order, seed["menu_item_id"])
        if i == 50:  # tạo cuối nhưng có audit cũ nhất: phải đứng đầu và không bị cắt
            oldest = order
    db.add(
        AuditLog(
            outlet_id=seed["outlet_id"],
            action="ORDER_BILLING_REQUESTED",
            entity_type="order",
            entity_id=str(oldest.id),
            created_at=now - timedelta(minutes=45),
        )
    )
    db.commit()
    db.close()

    c = _cashier_block(client)
    queue = c["billing_queue"]
    assert len(queue) == 50
    assert queue[0]["table_code"] == "BQ50" and queue[0]["waited_minutes"] == 45
    waits = [o["waited_minutes"] for o in queue]
    assert waits == sorted(waits, reverse=True)  # chờ lâu nhất trước
    # Số nhóm vẫn đếm đủ 51 đơn, chỉ danh sách bị cắt.
    assert c["unpaid"]["orders"] == 51


def test_cashier_vnpay_pending_only_live_links(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    db = db_session_factory()
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    specs = (
        ("V1", timedelta(minutes=20)),
        ("V2", timedelta(minutes=5, seconds=30)),
        ("V3", -timedelta(seconds=5)),  # hết hạn: không có
    )
    for code, delta in specs:
        order = _order_with_session(db, outlet, code, "BILLING")
        _add_item(db, order, menu)
        _pay(db, order, outlet, "50000", "PENDING", method="VNPAY", expires_at=now + delta)
    db.commit()
    db.close()

    pending = _cashier_block(client)["vnpay_pending"]
    assert [p["table_code"] for p in pending] == ["V2", "V1"]  # sắp hết hạn trước
    assert pending[0]["minutes_left"] == 5
    assert pending[1]["minutes_left"] in (19, 20)


def test_cashier_failed_recent_filters(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    db = db_session_factory()
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    cases = (  # (mã bàn, trạng thái đơn, trạng thái thanh toán, số phút trước)
        ("F1", "BILLING", "UNKNOWN", 30),  # có
        ("F2", "SENT", "FAILED", 5),  # có (đơn còn mở)
        ("F3", "PAID", "FAILED", 5),  # đơn đã trả: không
        ("F4", "CLOSED", "EXPIRED", 5),  # đơn đã đóng: không
        ("F5", "BILLING", "FAILED", 61),  # cũ hơn 60 phút: không
        ("F6", "BILLING", "SUCCEEDED", 5),  # không phải lỗi: không
    )
    for code, order_status, pay_status, minutes in cases:
        order = _order_with_session(db, outlet, code, order_status)
        _add_item(db, order, menu)
        _pay(db, order, outlet, "50000", pay_status, created_at=now - timedelta(minutes=minutes))
    db.commit()
    db.close()

    failed = _cashier_block(client)["failed_recent"]
    assert [(p["table_code"], p["status"]) for p in failed] == [
        ("F2", "FAILED"),
        ("F1", "UNKNOWN"),
    ]  # mới nhất trước


def test_cashier_cash_expected_only_subtracts_cash_refunds(client, seed, db_session_factory):
    db = db_session_factory()
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    for code, method, refund in (("H1", "CASH", "10000"), ("H2", "VNPAY", "20000")):
        order = _order_with_session(db, outlet, code, "PAID")
        _add_item(db, order, menu)
        pay = _pay(db, order, outlet, "100000", method=method, refunded_amount=Decimal(refund))
        db.add(
            PaymentRefund(
                payment_id=pay.id, order_id=order.id, amount=Decimal(refund), reason="bí mật"
            )
        )
    db.commit()
    db.close()

    c = _cashier_block(client)
    assert Decimal(c["collected_today"]) == Decimal("200000")
    assert Decimal(c["refunded_today"]) == Decimal("30000")
    assert Decimal(c["net_collected_today"]) == Decimal("170000")
    # Két chỉ có tiền mặt: 100000 thu - 10000 hoàn tiền mặt; hoàn VNPay không trừ.
    assert Decimal(c["cash_expected"]) == Decimal("90000")
    assert len(c["refunds_today"]) == 2
    for refund in c["refunds_today"]:
        assert "reason" not in refund
    assert "bí mật" not in str(c)


def test_cashier_serving_only_open_orders_with_total(client, seed, db_session_factory):
    db = db_session_factory()
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    for code, order_status, with_item in (
        ("S1", "NEW", True),
        ("S2", "SERVED", True),
        ("S3", "SENT", False),  # tổng 0: không tính
        ("S4", "BILLING", True),  # đã gọi tính tiền: nằm ở hàng chờ, không phải serving
        ("S5", "PAID", True),
    ):
        order = _order_with_session(db, outlet, code, order_status)
        if with_item:
            _add_item(db, order, menu)
    db.commit()
    db.close()

    c = _cashier_block(client)
    assert [o["table_code"] for o in c["billing_queue"]] == ["S4"]
    total = Decimal(c["billing_queue"][0]["total"])
    assert total > 0
    assert c["serving"]["tables"] == 2
    assert Decimal(c["serving"]["estimated_total"]) == 2 * total
    # Đơn đang phục vụ vẫn cộng vào tổng còn phải thu.
    assert Decimal(c["outstanding_total"]) == 3 * total


def test_kitchen_start_now_excludes_in_progress_and_future(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "SN")
    base = dict(station_id=seed["station_id"])
    # Cùng đơn, cùng trạm, 2 món chính: món 20' bắt đầu ngay, món 5' nên bắt đầu sau ~15 phút.
    for qty, prep in ((1, 20), (2, 5)):
        item = _add_item(db, order, seed["menu_item_id"], qty, status="PREPARING")
        db.add(KitchenQueue(order_item_id=item.id, status="QUEUED", prep_minutes=prep, **base))
    busy = _add_item(db, order, seed["menu_item_id"], 4, status="PREPARING")
    db.add(
        KitchenQueue(
            order_item_id=busy.id, status="IN_PROGRESS", started_at=now, prep_minutes=3, **base
        )
    )
    db.commit()
    db.close()

    kitchen = login(client, "kitchen_test")
    k = _kitchen_numbers(client, kitchen)
    queued = client.get("/api/v1/kitchen/queue?status=QUEUED", headers=kitchen).json()
    assert len(queued) == 2
    future = [e for e in queued if e["quantity"] == 2][0]
    assert datetime.fromisoformat(future["suggested_start_at"].replace("Z", "+00:00")).replace(
        tzinfo=timezone.utc
    ) > now + timedelta(minutes=10)  # điều kiện dựng dữ liệu: phiếu 5' thật sự ở tương lai
    assert k["queued"]["tickets"] == 2 and k["in_progress"]["tickets"] == 1
    assert k["start_now"] == {"tickets": 1, "quantity": 1}
    assert [(t["quantity"], t["table_code"]) for t in k["start_now_list"]] == [(1, "SN")]


def test_waiter_qr_pending_filters_and_cleaning_without_session(client, seed, db_session_factory):
    now = datetime.now(timezone.utc)
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    db = db_session_factory()
    open_order = _order_with_session(db, outlet, "QA")
    for status, source in (
        ("CREATED", "QR"),  # có
        ("SENT", "QR"),  # đã gửi bếp: không
        ("CREATED", "POS"),  # món POS: không
    ):
        item = _add_item(db, open_order, menu, 1, status=status)
        item.source = source
    closed_order = _order_with_session(db, outlet, "QB")
    closed_order.table_session.status = "CLOSED"
    item = _add_item(db, closed_order, menu, 1, status="CREATED")
    item.source = "QR"
    # Bàn chờ dọn chưa từng có phiên: since null, xếp sau bàn có mốc đóng.
    db.add(RestaurantTable(outlet_id=outlet, code="DN", seats=4, status="CLEANING"))
    table = RestaurantTable(outlet_id=outlet, code="DY", seats=4, status="CLEANING")
    db.add(table)
    db.flush()
    db.add(
        TableSession(table_id=table.id, status="CLOSED", closed_at=now - timedelta(minutes=9))
    )
    db.commit()
    db.close()

    w = _dash(client, login(client, "waiter_test")).json()["waiter"]
    assert w["qr_pending_items"] == len(w["qr_pending_list"]) == 1
    assert w["qr_pending_list"][0]["table_code"] == "QA"
    assert w["cleaning_tables"] == 2
    assert [(c["table_code"], c["waited_minutes"]) for c in w["cleaning_list"]] == [
        ("DY", 9),
        ("DN", None),
    ]
    assert w["cleaning_list"][1]["since"] is None


def test_tables_ordered_items_zero_for_merged_table(client, seed, db_session_factory):
    waiter = login(client, "waiter_test")
    t1 = seed["table_id"]
    t2 = _add_table(db_session_factory, seed["outlet_id"], "M2")
    _open(client, waiter, t1)
    _open(client, waiter, t2)
    merge = client.post(
        f"/api/v1/tables/{t1}/merge",
        json={"table_ids": [str(t2)]},
        headers={**waiter, **_key()},
    )
    assert merge.status_code == 200, merge.text
    by_code = {t["code"]: t for t in client.get("/api/v1/tables", headers=waiter).json()}
    assert by_code["M2"]["status"] == "MERGED"
    assert by_code["M2"]["ordered_items"] == 0


def test_cashier_view_forbidden_for_kitchen_and_waiter(client, seed):
    for user in ("waiter_test", "kitchen_test"):
        resp = _dash(client, login(client, user), "cashier")
        assert resp.status_code == 403
        assert "collected_today" not in resp.text and "billing_queue" not in resp.text


def test_failed_hidden_when_vnpay_link_waiting(client, seed, db_session_factory):
    """Lỗi VNPay không báo "cần thu lại" khi đơn đã có link mới đang chờ; billing_waiting là tổng
    của cả hàng chờ (không cộng ở frontend)."""
    now = datetime.now(timezone.utc)
    outlet, menu = seed["outlet_id"], seed["menu_item_id"]
    db = db_session_factory()
    retried = _order_with_session(db, outlet, "R1", "BILLING")
    _add_item(db, retried, menu)
    _pay(db, retried, outlet, "100000", "FAILED", method="VNPAY")
    soon = now + timedelta(minutes=10)
    _pay(db, retried, outlet, "100000", "PENDING", method="VNPAY", expires_at=soon)
    plain = _order_with_session(db, outlet, "R2", "BILLING")
    _add_item(db, plain, menu)
    _pay(db, plain, outlet, "100000", "FAILED", method="VNPAY")
    db.commit()
    db.close()

    c = _dash(client, login(client, "cashier_test")).json()["cashier"]
    assert [p["table_code"] for p in c["failed_recent"]] == ["R2"]
    assert [p["table_code"] for p in c["vnpay_pending"]] == ["R1"]
    queue = c["billing_queue"]
    assert c["billing_waiting"]["orders"] == len(queue) == 2
    assert Decimal(c["billing_waiting"]["amount"]) == sum(Decimal(o["remaining"]) for o in queue)


def test_batch_dishes_need_two_tickets(client, seed, db_session_factory):
    db = db_session_factory()
    order = _order_with_session(db, seed["outlet_id"], "G1")
    _ticket(db, seed["station_id"], order, seed["menu_item_id"], 5, "QUEUED")  # 1 phiếu, nhiều phần
    db.commit()
    db.close()
    k = _dash(client, login(client, "kitchen_test")).json()["kitchen"]
    assert k["top_queued_dishes"] == []
