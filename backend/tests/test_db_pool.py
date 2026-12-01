"""Số luồng xử lý mỗi tiến trình khớp số kết nối DB (test tải 01/12: QueuePool timeout -> 504)."""

from __future__ import annotations

import anyio.to_thread
from fastapi.testclient import TestClient

from app.core import config
from app.db.base import _pool_options
from app.main import app


def test_threadpool_matches_db_pool():
    assert config.API_THREADPOOL_SIZE == config.DB_POOL_SIZE + config.DB_MAX_OVERFLOW
    with TestClient(app) as client:
        tokens = client.portal.call(
            lambda: anyio.to_thread.current_default_thread_limiter().total_tokens
        )
    assert tokens == config.API_THREADPOOL_SIZE


def test_pool_options_for_postgres_only():
    assert _pool_options("sqlite:///./x.db") == {}
    options = _pool_options("postgresql+psycopg://u:p@db:5432/pos")
    assert options == {
        "pool_size": config.DB_POOL_SIZE,
        "max_overflow": config.DB_MAX_OVERFLOW,
        "pool_timeout": config.DB_POOL_TIMEOUT_SECONDS,
    }
