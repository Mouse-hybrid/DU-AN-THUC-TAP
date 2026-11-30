# Data Model: Supervisor duyệt bằng PIN

Migration `0018_pin_approval.py`. Cột mới cho phép null hoặc có mặc định.

## staff (đã có) — thêm 5 cột

| Cột | Kiểu | Mặc định |
|---|---|---|
| `pin_hash` | `String(255)` null | null = chưa đặt PIN |
| `failed_login_count` | `Integer` | 0 |
| `login_locked_until` | `DateTime(tz)` null | |
| `failed_pin_count` | `Integer` | 0 |
| `pin_locked_until` | `DateTime(tz)` null | |

## approval_grant (mới)

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `id` | GUID PK | |
| `outlet_id` | GUID FK → outlet | |
| `token_hash` | `String(64)` unique | SHA-256 hex của mã |
| `action` | `String(40)` + CHECK | `ORDER_ITEM_VOID`, `ORDER_ITEM_REFIRE`, `PAYMENT_REFUND`, `REWARD_OVERRIDE` |
| `entity_id` | GUID | món, lần thanh toán hoặc đơn |
| `requested_by` | GUID FK → staff | người làm thao tác |
| `approved_by` | GUID FK → staff | người nhập PIN |
| `expires_at` | `DateTime(tz)` | cấp + 60 giây |
| `used_at` | `DateTime(tz)` null | |
| `created_at` | `DateTime(tz)` | |

Không xóa dòng cũ (làm dấu vết). Bảng nhỏ: mỗi lần duyệt một dòng.

## audit_log — action mới

| Action | Ngoại lệ? |
|---|---|
| `APPROVAL_GRANTED` | không |
| `APPROVAL_PIN_FAILED` | không |
| `STAFF_PIN_LOCKED` | **có** |
| `STAFF_LOGIN_LOCKED` | **có** |
| `STAFF_PIN_SET` | không |
| `STAFF_PIN_RESET` | **có** |

Audit của thao tác được duyệt (`ORDER_ITEM_VOIDED`, `PAYMENT_REFUNDED`, …) thêm `approved_by` và `approval_id` vào payload.

## Cấu hình (`app/core/config.py`)

| Biến | Mặc định |
|---|---|
| `LOGIN_MAX_FAILED` | 5 |
| `LOGIN_LOCK_MINUTES` | 15 |
| `APPROVAL_TOKEN_TTL_SECONDS` | 60 |
| `APPROVAL_PIN_REQUIRED` | `false` |
