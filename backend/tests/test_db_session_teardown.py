"""Trả kết nối DB không được cần luồng threadpool (test tải 02/12: kẹt pool -> 503/504)."""

import inspect

from app.db import base


def test_get_session_is_async_generator():
    # FastAPI chạy phần đóng của dependency sync trong threadpool (phải chờ luồng rảnh mới trả
    # được kết nối); dependency async thì đóng ngay trên event loop.
    assert inspect.isasyncgenfunction(base.get_session)
