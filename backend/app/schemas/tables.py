"""Pydantic schemas cho bàn: mở bàn (vertical slice bước 1), dashboard bàn, dọn bàn."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.orders import OrderDetailOut


class OpenSessionRequest(BaseModel):
    guest_count: int = Field(default=1, ge=1, le=100)


class UpdateSessionRequest(BaseModel):
    """Sửa số khách của phiên đang mở (specs/005-ban-va-don US2)."""

    guest_count: int = Field(ge=1, le=100)


class CancelSessionRequest(BaseModel):
    """Hủy phiên khi khách về trước khi gọi món (specs/005-ban-va-don US3)."""

    reason: str = Field(min_length=3, max_length=500)


class TableSessionOut(BaseModel):
    id: uuid.UUID
    table_id: uuid.UUID
    status: str
    guest_count: int
    opened_at: datetime

    model_config = {"from_attributes": True}


TableShape = Literal["RECT", "ROUND", "BOOTH", "STOOL"]
TableSeats = Literal[1, 2, 4, 6, 8, 10, 12]


class TableOut(BaseModel):
    id: uuid.UUID
    code: str
    seats: int
    status: str
    area_id: uuid.UUID | None = None
    area_name: str | None = None
    merged_into_table_id: uuid.UUID | None = None  # bàn đang gộp vào bàn nào (status MERGED)
    pos_x: int | None = None  # ô lưới trên mặt bằng; null = chưa xếp chỗ
    pos_y: int | None = None
    rotated: bool = False  # xoay dọc
    shape: str = "RECT"

    model_config = {"from_attributes": True}


class TableCreate(BaseModel):
    """Thêm bàn vào mặt bằng. `code` bỏ trống = server tự đặt B{n}."""

    code: str | None = Field(default=None, min_length=1, max_length=50)
    seats: TableSeats
    area_id: uuid.UUID
    pos_x: int = Field(ge=0, le=1000)
    pos_y: int = Field(ge=0, le=1000)
    rotated: bool = False
    shape: TableShape = "RECT"


class TableUpdate(BaseModel):
    """Sửa bàn, chỉ gồm các trường được gửi. `area_id: null` = bỏ bàn ra khỏi khu; các trường
    khác không được null. `is_active: false` = xóa mềm."""

    area_id: uuid.UUID | None = None
    code: str | None = Field(default=None, min_length=1, max_length=50)
    seats: TableSeats | None = None
    pos_x: int | None = Field(default=None, ge=0, le=1000)
    pos_y: int | None = Field(default=None, ge=0, le=1000)
    rotated: bool | None = None
    shape: TableShape | None = None
    is_active: Literal[False] | None = None


class TableTransferRequest(BaseModel):
    target_table_id: uuid.UUID
    # BR-TT-014: phiên có nhiều khách hơn số chỗ bàn đích thì bị chặn. Người có quyền OVERRIDE
    # (mặc định Supervisor) vẫn chuyển được nếu ghi lý do (vd kê thêm ghế); có ghi audit.
    capacity_override_reason: str | None = Field(default=None, min_length=3, max_length=500)


class TableTransferOut(BaseModel):
    table_session_id: uuid.UUID
    from_table: TableOut
    to_table: TableOut


class TableMergeRequest(BaseModel):
    """Các bàn gộp vào bàn trong URL (bàn chính)."""

    table_ids: list[uuid.UUID] = Field(min_length=1, max_length=10)


class TableRenumberOut(BaseModel):
    """Số bàn đã đổi mã khi đánh số lại (bàn mã tự đặt kiểu "VIP1" giữ nguyên)."""

    renumbered: int


class TableMergeOut(BaseModel):
    table_session_id: uuid.UUID
    table: TableOut
    merged_tables: list[TableOut]
    order_id: uuid.UUID | None  # đơn chung sau khi gộp, null nếu chưa bàn nào có đơn


class TableDashboardItem(BaseModel):
    """1 dòng của dashboard bàn: trạng thái bàn + phiên đang mở (nếu có)."""

    id: uuid.UUID
    code: str
    seats: int
    status: str
    area_id: uuid.UUID | None = None
    area_name: str | None = None
    merged_into_table_id: uuid.UUID | None = None
    pos_x: int | None = None
    pos_y: int | None = None
    rotated: bool = False
    shape: str = "RECT"
    current_session_id: uuid.UUID | None = None
    guest_count: int | None = None
    opened_at: datetime | None = None
    # Số phần món bếp đã làm xong, đang chờ phục vụ mang ra (món READY của phiên đang mở).
    ready_items: int = 0
    # Số dòng món đã gọi (trừ món đã hủy) của phiên đang mở; 0 = khách đã ngồi, chưa gọi món.
    ordered_items: int = 0


class TableDetailOut(TableOut):
    """Chi tiết 1 bàn (Figma screen-05): phiên đang mở + mọi order của phiên đó."""

    current_session: TableSessionOut | None = None
    orders: list[OrderDetailOut] = []
