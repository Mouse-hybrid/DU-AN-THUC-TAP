# Feature Specification: Màn POS theo vai trò và chạy khi mất mạng (PWA)

- **Feature Branch**: `feat/pos-offline-pwa`
- **Created**: 2026-12-04
- **Status**: Draft
- **Nguồn**: yêu cầu của người dùng 04/12. Đã chốt: hướng 1 là PWA, chưa đặt máy chủ ở quán. Đã trả lời 3 câu hỏi Q1-Q3 bên dưới.

## Bối cảnh

Hiện chỉ có bản web, mở bằng trình duyệt; mất internet là không dùng được. Giao diện đang là trang web có menu trái cho mọi vai trò, chưa giống máy POS. Nhà hàng cần:

1. Một ứng dụng cài lên điện thoại, máy tính bảng và PC.
2. Mỗi vai trò có màn POS gọn, nút to.
3. Vẫn phục vụ được khi rớt mạng ngắn.

## Quyết định đã chốt

- **Q1. Làm gì khi mất mạng.** Được làm các thao tác phục vụ cơ bản:
  - Mở bàn, gọi món, sửa hoặc bỏ món chưa gửi bếp.
  - Gửi bếp: lệnh được xếp hàng trong máy.
  - Yêu cầu thanh toán, thu tiền mặt.
  - Không được làm khi mất mạng: VNPay, các thao tác cần PIN quản lý (hủy món đã gửi, làm lại món, hoàn tiền, ưu đãi ngoại lệ), chuyển bàn, gộp bàn, tách bill, màn quản trị.
- **Q2. Thao tác bị server từ chối khi gửi lại.** Ứng dụng báo cho người dùng và để họ tự xử lý:
  - Thao tác nằm ở danh sách "Chưa gửi được" kèm lý do.
  - Nhân viên chọn gửi lại, chuyển sang bàn khác hoặc bỏ.
  - Ứng dụng không tự đoán thay, không tự bỏ.
- **Q3. Màn theo vai trò.** Thêm chế độ POS vào cùng một ứng dụng:
  - Phục vụ, Thu ngân, Bếp đăng nhập vào thẳng màn POS: không có menu trái, nút to.
  - Quản lý vẫn dùng giao diện web như hiện tại, và có nút chuyển sang chế độ POS.

## Phạm vi

| Làm | Không làm (lý do) |
|---|---|
| Cài được (PWA): có manifest, icon, mở toàn màn hình | Đưa lên CH Play / App Store (để sau, bọc Capacitor nếu cần) |
| Mất mạng vẫn mở được ứng dụng và xem thực đơn, sơ đồ bàn, đơn đang có (bản lưu gần nhất) | Đồng bộ giữa các máy khi cùng mất mạng (cần máy chủ tại quán, là hướng 2) |
| Hàng đợi thao tác trong máy (outbox), tự gửi lại theo đúng thứ tự khi có mạng | Bếp nhận món khi phục vụ đang mất mạng (món chỉ tới bếp khi máy phục vụ có mạng lại) |
| Màn "Chưa gửi được" để xử lý thao tác bị từ chối | In hóa đơn VAT hoặc hóa đơn điện tử khi mất mạng |
| Chế độ POS: Phục vụ (điện thoại), Thu ngân (máy tính bảng nằm ngang), Bếp (toàn màn) | Thiết kế lại màn quản trị |

## Quy tắc

- Mỗi thao tác trong hàng đợi được tạo `Idempotency-Key` ngay lúc bấm. Gửi lại bao nhiêu lần cũng không tạo trùng; backend đã hỗ trợ điều này.
- Thao tác tạo ra thực thể mới (mở bàn tạo phiên, tạo đơn) dùng **mã tạm** trong máy. Các thao tác sau trỏ tới mã tạm đó. Khi gửi lên, mã tạm được thay bằng mã thật server trả về. Thao tác cha bị từ chối thì các thao tác con dừng lại, nằm trong "Chưa gửi được".
- Giá và tổng tiền hiển thị khi mất mạng lấy từ thực đơn đã lưu và có ghi chú "tạm tính". Server tính lại khi đồng bộ; nếu lệch thì báo.
- Hàng đợi gắn với tài khoản đã tạo ra nó:
  - Còn thao tác chưa gửi thì đăng xuất phải xác nhận.
  - Không ai khác được gửi hộ hàng đợi đó.
  - Token hết hạn (8 giờ) thì giữ nguyên hàng đợi, hỏi đăng nhập lại đúng người đó rồi gửi tiếp.
- Thu tiền mặt khi mất mạng được ghi vào hàng đợi, và màn thu ngân hiện "Chưa đồng bộ". Đơn chỉ đóng khi server xác nhận.
- Mất mạng thì nút của các thao tác không cho phép bị mờ, kèm dòng "Cần có mạng".

## User Scenarios & Testing

### User Story 1 - Cài ứng dụng và mở khi mất mạng (Priority: P1)

1. **Given** đã đăng nhập một lần trên máy, **When** tắt mạng rồi mở ứng dụng, **Then** vào được màn POS, thấy thực đơn, sơ đồ bàn và đơn theo bản lưu gần nhất, kèm băng "Đang mất mạng, dữ liệu lúc HH:MM".
2. **Given** Chrome hoặc Edge trên Android/PC, **When** chọn "Cài đặt ứng dụng", **Then** có biểu tượng NOVA POS và ứng dụng mở toàn màn hình.

### User Story 2 - Phục vụ gọi món khi mất mạng (Priority: P1)

1. **Given** mất mạng, **When** phục vụ mở bàn trống, gọi 3 món rồi bấm gửi bếp, **Then** bàn hiện "Đang chờ gửi (3)"; khi có mạng lại, các thao tác tự gửi theo thứ tự và bếp nhận đúng 3 món.
2. **Given** mạng chập chờn khiến cùng thao tác được gửi 2 lần, **When** đồng bộ, **Then** server chỉ ghi nhận 1 lần.
3. **Given** mất mạng, **When** bấm Hủy món đã gửi bếp, Chuyển bàn hoặc VNPay, **Then** nút bị mờ và hiện "Cần có mạng".

### User Story 3 - Xử lý thao tác bị từ chối (Priority: P1)

1. **Given** máy A và máy B cùng mở bàn B5 khi mất mạng, **When** có mạng lại, **Then** máy gửi sau thấy B5 trong "Chưa gửi được" với lý do "Bàn đã có phiên". Món đã gọi được giữ lại, nhân viên chọn: thêm vào phiên đang có của B5, chuyển sang bàn khác, hoặc bỏ.
2. **Given** mở bàn bị từ chối, **Then** các thao tác gọi món và gửi bếp phía sau không bị gửi lên mà chờ người dùng xử lý.

### User Story 4 - Màn POS theo vai trò (Priority: P2)

1. **Given** tài khoản Phục vụ, **When** đăng nhập trên điện thoại, **Then** vào màn POS Phục vụ: lưới bàn, gọi món, món sẵn sàng; không có menu trái.
2. **Given** tài khoản Thu ngân trên máy tính bảng nằm ngang, **Then** bên trái là danh sách bàn chờ thanh toán, bên phải là màn thanh toán.
3. **Given** tài khoản Bếp, **Then** vào thẳng màn bếp toàn màn hình.
4. **Given** tài khoản Quản lý, **Then** vào giao diện web như hiện tại và có nút "Chế độ POS".

### User Story 5 - Thu tiền mặt khi mất mạng (Priority: P2)

1. **Given** mất mạng và bàn đang chờ thanh toán, **When** thu ngân thu tiền mặt, **Then** màn hiện "Đã thu, chưa đồng bộ"; khi có mạng lại thì server ghi nhận khoản thu và đóng đơn.
2. **Given** khi đồng bộ tổng tiền trên server khác số tạm tính, **Then** khoản thu nằm ở "Chưa gửi được" với số chênh lệch để thu ngân xử lý.

## Tiêu chí thành công

- Tắt mạng 10 phút trong giờ phục vụ thử: không mất món nào, không có món hay khoản thu bị ghi 2 lần.
- Có mạng lại thì hàng đợi 50 thao tác gửi xong trong dưới 30 giây.
- Tải lại ứng dụng khi đang mất mạng vẫn mở được, và hàng đợi còn nguyên.
