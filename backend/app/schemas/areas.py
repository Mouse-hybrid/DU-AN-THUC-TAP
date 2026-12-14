"""Pydantic schemas cho tầng/khu của nhà hàng (/api/v1/areas)."""

from __future__ import annotations

import uuid
from typing import Literal

from pydantic import BaseModel, Field

# Cỡ mặt bằng cho phép, theo ô lưới; khớp FLOOR_LIMITS ở frontend/src/components/floor.ts.
AREA_MIN_COLS, AREA_MAX_COLS = 8, 40
AREA_MIN_ROWS, AREA_MAX_ROWS = 6, 30


class DecorItem(BaseModel):
    """Một vật trang trí trên lưới mặt bằng (cùng lưới với bàn: pos_x/pos_y theo ô)."""

    kind: Literal["WALL", "DOOR", "PLANT", "BAR", "ZONE"]
    x: int = Field(ge=0, le=1000)
    y: int = Field(ge=0, le=1000)
    w: int = Field(ge=1, le=40)
    h: int = Field(ge=1, le=40)
    label: str | None = Field(default=None, max_length=40)  # tên khu (ZONE), vd "Khu VIP"
    # Lật hướng mở (DOOR): ngang thì mở xuống thay vì lên, dọc thì mở sang phải thay vì trái.
    # Cùng với đổi w/h, cửa xoay đủ 4 hướng.
    flip: bool | None = None


class AreaOut(BaseModel):
    """1 tầng/khu kèm số bàn theo trạng thái, cho màn 03 Tổng quan khu vực."""

    id: uuid.UUID
    name: str
    sort_order: int
    is_active: bool
    table_count: int = 0
    status_counts: dict[str, int] = {}
    decor: list[DecorItem] = []
    cols: int = 20
    rows: int = 12


class AreaCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = Field(default=0, ge=0, le=10000)


class AreaUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10000)
    is_active: bool | None = None
    decor: list[DecorItem] | None = Field(default=None, max_length=200)  # gửi [] để xóa hết
    cols: int | None = Field(default=None, ge=AREA_MIN_COLS, le=AREA_MAX_COLS)
    rows: int | None = Field(default=None, ge=AREA_MIN_ROWS, le=AREA_MAX_ROWS)
