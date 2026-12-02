"""QR Ordering (Key Focus BRD): khách quét mã tại bàn và tự gọi món, không đăng nhập.

Nhân viên (quyền QR_SESSION_MANAGE):
POST   /api/v1/tables/{id}/qr-session — cấp mã cho phiên đang mở; cấp lại thì mã cũ hết dùng.
GET    /api/v1/tables/{id}/qr-session — xem lại mã còn hạn.
DELETE /api/v1/tables/{id}/qr-session — thu hồi.

Khách (token trong URL là quyền truy cập duy nhất):
GET  /api/v1/public/qr/{token}         — bàn, khu, hạn dùng (màn 40).
GET  /api/v1/public/qr/{token}/menu    — thực đơn (màn 41, 42).
GET  /api/v1/public/qr/{token}/order   — các món của phiên bàn (màn 48, 53); gọi định kỳ
                                         vì khách không có JWT để mở WebSocket.
POST /api/v1/public/qr/{token}/orders  — gửi món (màn 44, 47), cần Idempotency-Key.
POST /api/v1/public/qr/{token}/request-bill — khách yêu cầu thanh toán (BRD: Customer được
                                         "Request Bill"), cần Idempotency-Key.
POST /api/v1/public/qr/{token}/member  — khách nhập số điện thoại để tích điểm (Rewards đợt 3).

Token sai hoặc đã thu hồi trả 401; hết hạn hoặc phiên đã đóng trả 410 (màn 54).

Chế độ gửi món theo cửa hàng (`outlet.qr_send_mode`, Supervisor đổi ở PATCH /outlet/settings):
- DIRECT (mặc định, theo luồng QR của HLR): món khách gửi vào bếp ngay, như nhân viên bấm
  "Gửi bếp". Nhân viên vẫn hủy món được bằng API hủy món đã gửi bếp.
- CONFIRM (phiếu quyết định B6 cũ): món nằm ở CREATED, phục vụ xem lại rồi bấm gửi bếp
  (POST /orders/{id}/send-to-kitchen); món không hợp lệ thì bỏ bằng DELETE .../items/{item_id}.
Khách không có API sửa/xóa sau khi gửi. Dùng chung 1 đơn với POS để bàn chỉ có 1 hóa đơn.
"""

from __future__ import annotations

import secrets
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Path, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.v1.orders import enqueue_for_kitchen
from app.core.audit import write_audit_log
from app.core.config import QR_MAX_PENDING_ITEMS, QR_MEMBER_MAX_ATTEMPTS, QR_SESSION_TTL_MINUTES
from app.core.deps import (
    CurrentStaff,
    get_idempotent_response,
    hash_request_body,
    require_idempotency_key,
    require_permission,
)
from app.core.loyalty import price_order
from app.core.modifiers import resolve_modifiers
from app.core.payments import has_collected_payment
from app.core.permissions import Permission
from app.core.pii import mask_phone
from app.core.pricing import lock_pricing_rates, rates_audit_payload
from app.core.realtime import manager
from app.db.base import get_session
from app.db.models import (
    Customer,
    IdempotencyKey,
    MenuCategory,
    MenuItem,
    Order,
    OrderItem,
    RestaurantTable,
    TableSession,
)
from app.schemas.menu import ModifierGroupOut
from app.schemas.orders import OrderItemModifierOut
from app.schemas.qr import (
    QrCategoryOut,
    QrInfoOut,
    QrMemberOut,
    QrMemberRequest,
    QrMenuItemOut,
    QrMenuOut,
    QrOrderItemOut,
    QrOrderOut,
    QrSessionOut,
    QrSubmitRequest,
)

router = APIRouter(prefix="/tables", tags=["qr"])
public_router = APIRouter(prefix="/public/qr", tags=["qr-public"])

_OPEN_ORDER_STATUSES = ("NEW", "SENT", "SERVED")


def _as_utc(value: datetime) -> datetime:
    # SQLite (test) trả datetime không có múi giờ.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def _session_out(table_session: TableSession) -> QrSessionOut:
    return QrSessionOut(
        table_id=table_session.table_id,
        table_session_id=table_session.id,
        token=table_session.qr_session_token,
        expires_at=_as_utc(table_session.qr_expires_at),
        path=f"/qr/{table_session.qr_session_token}",
    )


def _open_session_or_error(
    session: Session, table_id: uuid.UUID, outlet_id: uuid.UUID
) -> TableSession:
    table = session.get(RestaurantTable, table_id)
    if table is None or table.outlet_id != outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")
    table_session = session.execute(
        select(TableSession)
        .where(TableSession.table_id == table.id, TableSession.status == "OPEN")
        .with_for_update()
    ).scalar_one_or_none()
    if table_session is None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Bàn chưa mở phiên")
    return table_session


@router.post(
    "/{table_id}/qr-session", response_model=QrSessionOut, status_code=status.HTTP_201_CREATED
)
def issue_qr_session(
    table_id: uuid.UUID,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.QR_SESSION_MANAGE)),
    session: Session = Depends(get_session),
) -> QrSessionOut:
    endpoint = f"POST /api/v1/tables/{table_id}/qr-session"
    request_hash = hash_request_body({"table_id": str(table_id)})

    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_201_CREATED:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return QrSessionOut.model_validate_json(existing.response_body)

    table_session = _open_session_or_error(session, table_id, current.outlet_id)
    table_session.qr_session_token = secrets.token_urlsafe(32)
    table_session.qr_expires_at = datetime.now(timezone.utc) + timedelta(
        minutes=QR_SESSION_TTL_MINUTES
    )
    # Không ghi token vào audit: nhật ký không được trở thành nơi lấy lại quyền gọi món.
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="QR_SESSION_ISSUED",
        entity_type="table_session",
        entity_id=table_session.id,
        payload={"table_id": str(table_id), "expires_at": table_session.qr_expires_at},
    )

    result = _session_out(table_session)
    session.add(
        IdempotencyKey(
            key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=status.HTTP_201_CREATED,
            response_body=result.model_dump_json(),
        )
    )
    session.commit()
    return result


@router.get("/{table_id}/qr-session", response_model=QrSessionOut)
def get_qr_session(
    table_id: uuid.UUID,
    current: CurrentStaff = Depends(require_permission(Permission.QR_SESSION_MANAGE)),
    session: Session = Depends(get_session),
) -> QrSessionOut:
    table_session = _open_session_or_error(session, table_id, current.outlet_id)
    if (
        table_session.qr_session_token is None
        or _as_utc(table_session.qr_expires_at) <= datetime.now(timezone.utc)
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Bàn chưa có mã QR còn hạn")
    return _session_out(table_session)


@router.delete(
    "/{table_id}/qr-session", response_model=None, status_code=status.HTTP_204_NO_CONTENT
)
def revoke_qr_session(
    table_id: uuid.UUID,
    current: CurrentStaff = Depends(require_permission(Permission.QR_SESSION_MANAGE)),
    session: Session = Depends(get_session),
) -> None:
    table_session = _open_session_or_error(session, table_id, current.outlet_id)
    if table_session.qr_session_token is None:
        return
    table_session.qr_session_token = None
    table_session.qr_expires_at = None
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="QR_SESSION_REVOKED",
        entity_type="table_session",
        entity_id=table_session.id,
        payload={"table_id": str(table_id)},
    )
    session.commit()


def _ensure_usable(table_session: TableSession) -> None:
    expired = _as_utc(table_session.qr_expires_at) <= datetime.now(timezone.utc)
    if table_session.status != "OPEN" or expired:
        raise HTTPException(status.HTTP_410_GONE, detail="Phiên gọi món đã hết hạn")


def _session_from_token(
    token: str = Path(max_length=255), session: Session = Depends(get_session)
) -> TableSession:
    """Là dependency để token sai trả 401 trước khi kiểm tra body request."""
    table_session = session.execute(
        select(TableSession).where(TableSession.qr_session_token == token)
    ).scalar_one_or_none()
    if table_session is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Mã QR không hợp lệ")
    _ensure_usable(table_session)
    return table_session


def _ordering_locked(table_session: TableSession) -> bool:
    return table_session.table.status == "BILLING"


def _order_view(session: Session, table_session: TableSession) -> QrOrderOut:
    rows = session.execute(
        select(OrderItem, MenuItem.name)
        .join(Order, OrderItem.order_id == Order.id)
        .join(MenuItem, OrderItem.menu_item_id == MenuItem.id)
        .where(Order.table_session_id == table_session.id)
        .order_by(OrderItem.created_at, OrderItem.id)
    ).all()
    items = [
        QrOrderItemOut(
            id=item.id,
            menu_item_name=name,
            quantity=item.quantity,
            unit_price=item.unit_price,
            line_total=item.unit_price * item.quantity,
            note=item.note,
            status=item.status,
            source=item.source,
            modifiers=[OrderItemModifierOut.model_validate(m) for m in item.modifiers],
        )
        for item, name in rows
    ]
    subtotal = sum((i.line_total for i in items if i.status != "VOIDED"), Decimal("0"))
    discount = service_charge = tax_total = total = Decimal("0")
    for order in session.scalars(select(Order).where(Order.table_session_id == table_session.id)):
        # Món vừa thêm chưa nằm trong order.items đã nạp sẵn.
        session.expire(order, ["items"])
        pricing = price_order(session, order)
        discount += pricing.discount
        service_charge += pricing.service_charge
        tax_total += pricing.tax_total
        total += pricing.total
    return QrOrderOut(
        table_code=table_session.table.code,
        items=items,
        subtotal=subtotal,
        discount_total=discount,
        service_charge=service_charge,
        tax_total=tax_total,
        total=total,
    )


@public_router.get("/{token}", response_model=QrInfoOut)
def qr_info(table_session: TableSession = Depends(_session_from_token)) -> QrInfoOut:
    table = table_session.table
    return QrInfoOut(
        table_code=table.code,
        area_name=table.area_name,
        expires_at=_as_utc(table_session.qr_expires_at),
        ordering_locked=_ordering_locked(table_session),
        send_mode=table.outlet.qr_send_mode,
    )


@public_router.get("/{token}/menu", response_model=QrMenuOut)
def qr_menu(
    table_session: TableSession = Depends(_session_from_token),
    session: Session = Depends(get_session),
) -> QrMenuOut:
    """Có cả món hết hàng (is_available=false) để giao diện hiện mờ. Bỏ món chưa gán trạm bếp
    vì không gửi bếp được, và món thuộc nhóm đang ẩn."""
    outlet_id = table_session.table.outlet_id
    categories = session.scalars(
        select(MenuCategory)
        .where(MenuCategory.outlet_id == outlet_id, MenuCategory.is_active.is_(True))
        .order_by(MenuCategory.sort_order, MenuCategory.name)
    ).all()
    items = session.scalars(
        select(MenuItem)
        .outerjoin(MenuCategory, MenuItem.category_id == MenuCategory.id)
        .where(
            MenuItem.outlet_id == outlet_id,
            MenuItem.station_id.is_not(None),
            or_(MenuItem.category_id.is_(None), MenuCategory.is_active.is_(True)),
        )
        .order_by(MenuItem.name)
    ).all()
    return QrMenuOut(
        categories=[QrCategoryOut.model_validate(c) for c in categories],
        items=[
            QrMenuItemOut(
                id=item.id,
                name=item.name,
                price=item.price,
                category_id=item.category_id,
                is_available=item.is_available,
                image_url=item.image_url,
                description=item.description,
                modifier_groups=[
                    ModifierGroupOut.model_validate(group) for group in item.active_modifier_groups
                ],
            )
            for item in items
        ],
    )


@public_router.get("/{token}/order", response_model=QrOrderOut)
def qr_order(
    table_session: TableSession = Depends(_session_from_token),
    session: Session = Depends(get_session),
) -> QrOrderOut:
    return _order_view(session, table_session)


@public_router.post(
    "/{token}/orders", response_model=QrOrderOut, status_code=status.HTTP_201_CREATED
)
def qr_submit(
    payload: QrSubmitRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    table_session: TableSession = Depends(_session_from_token),
    session: Session = Depends(get_session),
) -> QrOrderOut:
    # Dùng id phiên, không dùng token, để bảng idempotency_key không lưu token.
    endpoint = f"POST /api/v1/public/qr/{table_session.id}/orders"
    request_hash = hash_request_body(payload.model_dump(mode="json"))

    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_201_CREATED:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return QrOrderOut.model_validate_json(existing.response_body)

    # Khóa phiên: hai khách cùng bàn, hoặc khách và POS, gửi đồng thời chạy lần lượt và
    # không chen vào giữa lúc bàn chuyển BILLING. Đọc lại vì trạng thái có thể vừa đổi.
    session.execute(
        select(TableSession)
        .where(TableSession.id == table_session.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    _ensure_usable(table_session)
    table = table_session.table
    if _ordering_locked(table_session):
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="Bàn đang chờ thanh toán, chưa gọi thêm được"
        )

    pending = session.scalar(
        select(func.coalesce(func.sum(OrderItem.quantity), 0))
        .join(Order, OrderItem.order_id == Order.id)
        .where(
            Order.table_session_id == table_session.id,
            OrderItem.status == "CREATED",
            OrderItem.source == "QR",
        )
    )
    if pending + sum(line.quantity for line in payload.items) > QR_MAX_PENDING_ITEMS:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Bàn có quá nhiều món đang chờ xác nhận, vui lòng đợi nhân viên",
        )

    resolved = []
    for line in payload.items:
        menu_item = session.get(MenuItem, line.menu_item_id)
        if menu_item is None or menu_item.outlet_id != table.outlet_id:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND, detail=f"Không tìm thấy món {line.menu_item_id}"
            )
        if not menu_item.is_available or menu_item.station_id is None:
            raise HTTPException(
                status.HTTP_409_CONFLICT, detail=f"Món '{menu_item.name}' hiện không khả dụng"
            )
        modifiers, modifier_total = resolve_modifiers(menu_item, line.modifier_option_ids)
        resolved.append((line, menu_item, modifiers, modifier_total))

    order = session.execute(
        select(Order)
        .where(
            Order.table_session_id == table_session.id,
            Order.status.in_(_OPEN_ORDER_STATUSES),
        )
        # Đơn cũ nhất: bàn đã tách đơn thì món khách gọi thêm vào hóa đơn gốc.
        .order_by(Order.created_at, Order.id)
        .with_for_update()
    ).scalars().first()
    if order is None:
        order = Order(table_session_id=table_session.id, status="NEW", current_version=1)
        session.add(order)
        session.flush()
        write_audit_log(
            session,
            outlet_id=table.outlet_id,
            staff_id=None,
            action="ORDER_CREATED",
            entity_type="order",
            entity_id=order.id,
            payload={"table_session_id": str(table_session.id), "source": "QR"},
        )

    added: list[OrderItem] = []
    for line, menu_item, modifiers, modifier_total in resolved:
        added.append(
            OrderItem(
                order_id=order.id,
                menu_item_id=menu_item.id,
                status="CREATED",
                quantity=line.quantity,
                unit_price=menu_item.price + modifier_total,
                note=line.note,
                source="QR",
                priority=line.priority or "NORMAL",
                modifiers=modifiers,
            )
        )
    session.add_all(added)
    order.current_version += 1
    session.flush()
    write_audit_log(
        session,
        outlet_id=table.outlet_id,
        staff_id=None,
        action="ORDER_ITEMS_ADDED",
        entity_type="order",
        entity_id=order.id,
        payload={"items_added": len(payload.items), "source": "QR"},
    )
    direct = table.outlet.qr_send_mode == "DIRECT"
    if direct:
        sent = enqueue_for_kitchen(session, order, added, staff_id=None)
        write_audit_log(
            session,
            outlet_id=table.outlet_id,
            staff_id=None,
            action="ORDER_SENT_TO_KITCHEN",
            entity_type="order",
            entity_id=order.id,
            payload={"items_sent": sent, "source": "QR"},
        )

    result = _order_view(session, table_session)
    session.add(
        IdempotencyKey(
            key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=status.HTTP_201_CREATED,
            response_body=result.model_dump_json(),
        )
    )
    session.commit()
    manager.publish(
        table.outlet_id,
        "tables",
        "ORDER_UPDATED",
        {
            "order_id": str(order.id),
            "table_id": str(table.id),
            "table_session_id": str(table_session.id),
            "status": order.status,
            "current_version": order.current_version,
            "reason": "QR_ITEMS_SENT_TO_KITCHEN" if direct else "QR_ITEMS_SUBMITTED",
            "item_id": None,
        },
    )
    if direct:
        manager.publish(
            table.outlet_id,
            "kitchen",
            "KITCHEN_QUEUE_UPDATED",
            {"order_id": str(order.id), "items_sent": len(added)},
        )
    return result


# Đơn khách yêu cầu thanh toán được: đã có món gửi bếp (như API nhân viên request-billing).
_BILLABLE_ORDER_STATUSES = ("SENT", "SERVED")


@public_router.post("/{token}/request-bill", response_model=QrOrderOut)
def qr_request_bill(
    idempotency_key: str = Depends(require_idempotency_key),
    table_session: TableSession = Depends(_session_from_token),
    session: Session = Depends(get_session),
) -> QrOrderOut:
    """Khách bấm "Yêu cầu thanh toán" trên trang QR (P2-QR-013). Mọi đơn SENT/SERVED của phiên
    chuyển BILLING, bàn chuyển BILLING; từ đó khách không gọi thêm món được (như khi nhân viên
    yêu cầu thanh toán). Bàn đã BILLING thì trả lại hóa đơn hiện tại, không báo lỗi. Còn món
    khách gọi đang chờ nhân viên xác nhận, hoặc chưa có món nào gửi bếp, thì 409: khóa đơn lúc
    đó sẽ làm món chờ bị kẹt. Không đụng tới bàn khác (chỉ phiên của đúng mã QR)."""
    endpoint = f"POST /api/v1/public/qr/{table_session.id}/request-bill"
    request_hash = hash_request_body({"table_session_id": str(table_session.id)})
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_200_OK:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return QrOrderOut.model_validate_json(existing.response_body)

    session.execute(
        select(TableSession)
        .where(TableSession.id == table_session.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    _ensure_usable(table_session)
    table = table_session.table

    changed: list[Order] = []
    if table.status != "BILLING":
        orders = list(
            session.scalars(
                select(Order)
                .where(
                    Order.table_session_id == table_session.id,
                    Order.status.in_(_OPEN_ORDER_STATUSES),
                )
                .with_for_update()
            )
        )
        waiting = any(
            item.status == "CREATED" for order in orders for item in order.items
        )
        if waiting:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                detail="Còn món đang chờ nhân viên xác nhận, vui lòng đợi rồi yêu cầu lại",
            )
        changed = [order for order in orders if order.status in _BILLABLE_ORDER_STATUSES]
        if not changed:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                detail="Bàn chưa có món nào được phục vụ, chưa thể yêu cầu thanh toán",
            )
        locked_rates = {}
        for order in changed:
            order.status = "BILLING"
            locked_rates[order.id] = lock_pricing_rates(order, table.outlet)
        table.status = "BILLING"
        session.flush()
        for order in changed:
            write_audit_log(
                session,
                outlet_id=table.outlet_id,
                staff_id=None,
                action="ORDER_BILLING_REQUESTED",
                entity_type="order",
                entity_id=order.id,
                payload={
                    "table_id": str(table.id),
                    "source": "QR",
                    **rates_audit_payload(locked_rates[order.id]),
                },
            )

    result = _order_view(session, table_session)
    session.add(
        IdempotencyKey(
            key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=status.HTTP_200_OK,
            response_body=result.model_dump_json(),
        )
    )
    session.commit()
    for order in changed:
        manager.publish(
            table.outlet_id,
            "tables",
            "ORDER_UPDATED",
            {
                "order_id": str(order.id),
                "table_id": str(table.id),
                "table_session_id": str(table_session.id),
                "status": order.status,
                "current_version": order.current_version,
                "reason": "BILLING_REQUESTED",
                "item_id": None,
            },
        )
    if changed:
        manager.publish(
            table.outlet_id,
            "tables",
            "TABLE_STATUS_CHANGED",
            {"table_id": str(table.id), "status": table.status},
        )
    return result


# Gắn khách được tới trước lúc thanh toán, kể cả khi bàn đang chờ thanh toán.
_MEMBER_ORDER_STATUSES = ("NEW", "SENT", "SERVED", "BILLING")


@public_router.post("/{token}/member", response_model=QrMemberOut)
def qr_member(
    payload: QrMemberRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    table_session: TableSession = Depends(_session_from_token),
    session: Session = Depends(get_session),
) -> QrMemberOut:
    """Khách nhập số điện thoại (specs/002-rewards-dot-3, US3). Số của thành viên đang hoạt
    động: gắn vào các đơn chưa thanh toán, chưa có khách của phiên. Số chưa là thành viên, hoặc
    bàn đã gắn khách khác: giữ trên phiên cho thu ngân (thu ngân xác nhận đồng ý rồi mới tạo
    khách). Phản hồi giống nhau mọi trường hợp; tối đa QR_MEMBER_MAX_ATTEMPTS lần mỗi phiên."""
    endpoint = f"POST /api/v1/public/qr/{table_session.id}/member"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_200_OK:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return QrMemberOut.model_validate_json(existing.response_body)

    session.execute(
        select(TableSession)
        .where(TableSession.id == table_session.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    _ensure_usable(table_session)
    if table_session.qr_member_attempts >= QR_MEMBER_MAX_ATTEMPTS:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Đã nhập quá số lần cho phép, vui lòng nhờ thu ngân hỗ trợ",
        )
    table_session.qr_member_attempts += 1
    table = table_session.table
    phone = payload.phone

    customer = session.execute(
        select(Customer).where(Customer.outlet_id == table.outlet_id, Customer.phone == phone)
    ).scalar_one_or_none()
    linked: list[Order] = []
    keep_pending = True
    if customer is not None and customer.is_active:
        orders = list(
            session.scalars(
                select(Order)
                .where(
                    Order.table_session_id == table_session.id,
                    Order.status.in_(_MEMBER_ORDER_STATUSES),
                )
                .with_for_update()
            )
        )
        for order in orders:
            if order.customer_id is None and not has_collected_payment(session, order.id):
                order.customer_id = customer.id
                linked.append(order)
        # Còn đơn đã gắn khách khác, hoặc bàn chưa có đơn nào: để thu ngân xem lại.
        keep_pending = not orders or any(o.customer_id != customer.id for o in orders)
    if keep_pending:
        table_session.pending_member_phone = phone
    session.flush()

    for order in linked:
        write_audit_log(
            session,
            outlet_id=table.outlet_id,
            staff_id=None,
            action="QR_MEMBER_LINKED",
            entity_type="order",
            entity_id=order.id,
            payload={"customer_id": str(customer.id), "source": "QR"},
        )
    if keep_pending:
        write_audit_log(
            session,
            outlet_id=table.outlet_id,
            staff_id=None,
            action="QR_MEMBER_PENDING",
            entity_type="table_session",
            entity_id=table_session.id,
            payload={"phone_masked": mask_phone(phone), "source": "QR"},
        )

    result = QrMemberOut(phone_masked=mask_phone(phone))
    session.add(
        IdempotencyKey(
            key=idempotency_key,
            endpoint=endpoint,
            request_hash=request_hash,
            response_status=status.HTTP_200_OK,
            response_body=result.model_dump_json(),
        )
    )
    session.commit()
    for order in linked or session.scalars(
        select(Order).where(
            Order.table_session_id == table_session.id, Order.status.in_(_MEMBER_ORDER_STATUSES)
        )
    ):
        manager.publish(
            table.outlet_id,
            "tables",
            "ORDER_UPDATED",
            {
                "order_id": str(order.id),
                "table_id": str(table.id),
                "table_session_id": str(table_session.id),
                "status": order.status,
                "current_version": order.current_version,
                "reason": "QR_MEMBER",
                "item_id": None,
            },
        )
    return result
