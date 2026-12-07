"""Stub điểm nối ERP (rollout board t34): ERP kéo doanh thu đã thu theo ngày, không đẩy đi đâu.

GET /api/v1/erp/sales?date=YYYY-MM-DD  (mặc định hôm nay, ngày theo giờ Việt Nam)
Chỉ đơn PAID của outlet người gọi, số tiền lấy từ số đã chốt khi thanh toán (price_order).
Không có tên/SĐT khách. Định dạng trường ERP thật chưa có (chờ PO chọn hệ thống);
khi có thì ánh xạ từ đây, không đổi luồng thanh toán.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1.dashboard import vn_day_start
from app.core.deps import CurrentStaff, require_permission
from app.core.loyalty import price_order
from app.core.payments import COLLECTED_STATUSES
from app.core.permissions import Permission
from app.db.base import get_session
from app.db.models import MenuItem, Order, Payment, RestaurantTable, TableSession

router = APIRouter(prefix="/erp", tags=["erp"])

_VN = timezone(timedelta(hours=7))


class ErpLine(BaseModel):
    menu_item_id: str
    name: str
    quantity: int
    amount: Decimal


class ErpPayment(BaseModel):
    method: str
    amount: Decimal


class ErpSale(BaseModel):
    order_id: str
    table_code: str
    paid_at: datetime | None
    subtotal: Decimal
    discount: Decimal
    service_charge: Decimal
    tax_total: Decimal
    total: Decimal
    payments: list[ErpPayment]
    lines: list[ErpLine]


class ErpSalesOut(BaseModel):
    date: date
    orders: int
    total: Decimal
    sales: list[ErpSale]


@router.get("/sales", response_model=ErpSalesOut)
def erp_sales(
    day: date | None = Query(default=None, alias="date"),
    current: CurrentStaff = Depends(require_permission(Permission.AUDIT_READ)),
    session: Session = Depends(get_session),
) -> ErpSalesOut:
    if day is None:
        day = datetime.now(_VN).date()
    start = vn_day_start(datetime(day.year, day.month, day.day, 12, tzinfo=_VN))
    end = start + timedelta(days=1)
    rows = session.execute(
        select(Order, RestaurantTable.code)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(
            RestaurantTable.outlet_id == current.outlet_id,
            Order.status == "PAID",
            Order.paid_at >= start,
            Order.paid_at < end,
        )
        .order_by(Order.paid_at)
    ).all()
    ids = [order.id for order, _ in rows]
    payments: dict = defaultdict(list)
    names: dict = {}
    if ids:
        for p in session.scalars(
            select(Payment).where(Payment.order_id.in_(ids), Payment.status.in_(COLLECTED_STATUSES))
        ):
            payments[p.order_id].append(p)
        menu_ids = {item.menu_item_id for order, _ in rows for item in order.items}
        names = dict(
            session.execute(
                select(MenuItem.id, MenuItem.name).where(MenuItem.id.in_(menu_ids))
            ).all()
        )

    sales: list[ErpSale] = []
    for order, table_code in rows:
        pricing = price_order(session, order)
        lines: dict = {}
        for item in order.items:
            if item.status == "VOIDED":
                continue
            line = lines.setdefault(item.menu_item_id, [0, Decimal("0")])
            line[0] += item.quantity
            line[1] += Decimal(item.unit_price) * item.quantity
        by_method: dict = defaultdict(Decimal)
        for p in payments[order.id]:
            by_method[p.method] += Decimal(p.amount) - Decimal(p.refunded_amount)
        sales.append(
            ErpSale(
                order_id=str(order.id),
                table_code=table_code,
                paid_at=order.paid_at,
                subtotal=pricing.subtotal,
                discount=pricing.discount,
                service_charge=pricing.service_charge,
                tax_total=pricing.tax_total,
                total=pricing.total,
                payments=[ErpPayment(method=m, amount=a) for m, a in sorted(by_method.items())],
                lines=[
                    ErpLine(menu_item_id=str(mid), name=names.get(mid, ""), quantity=q, amount=a)
                    for mid, (q, a) in lines.items()
                ],
            )
        )
    return ErpSalesOut(
        date=day, orders=len(sales), total=sum((s.total for s in sales), Decimal("0")), sales=sales
    )
