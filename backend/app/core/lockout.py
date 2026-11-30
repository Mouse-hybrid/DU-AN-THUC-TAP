"""Khóa tạm sau nhiều lần sai (specs/004-duyet-pin US2, ADR 0004 P2-RFI-PIN, SEC-02).

Hai bộ đếm riêng trên dòng `staff`: `login` (mật khẩu) và `pin`. Sai `LOGIN_MAX_FAILED` lần
liên tiếp thì khóa `LOGIN_LOCK_MINUTES` phút. Đang khóa thì không đếm thêm, không gia hạn
(research R-3). Đúng một lần thì đếm lại từ 0.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import config
from app.core.audit import write_audit_log
from app.db.models import Staff

Kind = Literal["login", "pin"]

_COLUMNS = {
    "login": ("failed_login_count", "login_locked_until", "STAFF_LOGIN_LOCKED"),
    "pin": ("failed_pin_count", "pin_locked_until", "STAFF_PIN_LOCKED"),
}
_LABEL = {"login": "Tài khoản", "pin": "PIN"}


def _aware(value: datetime | None) -> datetime | None:
    if value is not None and value.tzinfo is None:  # SQLite trả datetime naive (UTC)
        return value.replace(tzinfo=timezone.utc)
    return value


def minutes_left(staff: Staff, kind: Kind, now: datetime | None = None) -> int:
    """Số phút còn khóa (làm tròn lên), 0 nếu không khóa."""
    until = _aware(getattr(staff, _COLUMNS[kind][1]))
    now = now or datetime.now(timezone.utc)
    if until is None or until <= now:
        return 0
    return max(1, math.ceil((until - now).total_seconds() / 60))


def raise_if_locked(staff: Staff, kind: Kind) -> None:
    left = minutes_left(staff, kind)
    if left:
        raise HTTPException(
            status.HTTP_423_LOCKED,
            detail=(f"{_LABEL[kind]} tạm khóa do nhập sai nhiều lần, thử lại sau {left} phút"),
        )


def _lock_row(session: Session, staff_id) -> Staff:
    return session.execute(
        select(Staff)
        .where(Staff.id == staff_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()


def record_failure(session: Session, staff: Staff, kind: Kind) -> Staff:
    """Tăng bộ đếm (khóa dòng); đủ ngưỡng thì khóa và ghi audit ngoại lệ. Người gọi tự commit,
    và phải commit trước khi trả lỗi để bộ đếm không bị rollback."""
    count_col, until_col, action = _COLUMNS[kind]
    staff = _lock_row(session, staff.id)
    if minutes_left(staff, kind):
        return staff
    count = getattr(staff, count_col) + 1
    setattr(staff, count_col, count)
    if count >= config.LOGIN_MAX_FAILED:
        setattr(
            staff,
            until_col,
            datetime.now(timezone.utc) + timedelta(minutes=config.LOGIN_LOCK_MINUTES),
        )
        setattr(staff, count_col, 0)
        write_audit_log(
            session,
            outlet_id=staff.outlet_id,
            staff_id=staff.id,
            action=action,
            entity_type="staff",
            entity_id=staff.id,
            payload={"minutes": config.LOGIN_LOCK_MINUTES, "failed": count},
        )
    return staff


def record_success(staff: Staff, kind: Kind) -> None:
    count_col, until_col, _ = _COLUMNS[kind]
    if getattr(staff, count_col) or getattr(staff, until_col) is not None:
        setattr(staff, count_col, 0)
        setattr(staff, until_col, None)


def clear(staff: Staff) -> None:
    for kind in ("login", "pin"):
        count_col, until_col, _ = _COLUMNS[kind]
        setattr(staff, count_col, 0)
        setattr(staff, until_col, None)
