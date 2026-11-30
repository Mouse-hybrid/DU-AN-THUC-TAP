# Feature Specification: Phiên bản đơn, sửa số khách, hủy phiên bàn

- **Feature Branch**: `feat/order-version-session`
- **Created**: 2026-11-30
- **Status**: Draft — các quyết định đã có ở ADR 0004 (P2-RFI-VER, P2-RFI-TBL)
- **Hạng mục backlog**: R8 (Pha 3, P1)
- **Nguồn**:
  - BRD: BR-OM-VER-005/006 (xung đột phiên bản đơn), Order Versioning (`device_id`), Guest Count Management, Order Cancellation.
  - ADR 0004 P2-RFI-VER: `expected_version` **không bắt buộc**; lệch thì 409 kèm `current_version`; gửi lại cùng Idempotency-Key thì nhận kết quả cũ.
  - ADR 0004: **không có bỏ gộp bàn** ("use Split Bill… not unmerge"), nên phần "bỏ gộp" của R8 không làm.
  - QA: P2-ORD-001 (Skipped, chờ R8).

## User Scenarios & Testing

### User Story 1 - Hai máy sửa cùng một đơn (Priority: P1)

Waiter A và Waiter B cùng mở đơn bàn 5, đang ở phiên bản 3. A thêm món, đơn lên phiên bản 4. B (vẫn thấy phiên bản 3) bấm bỏ một món. Hệ thống từ chối B với 409, báo đơn đã ở phiên bản 4, để B tải lại rồi làm lại; không ghi đè thay đổi của A.

**Independent Test**: gọi API sửa đơn hai lần với cùng `expected_version`; lần hai trả 409 và `current_version` mới.

**Acceptance Scenarios**:

1. **Given** đơn ở phiên bản 3, **When** gửi thao tác sửa với `expected_version=3`, **Then** thành công, đơn lên phiên bản 4.
2. **Given** đơn ở phiên bản 4, **When** gửi `expected_version=3`, **Then** 409, body có `current_version: 4`, đơn không đổi.
3. **Given** không gửi `expected_version`, **When** sửa đơn, **Then** chạy như hiện nay (FE cũ không hỏng).
4. **Given** lần gửi đầu thành công, **When** gửi lại cùng Idempotency-Key và cùng `expected_version`, **Then** nhận kết quả cũ, không 409.
5. **Given** máy gửi header `X-Device-Id`, **When** thao tác tạo phiên bản đơn, **Then** `order_version.device_id` lưu giá trị đó.

---

### User Story 2 - Sửa số khách (Priority: P2)

Bàn mở với 2 khách, thêm 2 người tới. Waiter sửa số khách thành 4. Số khách dùng cho chia đều theo số khách khi thanh toán.

**Acceptance Scenarios**:

1. **Given** phiên bàn đang mở, **When** `PATCH /tables/{id}/session` với `guest_count: 4`, **Then** lưu, audit trước/sau.
2. **Given** bàn không có phiên đang mở, hoặc là bàn phụ đã gộp vào bàn khác, **When** sửa, **Then** 409.
3. **Given** `guest_count` < 1 hoặc > 100, **Then** 422.

---

### User Story 3 - Hủy phiên khi khách về trước khi gọi món (Priority: P2)

Khách ngồi rồi đi trước khi gọi món. Waiter hủy phiên để bàn trống lại ngay, không phải tạo đơn rỗng rồi thanh toán 0đ.

**Acceptance Scenarios**:

1. **Given** phiên chưa có món nào (hoặc chỉ có món đã hủy) và chưa thu tiền, **When** `POST /tables/{id}/session/cancel` với lý do, **Then** phiên đóng, các đơn rỗng đóng, bàn về `AVAILABLE`, mã QR của phiên hết hiệu lực, audit ngoại lệ `TABLE_SESSION_CANCELLED`.
2. **Given** phiên đã có món chưa hủy, **When** hủy, **Then** 409 ("đã có món, dùng hủy món hoặc thanh toán").
3. **Given** bàn đang gộp bàn khác vào, **When** hủy, **Then** các bàn phụ cũng trả về `AVAILABLE`.
4. **Given** bàn là bàn phụ đã gộp vào bàn khác, **When** hủy, **Then** 409 (phải hủy ở bàn chính).

## Edge Cases

- `expected_version` chỉ kiểm ở API của nhân viên. API QR của khách không nhận (khách không thấy phiên bản).
- Kiểm phiên bản **sau** khi khóa dòng đơn, nên hai request đồng thời cùng `expected_version` chỉ một request qua.
- `X-Device-Id` không hợp lệ (quá 64 ký tự, ký tự lạ) thì bỏ qua, không lỗi.
- Hủy phiên khi còn link VNPay đang chờ: phiên chưa có món nên không thể có thanh toán; vẫn kiểm "chưa thu tiền" để chắc chắn.

## Requirements

- **FR-001**: Các API sửa đơn của nhân viên MUST nhận query `expected_version` (số nguyên ≥ 1, không bắt buộc): thêm món, sửa món, bỏ món, gửi bếp, hủy món, làm lại món, tách đơn.
- **FR-002**: Lệch phiên bản MUST trả 409 với `detail = {"message": "...", "current_version": N}`.
- **FR-003**: `order_version` MUST có `device_id` (null được), lấy từ header `X-Device-Id`.
- **FR-004**: `PATCH /tables/{table_id}/session` (quyền `TABLE_OPEN`, Idempotency-Key) MUST sửa `guest_count`, audit `TABLE_SESSION_UPDATED`.
- **FR-005**: `POST /tables/{table_id}/session/cancel` (quyền `TABLE_OPEN`, Idempotency-Key, `reason` bắt buộc) MUST theo Story 3; audit `TABLE_SESSION_CANCELLED` là ngoại lệ.
- **FR-006**: Phát sự kiện realtime `TABLE_SESSION_UPDATED` / `TABLE_SESSION_CANCELLED` cho kênh `tables`.

## Success Criteria

- **SC-001**: Không gửi `expected_version` thì toàn bộ test hiện có đạt mà không sửa.
- **SC-002**: Hai request cùng `expected_version` chạy đồng thời: đúng một request thành công (test Postgres).
