"""Quản lý bàn: mở bàn (vertical slice bước 1), dashboard bàn, xác nhận dọn bàn.

GET  /api/v1/tables?area_id=                     — dashboard: mọi bàn của outlet + phiên đang mở.
GET  /api/v1/tables/{table_id}                   — chi tiết bàn: phiên đang mở + các order kèm món.
POST /api/v1/tables                              — thêm bàn vào mặt bằng (specs/008).
PATCH /api/v1/tables/{table_id}                  — sửa bàn: tầng/khu, mã, số ghế, vị trí; xóa mềm.
POST /api/v1/tables/renumber                     — đánh số lại bàn mã B<số> thành B1..Bn liên tục.
POST /api/v1/tables/{table_id}/transfer          — chuyển khách sang bàn khác.
POST /api/v1/tables/{table_id}/merge             — gộp bàn khác vào bàn này: một phiên, một đơn.
POST /api/v1/tables/{table_id}/mark-clean        — CLEANING -> AVAILABLE (xác nhận đã dọn xong).
PATCH /api/v1/tables/{table_id}/session          — sửa số khách của phiên đang mở (specs/005).
POST /api/v1/tables/{table_id}/session/cancel    — hủy phiên khi khách về trước khi gọi món.
                                                    (Bàn vào CLEANING khi order được pay, xem
                                                    orders.py — pay đóng luôn table_session.)

POST /api/v1/tables/{table_id}/open-session
  - Chỉ mở được khi bàn đang AVAILABLE hoặc RESERVED (BRD state machine).
  - Tạo table_session mới (status OPEN) + chuyển bàn sang OCCUPIED.
  - Bắt buộc header Idempotency-Key (NFR) — bấm "Mở bàn" 2 lần do mạng chậm
    không được tạo 2 table_session.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.api.v1.orders import _snapshot_order, build_order_detail
from app.core.audit import write_audit_log
from app.core.deps import (
    CurrentStaff,
    get_current_staff,
    get_idempotent_response,
    hash_request_body,
    require_idempotency_key,
    require_permission,
)
from app.core.loyalty import active_order_reward
from app.core.payments import has_collected_payment
from app.core.permissions import Permission
from app.core.rbac import role_has
from app.core.realtime import manager
from app.db.base import get_session
from app.db.models import (
    IdempotencyKey,
    Order,
    OrderItem,
    OrderVersion,
    RestaurantTable,
    TableArea,
    TableSession,
)
from app.schemas.tables import (
    CancelSessionRequest,
    OpenSessionRequest,
    TableCreate,
    TableDashboardItem,
    TableDetailOut,
    TableMergeOut,
    TableMergeRequest,
    TableOut,
    TableRenumberOut,
    TableSessionOut,
    TableTransferOut,
    TableTransferRequest,
    TableUpdate,
    UpdateSessionRequest,
)

router = APIRouter(prefix="/tables", tags=["tables"])

_OPENABLE_STATUSES = ("AVAILABLE", "RESERVED")


def _lock_table(session: Session, table_id: uuid.UUID) -> RestaurantTable | None:
    """Khóa dòng bàn tới hết transaction: 2 lần mở cùng 1 bàn đồng thời (khác
    Idempotency-Key) không được tạo 2 phiên — request sau thấy bàn đã OCCUPIED -> 409."""
    return session.execute(
        select(RestaurantTable)
        .where(RestaurantTable.id == table_id, RestaurantTable.is_active.is_(True))
        .with_for_update()
    ).scalar_one_or_none()


@router.post(
    "/{table_id}/open-session", response_model=TableSessionOut, status_code=status.HTTP_201_CREATED
)
def open_table_session(
    table_id: uuid.UUID,
    payload: OpenSessionRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_OPEN)),
    session: Session = Depends(get_session),
) -> TableSessionOut:
    endpoint = f"POST /api/v1/tables/{table_id}/open-session"
    request_hash = hash_request_body(payload.model_dump(mode="json"))

    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_201_CREATED:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return TableSessionOut.model_validate_json(existing.response_body)

    table = _lock_table(session, table_id)
    if table is None or table.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")
    if table.status not in _OPENABLE_STATUSES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Bàn đang ở trạng thái '{table.status}', không thể mở phiên mới",
        )

    table_session = TableSession(
        table_id=table.id,
        status="OPEN",
        guest_count=payload.guest_count,
        opened_by_staff_id=current.id,
    )
    session.add(table_session)
    table.status = "OCCUPIED"

    session.flush()  # để có table_session.id trước khi ghi audit log

    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="TABLE_SESSION_OPENED",
        entity_type="table_session",
        entity_id=table_session.id,
        payload={"table_id": str(table.id), "guest_count": payload.guest_count},
    )

    result = TableSessionOut.model_validate(table_session)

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
        current.outlet_id,
        "tables",
        "TABLE_SESSION_OPENED",
        {
            "table_id": str(table.id),
            "status": table.status,
            "table_session_id": str(table_session.id),
        },
    )
    return result


def _table_sort_key(table: RestaurantTable) -> list[tuple[int, int, str]]:
    """Sắp theo số trong mã bàn: B2 đứng trước B10 (ORDER BY code sẽ cho B10 trước B2)."""
    return [
        (0, int(part), "") if part.isdigit() else (1, 0, part)
        for part in re.split(r"(\d+)", table.code)
        if part
    ]


@router.get("", response_model=list[TableDashboardItem])
def table_dashboard(
    area_id: uuid.UUID | None = Query(default=None, description="Chỉ lấy bàn của khu này"),
    current: CurrentStaff = Depends(get_current_staff),
    session: Session = Depends(get_session),
) -> list[TableDashboardItem]:
    """Dashboard bàn: mọi bàn của outlet, kèm phiên OPEN hiện tại (nếu có).
    Mọi role đã đăng nhập đều xem được (xem trạng thái bàn không bị hạn chế
    trong Permission Matrix)."""
    stmt = (
        select(RestaurantTable)
        .options(selectinload(RestaurantTable.area))
        .where(RestaurantTable.outlet_id == current.outlet_id)
        .where(RestaurantTable.is_active.is_(True))
    )
    if area_id is not None:
        stmt = stmt.where(RestaurantTable.area_id == area_id)
    tables = sorted(session.scalars(stmt).all(), key=_table_sort_key)
    open_sessions: dict[uuid.UUID, TableSession] = {}
    if tables:
        rows = (
            session.execute(
                select(TableSession)
                .where(TableSession.status == "OPEN")
                .where(TableSession.table_id.in_([t.id for t in tables]))
                .order_by(TableSession.opened_at)
            )
            .scalars()
            .all()
        )
        open_sessions = {row.table_id: row for row in rows}

    # Món chờ mang ra theo phiên: một truy vấn gộp cho cả sơ đồ, không hỏi từng bàn.
    ready_by_session: dict[uuid.UUID, int] = {}
    ordered_by_session: dict[uuid.UUID, int] = {}
    if open_sessions:
        ready_rows = session.execute(
            select(Order.table_session_id, func.coalesce(func.sum(OrderItem.quantity), 0))
            .join(OrderItem, OrderItem.order_id == Order.id)
            .where(Order.table_session_id.in_([s.id for s in open_sessions.values()]))
            .where(OrderItem.status == "READY")
            .group_by(Order.table_session_id)
        ).all()
        ready_by_session = {session_id: int(count) for session_id, count in ready_rows}
        ordered_by_session = dict(
            session.execute(
                select(Order.table_session_id, func.count(OrderItem.id))
                .join(OrderItem, OrderItem.order_id == Order.id)
                .where(Order.table_session_id.in_([s.id for s in open_sessions.values()]))
                .where(OrderItem.status != "VOIDED")
                .group_by(Order.table_session_id)
            ).all()
        )

    items: list[TableDashboardItem] = []
    for table in tables:
        current_session = open_sessions.get(table.id)
        items.append(
            TableDashboardItem(
                id=table.id,
                code=table.code,
                seats=table.seats,
                status=table.status,
                area_id=table.area_id,
                area_name=table.area_name,
                merged_into_table_id=table.merged_into_table_id,
                pos_x=table.pos_x,
                pos_y=table.pos_y,
                rotated=table.rotated,
                shape=table.shape,
                current_session_id=current_session.id if current_session else None,
                guest_count=current_session.guest_count if current_session else None,
                opened_at=current_session.opened_at if current_session else None,
                ready_items=ready_by_session.get(current_session.id, 0) if current_session else 0,
                ordered_items=ordered_by_session.get(current_session.id, 0)
                if current_session
                else 0,
            )
        )
    return items


@router.get("/{table_id}", response_model=TableDetailOut)
def table_detail(
    table_id: uuid.UUID,
    current: CurrentStaff = Depends(get_current_staff),
    session: Session = Depends(get_session),
) -> TableDetailOut:
    """Chi tiết bàn: phiên OPEN hiện tại (nếu có) + toàn bộ order của phiên đó,
    kèm tên món/thành tiền. Bàn không có phiên mở -> current_session=null, orders=[]."""
    table = session.get(RestaurantTable, table_id)
    if table is None or table.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")

    open_session = (
        session.execute(
            select(TableSession)
            .where(TableSession.table_id == table.id, TableSession.status == "OPEN")
            .order_by(TableSession.opened_at.desc())
        )
        .scalars()
        .first()
    )
    orders: list[Order] = []
    if open_session is not None:
        orders = (
            session.execute(
                select(Order)
                .where(Order.table_session_id == open_session.id)
                .order_by(Order.created_at)
            )
            .scalars()
            .all()
        )

    return TableDetailOut(
        id=table.id,
        code=table.code,
        seats=table.seats,
        status=table.status,
        area_id=table.area_id,
        area_name=table.area_name,
        merged_into_table_id=table.merged_into_table_id,
        current_session=TableSessionOut.model_validate(open_session) if open_session else None,
        orders=[build_order_detail(session, order) for order in orders],
    )


def _ensure_code_free(
    session: Session, code: str, outlet_id: uuid.UUID, exclude_id: uuid.UUID | None = None
) -> None:
    """Bàn xóa mềm đã đổi sang mã "(đã xóa ...)" nên không còn chiếm mã cũ."""
    stmt = select(RestaurantTable.id).where(
        RestaurantTable.outlet_id == outlet_id, RestaurantTable.code == code
    )
    if exclude_id is not None:
        stmt = stmt.where(RestaurantTable.id != exclude_id)
    if session.execute(stmt).first() is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=f"Bàn '{code}' đã tồn tại")


def _check_area(session: Session, area_id: uuid.UUID, outlet_id: uuid.UUID) -> None:
    area = session.get(TableArea, area_id)
    if area is None or area.outlet_id != outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy khu")
    if not area.is_active:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Khu đang bị ẩn")


# Số ghế cho phép theo kiểu bàn; khớp TABLE_KINDS ở frontend/src/components/floor.ts.
SHAPE_SEATS = {
    "RECT": {2, 4, 6, 8, 10, 12},
    "ROUND": {2, 4, 6, 8, 10, 12},
    "BOOTH": {2, 4, 6},
    "STOOL": {1},
}


def footprint(seats: int, rotated: bool = False, shape: str = "RECT") -> tuple[int, int]:
    """Số ô bàn chiếm trên lưới (rộng, cao); khớp floorSizeOf ở frontend/src/components/floor.ts."""
    if shape == "STOOL":
        return (1, 1)
    if shape == "ROUND":  # bàn tròn không xoay
        side = 2 if seats <= 4 else 3 if seats <= 8 else 4
        return (side, side)
    w, h = (2 if seats <= 4 else 4 if seats <= 8 else 6), 2
    return (h, w) if rotated else (w, h)


def _check_shape_seats(shape: str, seats: int) -> None:
    if seats not in SHAPE_SEATS[shape]:
        allowed = ", ".join(str(n) for n in sorted(SHAPE_SEATS[shape]))
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Kiểu bàn này chỉ có {allowed} chỗ",
        )


def _ensure_spot_free(
    session: Session,
    *,
    outlet_id: uuid.UUID,
    area_id: uuid.UUID,
    x: int,
    y: int,
    seats: int,
    rotated: bool = False,
    shape: str = "RECT",
    exclude_id: uuid.UUID | None = None,
) -> None:
    """Hai bàn cùng khu không được đè lên nhau trên mặt bằng."""
    w, h = footprint(seats, rotated, shape)
    stmt = select(RestaurantTable).where(
        RestaurantTable.outlet_id == outlet_id,
        RestaurantTable.area_id == area_id,
        RestaurantTable.is_active.is_(True),
        RestaurantTable.pos_x.is_not(None),
        RestaurantTable.pos_y.is_not(None),
    )
    if exclude_id is not None:
        stmt = stmt.where(RestaurantTable.id != exclude_id)
    for other in session.scalars(stmt):
        ow, oh = footprint(other.seats, other.rotated, other.shape)
        overlap_x = x < other.pos_x + ow and other.pos_x < x + w
        if overlap_x and y < other.pos_y + oh and other.pos_y < y + h:
            raise HTTPException(
                status.HTTP_409_CONFLICT, detail=f"Vị trí này đè lên bàn {other.code}"
            )


_AUTO_CODE = re.compile(r"^B(\d+)$")


def _archived_code(table: RestaurantTable) -> str:
    """Mã cho bàn đã xóa mềm: nhả mã cũ (B3) để bàn mới hoặc hoàn tác dùng lại; vẫn đọc được."""
    suffix = f" (đã xóa {table.id.hex[:6]})"
    return table.code[: 50 - len(suffix)] + suffix


def _publish_layout_changed(outlet_id: uuid.UUID, table_id: uuid.UUID) -> None:
    manager.publish(outlet_id, "tables", "TABLE_LAYOUT_CHANGED", {"table_id": str(table_id)})


@router.post("", response_model=TableOut, status_code=status.HTTP_201_CREATED)
def create_table(
    payload: TableCreate,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_LAYOUT_MANAGE)),
    session: Session = Depends(get_session),
) -> TableOut:
    """Thêm bàn mới (AVAILABLE) vào một khu, tại ô lưới `pos_x`, `pos_y`. Không gửi `code` thì
    server đặt B{n} với n nhỏ nhất chưa dùng (kể cả mã của bàn đã xóa mềm)."""
    endpoint = "POST /api/v1/tables"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_201_CREATED:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return TableOut.model_validate_json(existing.response_body)

    _check_area(session, payload.area_id, current.outlet_id)
    _check_shape_seats(payload.shape, payload.seats)
    _ensure_spot_free(
        session,
        outlet_id=current.outlet_id,
        area_id=payload.area_id,
        x=payload.pos_x,
        y=payload.pos_y,
        seats=payload.seats,
        rotated=payload.rotated,
        shape=payload.shape,
    )
    code = payload.code
    if code is None:
        used = set(
            session.scalars(
                select(RestaurantTable.code).where(RestaurantTable.outlet_id == current.outlet_id)
            )
        )
        n = 1
        while f"B{n}" in used:
            n += 1
        code = f"B{n}"
    else:
        _ensure_code_free(session, code, current.outlet_id)

    table = RestaurantTable(
        outlet_id=current.outlet_id,
        code=code,
        seats=payload.seats,
        status="AVAILABLE",
        area_id=payload.area_id,
        pos_x=payload.pos_x,
        pos_y=payload.pos_y,
        rotated=payload.rotated,
        shape=payload.shape,
    )
    session.add(table)
    try:
        session.flush()
    except IntegrityError:  # hai admin cùng tự đặt mã một lúc
        session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Mã bàn vừa bị trùng, hãy thử lại")
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="TABLE_CREATED",
        entity_type="table",
        entity_id=table.id,
        payload={
            "code": code,
            "seats": payload.seats,
            "area_id": payload.area_id,
            "pos_x": payload.pos_x,
            "pos_y": payload.pos_y,
            "rotated": payload.rotated,
            "shape": payload.shape,
        },
    )
    session.refresh(table)
    result = TableOut.model_validate(table)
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
    _publish_layout_changed(current.outlet_id, table.id)
    return result


@router.post("/renumber", response_model=TableRenumberOut)
def renumber_tables(
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_LAYOUT_MANAGE)),
    session: Session = Depends(get_session),
) -> TableRenumberOut:
    """Đánh lại mã bàn dạng B<số> thành B1..Bn liên tục, theo tầng (thứ tự tầng) rồi vị trí trên
    mặt bằng (trên xuống, trái sang); bàn chưa xếp chỗ xếp sau. Bàn mã tự đặt (vd "VIP1") giữ
    nguyên. Chỉ chạy khi không bàn nào đang có khách, để phục vụ không bị lẫn số bàn giữa ca."""
    tables = list(
        session.scalars(
            select(RestaurantTable)
            .where(RestaurantTable.outlet_id == current.outlet_id)
            .with_for_update()
        )
    )
    active = [t for t in tables if t.is_active]
    if any(t.status != "AVAILABLE" or t.merged_into_table_id for t in active):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Còn bàn đang có khách hoặc chưa dọn. Đánh số lại khi mọi bàn đều trống",
        )
    area_order = {
        a.id: (a.sort_order, a.name)
        for a in session.scalars(select(TableArea).where(TableArea.outlet_id == current.outlet_id))
    }
    custom = {t.code for t in active if not _AUTO_CODE.match(t.code)}
    auto = [t for t in active if _AUTO_CODE.match(t.code)]

    def place(t: RestaurantTable):
        placed = t.area_id is not None and t.pos_x is not None and t.pos_y is not None
        area = area_order.get(t.area_id, (10**6, "")) if t.area_id else (10**6, "")
        number = int(_AUTO_CODE.match(t.code).group(1))
        return (not placed, area, t.pos_y or 0, t.pos_x or 0, number)

    auto.sort(key=place)
    targets: dict[uuid.UUID, str] = {}
    n = 0
    for t in auto:
        n += 1
        while f"B{n}" in custom:  # mã tự đặt trùng dạng B<số> thì bỏ qua số đó
            n += 1
        targets[t.id] = f"B{n}"
    changed = [t for t in auto if t.code != targets[t.id]]
    # Bàn đã xóa mềm còn giữ mã kiểu cũ (trước khi có _archived_code) thì nhả mã ra.
    taken = set(targets.values())
    stale = [t for t in tables if not t.is_active and t.code in taken]
    if not changed and not stale:
        return TableRenumberOut(renumbered=0)
    mapping = {t.code: targets[t.id] for t in changed}  # mã cũ -> mã mới, cho audit
    # Đổi qua mã tạm trước để không vướng unique (outlet_id, code) khi hoán đổi B2 <-> B3.
    for t in changed:
        t.code = f"~{t.id.hex}"
    for t in stale:
        t.code = _archived_code(t)
    session.flush()
    for t in changed:
        t.code = targets[t.id]
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="TABLES_RENUMBERED",
        entity_type="outlet",
        entity_id=current.outlet_id,
        payload={"codes": mapping},
    )
    session.commit()
    manager.publish(current.outlet_id, "tables", "TABLE_LAYOUT_CHANGED", {"table_id": None})
    return TableRenumberOut(renumbered=len(changed))


@router.patch("/{table_id}", response_model=TableOut)
def update_table(
    table_id: uuid.UUID,
    payload: TableUpdate,
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_LAYOUT_MANAGE)),
    session: Session = Depends(get_session),
) -> TableOut:
    """Sửa bàn: khu (`area_id: null` = bỏ ra khỏi khu), mã, số ghế, vị trí; `is_active: false` =
    xóa mềm. Dựng layout xong mới vận hành nên bàn không còn AVAILABLE thì không đổi được mã, số
    ghế, vị trí, khu (trừ lần xếp chỗ đầu tiên cho trường còn trống) và không xóa được."""
    changes = payload.model_dump(exclude_unset=True)
    if not changes or any(v is None for k, v in changes.items() if k != "area_id"):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Cần ít nhất 1 trường; chỉ area_id được null",
        )
    table = _lock_table(session, table_id)
    if table is None or table.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")

    if changes.get("area_id") is not None:
        _check_area(session, changes["area_id"], current.outlet_id)
    deactivate = changes.pop("is_active", None) is False
    diff = {f: v for f, v in changes.items() if getattr(table, f) != v}
    if "code" in diff:
        _ensure_code_free(session, diff["code"], current.outlet_id, exclude_id=table.id)
    if table.status != "AVAILABLE":
        locked = {"code", "seats", "shape"} & diff.keys()
        # Chỉ bàn chưa từng đặt lên mặt bằng mới được xếp chỗ lần đầu khi đang dùng; miễn theo
        # từng trường thì gỡ tầng lúc bàn trống rồi gán tầng khác lúc có khách sẽ lọt (review Q6).
        placed = table.pos_x is not None or table.pos_y is not None
        moved = {"area_id", "pos_x", "pos_y", "rotated"} & diff.keys() if placed else set()
        if deactivate or locked or moved:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                detail=(
                    "Bàn đang được dùng, không đổi vị trí, tầng, số ghế, kiểu bàn, mã hoặc xóa được"
                ),
            )
    if deactivate and _merged_tables(session, table.id):
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Bàn đang được dùng, không xóa được")
    if not deactivate and {"seats", "shape"} & diff.keys():
        _check_shape_seats(diff.get("shape", table.shape), diff.get("seats", table.seats))
    if not deactivate and {"area_id", "pos_x", "pos_y", "seats", "rotated", "shape"} & diff.keys():
        fields = ("area_id", "pos_x", "pos_y", "seats", "rotated", "shape")
        after = {f: diff.get(f, getattr(table, f)) for f in fields}
        if None not in (after["area_id"], after["pos_x"], after["pos_y"]):
            _ensure_spot_free(
                session,
                outlet_id=current.outlet_id,
                area_id=after["area_id"],
                x=after["pos_x"],
                y=after["pos_y"],
                seats=after["seats"],
                rotated=after["rotated"],
                shape=after["shape"],
                exclude_id=table.id,
            )

    if not diff and not deactivate:
        return TableOut.model_validate(table)

    before = {f: getattr(table, f) for f in diff}
    if "area_id" in diff:
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="TABLE_AREA_CHANGED",
            entity_type="table",
            entity_id=table.id,
            payload={"from": before["area_id"], "to": diff["area_id"]},
        )
    other = {f: {"before": before[f], "after": v} for f, v in diff.items() if f != "area_id"}
    if other:
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="TABLE_UPDATED",
            entity_type="table",
            entity_id=table.id,
            payload=other,
        )
    if deactivate:
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="TABLE_DEACTIVATED",
            entity_type="table",
            entity_id=table.id,
            payload={"code": table.code},
        )
        table.is_active = False
        table.code = _archived_code(table)
    for field, value in diff.items():
        setattr(table, field, value)
    try:
        session.commit()
    except IntegrityError:  # đổi mã trùng với bàn vừa được tạo ở máy khác
        session.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Mã bàn vừa bị trùng, hãy thử lại")
    session.refresh(table)
    _publish_layout_changed(current.outlet_id, table.id)
    return TableOut.model_validate(table)


@router.post("/{table_id}/transfer", response_model=TableTransferOut)
def transfer_table(
    table_id: uuid.UUID,
    payload: TableTransferRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_TRANSFER)),
    session: Session = Depends(get_session),
) -> TableTransferOut:
    """Chuyển khách sang bàn khác: cả phiên bàn đi theo, gồm mọi đơn, món, phiếu bếp, ưu đãi
    và mã QR (đều gắn với phiên nên không phải sửa từng thứ). Bàn đích phải trống hoặc đặt
    trước và đủ chỗ cho số khách của phiên (BR-TT-014; người có quyền OVERRIDE vượt được nếu
    ghi lý do). Bàn cũ về AVAILABLE ngay (BR-TT-010). Bàn đang chờ thanh toán thì không
    chuyển, tránh lệch hóa đơn đã in."""
    endpoint = f"POST /api/v1/tables/{table_id}/transfer"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_200_OK:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return TableTransferOut.model_validate_json(existing.response_body)

    if payload.target_table_id == table_id:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Bàn đích phải khác bàn hiện tại"
        )
    # Khóa theo thứ tự id: hai lần chuyển chéo nhau đồng thời không khóa chờ nhau mãi.
    locked = {}
    for locked_id in sorted((table_id, payload.target_table_id), key=str):
        locked[locked_id] = _lock_table(session, locked_id)
    source, target = locked[table_id], locked[payload.target_table_id]
    if source is None or source.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")
    if target is None or target.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn đích")
    if source.status != "OCCUPIED":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Bàn đang ở trạng thái '{source.status}', chỉ chuyển được bàn đang có khách",
        )
    if target.status not in _OPENABLE_STATUSES:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Bàn đích đang ở trạng thái '{target.status}', phải là bàn trống",
        )
    if _merged_tables(session, source.id):
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="Bàn đang có bàn khác gộp vào, không chuyển được"
        )
    table_session = session.execute(
        select(TableSession)
        .where(TableSession.table_id == source.id, TableSession.status == "OPEN")
        .with_for_update()
    ).scalar_one_or_none()
    if table_session is None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Bàn không có phiên đang mở")
    over_capacity = table_session.guest_count > target.seats
    if over_capacity:
        if payload.capacity_override_reason is None:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                detail=(
                    f"Bàn {target.code} chỉ có {target.seats} chỗ, phiên đang có "
                    f"{table_session.guest_count} khách"
                ),
            )
        if not role_has(session, current.outlet_id, current.role, Permission.OVERRIDE):
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, detail="Vai trò này không được chuyển vượt sức chứa"
            )

    table_session.table_id = target.id
    target.status = "OCCUPIED"
    # BR-TT-010: bàn nguồn trống ngay để xếp khách khác.
    source.status = "AVAILABLE"
    session.flush()

    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="TABLE_TRANSFERRED",
        entity_type="table_session",
        entity_id=table_session.id,
        payload={
            "from_table_id": str(source.id),
            "from_table_code": source.code,
            "to_table_id": str(target.id),
            "to_table_code": target.code,
            "guest_count": table_session.guest_count,
            "target_seats": target.seats,
            "capacity_override_reason": payload.capacity_override_reason if over_capacity else None,
        },
    )
    result = TableTransferOut(
        table_session_id=table_session.id,
        from_table=TableOut.model_validate(source),
        to_table=TableOut.model_validate(target),
    )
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

    manager.publish(
        current.outlet_id,
        "tables",
        "TABLE_TRANSFERRED",
        {
            "table_session_id": str(table_session.id),
            "from_table_id": str(source.id),
            "to_table_id": str(target.id),
        },
    )
    for table in (source, target):
        manager.publish(
            current.outlet_id,
            "tables",
            "TABLE_STATUS_CHANGED",
            {"table_id": str(table.id), "status": table.status},
        )
    # Màn bếp hiện mã bàn trên phiếu: báo tải lại (màn bếp chỉ nghe các event có sẵn).
    manager.publish(
        current.outlet_id,
        "kitchen",
        "KITCHEN_QUEUE_UPDATED",
        {"order_id": None, "items_sent": 0, "reason": "TABLE_TRANSFERRED"},
    )
    return result


def _merged_tables(session: Session, primary_id: uuid.UUID) -> list[RestaurantTable]:
    return list(
        session.scalars(
            select(RestaurantTable).where(RestaurantTable.merged_into_table_id == primary_id)
        )
    )


def _open_session(session: Session, table_id: uuid.UUID) -> TableSession | None:
    return session.execute(
        select(TableSession)
        .where(TableSession.table_id == table_id, TableSession.status == "OPEN")
        .with_for_update()
    ).scalar_one_or_none()


def _open_orders(session: Session, table_session_id: uuid.UUID) -> list[Order]:
    return list(
        session.scalars(
            select(Order)
            .where(
                Order.table_session_id == table_session_id,
                Order.status.in_(_MERGEABLE_ORDER_STATUSES),
            )
            .order_by(Order.created_at, Order.id)
            .with_for_update()
        )
    )


_MERGEABLE_ORDER_STATUSES = ("NEW", "SENT", "SERVED")
_IN_KITCHEN_ITEM_STATUSES = ("SENT", "ACCEPTED", "PREPARING", "READY", "PICKED_UP", "REFIRED")


@router.post("/{table_id}/merge", response_model=TableMergeOut)
def merge_tables(
    table_id: uuid.UUID,
    payload: TableMergeRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_TRANSFER)),
    session: Session = Depends(get_session),
) -> TableMergeOut:
    """Gộp các bàn trong `table_ids` vào bàn chính (bàn trong URL): một phiên, một đơn, một
    hóa đơn. Món của bàn phụ chuyển sang đơn của bàn chính (phiếu bếp đi theo món), phiên
    bàn phụ đóng, mã QR của bàn phụ hết dùng. Bàn phụ sang MERGED, trỏ về bàn chính; khi bàn
    chính thanh toán thì bàn phụ cùng sang CLEANING.

    Bàn phụ có thể đang có khách hoặc đang trống (kê thêm bàn). Bàn đang chờ thanh toán,
    đang dọn hoặc đã gộp thì không gộp được. Đơn bàn phụ đang áp ưu đãi thì phải gỡ trước,
    vì điều kiện ưu đãi tính trên hóa đơn mới sẽ khác."""
    endpoint = f"POST /api/v1/tables/{table_id}/merge"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_200_OK:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return TableMergeOut.model_validate_json(existing.response_body)

    secondary_ids = payload.table_ids
    if len(set(secondary_ids)) != len(secondary_ids) or table_id in secondary_ids:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Danh sách bàn bị trùng hoặc có chính bàn đang gộp vào",
        )
    # Khóa theo thứ tự id như chuyển bàn, để các thao tác chéo nhau không khóa chờ nhau.
    locked = {}
    for locked_id in sorted((table_id, *secondary_ids), key=str):
        locked[locked_id] = _lock_table(session, locked_id)
    primary = locked[table_id]
    if primary is None or primary.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")
    if primary.status != "OCCUPIED":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Bàn chính đang ở trạng thái '{primary.status}', phải đang có khách",
        )
    primary_session = _open_session(session, primary.id)
    if primary_session is None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Bàn chính không có phiên đang mở")

    secondaries = []
    for secondary_id in secondary_ids:
        table = locked[secondary_id]
        if table is None or table.outlet_id != current.outlet_id:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND, detail=f"Không tìm thấy bàn {secondary_id}"
            )
        if table.status not in ("OCCUPIED", *_OPENABLE_STATUSES):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                detail=f"Bàn {table.code} đang ở trạng thái '{table.status}', không gộp được",
            )
        if _merged_tables(session, table.id):
            raise HTTPException(
                status.HTTP_409_CONFLICT, detail=f"Bàn {table.code} đang có bàn khác gộp vào"
            )
        secondaries.append(table)

    orders = _open_orders(session, primary_session.id)
    target = orders[0] if orders else None
    moving: list[Order] = []
    closing_sessions: list[TableSession] = []
    for table in secondaries:
        table_session = _open_session(session, table.id) if table.status == "OCCUPIED" else None
        if table_session is None:
            continue
        for order in _open_orders(session, table_session.id):
            if active_order_reward(session, order.id) is not None:
                raise HTTPException(
                    status.HTTP_409_CONFLICT,
                    detail=f"Đơn của bàn {table.code} đang áp ưu đãi, hãy gỡ trước khi gộp",
                )
            moving.append(order)
        closing_sessions.append(table_session)

    if target is None and moving:
        # Bàn chính chưa có đơn: lấy luôn đơn đầu tiên của bàn phụ làm đơn chung.
        target = moving.pop(0)
        target.table_session_id = primary_session.id
    for order in moving:
        for item in list(order.items):
            item.order_id = target.id
        order.status = "CLOSED"
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="ORDER_MERGED",
            entity_type="order",
            entity_id=order.id,
            payload={"into_order_id": str(target.id)},
        )
        if target.customer_id is None and order.customer_id is not None:
            target.customer_id = order.customer_id

    now = datetime.now(timezone.utc)
    for table_session in closing_sessions:
        primary_session.guest_count += table_session.guest_count
        table_session.status = "CLOSED"
        table_session.closed_at = now
        table_session.qr_session_token = None
        table_session.qr_expires_at = None
    for table in secondaries:
        table.status = "MERGED"
        table.merged_into_table_id = primary.id
    session.flush()

    if target is not None and (moving or target.table_session_id == primary_session.id):
        session.expire(target, ["items"])
        live = [item for item in target.items if item.status != "VOIDED"]
        if target.status in ("NEW", "SERVED") and any(
            item.status in _IN_KITCHEN_ITEM_STATUSES for item in live
        ):
            target.status = "SENT"
        target.current_version += 1
        session.flush()
        session.add(
            OrderVersion(
                order_id=target.id,
                version_number=target.current_version,
                snapshot=_snapshot_order(target),
                created_by_staff_id=current.id,
            )
        )

    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="TABLE_MERGED",
        entity_type="table_session",
        entity_id=primary_session.id,
        payload={
            "table_id": str(primary.id),
            "table_code": primary.code,
            "merged_table_codes": [table.code for table in secondaries],
            "order_id": str(target.id) if target else None,
        },
    )
    result = TableMergeOut(
        table_session_id=primary_session.id,
        table=TableOut.model_validate(primary),
        merged_tables=[TableOut.model_validate(table) for table in secondaries],
        order_id=target.id if target else None,
    )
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

    manager.publish(
        current.outlet_id,
        "tables",
        "TABLE_MERGED",
        {
            "table_id": str(primary.id),
            "table_session_id": str(primary_session.id),
            "merged_table_ids": [str(table.id) for table in secondaries],
        },
    )
    for table in secondaries:
        manager.publish(
            current.outlet_id,
            "tables",
            "TABLE_STATUS_CHANGED",
            {"table_id": str(table.id), "status": table.status},
        )
    if target is not None:
        manager.publish(
            current.outlet_id,
            "tables",
            "ORDER_UPDATED",
            {
                "order_id": str(target.id),
                "table_id": str(primary.id),
                "table_session_id": str(primary_session.id),
                "status": target.status,
                "current_version": target.current_version,
                "reason": "TABLES_MERGED",
                "item_id": None,
            },
        )
        manager.publish(
            current.outlet_id,
            "kitchen",
            "KITCHEN_QUEUE_UPDATED",
            {"order_id": str(target.id), "items_sent": 0, "reason": "TABLES_MERGED"},
        )
    return result


@router.post("/{table_id}/mark-clean", response_model=TableOut)
def mark_table_clean(
    table_id: uuid.UUID,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_MARK_CLEAN)),
    session: Session = Depends(get_session),
) -> TableOut:
    """CLEANING -> AVAILABLE. Chỉ bàn đang CLEANING mới xác nhận dọn xong được."""
    endpoint = f"POST /api/v1/tables/{table_id}/mark-clean"
    request_hash = hash_request_body({"table_id": str(table_id)})

    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_200_OK:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return TableOut.model_validate_json(existing.response_body)

    table = _lock_table(session, table_id)
    if table is None or table.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")
    if table.status != "CLEANING":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail=f"Bàn đang ở trạng thái '{table.status}', phải ở CLEANING mới xác nhận dọn xong",
        )

    table.status = "AVAILABLE"
    session.flush()

    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="TABLE_CLEANED",
        entity_type="restaurant_table",
        entity_id=table.id,
    )

    result = TableOut.model_validate(table)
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
    manager.publish(
        current.outlet_id,
        "tables",
        "TABLE_STATUS_CHANGED",
        {"table_id": str(table.id), "status": "AVAILABLE"},
    )
    return result


def _table_with_open_session(
    session: Session, table_id: uuid.UUID, current: CurrentStaff
) -> tuple[RestaurantTable, TableSession]:
    """Khóa bàn rồi phiên đang mở (thứ tự khóa: bàn → phiên → đơn). Bàn phụ đã gộp vào bàn khác
    thì phải thao tác ở bàn chính."""
    table = _lock_table(session, table_id)
    if table is None or table.outlet_id != current.outlet_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy bàn")
    if table.merged_into_table_id is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Bàn đã gộp vào bàn khác, hãy thao tác ở bàn chính",
        )
    table_session = _open_session(session, table.id)
    if table_session is None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Bàn không có phiên đang mở")
    return table, table_session


@router.patch("/{table_id}/session", response_model=TableSessionOut)
def update_table_session(
    table_id: uuid.UUID,
    payload: UpdateSessionRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_OPEN)),
    session: Session = Depends(get_session),
) -> TableSessionOut:
    """Sửa số khách của phiên đang mở (thêm hoặc bớt người). Số khách dùng khi chia đều tiền."""
    endpoint = f"PATCH /api/v1/tables/{table_id}/session"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_200_OK:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return TableSessionOut.model_validate_json(existing.response_body)

    table, table_session = _table_with_open_session(session, table_id, current)
    before = table_session.guest_count
    if payload.guest_count != before:
        table_session.guest_count = payload.guest_count
        session.flush()
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="TABLE_SESSION_UPDATED",
            entity_type="table_session",
            entity_id=table_session.id,
            payload={
                "table_id": str(table.id),
                "guest_count": {"before": before, "after": payload.guest_count},
            },
        )
    result = TableSessionOut.model_validate(table_session)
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
    manager.publish(
        current.outlet_id,
        "tables",
        "TABLE_SESSION_UPDATED",
        {
            "table_id": str(table.id),
            "table_session_id": str(table_session.id),
            "guest_count": table_session.guest_count,
        },
    )
    return result


@router.post("/{table_id}/session/cancel", response_model=TableOut)
def cancel_table_session(
    table_id: uuid.UUID,
    payload: CancelSessionRequest,
    idempotency_key: str = Depends(require_idempotency_key),
    current: CurrentStaff = Depends(require_permission(Permission.TABLE_OPEN)),
    session: Session = Depends(get_session),
) -> TableOut:
    """Hủy phiên khi khách về trước khi gọi món: chỉ khi chưa có món nào còn hiệu lực và chưa thu
    tiền. Phiên đóng (mã QR của phiên hết hiệu lực), đơn rỗng đóng, bàn và các bàn phụ đã gộp về
    AVAILABLE. Đã có món thì dùng hủy món hoặc thanh toán."""
    endpoint = f"POST /api/v1/tables/{table_id}/session/cancel"
    request_hash = hash_request_body(payload.model_dump(mode="json"))
    existing = get_idempotent_response(
        session, key=idempotency_key, endpoint=endpoint, request_hash=request_hash
    )
    if existing is not None:
        if existing.response_status != status.HTTP_200_OK:
            raise HTTPException(existing.response_status, detail=existing.response_body)
        return TableOut.model_validate_json(existing.response_body)

    table, table_session = _table_with_open_session(session, table_id, current)
    orders = list(
        session.scalars(
            select(Order)
            .where(Order.table_session_id == table_session.id)
            .options(selectinload(Order.items))
            .with_for_update()
        )
    )
    if any(item.status != "VOIDED" for order in orders for item in order.items):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="Phiên đã có món, hãy hủy món hoặc thanh toán thay vì hủy phiên",
        )
    if any(has_collected_payment(session, order.id) for order in orders):
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Phiên đã thu tiền, không hủy được")

    now = datetime.now(timezone.utc)
    for order in orders:
        order.status = "CLOSED"
    table_session.status = "CLOSED"
    table_session.closed_at = now
    table_session.pending_member_phone = None
    table.status = "AVAILABLE"
    released = list(
        session.scalars(
            select(RestaurantTable)
            .where(RestaurantTable.merged_into_table_id == table.id)
            .with_for_update()
        )
    )
    for merged in released:
        merged.status = "AVAILABLE"
        merged.merged_into_table_id = None
    session.flush()
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="TABLE_SESSION_CANCELLED",
        entity_type="table_session",
        entity_id=table_session.id,
        payload={
            "table_id": str(table.id),
            "reason": payload.reason,
            "orders_closed": [str(order.id) for order in orders],
            "released_tables": [str(merged.id) for merged in released],
        },
    )
    result = TableOut.model_validate(table)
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
    for changed in (table, *released):
        manager.publish(
            current.outlet_id,
            "tables",
            "TABLE_SESSION_CANCELLED",
            {"table_id": str(changed.id), "status": changed.status},
        )
    return result
