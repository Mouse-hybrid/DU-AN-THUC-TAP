# Implementation Plan: Phiên bản đơn, sửa số khách, hủy phiên bàn

- **Branch**: `feat/order-version-session`
- **Date**: 2026-11-30
- **Spec**: [spec.md](spec.md)

## Summary

1. Helper `ensure_expected_version(order, expected)` gọi ngay sau khi khóa đơn ở 7 API sửa đơn; query `expected_version` không bắt buộc.
2. Middleware đặt `device_id_var` từ header `X-Device-Id`; `OrderVersion.device_id` lấy mặc định từ đó.
3. Hai API mới trong `tables.py`: sửa số khách, hủy phiên.

## Constitution Check

| Nguyên tắc | Đáp ứng |
|---|---|
| I. BRD, PO chốt | Theo ADR 0004 P2-RFI-VER; không làm bỏ gộp theo ADR |
| II. An toàn khi gửi lại | Kiểm Idempotency-Key trước, rồi khóa đơn, rồi so phiên bản (research R-2). Hai API mới có Idempotency-Key; hủy phiên khóa bàn → phiên → đơn theo thứ tự |
| III. Phân quyền | `TABLE_OPEN` cho hai API mới; khác outlet 404 |
| IV. Dấu vết | `TABLE_SESSION_UPDATED`, `TABLE_SESSION_CANCELLED` (ngoại lệ); phiên bản đơn có `device_id` |
| V. Test, CI | Test 409, không gửi thì như cũ, replay, device_id, hai API mới; test Postgres đồng thời |
| VI. Migration | Một cột null được, có downgrade |
| VII. Bí mật | Không liên quan |
| VIII. Đơn giản | Query param + contextvar, không đổi body |

## Project Structure

```text
backend/
  app/core/observability.py     # + device_id_var, đọc X-Device-Id trong middleware
  app/db/models.py              # OrderVersion.device_id (default từ device_id_var)
  app/api/v1/orders.py          # ensure_expected_version + query ở 7 API
  app/api/v1/tables.py          # PATCH session, POST session/cancel
  app/schemas/tables.py         # UpdateSessionRequest, CancelSessionRequest
  app/api/v1/audit.py           # EXCEPTION_ACTIONS + TABLE_SESSION_CANCELLED
  migrations/versions/0019_order_version_device.py
  tests/test_order_version_session.py
  tests/test_concurrency_postgres.py
```

## Complexity Tracking

Không có.
