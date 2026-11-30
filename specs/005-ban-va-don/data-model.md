# Data Model: Phiên bản đơn, sửa số khách, hủy phiên bàn

Migration `0019_order_version_device.py`.

## order_version (đã có) — thêm 1 cột

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `device_id` | `String(64)` null | Header `X-Device-Id` của request tạo phiên bản |

## Không đổi

- `table_session`: dùng `guest_count`, `status`, `closed_at` sẵn có. Hủy phiên = `CLOSED` + audit.
- `order`: dùng `current_version` sẵn có.

## audit_log — action mới

| Action | Ngoại lệ? |
|---|---|
| `TABLE_SESSION_UPDATED` | không |
| `TABLE_SESSION_CANCELLED` | **có** |
