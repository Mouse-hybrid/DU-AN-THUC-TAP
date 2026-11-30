# Research: KDS bản thu gọn

## R-1. "Thu hồi" nghĩa là gì

- BRD gộp "Item Re-fire / Recall". Re-fire (làm lại món đã phục vụ) đã có. Recall ở các hệ KDS thường là **đưa món vừa bấm xong về lại màn bếp** khi bếp bấm nhầm.
- **Decision**: `READY → PREPARING`, chỉ khi món chưa được lấy. Giữ `started_at` để SLA tính liên tục (bấm nhầm không làm món "trẻ lại").
- **Không dùng** trạng thái `RECALLED` có sẵn trong enum: món thu hồi vẫn là món đang nấu; dùng `PREPARING` thì mark-ready, hàng đợi, SLA chạy như cũ, không phải sửa thêm chỗ nào.

## R-2. Thứ tự ưu tiên

- `RUSH` (làm lại, khách đang chờ) > `VIP` > `ALLERGY` > `NORMAL`.
- `ALLERGY` là cờ "cần làm cẩn thận" hơn là "làm nhanh"; xếp trên `NORMAL` để bếp thấy sớm. PO có thể đổi thứ tự `VIP`/`ALLERGY`: chỉ sửa hằng `PRIORITY_RANK`.

## R-3. Khách QR đặt ưu tiên

- Khách chỉ chọn được `ALLERGY` (báo dị ứng). `VIP`, `RUSH` là quyết định của nhân viên.
