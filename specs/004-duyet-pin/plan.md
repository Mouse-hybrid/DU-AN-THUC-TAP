# Implementation Plan: Supervisor duyệt bằng PIN

- **Branch**: `feat/duyet-pin`
- **Date**: 2026-11-30
- **Spec**: [spec.md](spec.md)

## Summary

1. **Khóa sau nhiều lần sai**: bộ đếm trên `staff`, dùng chung cho đăng nhập và PIN.
2. **PIN**: tự đặt (nhập lại mật khẩu), Supervisor khác đặt lại.
3. **Mã duyệt**: `POST /auth/approve` cấp mã một lần, 60 giây, gắn thao tác + đối tượng + người xin. Bốn API nhạy cảm nhận header `X-Approval-Token` qua một dependency chung.
4. **Cờ `APPROVAL_PIN_REQUIRED`** mặc định tắt để không chặn FE và gate QA hiện tại.

## Technical Context

| Mục | Giá trị |
|---|---|
| Storage | Migration `0018`: 5 cột `staff`, bảng `approval_grant` |
| Testing | pytest; test Postgres: hai request dùng một mã cùng lúc |
| Constraints | Không lưu PIN, mã duyệt dạng rõ; không ghi vào log/audit |
| Scale/Scope | 3 endpoint mới, 4 endpoint nhận header, 3 response thêm trường |

## Constitution Check

| Nguyên tắc | Đáp ứng |
|---|---|
| I. BRD, PO chốt | Số PIN, số lần, thời gian khóa theo ADR 0004; đặt qua cấu hình |
| II. An toàn khi gửi lại | Bốn API nhạy cảm giữ Idempotency-Key; gửi lại cùng key trả kết quả cũ, không đòi mã mới. Mã duyệt khóa dòng, tiêu cùng transaction, khóa sau cùng (research R-2). **Ngoại lệ:** `POST /auth/approve` không nhận Idempotency-Key (xem Complexity Tracking) |
| III. Phân quyền | Quyền người duyệt lấy theo `role_has` của quyền gắn với `action`; người duyệt khác outlet coi như không tồn tại (401) |
| IV. Dấu vết | Audit người làm + `approved_by`; khóa và đặt lại PIN là ngoại lệ |
| V. Test, CI | Test luồng chính, mã sai/hết hạn/dùng lại/khác đối tượng, khóa, quyền, cách ly outlet; test Postgres dùng đồng thời |
| VI. Migration | Cột mới có mặc định hoặc null; `action` dùng `String` + CHECK |
| VII. Bí mật | PIN bcrypt; mã duyệt chỉ lưu SHA-256; audit không có PIN, mã |
| VIII. Đơn giản | Bộ đếm trên dòng `staff`, không Redis |

## Project Structure

```text
backend/
  app/core/approval.py         # MỚI: ACTION_PERMISSION, grant_approval, require_approval (dependency), weak_pin
  app/core/lockout.py          # MỚI: check_locked, record_failure, record_success (dùng cho cả login và PIN)
  app/core/config.py           # + LOGIN_MAX_FAILED, LOGIN_LOCK_MINUTES, APPROVAL_TOKEN_TTL_SECONDS, APPROVAL_PIN_REQUIRED
  app/db/models.py             # Staff thêm cột; ApprovalGrant
  app/api/v1/auth.py           # login khóa; PUT /auth/pin; POST /auth/approve; /me has_pin
  app/api/v1/staff.py          # reset-pin; unlock xóa khóa; trả has_pin, locked_until
  app/api/v1/orders.py         # void, refire, reward override nhận mã
  app/api/v1/payments.py       # refund nhận mã
  app/api/v1/audit.py          # EXCEPTION_ACTIONS
  migrations/versions/0018_pin_approval.py
  tests/test_pin_approval.py
  tests/test_concurrency_postgres.py
```

## Thiết kế chính

### Dependency dùng mã

```python
def approval_gate(action: str, permission: Permission, entity_param: str):
    """Trả Depends: người có quyền đi qua (khi APPROVAL_PIN_REQUIRED=false); có header thì
    kiểm mã (chưa tiêu); không quyền + không mã -> 403."""
```

- Endpoint đổi `Depends(require_permission(Permission.OVERRIDE))` thành `Depends(approval_gate(...))`, nhận lại `Approval(current, grant | None)`.
- Mã được **tiêu** bằng `consume(session, grant)` ngay trước khi ghi audit của thao tác, sau khi đã qua mọi kiểm tra trạng thái, để thao tác lỗi thì mã vẫn còn dùng được.
- Riêng `POST /orders/{id}/rewards`: chỉ cần mã khi có `override_reason`, nên kiểm trong thân hàm thay cho đoạn `role_has(... OVERRIDE)` hiện có.

### Khóa

- `login`: tìm staff; nếu đang khóa → 423 (không đếm). Sai → `record_failure` (khóa dòng, tăng, đủ ngưỡng thì đặt `login_locked_until`, audit `STAFF_LOGIN_LOCKED`) rồi **commit** trước khi trả 401. Đúng → đặt lại bộ đếm.
- `approve`: tương tự với cột PIN.

## Ảnh hưởng FE (báo Thiện)

- Hộp "Cần quản lý duyệt" (màn POS 27): ô tên đăng nhập + PIN, gọi `/auth/approve`, rồi gọi lại thao tác với `X-Approval-Token`.
- Màn Tài khoản: đặt PIN. Màn Nhân viên: nút "Đặt lại PIN", hiện trạng thái khóa.
- Đăng nhập: hiện câu báo 423.

## Ảnh hưởng QA

- Đăng nhập sai 5 lần sẽ khóa tài khoản test 15 phút. Ca kiểm "sai mật khẩu" nên dùng tài khoản riêng, hoặc gọi `unlock` sau ca đó.
- Cờ `APPROVAL_PIN_REQUIRED` tắt: các ca hủy món, hoàn tiền bằng Supervisor không đổi.

## Complexity Tracking

| Lệch nguyên tắc | Lý do | Cách đơn giản hơn bị loại vì |
|---|---|---|
| `POST /auth/approve` không nhận Idempotency-Key | Mỗi lần gọi phải cấp một mã mới; trả lại mã cũ khi gửi lại sẽ phải lưu mã dạng rõ | Lưu mã rõ trái nguyên tắc VII. Gửi lại chỉ tạo thêm một mã chưa dùng, tự hết hạn sau 60 giây, không đổi dữ liệu nghiệp vụ |
