"""Thông tin theo từng request dùng ở tầng dữ liệu, tách riêng để `app.db.models` import được mà
không kéo theo FastAPI/Sentry (tránh import vòng)."""

from __future__ import annotations

import re
from contextvars import ContextVar

# Máy gửi request (header X-Device-Id), ghi vào order_version.device_id (specs/005, BRD Order
# Versioning). Sai định dạng thì bỏ qua: đây là dữ liệu truy vết, không phải bảo mật.
device_id_var: ContextVar[str | None] = ContextVar("device_id", default=None)
DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,64}$")


def parse_device_id(value: str | None) -> str | None:
    return value if value and DEVICE_ID_RE.match(value) else None


def current_device_id() -> str | None:
    return device_id_var.get()
