"""Không giữ kết nối DB khi chờ luồng threadpool (test tải 02/12: kẹt pool -> 503/504)."""

import inspect

from fastapi.security import HTTPAuthorizationCredentials

from app.core.deps import get_current_staff, require_permission
from app.core.permissions import Permission
from app.core.security import create_access_token
from app.db import base


def test_get_session_is_async_generator():
    # FastAPI chạy phần đóng của dependency sync trong threadpool (phải chờ luồng rảnh mới trả
    # được kết nối); dependency async thì đóng ngay trên event loop.
    assert inspect.isasyncgenfunction(base.get_session)


def test_auth_dependencies_release_connection(seed, db_session_factory):
    # Mỗi dependency sync chạy ở một lượt luồng riêng; giữ transaction (kết nối) giữa các lượt
    # thì request vừa giữ kết nối vừa chờ luồng.
    session = db_session_factory()
    staff_id = seed["staff_ids"]["WAITER"]
    token = create_access_token(staff_id=staff_id, outlet_id=seed["outlet_id"], role="WAITER")
    creds = HTTPAuthorizationCredentials(scheme="Bearer", credentials=token)

    current = get_current_staff(creds, session)
    assert current.id == staff_id
    assert not session.in_transaction()

    require_permission(Permission.TABLE_OPEN)(current, session)
    assert not session.in_transaction()
    session.close()
