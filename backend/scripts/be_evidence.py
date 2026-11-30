#!/usr/bin/env python3
"""Thu bằng chứng BE cho QA (issue #118): P2-AUD-005, P2-QR-007, phần DB của P2-USR-005.

CHỈ ĐỌC. Mọi thao tác thử sửa dữ liệu chạy trong transaction rồi ROLLBACK. Không in mã QR,
mật khẩu, hash, token: chỉ in số đếm và mã HTTP.

- P2-AUD-005: revision Alembic đang chạy; trigger chặn sửa/xóa `audit_log` có mặt; thử UPDATE
  và DELETE một dòng audit trong transaction (phải bị trigger từ chối), rồi rollback.
- P2-QR-007: thời hạn mã QR; với các phiên còn mở có mã QR đã hết hạn tự nhiên (nếu có), gọi
  `GET /api/v1/public/qr/{token}` từ bên trong container: phải 410. Mã sai: phải 401.
- P2-USR-005 (phần DB): mật khẩu nhân viên đều là hash bcrypt; audit reset/đổi mật khẩu không
  chứa mật khẩu.

  python scripts/be_evidence.py > be-evidence.json
"""

from __future__ import annotations

import json
import secrets
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import func, select, text  # noqa: E402
from sqlalchemy.exc import DBAPIError  # noqa: E402

from app.core.config import APP_ENV, GIT_COMMIT, QR_SESSION_TTL_MINUTES  # noqa: E402
from app.db.models import AuditLog, Staff, TableSession  # noqa: E402

API = "http://127.0.0.1:8000"
MAX_QR_PROBES = 3


def _http_status(path: str) -> int:
    try:
        with urllib.request.urlopen(API + path, timeout=10) as resp:  # noqa: S310 (localhost)
            return resp.status
    except urllib.error.HTTPError as exc:
        return exc.code


def _try_modify(engine, sql: str, audit_id) -> dict:
    """Chạy câu sửa audit trong transaction rồi ROLLBACK. Trigger đúng thì câu bị từ chối."""
    with engine.connect() as conn:
        trans = conn.begin()
        try:
            conn.execute(text(sql), {"id": str(audit_id)})
            outcome = {"blocked": False, "error": None}
        except DBAPIError as exc:
            message = str(exc.orig).splitlines()[0] if exc.orig else str(exc)
            outcome = {"blocked": True, "error": message[:200]}
        finally:
            trans.rollback()
    return outcome


def audit_evidence(session, engine) -> dict:
    try:
        with session.begin_nested():
            revision = session.execute(text("SELECT version_num FROM alembic_version")).scalar()
    except DBAPIError:
        revision = None
    triggers = sorted(
        session.execute(
            text(
                "SELECT tgname FROM pg_trigger "
                "WHERE tgrelid = 'audit_log'::regclass AND NOT tgisinternal"
            )
        ).scalars()
    )
    sample = session.scalar(select(AuditLog.id).order_by(AuditLog.created_at.desc()).limit(1))
    result = {
        "alembic_revision": revision,
        "triggers": triggers,
        "audit_rows": session.scalar(select(func.count()).select_from(AuditLog)),
    }
    if sample is not None:
        result["update_attempt"] = _try_modify(
            engine, "UPDATE audit_log SET action = action WHERE id = :id", sample
        )
        result["delete_attempt"] = _try_modify(
            engine, "DELETE FROM audit_log WHERE id = :id", sample
        )
    result["pass"] = (
        {"audit_log_immutable", "audit_log_no_truncate"} <= set(triggers)
        and result.get("update_attempt", {}).get("blocked", False)
        and result.get("delete_attempt", {}).get("blocked", False)
    )
    return result


def qr_evidence(session) -> dict:
    now = datetime.now(timezone.utc)
    expired_tokens = list(
        session.scalars(
            select(TableSession.qr_session_token)
            .where(
                TableSession.status == "OPEN",
                TableSession.qr_session_token.is_not(None),
                TableSession.qr_expires_at <= now,
            )
            .limit(MAX_QR_PROBES)
        )
    )
    expired_statuses = [_http_status(f"/api/v1/public/qr/{token}") for token in expired_tokens]
    wrong_status = _http_status(f"/api/v1/public/qr/{secrets.token_urlsafe(24)}")
    return {
        "qr_ttl_minutes": QR_SESSION_TTL_MINUTES,
        "expired_tokens_probed": len(expired_tokens),
        "expired_statuses": expired_statuses,
        "wrong_token_status": wrong_status,
        "pass": wrong_status == 401 and all(code == 410 for code in expired_statuses),
        "note": (
            "Không có mã QR hết hạn tự nhiên trên phiên đang mở; nhánh 410 cần chờ hết "
            f"{QR_SESSION_TTL_MINUTES} phút sau khi cấp mã, hoặc dùng test DB cô lập (#109)."
            if not expired_tokens
            else None
        ),
    }


def _is_bcrypt(column):
    return column.like("$2a$%") | column.like("$2b$%") | column.like("$2y$%")


def _count(session, *conditions) -> int:
    return session.scalar(select(func.count()).select_from(Staff).where(*conditions)) or 0


def password_evidence(session) -> dict:
    # Đếm hoàn toàn trong SQL: giá trị hash không bao giờ được đọc vào Python hay in ra.
    staff_total = _count(session)
    not_bcrypt = _count(session, ~_is_bcrypt(Staff.password_hash))
    pin_set = _count(session, Staff.pin_hash.is_not(None))
    pin_not_bcrypt = _count(session, Staff.pin_hash.is_not(None), ~_is_bcrypt(Staff.pin_hash))
    leaky_audit = session.scalar(
        select(func.count())
        .select_from(AuditLog)
        .where(
            AuditLog.action.in_(
                ("STAFF_PASSWORD_RESET", "STAFF_PASSWORD_CHANGED", "STAFF_CREATED", "STAFF_PIN_SET")
            ),
            AuditLog.payload.is_not(None),
            (
                AuditLog.payload.contains('"password"')
                | AuditLog.payload.contains('"new_password"')
                | AuditLog.payload.contains('"pin"')
                | AuditLog.payload.contains("$2b$")
            ),
        )
    )
    return {
        "staff_total": staff_total,
        "password_not_bcrypt": not_bcrypt,
        "pin_set": pin_set,
        "pin_not_bcrypt": pin_not_bcrypt,
        "audit_rows_with_secret_fields": leaky_audit,
        "forced_change_after_reset": "chưa có (chờ PO chốt chính sách)",
        "pass": not_bcrypt == 0 and pin_not_bcrypt == 0 and leaky_audit == 0,
    }


def main() -> int:
    from app.db.base import SessionLocal, engine

    if SessionLocal is None:
        print(json.dumps({"error": "Chưa cấu hình database"}))
        return 1
    with SessionLocal() as session:
        report = {
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "environment": APP_ENV,
            "application_sha": GIT_COMMIT,
            "P2-AUD-005": audit_evidence(session, engine),
            "P2-QR-007": qr_evidence(session),
            "P2-USR-005_db": password_evidence(session),
        }
        session.rollback()
    print(json.dumps(report, ensure_ascii=False, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
