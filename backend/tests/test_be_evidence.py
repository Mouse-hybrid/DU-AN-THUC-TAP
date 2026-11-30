"""scripts/be_evidence.py (issue #118): phần QR (P2-QR-007) và mật khẩu (P2-USR-005)."""

from __future__ import annotations

import importlib.util
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.core.security import hash_password
from app.db.models import AuditLog, Staff, TableSession

_PATH = Path(__file__).resolve().parent.parent / "scripts" / "be_evidence.py"
_spec = importlib.util.spec_from_file_location("be_evidence", _PATH)
be_evidence = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = be_evidence
_spec.loader.exec_module(be_evidence)


@pytest.fixture()
def calls(monkeypatch):
    seen: list[str] = []

    def fake_status(path):
        seen.append(path)
        return 401 if path.endswith("ZZZ") or "EXPIRED" not in path else 410

    monkeypatch.setattr(be_evidence, "_http_status", fake_status)
    monkeypatch.setattr(be_evidence.secrets, "token_urlsafe", lambda n: "random-ZZZ")
    return seen


def test_qr_probes_only_expired_open_sessions(seed, db_session_factory, calls):
    session = db_session_factory()
    now = datetime.now(timezone.utc)
    session.add_all(
        [
            TableSession(
                table_id=seed["table_id"],
                status="OPEN",
                qr_session_token="EXPIRED-1",
                qr_expires_at=now - timedelta(minutes=1),
            ),
            TableSession(
                table_id=seed["table_id"],
                status="CLOSED",
                qr_session_token="EXPIRED-CLOSED",
                qr_expires_at=now - timedelta(minutes=1),
            ),
        ]
    )
    session.commit()
    result = be_evidence.qr_evidence(session)
    session.close()
    assert result["expired_tokens_probed"] == 1
    assert result["expired_statuses"] == [410]
    assert result["wrong_token_status"] == 401
    assert result["pass"] is True
    # Không lộ mã QR trong kết quả.
    assert "EXPIRED-1" not in json.dumps(result)


def test_qr_without_expired_tokens_has_note(seed, db_session_factory, calls):
    session = db_session_factory()
    result = be_evidence.qr_evidence(session)
    session.close()
    assert result["expired_tokens_probed"] == 0
    assert result["note"]
    assert result["pass"] is True


def test_password_evidence(seed, db_session_factory):
    session = db_session_factory()
    result = be_evidence.password_evidence(session)
    assert result["password_not_bcrypt"] == 0
    assert result["audit_rows_with_secret_fields"] == 0
    assert result["pass"] is True

    session.add(
        AuditLog(
            outlet_id=seed["outlet_id"],
            staff_id=seed["staff_ids"]["SUPERVISOR"],
            action="STAFF_PASSWORD_RESET",
            entity_type="staff",
            entity_id=str(seed["staff_ids"]["CASHIER"]),
            payload=json.dumps({"new_password": "lo-ra"}),
        )
    )
    session.add(
        Staff(
            outlet_id=seed["outlet_id"],
            username="plain_pw",
            password_hash="plaintext",
            full_name="Plain",
            role="CASHIER",
            pin_hash=hash_password("481926"),
        )
    )
    session.commit()
    bad = be_evidence.password_evidence(session)
    session.close()
    assert bad["password_not_bcrypt"] == 1
    assert bad["audit_rows_with_secret_fields"] == 1
    assert bad["pin_not_bcrypt"] == 0
    assert bad["pass"] is False
