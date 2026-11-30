# Research: Phiên bản đơn, sửa số khách, hủy phiên bàn

## R-1. `expected_version` đặt ở đâu

- **Decision**: query param `?expected_version=N` cho mọi API sửa đơn.
- **Rationale**: một cách chung cho cả API có body (thêm món, sửa món, hủy món, tách đơn) và không có body (bỏ món, gửi bếp, làm lại món). Không đổi body nên không đổi hash Idempotency-Key của client đang dùng.
- **Alternatives**: trường trong body (không áp được cho `DELETE` và các `POST` không body); header `If-Match` (đúng chuẩn HTTP nhưng ADR đã gọi tên `expected_version`, và FE dễ gửi query hơn).

## R-2. Thứ tự kiểm

1. Kiểm Idempotency-Key trước: gửi lại cùng key trả kết quả cũ dù đơn đã lên phiên bản mới (ADR).
2. Khóa dòng đơn (đã có trong `_load_order_or_404`), rồi so `current_version`.
3. Rồi mới kiểm trạng thái đơn/món như hiện nay.

## R-3. `device_id`

- **Decision**: middleware đọc header `X-Device-Id` (`^[A-Za-z0-9._:-]{1,64}$`), đặt vào contextvar; cột `order_version.device_id` lấy mặc định từ contextvar. Không phải sửa từng chỗ tạo `OrderVersion`.
- Header sai định dạng thì bỏ qua (null), không chặn request: đây là dữ liệu truy vết, không phải bảo mật.

## R-4. Hủy phiên: trạng thái nào

- **Decision**: phiên → `CLOSED` (không thêm trạng thái `CANCELLED`), phân biệt bằng audit `TABLE_SESSION_CANCELLED`. Bàn → `AVAILABLE` (khách chưa dùng bữa, không cần dọn).
- **Rationale**: thêm trạng thái phải sửa CHECK và mọi chỗ đang lọc `CLOSED`; lợi ích không đáng ở Pha 3.

## R-5. Bỏ gộp bàn

- Không làm. ADR 0004 đã chốt theo BRD: khách muốn trả riêng thì tách bill.
