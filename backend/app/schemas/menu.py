"""Pydantic schemas cho Menu: GET /menu (BE-S1-08) + quản lý món (tạo/sửa) + nhóm món."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

# Ảnh món hiện trên trang QR công khai: chỉ nhận https:// hoặc đường dẫn cùng site
# ("/menu-images/..."), không có khoảng trắng hay ký tự đóng thuộc tính HTML.
IMAGE_URL_PATTERN = r"^(https://|/)[^\s\"'<>]*$"

# Thứ tự ra món: khai vị/đồ uống ra trước, món chính ra cùng lúc, tráng miệng ra sau món chính.
MenuCourse = Literal["STARTER", "MAIN", "DESSERT"]


class MenuItemOut(BaseModel):
    id: uuid.UUID
    name: str
    price: Decimal
    is_available: bool
    station_id: uuid.UUID | None
    category_id: uuid.UUID | None
    image_url: str | None = None
    description: str | None = None
    prep_minutes: int = 10
    course: str = "MAIN"
    has_modifiers: bool = False  # true thì POS gọi GET /menu/{id}/modifiers để hiện tùy chọn

    model_config = {"from_attributes": True}


class MenuItemCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    price: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    station_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    is_available: bool = True
    image_url: str | None = Field(default=None, max_length=500, pattern=IMAGE_URL_PATTERN)
    description: str | None = Field(default=None, max_length=1000)
    prep_minutes: int = Field(default=10, ge=1, le=240)
    course: MenuCourse = "MAIN"


class MenuItemUpdate(BaseModel):
    """PATCH: chỉ field nào gửi lên mới được đổi. `station_id: null` /
    `category_id: null` = bỏ gán; `image_url`/`description: null` = xóa; `prep_minutes`
    (phút, 1..240) và `course` không được null; không gửi field = giữ nguyên."""

    name: str | None = Field(default=None, min_length=1, max_length=255)
    price: Decimal | None = Field(default=None, gt=0, max_digits=12, decimal_places=2)
    station_id: uuid.UUID | None = None
    category_id: uuid.UUID | None = None
    is_available: bool | None = None
    image_url: str | None = Field(default=None, max_length=500, pattern=IMAGE_URL_PATTERN)
    description: str | None = Field(default=None, max_length=1000)
    prep_minutes: int | None = Field(default=None, ge=1, le=240)
    course: MenuCourse | None = None


class MenuCategoryOut(BaseModel):
    id: uuid.UUID
    name: str
    sort_order: int
    is_active: bool

    model_config = {"from_attributes": True}


class MenuCategoryCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    sort_order: int = Field(default=0, ge=0, le=10_000)
    is_active: bool = True


class MenuCategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    sort_order: int | None = Field(default=None, ge=0, le=10_000)
    is_active: bool | None = None


class MenuCategoryOrder(BaseModel):
    """Thứ tự mới của toàn bộ nhóm món (kéo thả): id theo thứ tự hiển thị từ trên xuống."""

    ids: list[uuid.UUID] = Field(min_length=1, max_length=500)


class ModifierOptionOut(BaseModel):
    id: uuid.UUID
    name: str
    price_delta: Decimal
    is_available: bool
    sort_order: int

    model_config = {"from_attributes": True}


class ModifierGroupOut(BaseModel):
    id: uuid.UUID
    name: str
    min_select: int
    max_select: int
    sort_order: int
    is_active: bool
    options: list[ModifierOptionOut] = []

    model_config = {"from_attributes": True}


class ModifierOptionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    price_delta: Decimal = Field(default=Decimal("0"), ge=0, max_digits=12, decimal_places=2)
    sort_order: int = Field(default=0, ge=0, le=10_000)
    is_available: bool = True


class ModifierOptionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    price_delta: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    sort_order: int | None = Field(default=None, ge=0, le=10_000)
    is_available: bool | None = None


class ModifierGroupCreate(BaseModel):
    """Nhóm bắt buộc chọn 1 (Size): min_select=1, max_select=1.
    Nhóm tùy ý (Topping): min_select=0, max_select=số tối đa."""

    name: str = Field(min_length=1, max_length=100)
    min_select: int = Field(default=0, ge=0, le=20)
    max_select: int = Field(default=1, ge=1, le=20)
    sort_order: int = Field(default=0, ge=0, le=10_000)
    options: list[ModifierOptionCreate] = Field(min_length=1, max_length=30)


class ModifierGroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    min_select: int | None = Field(default=None, ge=0, le=20)
    max_select: int | None = Field(default=None, ge=1, le=20)
    sort_order: int | None = Field(default=None, ge=0, le=10_000)
    is_active: bool | None = None
