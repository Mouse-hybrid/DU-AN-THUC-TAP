"""scripts/bootstrap_prod.py: khởi tạo production trống (nhà hàng, quản lý, trạm bếp)."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

import pytest
from sqlalchemy import func, select

from app.core.security import verify_password
from app.db.models import KitchenStation, Outlet, Staff

_SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "bootstrap_prod.py"
_spec = importlib.util.spec_from_file_location("bootstrap_prod", _SCRIPT)
bootstrap_prod = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = bootstrap_prod
_spec.loader.exec_module(bootstrap_prod)

ARGS = dict(
    outlet_name="Nhà hàng NOVA",
    admin_username="quanly",
    admin_password="mat-khau-dai",
    stations=["Bếp nóng", " Quầy bar ", "Bếp nóng", ""],
)


def _count(session, model):
    return session.scalar(select(func.count()).select_from(model))


def test_creates_outlet_supervisor_and_stations_then_is_idempotent(db_session_factory):
    with db_session_factory() as session:
        bootstrap_prod.bootstrap(session, **ARGS)
        session.commit()
    with db_session_factory() as session:
        # Chạy lại với mật khẩu khác: không tạo trùng, không đổi mật khẩu.
        log = bootstrap_prod.bootstrap(session, **{**ARGS, "admin_password": "khac-hoan-toan"})
        session.commit()
        assert all(line.startswith("=") for line in log)
        assert _count(session, Outlet) == 1
        staff = session.scalars(select(Staff)).one()
        assert staff.role == "SUPERVISOR"
        assert verify_password("mat-khau-dai", staff.password_hash)
        names = sorted(session.scalars(select(KitchenStation.name)))
        assert names == ["Bếp nóng", "Quầy bar"]


def test_refuses_second_outlet_and_short_password(db_session_factory):
    with db_session_factory() as session:
        bootstrap_prod.bootstrap(session, **ARGS)
        session.commit()
    with db_session_factory() as session:
        with pytest.raises(ValueError, match="nhà hàng khác tên"):
            bootstrap_prod.bootstrap(session, **{**ARGS, "outlet_name": "Gõ nhầm"})
    with db_session_factory() as session:
        with pytest.raises(ValueError):
            bootstrap_prod.bootstrap(
                session, **{**ARGS, "admin_username": "moi", "admin_password": "ngan"}
            )
