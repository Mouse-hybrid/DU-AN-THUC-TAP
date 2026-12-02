"""Supervisor duyệt bằng PIN (specs/004-duyet-pin US1, US4; ADR 0004 P2-RFI-PIN).

- `grant_approval`: người duyệt nhập tên đăng nhập + PIN, cấp mã một lần, 60 giây, gắn với
  thao tác + đối tượng + người xin. DB chỉ lưu SHA-256 của mã (research R-1).
- `approval_gate(...)`: dependency cho API nhạy cảm. Có header `X-Approval-Token` thì kiểm mã
  (chưa tiêu); không có thì cần quyền như cũ, trừ khi `APPROVAL_PIN_REQUIRED=true`.
- `consume_approval`: tiêu mã ngay trước khi ghi audit của thao tác, trong cùng transaction,
  nên thao tác lỗi (rollback) thì mã vẫn dùng lại được.
"""

from __future__ import annotations

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from fastapi import Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import config, lockout
from app.core.audit import write_audit_log
from app.core.deps import CurrentStaff, get_current_staff
from app.core.permissions import Permission
from app.core.rbac import role_has
from app.core.security import verify_password
from app.db.base import get_session
from app.db.models import ApprovalGrant, Staff

ACTION_PERMISSION: dict[str, Permission] = {
    "ORDER_ITEM_VOID": Permission.OVERRIDE,
    "ORDER_ITEM_REFIRE": Permission.OVERRIDE,
    "PAYMENT_REFUND": Permission.PAYMENT_REFUND,
    "REWARD_OVERRIDE": Permission.OVERRIDE,
}

INVALID_TOKEN = "Mã duyệt không hợp lệ hoặc đã hết hạn"
APPROVAL_REQUIRED = "Cần quản lý duyệt bằng PIN"


def is_weak_pin(pin: str) -> bool:
    """Một chữ số lặp (000000) hoặc dãy tăng/giảm liên tục (123456, 654321) — research R-5."""
    digits = [int(c) for c in pin]
    steps = {b - a for a, b in zip(digits, digits[1:])}
    return steps in ({0}, {1}, {-1})


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def grant_approval(
    session: Session,
    current: CurrentStaff,
    *,
    action: str,
    entity_id: uuid.UUID,
    approver_username: str,
    pin: str,
) -> tuple[str, ApprovalGrant, Staff]:
    """Kiểm người duyệt và PIN, cấp mã. Sai PIN thì đếm, commit bộ đếm rồi mới báo lỗi."""
    wrong = HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Sai tài khoản hoặc PIN")
    approver = session.scalar(
        select(Staff).where(
            Staff.username == approver_username, Staff.outlet_id == current.outlet_id
        )
    )
    if approver is None or not approver.is_active:
        raise wrong
    lockout.raise_if_locked(approver, "pin")
    if approver.pin_hash is None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="Người duyệt chưa đặt PIN, cần đặt PIN trước"
        )
    if not verify_password(pin, approver.pin_hash):
        approver = lockout.record_failure(session, approver, "pin")
        write_audit_log(
            session,
            outlet_id=current.outlet_id,
            staff_id=current.id,
            action="APPROVAL_PIN_FAILED",
            entity_type="staff",
            entity_id=approver.id,
            payload={"action": action, "entity_id": str(entity_id)},
        )
        session.commit()
        raise wrong
    if not role_has(session, current.outlet_id, approver.role, ACTION_PERMISSION[action]):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Người duyệt không có quyền cho thao tác này"
        )

    lockout.record_success(approver, "pin")
    token = secrets.token_urlsafe(32)
    grant = ApprovalGrant(
        outlet_id=current.outlet_id,
        token_hash=_hash(token),
        action=action,
        entity_id=entity_id,
        requested_by=current.id,
        approved_by=approver.id,
        expires_at=datetime.now(timezone.utc)
        + timedelta(seconds=config.APPROVAL_TOKEN_TTL_SECONDS),
    )
    session.add(grant)
    session.flush()
    write_audit_log(
        session,
        outlet_id=current.outlet_id,
        staff_id=current.id,
        action="APPROVAL_GRANTED",
        entity_type="approval_grant",
        entity_id=grant.id,
        payload={
            "action": action,
            "entity_id": str(entity_id),
            "approved_by": str(approver.id),
        },
    )
    return token, grant, approver


@dataclass
class Approval:
    """Kết quả cổng duyệt: `grant` = None khi người gọi tự có quyền và không gửi mã."""

    current: CurrentStaff
    grant: ApprovalGrant | None = None


def check_approval(
    session: Session,
    current: CurrentStaff,
    token: str | None,
    *,
    action: str,
    entity_id: uuid.UUID,
) -> Approval:
    """Kiểm (chưa tiêu) mã duyệt, hoặc quyền của chính người gọi khi không gửi mã."""
    if token:
        grant = session.scalar(
            select(ApprovalGrant).where(ApprovalGrant.token_hash == _hash(token))
        )
        now = datetime.now(timezone.utc)
        approver = session.get(Staff, grant.approved_by) if grant else None
        # Mã đã dùng vẫn qua bước kiểm này để gửi lại cùng Idempotency-Key trả kết quả cũ;
        # thao tác mới với mã đã dùng bị consume_approval chặn.
        if (
            grant is None
            or (grant.used_at is None and _aware(grant.expires_at) <= now)
            or grant.action != action
            or grant.entity_id != entity_id
            or grant.requested_by != current.id
            or grant.outlet_id != current.outlet_id
            or approver is None
            or not approver.is_active
            or not role_has(session, current.outlet_id, approver.role, ACTION_PERMISSION[action])
        ):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail=INVALID_TOKEN)
        return Approval(current, grant)

    if not role_has(session, current.outlet_id, current.role, ACTION_PERMISSION[action]):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail=f"Role '{current.role}' không có quyền thực hiện thao tác này",
        )
    if config.APPROVAL_PIN_REQUIRED:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail=APPROVAL_REQUIRED)
    return Approval(current)


def approval_gate(action: str, entity_param: str):
    """Dependency: `Depends(approval_gate("ORDER_ITEM_VOID", "item_id"))`. Mã đi qua header
    `X-Approval-Token`; `entity_param` là tên path param chứa id đối tượng."""

    def _dependency(
        request: Request,
        x_approval_token: str | None = Header(default=None, alias="X-Approval-Token"),
        current: CurrentStaff = Depends(get_current_staff),
        session: Session = Depends(get_session),
    ) -> Approval:
        try:
            entity_id = uuid.UUID(str(request.path_params[entity_param]))
        except (KeyError, ValueError):
            raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Không tìm thấy")
        approval = check_approval(
            session, current, x_approval_token, action=action, entity_id=entity_id
        )
        session.rollback()  # trả kết nối DB, xem deps.get_current_staff; grant đọc lại khi dùng
        return approval

    return _dependency


def consume_approval(session: Session, approval: Approval) -> dict:
    """Tiêu mã (khóa dòng, kiểm lại chưa dùng) và trả phần thêm vào payload audit. Hai request
    cùng mã chạy song song: request sau thấy `used_at` đã có và nhận 403."""
    if approval.grant is None:
        return {}
    grant = session.execute(
        select(ApprovalGrant)
        .where(ApprovalGrant.id == approval.grant.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()
    if grant.used_at is not None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail=INVALID_TOKEN)
    grant.used_at = datetime.now(timezone.utc)
    session.flush()
    return {"approved_by": str(grant.approved_by), "approval_id": str(grant.id)}
