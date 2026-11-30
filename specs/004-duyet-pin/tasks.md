# Tasks: Supervisor duyệt bằng PIN

- **Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/duyet-pin.md](contracts/duyet-pin.md)
- **Ước lượng**: khoảng 1,5 ngày (backlog R9).
- **Tiến độ (30/11)**: đã code xong, trừ T014 (đang chạy toàn bộ test) và T016 (báo FE, QA sau khi merge). T013 chỉ chạy trên Postgres của CI.

## Phase 1: Foundational

- [x] T001 Migration `backend/migrations/versions/0018_pin_approval.py`: 5 cột `staff`, bảng `approval_grant` (CHECK `action`, unique `token_hash`), có downgrade.
- [x] T002 `Staff`, `ApprovalGrant`, `APPROVAL_ACTION` trong `backend/app/db/models.py`; 4 biến cấu hình trong `backend/app/core/config.py`.

## Phase 2: US2 — khóa sau nhiều lần sai (P1)

- [x] T003 `backend/app/core/lockout.py`: `locked_minutes_left`, `record_failure`, `record_success` cho hai loại (`login`, `pin`).
- [x] T004 `login` dùng T003: 423 khi đang khóa, commit bộ đếm trước khi trả 401 (`backend/app/api/v1/auth.py`).
- [x] T005 `unlock` xóa khóa đăng nhập và PIN (`backend/app/api/v1/staff.py`).

## Phase 3: US3 — đặt PIN (P1)

- [x] T006 `PUT /auth/pin`, kiểm PIN yếu; `has_pin` trong `/auth/me` và schema nhân viên (`backend/app/schemas/auth.py`, `backend/app/schemas/staff.py`).
- [x] T007 `POST /staff/{id}/reset-pin`.

## Phase 4: US1 — mã duyệt (P1) 🎯

- [x] T008 `backend/app/core/approval.py`: `ACTION_PERMISSION`, `grant_approval`, `approval_gate`, `consume_approval`.
- [x] T009 `POST /auth/approve` (`backend/app/api/v1/auth.py`).
- [x] T010 Gắn vào void, refire, reward override (`backend/app/api/v1/orders.py`) và refund (`backend/app/api/v1/payments.py`); audit thêm `approved_by`.
- [x] T011 `EXCEPTION_ACTIONS` thêm `STAFF_LOGIN_LOCKED`, `STAFF_PIN_LOCKED`, `STAFF_PIN_RESET`.

## Phase 5: Test

- [x] T012 `backend/tests/test_pin_approval.py`:
  - khóa đăng nhập sau 5 lần, hết hạn thì mở, đúng thì đếm lại, username lạ vẫn 401, unlock;
  - đặt PIN: sai mật khẩu, PIN yếu, `has_pin`; reset-pin không tự làm;
  - xin mã: PIN đúng/sai, khóa PIN 5 lần (đăng nhập vẫn được), người duyệt không đủ quyền, chưa có PIN, khác outlet;
  - dùng mã: thu ngân hủy món được với mã; mã dùng lại, hết hạn, khác món, khác người, khác thao tác → 403; thao tác 409 thì mã còn dùng được; audit có `approved_by`;
  - hoàn tiền và override ưu đãi bằng mã;
  - `APPROVAL_PIN_REQUIRED=true`: Supervisor không có mã → 403.
- [x] T013 Test Postgres: hai request dùng cùng một mã cùng lúc, chỉ một thành công.
- [ ] T014 Toàn bộ test cũ đạt khi cờ tắt (SC-001).

## Phase 6: Polish

- [x] T015 Sinh lại `docs/api/openapi.json`, `frontend/src/api/schema.d.ts`, `docs/erd.md`; cập nhật `docs/api/api-catalog.md`, R9 trong backlog.
- [ ] T016 Báo FE (hộp duyệt, đặt PIN, 423) và QA (khóa tài khoản test).
