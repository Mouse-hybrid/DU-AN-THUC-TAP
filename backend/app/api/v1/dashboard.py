"""Dashboard theo vai trò (DASH-01..04): một endpoint đọc, mỗi lần trả đúng một khối số.

GET /api/v1/dashboard?view=waiter|kitchen|cashier
  - waiter (SERVE_FOOD): bàn đang phục vụ, dòng món READY chờ mang ra, bàn yêu cầu thanh toán;
  - kitchen (VIEW_KDS): phiếu bếp đang chờ/đang nấu/trễ/xong hôm nay, kèm số phần;
  - cashier (PROCESS_PAYMENT): tiền chưa trả/trả một phần/đang chờ của đơn đang mở, đã thu và
    hoàn tiền hôm nay. Khối tiền chỉ trả cho quyền thanh toán, không có tên/SĐT khách.
Quyền đi theo Permission (không liệt kê role). Bỏ `view` thì lấy view đầu tiên được phép.
"Hôm nay" tính từ 00:00 giờ Việt Nam.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1.kitchen import _DELAYED_SLA_STATUSES, compute_sla, kitchen_queue
from app.core.config import KDS_SLA_DELAYED_MINUTES
from app.core.deps import CurrentStaff, get_current_staff
from app.core.loyalty import price_order
from app.core.payments import (
    COLLECTED_STATUSES,
    payment_totals,
    reserved_amount,
)
from app.core.permissions import Permission
from app.core.rbac import role_has
from app.db.base import get_session
from app.db.models import (
    AuditLog,
    KitchenQueue,
    KitchenStation,
    MenuItem,
    Order,
    OrderItem,
    Payment,
    PaymentRefund,
    RestaurantTable,
    TableSession,
)
from app.schemas.dashboard import (
    BillingOrderOut,
    BillingTableOut,
    CashierDashboardOut,
    CleaningTableOut,
    DashboardOut,
    DashboardView,
    FailedPaymentOut,
    KitchenDashboardOut,
    LateTicketOut,
    MethodTotalOut,
    MoneyBucket,
    QrPendingItemOut,
    QueuedDishOut,
    ReadyItemOut,
    RefundTodayOut,
    ServingSummaryOut,
    StartNowTicketOut,
    StationLoadOut,
    TicketCount,
    VnpayPendingOut,
    WaiterDashboardOut,
)

router = APIRouter(prefix="/dashboard", tags=["dashboard"])

# Giờ Việt Nam cố định UTC+7 (không có giờ mùa hè) nên không cần zoneinfo/tzdata.
VN_TZ = timezone(timedelta(hours=7))
VIEW_PERMISSION: dict[str, Permission] = {
    "waiter": Permission.SERVE_FOOD,
    "kitchen": Permission.VIEW_KDS,
    "cashier": Permission.PROCESS_PAYMENT,
}
_OPEN_ORDER_STATUSES = ("NEW", "SENT", "SERVED", "BILLING")
_ZERO = Decimal("0")
READY_LIST_LIMIT = 30
LATE_LIST_LIMIT = 20
TOP_DISHES_LIMIT = 6
OPEN_ORDERS_LIMIT = 50
# Thanh toán lỗi trong khoảng này mà đơn còn mở -> thu ngân cần thu lại.
FAILED_WINDOW = timedelta(minutes=60)
FAILED_STATUSES = ("FAILED", "EXPIRED", "UNKNOWN")


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:  # SQLite trả datetime naive (UTC)
        return value.replace(tzinfo=timezone.utc)
    return value


def vn_day_start(now: datetime) -> datetime:
    """00:00 giờ VN của ngày chứa `now` (aware), trả dạng UTC aware."""
    local = now.astimezone(VN_TZ)
    return local.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(timezone.utc)


def _minutes(since: datetime | None, now: datetime) -> int | None:
    return None if since is None else max(int((now - since).total_seconds() // 60), 0)


def _billing_since(session: Session, orders: list[Order]) -> dict:
    """Lúc đơn vào BILLING: lần audit ORDER_BILLING_REQUESTED mới nhất của đơn (cả đường POS lẫn
    QR đều ghi); đơn không có audit (dữ liệu cũ) thì lấy `updated_at`."""
    stamps = dict(
        session.execute(
            select(AuditLog.entity_id, func.max(AuditLog.created_at))
            .where(
                # entity_type đứng đầu index ix_audit_log_entity: thiếu nó là quét cả audit_log.
                AuditLog.entity_type == "order",
                AuditLog.entity_id.in_([str(o.id) for o in orders]),
                AuditLog.action == "ORDER_BILLING_REQUESTED",
            )
            .group_by(AuditLog.entity_id)
        ).all()
    )
    return {o.id: _aware(stamps.get(str(o.id)) or o.updated_at) for o in orders}


def _waiter(session: Session, outlet_id, now: datetime) -> WaiterDashboardOut:
    open_session = select(TableSession.table_id).where(TableSession.status == "OPEN")
    tables = (
        select(func.count())
        .select_from(RestaurantTable)
        .where(RestaurantTable.outlet_id == outlet_id, RestaurantTable.is_active.is_(True))
    )
    ready_rows = session.execute(
        select(OrderItem, MenuItem, Order, RestaurantTable)
        .join(MenuItem, OrderItem.menu_item_id == MenuItem.id)
        .join(Order, OrderItem.order_id == Order.id)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(
            RestaurantTable.outlet_id == outlet_id,
            RestaurantTable.is_active.is_(True),
            TableSession.status == "OPEN",
            OrderItem.status == "READY",
        )
    ).all()
    # Phiếu bếp mới nhất của dòng món (refire có nhiều phiếu): done_at là lúc món sẵn sàng.
    latest: dict = {}
    for item_id, queued_at, done_at in session.execute(
        select(KitchenQueue.order_item_id, KitchenQueue.queued_at, KitchenQueue.done_at)
        .where(KitchenQueue.order_item_id.in_([r[0].id for r in ready_rows]))
        .order_by(KitchenQueue.queued_at)
    ):
        latest[item_id] = _aware(done_at)  # sắp tăng dần nên phiếu cuối ghi đè
    ready = sorted(
        (
            ReadyItemOut(
                table_id=table.id,
                table_code=table.code,
                order_id=order.id,
                order_item_id=item.id,
                menu_item_name=menu.name,
                image_url=menu.image_url,
                quantity=item.quantity,
                ready_since=latest.get(item.id),
                waited_minutes=_minutes(latest.get(item.id), now),
            )
            for item, menu, order, table in ready_rows
        ),
        key=lambda r: (r.ready_since is None, r.ready_since or now),
    )

    billing_tables = session.scalars(
        select(RestaurantTable).where(
            RestaurantTable.outlet_id == outlet_id,
            RestaurantTable.is_active.is_(True),
            RestaurantTable.status == "BILLING",
        )
    ).all()
    sessions = session.execute(
        select(TableSession.table_id, TableSession.guest_count, Order)
        .select_from(TableSession)
        .outerjoin(
            Order, (Order.table_session_id == TableSession.id) & (Order.status == "BILLING")
        )
        .where(
            TableSession.status == "OPEN",
            TableSession.table_id.in_([t.id for t in billing_tables]),
        )
    ).all()
    since = _billing_since(session, [o for _, _, o in sessions if o is not None])
    guests = {table_id: guest_count for table_id, guest_count, _ in sessions}
    started: dict = {}
    for table_id, _, order in sessions:
        if order is not None and since[order.id] is not None:
            started[table_id] = min(since[order.id], started.get(table_id, since[order.id]))
    billing = sorted(
        (
            BillingTableOut(
                table_id=t.id,
                table_code=t.code,
                guest_count=guests.get(t.id),
                billing_since=started.get(t.id),
                waited_minutes=_minutes(started.get(t.id), now),
            )
            for t in billing_tables
        ),
        key=lambda b: (b.billing_since is None, b.billing_since or now),
    )
    # Món khách gọi qua QR chờ phục vụ xác nhận (gửi bếp hoặc xóa), như QrPendingBanner.
    qr_rows = session.execute(
        select(OrderItem, MenuItem, RestaurantTable)
        .join(MenuItem, OrderItem.menu_item_id == MenuItem.id)
        .join(Order, OrderItem.order_id == Order.id)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(
            RestaurantTable.outlet_id == outlet_id,
            RestaurantTable.is_active.is_(True),
            TableSession.status == "OPEN",
            OrderItem.source == "QR",
            OrderItem.status == "CREATED",
        )
        .order_by(OrderItem.created_at)
    ).all()
    qr_pending = [
        QrPendingItemOut(
            table_id=table.id,
            table_code=table.code,
            order_item_id=item.id,
            menu_item_name=menu.name,
            image_url=menu.image_url,
            quantity=item.quantity,
            ordered_at=_aware(item.created_at),
            waited_minutes=_minutes(_aware(item.created_at), now),
        )
        for item, menu, table in qr_rows
    ]

    cleaning_tables = session.scalars(
        select(RestaurantTable).where(
            RestaurantTable.outlet_id == outlet_id,
            RestaurantTable.is_active.is_(True),
            RestaurantTable.status == "CLEANING",
        )
    ).all()
    closed = dict(
        session.execute(
            select(TableSession.table_id, func.max(TableSession.closed_at))
            .where(TableSession.table_id.in_([t.id for t in cleaning_tables]))
            .group_by(TableSession.table_id)
        ).all()
    )
    cleaning = sorted(
        (
            CleaningTableOut(
                table_id=t.id,
                table_code=t.code,
                since=_aware(closed.get(t.id)),
                waited_minutes=_minutes(_aware(closed.get(t.id)), now),
            )
            for t in cleaning_tables
        ),
        key=lambda c: (c.since is None, c.since or now),
    )
    ordered = (
        select(TableSession.table_id)
        .join(Order, Order.table_session_id == TableSession.id)
        .join(OrderItem, OrderItem.order_id == Order.id)
        .where(TableSession.status == "OPEN", OrderItem.status != "VOIDED")
    )
    seated = tables.where(
        RestaurantTable.status == "OCCUPIED",
        RestaurantTable.id.in_(open_session),
        RestaurantTable.id.not_in(ordered),
    )
    return WaiterDashboardOut(
        tables_serving=session.scalar(tables.where(RestaurantTable.id.in_(open_session))) or 0,
        tables_seated=session.scalar(seated) or 0,
        ready_items=len(ready),
        billing_tables=len(billing),
        qr_pending_items=len(qr_pending),
        cleaning_tables=len(cleaning),
        ready_list=ready[:READY_LIST_LIMIT],
        ready_list_truncated=len(ready) > READY_LIST_LIMIT,
        billing_list=billing,
        qr_pending_list=qr_pending[:READY_LIST_LIMIT],
        cleaning_list=cleaning,
    )


def _start_now(
    session: Session, current: CurrentStaff, stations: dict, now: datetime
) -> list[StartNowTicketOut]:
    """Phiếu chờ đã tới giờ nên bắt đầu: lấy đúng hàng đợi KDS (cùng gợi ý nấu, cùng thứ tự)."""
    entries = kitchen_queue(
        station_id=None,
        queue_status="QUEUED",
        delayed_only=False,
        item_status=None,
        current=current,
        session=session,
    )
    due = []
    for entry in entries:
        start = _aware(entry.suggested_start_at)
        if start is None or start > now:
            continue
        due.append(
            StartNowTicketOut(
                queue_id=entry.id,
                table_code=entry.table_code,
                menu_item_name=entry.menu_item_name,
                image_url=entry.image_url,
                quantity=entry.quantity,
                station_name=stations[entry.station_id].name
                if entry.station_id in stations
                else "",
                priority=entry.priority,
                overdue_minutes=_minutes(start, now) or 0,
            )
        )
    return due


def _kitchen(
    session: Session, current: CurrentStaff, day_start: datetime, now: datetime
) -> KitchenDashboardOut:
    outlet_id = current.outlet_id
    late_after = timedelta(minutes=KDS_SLA_DELAYED_MINUTES)
    # Cùng join với kitchen_queue (api/v1/kitchen.py) để số khớp từng phiếu trên KDS.
    rows = session.execute(
        select(
            KitchenQueue.id,
            KitchenQueue.status,
            KitchenQueue.station_id,
            KitchenQueue.started_at,
            KitchenQueue.done_at,
            OrderItem.quantity,
            MenuItem.id,
            MenuItem.name,
            MenuItem.image_url,
            RestaurantTable.code,
        )
        .select_from(KitchenQueue)
        .join(OrderItem, KitchenQueue.order_item_id == OrderItem.id)
        .join(MenuItem, OrderItem.menu_item_id == MenuItem.id)
        .join(Order, OrderItem.order_id == Order.id)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(
            RestaurantTable.outlet_id == outlet_id,
            # Chỉ phiếu còn việc và phiếu xong hôm nay; không nạp lại cả lịch sử mỗi lần tải.
            KitchenQueue.status.in_(("QUEUED", "IN_PROGRESS"))
            | (KitchenQueue.done_at >= day_start),
        )
    ).all()
    stations = {
        s.id: s
        for s in session.scalars(
            select(KitchenStation).where(KitchenStation.outlet_id == outlet_id)
        )
    }
    buckets = {
        k: [0, 0]
        for k in ("queued", "in_progress", "late_in_progress", "done_today", "late_done_today")
    }
    load = {  # chỉ trạm đang hoạt động; trạm không có phiếu vẫn ở lại với số 0
        s.id: {k: [0, 0] for k in ("queued", "in_progress", "late")}
        for s in stations.values()
        if s.is_active
    }
    dishes: dict = {}
    late_rows = []

    def add(key: str, quantity: int, station_id=None, station_key: str | None = None) -> None:
        buckets[key][0] += 1
        buckets[key][1] += quantity
        if station_key and station_id in load:
            load[station_id][station_key][0] += 1
            load[station_id][station_key][1] += quantity

    for row in rows:
        queue_id, queue_status, station_id, started_at, done_at, quantity = row[:6]
        menu_id, menu_name, image_url, table_code = row[6:]
        started_at, done_at = _aware(started_at), _aware(done_at)
        if queue_status in ("QUEUED", "IN_PROGRESS"):
            dish = dishes.setdefault(
                menu_id,
                {"name": menu_name, "image": image_url, "tickets": 0, "qty": 0, "tables": set()},
            )
            dish["tickets"] += 1
            dish["qty"] += quantity
            dish["tables"].add(table_code)
        if queue_status == "QUEUED":
            add("queued", quantity, station_id, "queued")
        elif queue_status == "IN_PROGRESS":
            add("in_progress", quantity, station_id, "in_progress")
            if compute_sla(queue_status, started_at, now)[1] in _DELAYED_SLA_STATUSES:
                add("late_in_progress", quantity, station_id, "late")
                cooked = int((now - started_at).total_seconds() // 60)
                late_rows.append(
                    LateTicketOut(
                        queue_id=queue_id,
                        table_code=table_code,
                        menu_item_name=menu_name,
                        image_url=image_url,
                        quantity=quantity,
                        station_name=stations[station_id].name if station_id in stations else "",
                        started_at=started_at,
                        late_minutes=max(cooked - KDS_SLA_DELAYED_MINUTES, 0),
                    )
                )
        elif queue_status == "DONE" and done_at is not None and done_at >= day_start:
            add("done_today", quantity)
            # `>=` cho khớp compute_sla; /ops/metrics dùng `>`, lệch đúng tại mốc biên.
            if started_at is not None and done_at - started_at >= late_after:
                add("late_done_today", quantity)
    count = {k: TicketCount(tickets=v[0], quantity=v[1]) for k, v in buckets.items()}
    by_station = sorted(
        (
            StationLoadOut(
                station_id=sid,
                station_name=stations[sid].name,
                **{k: TicketCount(tickets=v[0], quantity=v[1]) for k, v in counts.items()},
            )
            for sid, counts in load.items()
        ),
        key=lambda s: (-(s.queued.tickets + s.in_progress.tickets), s.station_name),
    )
    late_rows.sort(key=lambda r: r.started_at)  # bắt đầu sớm nhất = trễ nhất
    # "Nên nấu gom": chỉ món có từ 2 phiếu trở lên, lọc TRƯỚC khi cắt top để không mất món.
    top_dishes = sorted(
        ((k, d) for k, d in dishes.items() if d["tickets"] >= 2),
        key=lambda kv: (-kv[1]["qty"], kv[1]["name"]),
    )
    start_now = _start_now(session, current, stations, now)
    return KitchenDashboardOut(
        **count,
        workload=TicketCount(
            tickets=buckets["queued"][0] + buckets["in_progress"][0],
            quantity=buckets["queued"][1] + buckets["in_progress"][1],
        ),
        start_now=TicketCount(
            tickets=len(start_now), quantity=sum(t.quantity for t in start_now)
        ),
        late_after_minutes=KDS_SLA_DELAYED_MINUTES,
        by_station=by_station,
        start_now_list=start_now[:LATE_LIST_LIMIT],
        late_list=late_rows[:LATE_LIST_LIMIT],
        top_queued_dishes=[
            QueuedDishOut(
                menu_item_id=menu_id,
                menu_item_name=d["name"],
                image_url=d["image"],
                tickets=d["tickets"],
                quantity=d["qty"],
                table_codes=sorted(d["tables"]),
            )
            for menu_id, d in top_dishes[:TOP_DISHES_LIMIT]
        ],
    )


def _cashier(
    session: Session, outlet_id, day_start: datetime, now: datetime
) -> CashierDashboardOut:
    orders = session.execute(
        select(Order, RestaurantTable, TableSession.guest_count)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(RestaurantTable.outlet_id == outlet_id, Order.status.in_(_OPEN_ORDER_STATUSES))
    ).all()
    billing_since = _billing_since(session, [o for o, _, _ in orders if o.status == "BILLING"])
    groups = {k: [0, _ZERO] for k in ("pending", "partially_paid", "unpaid")}
    outstanding = _ZERO
    queue: list[BillingOrderOut] = []
    serving_tables: set = set()
    serving_total = _ZERO
    owing: set = set()  # đơn còn phải thu và không có link VNPay nào đang chờ
    # Thanh toán của mọi đơn đang mở: 1 truy vấn thay vì 1 truy vấn mỗi đơn.
    payments_by_order: dict = defaultdict(list)
    if orders:
        for payment in session.scalars(
            select(Payment)
            .where(Payment.order_id.in_([o.id for o, _, _ in orders]))
            .order_by(Payment.created_at)
        ):
            payments_by_order[payment.order_id].append(payment)
    for order, table, guests in orders:
        # shortcut: tính giá từng đơn (N truy vấn), đủ cho số đơn đang mở của 1 quán;
        # gom truy vấn khi đơn mở > vài trăm.
        total = price_order(session, order).total
        payments = payments_by_order[order.id]
        paid = payment_totals(payments).paid
        waiting = reserved_amount(payments, now)
        remaining = max(total - paid, _ZERO)
        if total <= 0 or remaining <= 0:
            continue
        outstanding += remaining
        if waiting <= 0:
            owing.add(order.id)
        if waiting > 0:
            key, amount = "pending", waiting
        elif paid > 0:
            key, amount = "partially_paid", remaining
        else:
            key, amount = "unpaid", remaining
        groups[key][0] += 1
        groups[key][1] += amount
        if order.status == "BILLING":
            since = billing_since.get(order.id)
            queue.append(
                BillingOrderOut(
                    order_id=order.id,
                    table_id=table.id,
                    table_code=table.code,
                    guest_count=guests,
                    total=total,
                    paid=paid,
                    pending=waiting,
                    remaining=remaining,
                    billing_since=since,
                    waited_minutes=_minutes(since, now),
                )
            )
        else:
            serving_tables.add(table.id)
            serving_total += remaining
    queue.sort(key=lambda o: (o.billing_since is None, o.billing_since or now))

    payment_rows = session.execute(
        select(Payment, RestaurantTable, Order.status)
        .join(Order, Payment.order_id == Order.id)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(
            # Dùng index (outlet_id, created_at). Link VNPay chỉ sống vài phút nên lần thanh toán
            # tạo trước 00:00 hôm qua không thể thu hôm nay, còn chờ, hay lỗi trong 60 phút qua.
            Payment.outlet_id == outlet_id,
            Payment.created_at >= day_start - timedelta(days=1),
        )
    ).all()
    collected = cash_in = _ZERO
    by_method: dict[str, list] = {}
    vnpay: list[VnpayPendingOut] = []
    failed: list[FailedPaymentOut] = []
    for payment, table, order_status in payment_rows:
        amount = Decimal(payment.amount)
        paid_at = _aware(payment.provider_paid_at or payment.created_at)
        if payment.status in COLLECTED_STATUSES and paid_at >= day_start:
            collected += amount
            entry = by_method.setdefault(payment.method, [_ZERO, 0])
            entry[0] += amount
            entry[1] += 1
            if payment.method == "CASH":
                cash_in += amount
        expires = _aware(payment.expires_at)
        if payment.status == "PENDING" and (expires is None or expires > now):
            left = None if expires is None else int((expires - now).total_seconds() // 60)
            vnpay.append(
                VnpayPendingOut(
                    payment_id=payment.id,
                    table_id=table.id,
                    table_code=table.code,
                    amount=amount,
                    expires_at=expires,
                    minutes_left=left,
                )
            )
        created = _aware(payment.created_at)
        if (
            payment.status in FAILED_STATUSES
            and created is not None
            and created >= now - FAILED_WINDOW
            # Chỉ báo "cần thu lại" khi đơn còn nợ và chưa có link VNPay mới đang chờ khách
            # quét; tránh vừa "cần thu lại" vừa "đang chờ" cho cùng một đơn (dễ thu hai lần).
            and order_status in _OPEN_ORDER_STATUSES
            and payment.order_id in owing
        ):
            failed.append(
                FailedPaymentOut(
                    payment_id=payment.id,
                    table_id=table.id,
                    table_code=table.code,
                    method=payment.method,
                    status=payment.status,
                    amount=amount,
                    at=created,
                )
            )
    vnpay.sort(key=lambda p: (p.expires_at is None, p.expires_at or now))
    failed.sort(key=lambda p: p.at or now, reverse=True)

    refunds = session.execute(
        select(PaymentRefund, Payment.method, RestaurantTable.code)
        .join(Payment, PaymentRefund.payment_id == Payment.id)
        .join(Order, PaymentRefund.order_id == Order.id)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(Payment.outlet_id == outlet_id, PaymentRefund.created_at >= day_start)
        .order_by(PaymentRefund.created_at.desc())
    ).all()
    refunded = sum((Decimal(r.amount) for r, _, _ in refunds), _ZERO)
    cash_out = sum((Decimal(r.amount) for r, method, _ in refunds if method == "CASH"), _ZERO)
    return CashierDashboardOut(
        **{k: MoneyBucket(orders=v[0], amount=v[1]) for k, v in groups.items()},
        outstanding_total=outstanding,
        collected_today=collected,
        refunded_today=refunded,
        net_collected_today=collected - refunded,
        cash_expected=cash_in - cash_out,
        serving=ServingSummaryOut(tables=len(serving_tables), estimated_total=serving_total),
        billing_waiting=MoneyBucket(
            orders=len(queue), amount=sum((o.remaining for o in queue), _ZERO)
        ),
        billing_queue=queue[:OPEN_ORDERS_LIMIT],
        vnpay_pending=vnpay,
        failed_recent=failed,
        refunds_today=[
            RefundTodayOut(
                refund_id=r.id, table_code=code, method=method, amount=r.amount,
                at=_aware(r.created_at),
            )
            for r, method, code in refunds
        ],
        collected_by_method=[
            MethodTotalOut(method=m, amount=v[0], count=v[1])
            for m, v in sorted(by_method.items(), key=lambda kv: kv[1][0], reverse=True)
        ],
    )


@router.get("", response_model=DashboardOut)
def dashboard(
    view: DashboardView | None = Query(
        default=None,
        description="waiter | kitchen | cashier. Bỏ trống: view đầu tiên role được phép xem",
    ),
    current: CurrentStaff = Depends(get_current_staff),
    session: Session = Depends(get_session),
) -> DashboardOut:
    allowed = [
        v
        for v in VIEW_PERMISSION
        if role_has(session, current.outlet_id, current.role, VIEW_PERMISSION[v])
    ]
    if not allowed or (view is not None and view not in allowed):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail=f"Role '{current.role}' không có quyền thực hiện thao tác này",
        )
    view = view or allowed[0]
    now = datetime.now(timezone.utc)
    day_start = vn_day_start(now)
    out = DashboardOut(view=view, generated_at=now, day_start=day_start)
    if view == "waiter":
        out.waiter = _waiter(session, current.outlet_id, now)
    elif view == "kitchen":
        out.kitchen = _kitchen(session, current, day_start, now)
    else:
        out.cashier = _cashier(session, current.outlet_id, day_start, now)
    return out
