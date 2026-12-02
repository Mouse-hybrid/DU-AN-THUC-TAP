# Feature Specification: Bộ dựng layout nhà hàng cho admin

- **Feature Branch**: `feat/layout-nha-hang`
- **Created**: 2026-12-02
- **Status**: Draft
- **Nguồn**: yêu cầu của người dùng 02/12; 12 câu hỏi Q1-Q12 đã được trả lời.

## Bối cảnh

Một nhà hàng, nhiều tầng/phòng, chưa có cách nào thêm bàn hay xếp bàn lên mặt bằng. Bàn chỉ được seed sẵn và gán vào khu.

## Phạm vi

| Làm | Không làm (lý do) |
|---|---|
| Màn `/admin/layout`: tab tầng, mặt bằng dạng lưới, bộ bàn mẫu 2/4/6/8 chỗ, kéo thả, tự lưu ngay | Sửa `/tables` thành sơ đồ theo vị trí (để bản sau) |
| Một cấp `TableArea` cho cả tầng và phòng | Hai cấp Tầng > Phòng |
| Thêm bàn, đổi mã/số ghế/vị trí/tầng, xóa mềm; ẩn tầng | Xoay bàn, tường, cửa, hoàn tác, chọn nhiều bàn, bàn tròn, số ghế tự nhập |
| Quyền `TABLE_LAYOUT_MANAGE` (mặc định Supervisor) | Bố cục riêng cho điện thoại dưới 768px |

## Quy tắc

- Bàn hít vào ô lưới (snap-to-grid); `pos_x`, `pos_y` là số ô, backend chấp nhận 0-1000, frontend ép vào khung 20 x 12 ô.
- `seats` chỉ nhận 2, 4, 6, 8. Hình vuông cho 2 và 4 chỗ, chữ nhật cho 6 và 8 chỗ.
- Bàn có trạng thái khác `AVAILABLE` không được đổi vị trí, tầng, số ghế, mã hay xóa (409). Ngoại lệ: bàn chưa có tầng hoặc chưa có vị trí vẫn được xếp chỗ lần đầu.
- Bàn chỉ xóa mềm (`is_active=false`), vì phiên, đơn, audit trỏ tới bàn. Mã của bàn đã xóa vẫn bị giữ: tạo bàn trùng mã trả 409.
- Tầng còn bàn đang hoạt động thì không ẩn được (409).
- `POST /api/v1/tables` bắt buộc `Idempotency-Key`; các PATCH hiện có không bắt buộc (frontend vẫn gửi).

## User Scenarios & Testing

### User Story 1 - Admin dựng mặt bằng (Priority: P1)

**Acceptance Scenarios**:

1. **Given** một tầng, **When** kéo "Bàn 4 người" vào mặt bằng, **Then** bàn mới (mã `B{n}`) nằm đúng ô thả và được lưu ngay.
2. **Given** một bàn trống, **When** kéo sang ô khác, sang tab tầng khác hoặc nhấn mũi tên, **Then** vị trí/tầng được lưu; lỗi thì bàn về chỗ cũ kèm thông báo.
3. **Given** một bàn trống, **When** kéo vào thùng rác và xác nhận, **Then** bàn biến mất khỏi mọi màn; mở bàn, chuyển, gộp trả 404.

### User Story 2 - Bàn đang vận hành được bảo vệ (Priority: P1)

1. **Given** bàn đang có khách, **Then** màn layout hiện bàn bị khóa và API trả 409 khi đổi hoặc xóa.
2. **Given** bàn có bàn khác gộp vào, **Then** không xóa được.

### User Story 3 - Quyền (Priority: P2)

1. **Given** vai trò không có `TABLE_LAYOUT_MANAGE`, **Then** không thấy menu và API trả 403; người của outlet khác nhận 404.

## Success Criteria

- SC-001: test `backend/tests/test_table_layout.py` và `test_areas.py` đạt.
- SC-002: `npm run typecheck`, `npm run lint`, `npm run build` đạt.
