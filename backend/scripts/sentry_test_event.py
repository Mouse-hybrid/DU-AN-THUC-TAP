#!/usr/bin/env python3
"""Gửi sự kiện thử lên Sentry để QA lấy evidence P2-MON-001/002 (issue #118).

Gửi một lỗi (exception) có chứa số điện thoại và đường dẫn QR GIẢ, để kiểm trên Sentry rằng:
- sự kiện có `environment`, `release` (commit đang chạy), tag `request_id` và `sentry_test`;
- số điện thoại hiện thành `[phone]`, mã QR trong URL hiện thành `[token]` (scrub_event).

In ra event id để tìm trên Sentry; không in DSN. Chưa có SENTRY_DSN thì báo và thoát mã 2.

  python scripts/sentry_test_event.py
"""

from __future__ import annotations

import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import sentry_sdk  # noqa: E402

from app.core.config import APP_ENV, GIT_COMMIT  # noqa: E402
from app.core.observability import init_sentry, request_id_var  # noqa: E402

# Dữ liệu giả, chỉ để kiểm che dữ liệu; không phải khách thật.
FAKE_PHONE = "0900000000"
FAKE_QR_PATH = "/api/v1/public/qr/FAKE-QR-TOKEN-FOR-SENTRY-TEST/menu"


class SentryTestError(RuntimeError):
    """Lỗi cố ý để kiểm Sentry; không phải lỗi thật."""


def main() -> int:
    if not init_sentry():
        print("SENTRY_DSN chưa được đặt trong .env.staging, không gửi gì.")
        return 2
    marker = str(uuid.uuid4())
    request_id_var.set(f"sentry-test-{marker[:8]}")
    sentry_sdk.set_tag("sentry_test", "true")
    sentry_sdk.set_tag("test_marker", marker)
    try:
        raise SentryTestError(f"Sentry test event {marker}: khach {FAKE_PHONE} goi {FAKE_QR_PATH}")
    except SentryTestError:
        event_id = sentry_sdk.capture_exception()
    sentry_sdk.flush(timeout=10)
    print(f"Đã gửi sự kiện thử: event_id={event_id}, marker={marker}")
    print(f"environment={APP_ENV}, release={GIT_COMMIT}")
    print(
        "Kiểm trên Sentry: tìm tag test_marker; nội dung lỗi phải có [phone] và "
        "/public/qr/[token], không có số điện thoại hay mã QR giả."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
