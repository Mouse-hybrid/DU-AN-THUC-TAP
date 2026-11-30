# Contract: Supervisor duyệt bằng PIN

Sau khi code, `docs/api/openapi.json` là nguồn chính thức.

## 1. Đặt PIN — `PUT /api/v1/auth/pin`

Mọi người đã đăng nhập.

```json
{ "current_password": "…", "pin": "481926" }
```

**200**: `{ "has_pin": true }`. **400** mật khẩu sai. **422** PIN không đủ 6 số, số lặp, dãy liên tiếp.

## 2. Xin mã duyệt — `POST /api/v1/auth/approve`

Mọi người đã đăng nhập (người làm thao tác). Không cần Idempotency-Key (không đổi dữ liệu nghiệp vụ; mỗi lần gọi cấp một mã mới).

```json
{
  "action": "ORDER_ITEM_VOID",
  "entity_id": "6f1c…",
  "approver_username": "supervisor01",
  "pin": "481926"
}
```

**200**:

```json
{
  "approval_token": "q3J…",
  "expires_at": "2026-11-30T09:15:42Z",
  "approved_by": { "id": "…", "full_name": "Nguyễn A" }
}
```

| Mã | Khi nào |
|---|---|
| 401 | Sai tài khoản hoặc PIN (một câu chung, không phân biệt) |
| 403 | Người duyệt không có quyền cho `action` này |
| 409 | Người duyệt chưa đặt PIN |
| 423 | PIN của người duyệt đang bị khóa; `detail` có số phút còn lại |
| 422 | `action` không hợp lệ |

## 3. Dùng mã — header `X-Approval-Token`

Gắn vào các API trong spec FR-006. Mã sai, hết hạn, đã dùng, hoặc không khớp `action`/`entity_id`/người xin: **403** `"Mã duyệt không hợp lệ hoặc đã hết hạn"`.

Khi `APPROVAL_PIN_REQUIRED=true` mà thiếu header: **403** với `detail` = `"Cần quản lý duyệt bằng PIN"` để FE mở hộp duyệt.

## 4. Đăng nhập — `POST /api/v1/auth/login` (đổi)

Thêm **423** `"Tài khoản tạm khóa do nhập sai nhiều lần, thử lại sau N phút"`.

## 5. Quản lý nhân viên (đổi)

- `POST /api/v1/staff/{id}/reset-pin` (`STAFF_MANAGE`, không làm cho chính mình): **200** chi tiết nhân viên, `has_pin: false`.
- `POST /api/v1/staff/{id}/unlock`: xóa thêm khóa đăng nhập và khóa PIN.
- `GET /api/v1/staff`, `GET /api/v1/staff/{id}`, `GET /api/v1/auth/me`: thêm `has_pin`, `login_locked_until`, `pin_locked_until`.
