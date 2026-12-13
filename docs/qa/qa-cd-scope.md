# Phạm vi QA CD và kiểm thử thanh toán

## Sau khi triển khai

Khi Backend CI thành công sau một lần push vào main, workflow `QA CD post-deploy three gates` đối chiếu SHA staging, health, ready, hợp đồng API, truy cập ẩn danh và bằng chứng hồi quy. Các ngưỡng Phase 2 và UX/UI sử dụng bằng chứng lịch sử. Kết quả xanh chỉ xác nhận các kiểm tra được chọn.

Job SIT dùng dữ liệu nghiệp vụ và thông tin đăng nhập riêng. Lượt tự động bỏ qua cả 16 bước. Dừng kịch bản sau bước 12 vẫn có thể khiến phần dọn dữ liệu tạo khoản thu CASH để đóng đơn. Vì vậy không chạy một phần kịch bản này để thay thế smoke.

## Kiểm thử thủ công trên máy cá nhân

Nếu QA nhập dữ liệu theo [hướng dẫn VNPay Sandbox](vnpay-sandbox-qa-guide.md) trên máy cá nhân, giữ tùy chọn `sandbox_sit` tắt. Ghi kết quả dưới loại Manual, kèm ngày giờ, SHA, mã ca, kết quả thực tế, đối chiếu trạng thái đơn và bằng chứng đã che dữ liệu nhạy cảm. Không đưa thông tin thẻ, OTP, PIN, token hay URL đã ký vào báo cáo.

## Chỉ khi cần tự động hóa toàn bộ SIT trên QA3

Đây là một phiên riêng có ghi dữ liệu. Phiên này có thể tạo đơn, ghi CASH, gọi VNPay Sandbox và xử lý dữ liệu sau thanh toán. Không kích hoạt đồng thời với lượt thao tác tay trên cùng dữ liệu.

1. Kiểm tra đúng bản đã triển khai trên staging và xác nhận môi trường thử nghiệm sẵn sàng. Chỉ dùng phiên được phép chạy kiểm thử thanh toán tự động.
2. Trong Actions, chọn `QA CD post-deploy three gates` → `Run workflow` trên `main`. Để trống các tùy chọn nếu chỉ cần kiểm tra an toàn.
3. Để yêu cầu SIT, chủ động chọn `sandbox_sit` và xác nhận đúng 40 ký tự SHA của main đang triển khai trong `confirm_app_sha`. Không nhập mã bí mật vào ô này.
4. Chỉ lượt chạy mới, đúng nhánh và đúng SHA, vượt đủ các kiểm tra staging mới được chạy SIT. Dùng một lần xác nhận mới nếu cần thử lại. Không dùng Re-run để lặp giao dịch.

Lượt yêu cầu SIT bị bỏ qua, hủy hoặc thất bại không được ghi nhận đạt. Đọc báo cáo SIT riêng, kiểm đủ 16 bước, SHA trước/sau và cleanup. Không tự chuyển trạng thái testcase từ màu của Actions. Các lần chạy cũ giữ định nghĩa workflow cũ, tránh chạy lại chúng để kiểm tra chính sách mới.
