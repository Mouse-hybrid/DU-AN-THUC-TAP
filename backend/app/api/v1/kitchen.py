"""Màn hình bếp (KDS) và quản lý trạm bếp.

GET /api/v1/kitchen/queue     — các món đang chờ/đang nấu, cũ nhất lên trước, kèm
                                sla_status (NORMAL/WARNING/DELAYED/CRITICAL).
                                ?delayed_only=true -> chỉ món DELAYED/CRITICAL (Figma
                                screen-33 "delayed orders queue").
                                ?item_status=READY -> món bếp đã xong, chờ phục vụ
                                lấy (screen-34 "ready orders queue").
GET /api/v1/kitchen/stations  — danh sách trạm bếp của outlet (để gán món vào trạm).
POST /api/v1/kitchen/stations — tạo trạm (MENU_WRITE, Idempotency-Key). Backlog R10.
PATCH /api/v1/kitchen/stations/{station_id} — đổi tên, bật/tắt trạm (MENU_WRITE).
DELETE /api/v1/kitchen/stations/{station_id} — xóa trạm chưa gắn món, chưa có phiếu bếp nào.
GET /api/v1/kitchen/expeditor — màn điều phối: món đang làm gom theo bàn (specs/006).

Hàng đợi xếp theo ưu tiên món (RUSH > VIP > ALLERGY > NORMAL); cùng mức thì món xếp theo giờ nên
bắt đầu nấu (app/core/kitchen.plan_cooking, theo thời gian chế biến của món), rồi món vào trước.

SLA theo BRD BR-KDS-SLA-001..003: timer bắt đầu khi món vào PREPARING (queue
IN_PROGRESS, started_at), dừng khi READY; giờ server là nguồn chuẩn (edge case
"kitchen changes system clock"). Ngưỡng phút cấu hình qua env KDS_SLA_* (mặc
định 8/12/15 theo test case QA DSG-QA-06, chờ PO xác nhận).

Các bước đổi trạng thái (start-cooking, mark-ready...) nằm ở orders.py (BE-S1-06).
"""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.audit import write_audit_log
from app.core.config import (
    KDS_SLA_CRITICAL_MINUTES,
    KDS_SLA_DELAYED_MINUTES,
    KDS_SLA_WARNING_MINUTES,
)
from app.core.deps import (
    CurrentStaff,
    get_current_staff,
    get_idempotent_response,
    hash_request_body,
    require_idempotency_key,
    require_permission,
)
from app.core.kitchen import CookTicket, plan_cooking, priority_rank
from app.core.permissions import Permission
from app.core.rbac import role_has
from app.db.base import get_session
from app.db.models import (
    KITCHEN_QUEUE_STATUS,
    ORDER_ITEM_STATUS,
    IdempotencyKey,
    KitchenQueue,
    KitchenStation,
    MenuItem,
    Order,
    OrderItem,
    RestaurantTable,
    TableSession,
)
from app.schemas.kitchen import (
    ExpeditorItemOut,
    ExpeditorTableOut,
    KitchenQueueEntryOut,
    KitchenStationCreate,
    KitchenStationOut,
    KitchenStationUpdate,
)
from app.schemas.orders import OrderItemModifierOut

router = APIRouter(prefix="/kitchen", tags=["kitchen"])

_ACTIVE_QUEUE_STATUSES = ("QUEUED", "IN_PROGRESS")
_DELAYED_SLA_STATUSES = ("DELAYED", "CRITICAL")


def compute_sla(
    queue_status: str,
    started_at: datetime | None,
    now: datetime,
    queued_at: datetime | None = None,
) -> tuple[float | None, str]:
    """Trả (số phút, sla_status). Đang nấu: tính từ lúc bắt đầu nấu. Còn chờ: tính từ lúc
    vào hàng đợi (khi có queued_at), để món chờ lâu chưa ai nấu không hiện "đúng tiến độ"."""
    if queue_status == "QUEUED" and queued_at is not None:
        started_at = queued_at
    elif queue_status != "IN_PROGRESS" or started_at is None:
        return None, "NORMAL"
    if started_at.tzinfo is None:  # SQLite trả datetime naive — DB luôn lưu UTC
        started_at = started_at.replace(tzinfo=timezone.utc)
    elapsed = max((now - started_at).total_seconds() / 60, 0.0)
    if elapsed >= KDS_SLA_CRITICAL_MINUTES:
        sla = "CRITICAL"
    elif elapsed >= KDS_SLA_DELAYED_MINUTES:
        sla = "DELAYED"
    elif elapsed >= KDS_SLA_WARNING_MINUTES:
        sla = "WARNING"
    else:
        sla = "NORMAL"
    return round(elapsed, 1), sla


@router.get("/queue", response_model=list[KitchenQueueEntryOut])
def kitchen_queue(
    station_id: uuid.UUID | None = Query(default=None, description="Chỉ lấy 1 trạm bếp"),
    queue_status: str | None = Query(
        default=None,
        alias="status",
        description="QUEUED | IN_PROGRESS | DONE | CANCELLED. Mặc định: QUEUED + IN_PROGRESS",
    ),
    delayed_only: bool = Query(
        default=False, description="Chỉ trả món đang nấu quá ngưỡng (DELAYED/CRITICAL)"
    ),
    item_status: list[str] | None = Query(
        default=None,
        description=(
            "Lọc theo trạng thái MÓN, lặp lại được. Màn 34 'chờ lấy': ?item_status=READY. "
            "Có item_status mà không có status thì không lọc trạng thái phiếu."
        ),
    ),
    current: CurrentStaff = Depends(require_permission(Permission.VIEW_KDS)),
    session: Session = Depends(get_session),
) -> list[KitchenQueueEntryOut]:
    if queue_status is not None and queue_status not in KITCHEN_QUEUE_STATUS:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"status phải là một trong {', '.join(KITCHEN_QUEUE_STATUS)}",
        )
    invalid_items = sorted(set(item_status or ()) - set(ORDER_ITEM_STATUS))
    if invalid_items:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"item_status không hợp lệ: {', '.join(invalid_items)}",
        )
    # Phiếu DONE chỉ cho biết bếp đã làm xong — món có thể đã được lấy/phục vụ
    # rồi. "Chờ lấy" phải lọc theo trạng thái món (READY), không theo phiếu.
    if queue_status:
        statuses = (queue_status,)
    elif item_status:
        statuses = KITCHEN_QUEUE_STATUS
    else:
        statuses = _ACTIVE_QUEUE_STATUSES
    # Gợi ý nấu cần cả phiếu IN_PROGRESS cùng đơn, nên tab "Món mới" truy vấn rộng rồi lọc lại sau.
    query_statuses = (
        _ACTIVE_QUEUE_STATUSES if not item_status and queue_status in (None, "QUEUED") else statuses
    )

    stmt = (
        select(KitchenQueue, OrderItem, MenuItem, Order, RestaurantTable)
        .join(OrderItem, KitchenQueue.order_item_id == OrderItem.id)
        .join(MenuItem, OrderItem.menu_item_id == MenuItem.id)
        .join(Order, OrderItem.order_id == Order.id)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(RestaurantTable.outlet_id == current.outlet_id)
        .where(KitchenQueue.status.in_(query_statuses))
        .order_by(KitchenQueue.queued_at)
        # Nạp topping của mọi món trong 1 câu SQL, không phải 1 câu/phiếu (tải 200 người 03/12).
        .options(selectinload(OrderItem.modifiers))
    )
    # Lọc trạm sau khi tính gợi ý: tráng miệng (trạm bánh ngọt) cần biết món chính ở trạm khác.
    if item_status:
        stmt = stmt.where(OrderItem.status.in_(item_status))

    rows = session.execute(stmt).all()
    if item_status:
        # Món đã refire có nhiều phiếu (phiếu cũ cũng DONE); trạng thái món chỉ ứng
        # với phiếu mới nhất -> giữ 1 dòng/món để màn 34 không hiện trùng.
        latest = {}
        for row in rows:
            latest[row[1].id] = row  # rows đã sắp theo queued_at tăng dần
        rows = [row for row in rows if latest[row[1].id] is row]

    plans = plan_cooking(
        CookTicket(
            id=q.id,
            order_id=o.id,
            station_id=q.station_id,
            menu_item_id=mi.id,
            status=q.status,
            quantity=oi.quantity,
            prep_minutes=_prep(q, mi),
            queued_at=_aware(q.queued_at),
            started_at=_aware(q.started_at),
            table_code=t.code,
            course=mi.course,
        )
        for q, oi, mi, o, t in rows
        if q.status in _ACTIVE_QUEUE_STATUSES
    )
    rows = [
        row
        for row in rows
        if row[0].status in statuses and (station_id is None or row[0].station_id == station_id)
    ]

    now = datetime.now(timezone.utc)
    entries: list[KitchenQueueEntryOut] = []
    for queue_entry, order_item, menu_item, order, table in rows:
        plan = plans.get(queue_entry.id)
        elapsed, sla_status = compute_sla(
            queue_entry.status, queue_entry.started_at, now, queue_entry.queued_at
        )
        if delayed_only and sla_status not in _DELAYED_SLA_STATUSES:
            continue
        prep = _prep(queue_entry, menu_item)
        # ETA: phiếu chờ = giờ nên bắt đầu (đã quá giờ thì từ bây giờ) + định mức;
        # đang nấu = lúc bắt đầu + định mức (quá giờ thì SLA báo trễ).
        if plan is not None:
            eta_at = max(plan.suggested_start_at, now) + timedelta(minutes=prep)
        elif queue_entry.status == "IN_PROGRESS" and queue_entry.started_at is not None:
            eta_at = _aware(queue_entry.started_at) + timedelta(minutes=prep)
        else:
            eta_at = None
        entries.append(
            KitchenQueueEntryOut(
                id=queue_entry.id,
                order_id=order.id,
                order_item_id=order_item.id,
                table_code=table.code,
                menu_item_name=menu_item.name,
                image_url=menu_item.image_url,
                quantity=order_item.quantity,
                note=order_item.note,
                modifiers=[OrderItemModifierOut.model_validate(m) for m in order_item.modifiers],
                station_id=queue_entry.station_id,
                status=queue_entry.status,
                item_status=order_item.status,
                priority=order_item.priority,
                queued_at=queue_entry.queued_at,
                started_at=queue_entry.started_at,
                done_at=queue_entry.done_at,
                elapsed_minutes=elapsed,
                sla_status=sla_status,
                prep_minutes=prep,
                suggested_start_at=plan.suggested_start_at if plan else None,
                eta_at=eta_at,
                batch_count=plan.batch_count if plan else 1,
                batch_quantity=plan.batch_quantity if plan else None,
                batch_tables=list(plan.batch_tables) if plan else [],
            )
        )
    # Ưu tiên trước, rồi giờ nên bắt đầu nấu, rồi món vào trước (specs/006 FR-005).
    entries.sort(
        key=lambda e: (
            priority_rank(e.priority),
            _aware(e.suggested_start_at or e.queued_at),
            _aware(e.queued_at),
        )
    )
    return entries


@router.get("/stations", response_model=list[KitchenStationOut])
def list_kitchen_stations(
    current: CurrentStaff = Depends(get_current_staff),
    session: Session = Depends(get_session),
) -> list[KitchenStationOut]:
    stations = (
        session.execute(
            select(KitchenStation)
            .where(KitchenStation.outlet_id == current.outlet_id)
            .order_by(KitchenStation.name)
        )
        .scalars()
        .all()
    )
    return [KitchenStationOut.model_validate(station) for station in stations]


def _ensure_station_name_free(
    session: Session, name: str, outlet_id: uuid.UUID, exclude_id: uuid.UUID | None = None
) -> None:
    stmt = select(KitchenStation.id).where(
        KitchenStation.outlet_id == outlet_id, KitchenStation.name == name
    )
    if exclude_id is not None:
        stmt = stmt.where(KitchenStation.id != exclude_id)
    if session.execute(stmt).first() is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=f"Trạm bếp '{name}' đã tồn tại")


@router.post(
    "/stations", response_model=KitchenStationOut, status_code=status.HTTP_201_CREATED
)
def create_kitchen_station(
    payload: KitchenStationCreate,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.MENU_WRITE)),
    session: Session = Depends(get_session),
) -> KitchenStationOut:
    endpoint = "POST /api/v1/kitchen/stations"
    request_hash = hash_request_body(payload.model_dump(mode="json"))

    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_201_CREATED:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return KitchenStationOut.model_validate_json(existing.response_body)

    _ensure_station_name_free(session, payload.name, current.outlet_id)
    station = KitchenStation(
        outlet_id=current.outlet_id, name=payload.name, is_active=payload.is_active
    )
    session.add(station)
    session.flush()

    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="KITCHEN_STATION_CREATED",
        entity_type="kitchen_station",
        entity_id=station.id,
        payload={"name": station.name, "is_active": station.is_active},
    )

    result = KitchenStationOut.model_validate(station)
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


@router.patch("/stations/{station_id}", response_model=KitchenStationOut)
def update_kitchen_station(
    station_id: uuid.UUID,
    payload: KitchenStationUpdate,
    current: CurrentStaff = Depends(require_permission(Permission.MENU_WRITE)),
    session: Session = Depends(get_session),
) -> KitchenStationOut:
    station = session.get(KitchenStation, station_id)
    if station is None or station.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy trạm bếp")

    changes = payload.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Không có field nào để sửa"
        )
    if any(value is None for value in changes.values()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, detail="name/is_active không được null"
        )
    if "name" in changes:
        _ensure_station_name_free(session, changes["name"], current.outlet_id, station.id)

    before = {key: str(getattr(station, key)) for key in changes}
    for key, value in changes.items():
        setattr(station, key, value)
    session.flush()

    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="KITCHEN_STATION_UPDATED",
        entity_type="kitchen_station",
        entity_id=station.id,
        payload={"before": before, "after": {key: str(value) for key, value in changes.items()}},
    )

    result = KitchenStationOut.model_validate(station)
    session.commit()
    return result


@router.delete(
    "/stations/{station_id}", response_model=None, status_code=status.HTTP_204_NO_CONTENT
)
def delete_kitchen_station(
    station_id: uuid.UUID,
    current: CurrentStaff = Depends(require_permission(Permission.MENU_WRITE)),
    session: Session = Depends(get_session),
) -> None:
    """Xóa trạm tạo nhầm. Trạm đã gắn món hoặc đã có phiếu bếp (lịch sử) thì 409: tắt trạm."""
    station = session.get(KitchenStation, station_id)
    if station is None or station.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy trạm bếp")
    items = session.scalar(
        select(func.count()).select_from(MenuItem).where(MenuItem.station_id == station.id)
    )
    if items:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Trạm '{station.name}' đang gắn {items} món. "
            "Chuyển món sang trạm khác hoặc tắt trạm thay vì xóa",
        )
    used = select(KitchenQueue.id).where(KitchenQueue.station_id == station.id).limit(1)
    if session.scalar(used):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Trạm '{station.name}' đã có phiếu bếp trong lịch sử. Hãy tắt trạm thay vì xóa",
        )
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="KITCHEN_STATION_DELETED",
        entity_type="kitchen_station",
        entity_id=station.id,
        payload={"name": station.name},
    )
    session.delete(station)
    session.commit()


_EXPEDITOR_ITEM_STATUSES = ("SENT", "ACCEPTED", "PREPARING", "READY", "REFIRED")


@router.get("/expeditor", response_model=list[ExpeditorTableOut])
def kitchen_expeditor(
    current: CurrentStaff = Depends(get_current_staff),
    session: Session = Depends(get_session),
) -> list[ExpeditorTableOut]:
    """Màn điều phối (specs/006 US3): mỗi bàn còn bao nhiêu món đang làm, bao nhiêu đã xong, để
    mang ra cùng lúc. Bàn có món ưu tiên cao hơn lên trước, cùng mức thì bàn chờ lâu hơn lên
    trước. Quyền VIEW_KDS (bếp) hoặc SERVE_FOOD (phục vụ)."""
    if not (
        role_has(session, current.outlet_id, current.role, Permission.VIEW_KDS)
        or role_has(session, current.outlet_id, current.role, Permission.SERVE_FOOD)
    ):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail=f"Role '{current.role}' không có quyền thực hiện thao tác này",
        )
    rows = session.execute(
        select(OrderItem, MenuItem.name, Order.id, TableSession.id, RestaurantTable.code)
        .join(MenuItem, OrderItem.menu_item_id == MenuItem.id)
        .join(Order, OrderItem.order_id == Order.id)
        .join(TableSession, Order.table_session_id == TableSession.id)
        .join(RestaurantTable, TableSession.table_id == RestaurantTable.id)
        .where(RestaurantTable.outlet_id == current.outlet_id)
        .where(TableSession.status == "OPEN")
        .where(OrderItem.status.in_(_EXPEDITOR_ITEM_STATUSES))
        .order_by(OrderItem.created_at)
    ).all()
    oldest_ticket = (
        dict(
            session.execute(
                select(KitchenQueue.order_item_id, KitchenQueue.queued_at)
                .where(KitchenQueue.order_item_id.in_([row[0].id for row in rows]))
                .order_by(KitchenQueue.queued_at.desc())
            ).all()
        )
        if rows
        else {}
    )

    groups: dict = {}
    for item, name, order_id, session_id, table_code in rows:
        group = groups.setdefault(session_id, {"table_code": table_code, "items": [], "queued": []})
        group["items"].append(
            ExpeditorItemOut(
                order_id=order_id,
                order_item_id=item.id,
                menu_item_name=name,
                quantity=item.quantity,
                status=item.status,
                priority=item.priority,
                note=item.note,
            )
        )
        if item.id in oldest_ticket:
            group["queued"].append(oldest_ticket[item.id])

    tables: list[ExpeditorTableOut] = []
    for session_id, group in groups.items():
        items = group["items"]
        ready = sum(1 for item in items if item.status == "READY")
        state = "ALL_READY" if ready == len(items) else "PARTIAL_READY" if ready else "IN_PROGRESS"
        top = min((item.priority for item in items), key=priority_rank)
        tables.append(
            ExpeditorTableOut(
                table_session_id=session_id,
                table_code=group["table_code"],
                state=state,
                ready_count=ready,
                total=len(items),
                top_priority=top,
                oldest_queued_at=min(group["queued"]) if group["queued"] else None,
                items=sorted(items, key=lambda item: priority_rank(item.priority)),
            )
        )
    far_future = datetime.max.replace(tzinfo=timezone.utc)
    tables.sort(
        key=lambda table: (
            priority_rank(table.top_priority),
            _aware(table.oldest_queued_at) or far_future,
        )
    )
    return tables


def _prep(queue_entry: KitchenQueue, menu_item: MenuItem) -> int:
    """Định mức đã chụp lúc gửi bếp; phiếu tạo trước khi có snapshot dùng định mức hiện tại."""
    return queue_entry.prep_minutes or menu_item.prep_minutes


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:  # SQLite trả datetime naive (UTC)
        return value.replace(tzinfo=timezone.utc)
    return value
