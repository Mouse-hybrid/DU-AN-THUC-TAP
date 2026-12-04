#!/usr/bin/env python3
"""Khởi tạo production lần đầu: 1 nhà hàng, 1 tài khoản quản lý (SUPERVISOR) và các trạm bếp.

Production không seed dữ liệu mẫu, nên sau lần deploy đầu chưa ai đăng nhập được. Script này
tạo đúng phần tối thiểu để quản lý đăng nhập; menu, bàn, nhân viên nhập qua màn quản trị.

Chạy trên server (docs/runbooks/production.md), mật khẩu được hỏi khi chạy, không lưu lại:
    docker compose --env-file .env.prod -f infra/compose/compose.prod.yml run --rm \\
      -e BOOTSTRAP_OUTLET_NAME="..." -e BOOTSTRAP_ADMIN_USERNAME=quanly \\
      -e BOOTSTRAP_STATIONS="Bếp nóng,Bếp lạnh,Quầy bar" api python scripts/bootstrap_prod.py

Biến môi trường:
    BOOTSTRAP_OUTLET_NAME      bắt buộc
    BOOTSTRAP_OUTLET_ADDRESS   tùy chọn
    BOOTSTRAP_ADMIN_USERNAME   bắt buộc
    BOOTSTRAP_ADMIN_FULL_NAME  tùy chọn (mặc định "Quản lý")
    BOOTSTRAP_ADMIN_PASSWORD   không đặt thì hỏi khi chạy (khuyên dùng: không lưu vào lịch sử shell)
    BOOTSTRAP_STATIONS         tùy chọn, tên trạm cách nhau dấu phẩy

Chạy lại được: thứ đã có thì giữ nguyên, không đổi mật khẩu tài khoản đã tồn tại.
Từ chối nếu DB đã có nhà hàng khác tên (tránh gõ nhầm tên mà tạo nhà hàng thứ hai).
"""

from __future__ import annotations

import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select  # noqa: E402

from app.core.security import hash_password  # noqa: E402
from app.db.base import SessionLocal  # noqa: E402
from app.db.models import KitchenStation, Outlet, Staff  # noqa: E402
from app.schemas.auth import _validate_new_password  # noqa: E402


def bootstrap(
    session,
    *,
    outlet_name: str,
    admin_username: str,
    admin_password: str,
    outlet_address: str | None = None,
    admin_full_name: str = "Quản lý",
    stations: list[str] | None = None,
) -> list[str]:
    """Tạo phần còn thiếu, trả về các dòng mô tả đã làm gì. Lỗi đầu vào thì ValueError."""
    outlet_name = outlet_name.strip()
    admin_username = admin_username.strip()
    if not outlet_name or not admin_username:
        raise ValueError("Thiếu tên nhà hàng hoặc tên đăng nhập quản lý")
    log: list[str] = []

    outlets = list(session.scalars(select(Outlet)))
    outlet = next((o for o in outlets if o.name == outlet_name), None)
    if outlet is None:
        if outlets:
            names = ", ".join(o.name for o in outlets)
            raise ValueError(f"DB đã có nhà hàng khác tên ({names}); kiểm lại tên nhà hàng")
        outlet = Outlet(name=outlet_name, address=outlet_address or None)
        session.add(outlet)
        session.flush()
        log.append(f"+ nhà hàng: {outlet_name}")
    else:
        log.append(f"= nhà hàng đã có: {outlet_name}")

    staff = session.scalars(select(Staff).where(Staff.username == admin_username)).first()
    if staff is None:
        _validate_new_password(admin_password)
        session.add(
            Staff(
                outlet_id=outlet.id,
                username=admin_username,
                password_hash=hash_password(admin_password),
                full_name=admin_full_name,
                role="SUPERVISOR",
            )
        )
        log.append(f"+ tài khoản quản lý: {admin_username}")
    else:
        log.append(f"= tài khoản đã có, giữ nguyên mật khẩu: {admin_username}")

    existing = set(
        session.scalars(select(KitchenStation.name).where(KitchenStation.outlet_id == outlet.id))
    )
    for name in dict.fromkeys(s.strip() for s in stations or [] if s.strip()):
        if name in existing:
            log.append(f"= trạm đã có: {name}")
        else:
            session.add(KitchenStation(outlet_id=outlet.id, name=name))
            log.append(f"+ trạm bếp: {name}")
    session.flush()
    return log


def main() -> None:
    if SessionLocal is None:
        sys.exit("DATABASE_URL chưa được set")
    env = os.environ
    username = env.get("BOOTSTRAP_ADMIN_USERNAME", "")
    password = env.get("BOOTSTRAP_ADMIN_PASSWORD") or ""
    with SessionLocal() as session:
        has_admin = (
            session.scalars(select(Staff.id).where(Staff.username == username.strip())).first()
            is not None
        )
        if not password and not has_admin:
            password = getpass.getpass(f"Mật khẩu cho {username} (ít nhất 8 ký tự): ")
        try:
            log = bootstrap(
                session,
                outlet_name=env.get("BOOTSTRAP_OUTLET_NAME", ""),
                outlet_address=env.get("BOOTSTRAP_OUTLET_ADDRESS"),
                admin_username=username,
                admin_full_name=env.get("BOOTSTRAP_ADMIN_FULL_NAME") or "Quản lý",
                admin_password=password,
                stations=env.get("BOOTSTRAP_STATIONS", "").split(","),
            )
        except ValueError as error:
            sys.exit(f"Dừng, chưa ghi gì: {error}")
        session.commit()
    print("\n".join(log))


if __name__ == "__main__":
    main()
