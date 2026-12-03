"""Pydantic schemas cho GET /kitchen/queue và GET /kitchen/stations."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.orders import OrderItemModifierOut


class KitchenStationOut(BaseModel):
    id: uuid.UUID
    name: str
    is_active: bool

    model_config = {"from_attributes": True}


class KitchenStationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    is_active: bool = True


class KitchenStationUpdate(BaseModel):
    """Tắt trạm = `is_active: false` (không xóa, để món và phiếu bếp cũ giữ liên kết)."""

    name: str | None = Field(default=None, min_length=1, max_length=100)
    is_active: bool | None = None


class KitchenQueueEntryOut(BaseModel):
    """1 dòng trên màn hình bếp (KDS): món + bàn + trạng thái hàng đợi."""

    id: uuid.UUID
    order_id: uuid.UUID
    order_item_id: uuid.UUID
    table_code: str
    menu_item_name: str
    image_url: str | None = None  # ảnh món, để bếp nhận ra món trong một liếc
    quantity: int
    note: str | None
    modifiers: list[OrderItemModifierOut] = []
    station_id: uuid.UUID
    status: str  # trạng thái PHIẾU bếp: QUEUED | IN_PROGRESS | DONE | CANCELLED
    item_status: str  # trạng thái MÓN: SENT, PREPARING, READY, PICKED_UP, SERVED...
    priority: str = "NORMAL"  # RUSH > VIP > ALLERGY > NORMAL (specs/006)
    queued_at: datetime
    started_at: datetime | None
    done_at: datetime | None = None  # lúc bếp bấm xong món (màn 34: "xong lúc")
    # SLA (BRD BR-KDS-SLA-001..003): tính bằng giờ server, chỉ chạy khi món đang
    # nấu (IN_PROGRESS); món chưa bắt đầu nấu -> elapsed_minutes=null, NORMAL.
    elapsed_minutes: float | None = None
    sla_status: str = "NORMAL"  # NORMAL | WARNING | DELAYED | CRITICAL
    prep_minutes: int = 10
    # Gợi ý nấu (chỉ phiếu QUEUED; null ở phiếu khác): xem app/core/kitchen.plan_cooking.
    suggested_start_at: datetime | None = None
    # Giờ xong dự kiến: phiếu chờ = max(suggested_start_at, bây giờ) + prep_minutes;
    # đang nấu = started_at + prep_minutes; phiếu khác null. prep_minutes chụp lúc gửi bếp.
    eta_at: datetime | None = None
    batch_count: int = 1
    batch_quantity: int | None = None
    batch_tables: list[str] = []  # mã bàn trong mẻ gom, để KDS ghi "Gom 3 phần · bàn B1, B4"


class ExpeditorItemOut(BaseModel):
    order_id: uuid.UUID
    order_item_id: uuid.UUID
    menu_item_name: str
    quantity: int
    status: str
    priority: str
    note: str | None = None


class ExpeditorTableOut(BaseModel):
    """Một bàn trên màn điều phối. `state`: ALL_READY | PARTIAL_READY | IN_PROGRESS."""

    table_session_id: uuid.UUID
    table_code: str
    state: str
    ready_count: int
    total: int
    top_priority: str
    oldest_queued_at: datetime | None = None
    items: list[ExpeditorItemOut]
