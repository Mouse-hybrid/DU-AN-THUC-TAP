# Research: Supervisor duyệt bằng PIN

## R-1. Mã duyệt: JWT hay dòng trong DB

- **Decision**: dòng `approval_grant` trong DB, client nhận chuỗi ngẫu nhiên 32 byte (`secrets.token_urlsafe`), DB chỉ lưu SHA-256 của chuỗi.
- **Rationale**: "dùng một lần" cần trạng thái phía server. JWT có hạn 60 giây vẫn dùng lại được trong 60 giây đó nếu không có danh sách đã dùng. Tiêu mã bằng `SELECT … FOR UPDATE` rồi đặt `used_at` trong cùng transaction với thao tác, nên thao tác lỗi (rollback) thì mã chưa bị tiêu.
- **Alternatives**: JWT + bảng `jti` đã dùng: vẫn phải có bảng, phức tạp hơn.

## R-2. Thứ tự khóa

- Tiêu mã duyệt trong cùng transaction, **sau** khi đã khóa đơn/thanh toán của thao tác (constitution II: phiên bàn → đơn → thanh toán → khách hàng). Mã duyệt là bảng riêng, không ai khóa nó theo thứ tự khác, nên khóa nó cuối cùng không gây deadlock.

## R-3. Khóa sau nhiều lần sai

- **Decision**: bộ đếm trên dòng `staff`, khóa dòng (`FOR UPDATE`) khi tăng. Hai bộ đếm: mật khẩu và PIN.
- **Rationale**: đơn giản, chạy được nhiều worker (không cần Redis, nguyên tắc VIII). Bộ đếm theo tài khoản, không theo IP: nhà hàng dùng chung IP.
- **Trả mã**: 423 Locked cho tài khoản đang khóa. Có lộ là tài khoản tồn tại, nhưng chỉ sau khi đã đoán sai 5 lần; tài khoản không tồn tại luôn 401.
- **Đăng nhập sai khi đang khóa**: không tăng bộ đếm, không gia hạn khóa (tránh bị khóa mãi do người khác cố tình thử).

## R-4. Bắt buộc mã duyệt cho cả Supervisor hay không

- ADR 0004 ghi "bắt buộc dùng khi…". Nhưng FE chưa có hộp duyệt, và gate QA đang hủy món, hoàn tiền bằng tài khoản Supervisor.
- **Decision**: cờ `APPROVAL_PIN_REQUIRED`, mặc định `false`. Khi `false`, mã duyệt là **đường thêm** cho người không có quyền. Bật `true` khi FE có hộp duyệt và QA cập nhật test (giống cách VAT mặc định tắt ở spec 003).

## R-5. Kiểm PIN yếu

- Chặn `000000`…`999999` (một chữ số lặp) và dãy tăng/giảm liên tục (`123456`, `654321`, `012345`…). Không chặn ngày sinh: không có dữ liệu để kiểm.

## R-6. bcrypt cho PIN

- Dùng chung `hash_password`/`verify_password` sẵn có. PIN 6 số chỉ có 10⁶ giá trị, nên bcrypt không đủ chống dò offline nếu lộ DB; khóa 5 lần mới là lớp bảo vệ chính khi online. Ghi nhận rủi ro, không làm thêm (không có HSM ở dự án này).
