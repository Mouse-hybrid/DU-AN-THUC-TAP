# Feature Specification: Supervisor duyệt bằng PIN, khóa sau nhiều lần sai

- **Feature Branch**: `feat/duyet-pin`
- **Created**: 2026-11-30
- **Status**: Draft — các con số đã chốt ở ADR 0004 (P2-RFI-PIN, 17/11)
- **Hạng mục backlog**: R9 (Pha 3, P1)
- **Input**: "Thao tác nhạy cảm cần Supervisor nhập PIN tại chỗ; khóa tài khoản tạm thời sau nhiều lần đăng nhập sai."
- **Nguồn**:
  - BRD: BR-OM-MOD-003 (giảm/hủy món sau gửi bếp cần duyệt), BR-KDS-EXC-003, SEC-02 (khóa sau nhiều lần sai).
  - HLR: màn POS 27 "Manager Override Popup".
  - ADR 0004 P2-RFI-PIN: PIN 6 số; sai 5 lần khóa 15 phút, áp dụng cả đăng nhập mật khẩu; Supervisor khác đặt lại PIN; token duyệt dùng 1 lần, hiệu lực 60 giây; bắt buộc khi giảm/hủy món đã gửi bếp, hoàn tiền, vượt quy tắc.

## User Scenarios & Testing

### User Story 1 - Supervisor duyệt tại máy của thu ngân (Priority: P1)

Thu ngân cần hủy một món đã gửi bếp. Màn hình hiện hộp "Cần quản lý duyệt". Supervisor đến, chọn tên mình, nhập PIN 6 số. Hệ thống cấp một mã duyệt chỉ dùng cho đúng thao tác đó, trong 60 giây. Thu ngân bấm hủy món; nhật ký ghi cả người làm và người duyệt.

**Why this priority**: Đây là lý do có PIN. Hiện chỉ tài khoản Supervisor mới hủy được món, nên thu ngân phải đăng xuất để Supervisor đăng nhập vào máy.

**Independent Test**: Thu ngân xin mã duyệt với PIN đúng của Supervisor, gọi API hủy món kèm mã; món bị hủy, audit có `approved_by`.

**Acceptance Scenarios**:

1. **Given** Supervisor đã đặt PIN, **When** thu ngân gửi `POST /auth/approve` với tài khoản và PIN đúng của Supervisor cho thao tác `ORDER_ITEM_VOID` trên món X, **Then** trả mã duyệt và thời điểm hết hạn (60 giây).
2. **Given** mã duyệt hợp lệ, **When** thu ngân gọi hủy món X kèm header `X-Approval-Token`, **Then** món bị hủy, audit ghi `staff_id` = thu ngân, `approved_by` = Supervisor.
3. **Given** mã đã dùng, hết hạn, hoặc cấp cho món khác, thao tác khác, người khác, **When** dùng lại, **Then** 403, không thay đổi dữ liệu.
4. **Given** người duyệt không có quyền làm thao tác đó (vd Waiter), **When** xin mã, **Then** 403.
5. **Given** PIN sai, **When** xin mã, **Then** 401 và tăng số lần sai của người duyệt.

---

### User Story 2 - Khóa tạm sau nhiều lần sai (Priority: P1)

Ai đó đoán mật khẩu hoặc PIN. Sai 5 lần liên tiếp thì tài khoản bị khóa đăng nhập (hoặc khóa PIN) 15 phút. Đúng một lần thì đếm lại từ 0.

**Why this priority**: SEC-02. Không có khóa thì PIN 6 số đoán được trong vài phút.

**Acceptance Scenarios**:

1. **Given** sai mật khẩu 5 lần, **When** đăng nhập lần 6 kể cả với mật khẩu đúng, **Then** 423, báo còn bao nhiêu phút.
2. **Given** đã qua 15 phút, **When** đăng nhập đúng, **Then** thành công, bộ đếm về 0.
3. **Given** PIN sai 5 lần, **When** xin duyệt lần 6, **Then** 423; đăng nhập bằng mật khẩu của người đó vẫn bình thường (hai bộ đếm riêng).
4. **Given** Supervisor bị khóa, **When** Supervisor khác bấm "Mở khóa" (`POST /staff/{id}/unlock`), **Then** xóa khóa và bộ đếm.
5. **Given** username không tồn tại, **When** đăng nhập sai nhiều lần, **Then** vẫn 401 như cũ, không lộ là tài khoản không có.

---

### User Story 3 - Đặt và đặt lại PIN (Priority: P1)

Người dùng tự đặt PIN 6 số sau khi nhập lại mật khẩu. Quên PIN thì Supervisor khác xóa PIN để người đó đặt lại (không tự xóa PIN của mình qua đường này).

**Acceptance Scenarios**:

1. **Given** đã đăng nhập, **When** `PUT /auth/pin` với mật khẩu đúng và PIN 6 số, **Then** lưu PIN (bcrypt), audit `STAFF_PIN_SET`.
2. **Given** PIN không đủ 6 số, toàn số giống nhau (`000000`) hoặc dãy tăng/giảm (`123456`), **When** đặt, **Then** 422.
3. **Given** Supervisor A, **When** `POST /staff/{B}/reset-pin`, **Then** PIN của B bị xóa, khóa PIN được mở, audit ngoại lệ `STAFF_PIN_RESET`. A tự reset chính mình thì 400.
4. **Given** `GET /auth/me`, **Then** có `has_pin` để FE biết cần nhắc đặt PIN.

---

### User Story 4 - Bật bắt buộc PIN theo cấu hình (Priority: P2)

Hiện FE chưa có hộp duyệt. Nếu bắt buộc PIN ngay, Supervisor đang hủy món, hoàn tiền trên staging sẽ bị chặn và gate QA đỏ. Cấu hình `APPROVAL_PIN_REQUIRED`:

- `false` (mặc định tới khi FE xong): người có quyền làm như cũ không cần mã; người không có quyền làm được nếu có mã duyệt hợp lệ.
- `true`: ba thao tác trên luôn cần mã duyệt, kể cả Supervisor (Supervisor tự nhập PIN của mình).

## Edge Cases

- Mã duyệt chỉ lưu dạng băm (SHA-256), không ghi vào log hay audit.
- Hai request dùng cùng một mã cùng lúc: chỉ một request thành công (khóa dòng mã duyệt).
- Thao tác thất bại sau khi đã kiểm mã (vd món đã phục vụ, 409): transaction rollback, mã chưa bị tiêu, dùng lại được trong 60 giây.
- Người duyệt bị khóa tài khoản (`is_active = false`) sau khi cấp mã: mã không dùng được nữa.
- Supervisor xin mã cho chính thao tác mình làm: được, người làm và người duyệt trùng nhau.
- Gửi lại cùng Idempotency-Key của thao tác đã làm: trả kết quả cũ, không cần mã mới.
- Khóa đăng nhập không áp cho tài khoản không tồn tại (không tạo dữ liệu theo username lạ).

## Requirements

### Functional Requirements

- **FR-001**: `Staff` MUST có `pin_hash` (bcrypt, null = chưa đặt), bộ đếm và thời điểm khóa riêng cho mật khẩu và cho PIN.
- **FR-002**: Đăng nhập sai MUST tăng bộ đếm; đến `LOGIN_MAX_FAILED` (5) thì khóa `LOGIN_LOCK_MINUTES` (15), trả 423. Đúng thì đặt lại về 0. Hai số đặt qua cấu hình.
- **FR-003**: `PUT /auth/pin` MUST kiểm mật khẩu hiện tại, PIN đúng 6 số, không phải số lặp hoặc dãy liên tiếp.
- **FR-004**: `POST /auth/approve` (đã đăng nhập) MUST nhận `action`, `entity_id`, `approver_username`, `pin`; người duyệt cùng outlet, đang hoạt động, có PIN, không bị khóa PIN, và có quyền tương ứng với `action`. Trả `approval_token` + `expires_at`.
- **FR-005**: Mã duyệt MUST gắn với `action`, `entity_id`, người xin; hết hạn sau `APPROVAL_TOKEN_TTL_SECONDS` (60); dùng một lần.
- **FR-006**: Các thao tác MUST nhận header `X-Approval-Token`:

  | `action` | API | `entity_id` | Quyền người duyệt |
  |---|---|---|---|
  | `ORDER_ITEM_VOID` | `POST /orders/{id}/items/{item_id}/void` | `item_id` | `OVERRIDE` |
  | `ORDER_ITEM_REFIRE` | `POST /orders/{id}/items/{item_id}/refire` | `item_id` | `OVERRIDE` |
  | `PAYMENT_REFUND` | `POST /payments/{id}/refunds` | `payment_id` | `PAYMENT_REFUND` |
  | `REWARD_OVERRIDE` | `POST /orders/{id}/rewards` có `override_reason` | `order_id` | `OVERRIDE` |

- **FR-007**: Audit của thao tác được duyệt MUST có `approved_by`. Audit `APPROVAL_GRANTED`, `APPROVAL_PIN_FAILED`, `STAFF_LOGIN_LOCKED`, `STAFF_PIN_LOCKED`, `STAFF_PIN_SET`, `STAFF_PIN_RESET`.
- **FR-008**: `POST /staff/{id}/reset-pin` (quyền `STAFF_MANAGE`, không tự làm cho mình) MUST xóa PIN và khóa PIN. `POST /staff/{id}/unlock` MUST xóa thêm khóa đăng nhập và khóa PIN.
- **FR-009**: `APPROVAL_PIN_REQUIRED` (mặc định `false`) quyết định Supervisor có phải dùng mã duyệt hay không (Story 4).
- **FR-010**: `GET /auth/me` và danh sách nhân viên MUST có `has_pin`, `locked_until` (đăng nhập) để màn Nhân viên hiện trạng thái.

### Key Entities

- **Staff (đã có)**: thêm `pin_hash`, `failed_login_count`, `login_locked_until`, `failed_pin_count`, `pin_locked_until`.
- **ApprovalGrant (mới)**: mã duyệt đã cấp: băm của mã, `action`, `entity_id`, người xin, người duyệt, hết hạn, đã dùng lúc nào.

## Success Criteria

- **SC-001**: Với `APPROVAL_PIN_REQUIRED=false`, toàn bộ test hiện có đạt mà không sửa.
- **SC-002**: Không có cách dùng một mã duyệt hai lần, kể cả gọi đồng thời (test Postgres).
- **SC-003**: Thử 6 lần PIN sai liên tiếp, lần 6 bị từ chối dù PIN đúng.

## Assumptions

- Phiếu B4 ghi PIN 4–6 số; ADR 0004 chốt 6 số, theo ADR.
- Người duyệt tự gõ tên đăng nhập và PIN của mình vào hộp duyệt (`approver_username`). Không thêm API liệt kê Supervisor cho thu ngân, để không lộ danh sách tài khoản quản lý.
- Ngắt WebSocket khi khóa tài khoản thuộc R11, không làm ở đây.
