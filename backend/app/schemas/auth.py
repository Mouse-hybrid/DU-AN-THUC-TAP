"""Pydantic schemas cho auth (POST /api/v1/auth/login, /me, /change-password)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, Field

PASSWORD_MIN_CHARS = 8
# bcrypt chỉ dùng 72 byte đầu; dài hơn thì từ chối thay vì âm thầm cắt bớt.
PASSWORD_MAX_BYTES = 72


def _validate_new_password(value: str) -> str:
    if len(value) < PASSWORD_MIN_CHARS:
        raise ValueError(f"Mật khẩu phải có ít nhất {PASSWORD_MIN_CHARS} ký tự")
    if len(value.encode("utf-8")) > PASSWORD_MAX_BYTES:
        raise ValueError(f"Mật khẩu không được dài quá {PASSWORD_MAX_BYTES} byte")
    return value


NewPassword = Annotated[str, AfterValidator(_validate_new_password)]


class LoginRequest(BaseModel):
    username: str
    password: str


class StaffOut(BaseModel):
    id: uuid.UUID
    outlet_id: uuid.UUID
    username: str
    full_name: str
    role: str
    has_pin: bool = False

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in_minutes: int
    staff: StaffOut


class MeOut(StaffOut):
    """Nhân viên đang đăng nhập kèm danh sách quyền, để FE ẩn/hiện nút theo quyền."""

    permissions: list[str]


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: NewPassword


ApprovalAction = Literal[
    "ORDER_ITEM_VOID", "ORDER_ITEM_REFIRE", "PAYMENT_REFUND", "REWARD_OVERRIDE"
]


class SetPinRequest(BaseModel):
    """PIN 6 số (ADR 0004). Không nhận số lặp (000000) hay dãy liên tục (123456)."""

    current_password: str
    pin: str = Field(pattern=r"^\d{6}$")


class SetPinOut(BaseModel):
    has_pin: bool


class ApproveRequest(BaseModel):
    action: ApprovalAction
    entity_id: uuid.UUID
    approver_username: str = Field(min_length=1, max_length=100)
    pin: str = Field(pattern=r"^\d{6}$")


class ApproverOut(BaseModel):
    id: uuid.UUID
    full_name: str

    model_config = {"from_attributes": True}


class ApproveOut(BaseModel):
    """Gửi `approval_token` trong header `X-Approval-Token` của thao tác, trước `expires_at`."""

    approval_token: str
    expires_at: datetime
    approved_by: ApproverOut
