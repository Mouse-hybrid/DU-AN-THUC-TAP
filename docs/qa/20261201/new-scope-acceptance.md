# Tiêu chí QA đề xuất cho phạm vi cần hoàn tất trước 08/12/2026

Trạng thái: bản QA đề xuất để BE/FE/PO chốt. Chưa có kết quả nghiệm thu cho tính năng mới.
Baseline đối chiếu: app 4347b23, QA 1899c93. Giữ lịch sử ba bộ 116/71/42 ca; các ID dưới đây chưa được cộng vào mẫu số hiện hành.

## 1. Layout kéo bàn/ghế từ kho vào sảnh

| ID | Điều kiện cần kiểm |
|---|---|
| LAYOUT-01 | Người có quyền kéo bàn/ghế chưa đặt vào sảnh; lưu đúng ID, khu vực và tọa độ; tải lại/đăng nhập máy khác vẫn đúng vị trí. |
| LAYOUT-02 | Di chuyển hoặc đưa đối tượng đủ điều kiện về kho không tạo bản sao, mất đối tượng hay tọa độ sai. Lưu lỗi phải hiển thị rõ, không giả vờ đã lưu. |
| LAYOUT-03 | Vai trò không có quyền bị chặn cả UI và API; không sửa layout của outlet khác. |
| LAYOUT-04 | Hai máy sửa đồng thời có xử lý xung đột rõ ràng; kiểm bàn đang có khách/gộp bàn theo policy đã chốt. |

Cần chốt: mô hình ghế riêng hay số ghế của bàn, quyền sửa, tọa độ/biên/va chạm, xoay/kích thước, bàn đang phục vụ có được đưa về kho không, lịch sử thay đổi. Gán bàn vào khu vực hiện có chưa thay thế được chức năng layout kéo thả.

## 2. Dashboard cho Waiter, Kitchen và Cashier

| ID | Điều kiện cần kiểm |
|---|---|
| DASH-01 | Waiter: số bàn phục vụ, món sẵn sàng và yêu cầu thanh toán khớp API; cập nhật sau phục vụ/chuyển/gộp bàn. |
| DASH-02 | Kitchen: hàng đợi, khối lượng việc và số món hoàn thành/trễ khớp đúng item/ticket trên KDS. |
| DASH-03 | Cashier: tiền chưa trả/đã trả một phần/đang chờ/đã thu khớp ledger; pending hoặc failed không cộng thành tiền đã thu. |
| DASH-04 | Mỗi vai trò chỉ thấy chỉ số và outlet được phép; kiểm trạng thái rỗng, tải lỗi, mất kết nối và đồng bộ lại. Tải lỗi không được hiển thị số 0 gây hiểu nhầm. |

Cần chốt: khoảng thời gian báo cáo, múi giờ, đơn vị đếm (dòng món/phần ăn/đơn), refresh, quyền xem doanh thu và thông tin khách.

## 3. KDS theo thời gian chế biến từng món

| ID | Điều kiện cần kiểm |
|---|---|
| ETA-01 | Thời gian chế biến được kiểm giá trị hợp lệ và lưu snapshot trên item; sửa menu sau đó không làm sai lịch sử đơn. |
| ETA-02 | Khi có cùng giờ cần phục vụ, hệ thống tính thời điểm cần bắt đầu theo quy tắc đã chốt. Ví dụ cần xong 12:40: phở 34 phút bắt đầu muộn nhất 12:06, chả giò 15 phút là 12:25. |
| ETA-03 | Thay yêu cầu gấp, thời gian chờ hoặc deadline tạo thứ tự xác định; kiểm nhiều phần, nhiều station, hòa ưu tiên và không bỏ đói món chờ lâu. |
| ETA-04 | Start/ready/pickup/served và recall/refire giữ đúng ý nghĩa timer; dùng đồng hồ kiểm thử cho mốc biên, không cần đợi thật 34 phút. |

34/15 phút chỉ là dữ liệu minh họa QA, chưa phải định mức nhà hàng được duyệt. Chỉ biết món nấu lâu hơn chưa đủ để kết luận luôn ưu tiên cao hơn nếu chưa có quy tắc deadline/khách cần gấp.

Cần BE/PO chốt: timer bắt đầu khi gửi hay khi bắt đầu nấu, giờ phục vụ mục tiêu, ảnh hưởng số lượng/nấu theo mẻ, công suất station, quyền đổi ưu tiên, ALLERGY/VIP và quy tắc hòa. KDS hiện hành có RUSH > VIP > ALLERGY > NORMAL, cùng mức FIFO; SLA mặc định 8/12/15 phút từ PREPARING đến READY cần được đối chiếu với thời gian riêng từng món. Đây chưa phải thuật toán ETA mới.

## SIT, UAT và mô tả hệ thống

- Giữ nguyên evidence 16 bước cũ. Bổ sung luồng layout → mở bàn → POS/QR → ETA/KDS → phục vụ → thanh toán → dọn bàn và đối soát dashboard trên fixture riêng.
- UAT cần người đại diện vai trò xem thao tác và chỉ số; Passed tự động là evidence chức năng, chưa thay chữ ký nghiệm thu nghiệp vụ.
- Mỗi run ghi app/QA SHA, ID tiêu chí, JSON/PNG, cleanup và defect còn mở. Mô tả hệ thống phải có vai trò, màn hình, API/trạng thái, tích hợp, CI/CD và giới hạn đã biết.
- Mốc phối hợp đề xuất: 01/12 chốt scope/contract; 03/12 có build ổn định; 04/12 SIT/UAT chính; 07/12 retest và bàn giao. Đây là đề xuất QA, chưa phải cam kết BE/FE.
