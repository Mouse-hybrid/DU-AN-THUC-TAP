# Mức sẵn sàng cho Pha 2

Tài liệu này liệt kê những gì Pha 2 cần và backend đã có hay chưa. Chỉ làm phần backend **đã có endpoint thật** (xem mục “Đã làm”); các mục trong bảng thiếu API **chưa có code**: không route, không màn, không hàm gọi API. Khi backend có endpoint thật, chạy `npm run gen:api` rồi mới làm màn tương ứng.

## Đã làm (backend có API)

| Màn / tính năng | Route / vị trí | API dùng | Role |
|---|---|---|---|
| 25 Lịch sử đơn | `/history` | `GET /orders` (lọc `created_from`, phân trang `limit/offset`) | CASHIER, WAITER, SUPERVISOR |
| Đóng đơn (PAID → CLOSED) | `/history`, `/tables/:id/summary` | `POST /orders/{id}/close` | CASHIER, SUPERVISOR |
| Hủy món (bắt buộc nhập lý do) | `/tables/:id`, `/tables/:id/summary`, `/kitchen/orders/:orderId/items/:itemId` | `POST /orders/{id}/items/{item_id}/void` | SUPERVISOR |
| Làm lại món | `/tables/:id`, `/tables/:id/summary`, `/kitchen/orders/:orderId/items/:itemId` | `POST /orders/{id}/items/{item_id}/refire` | SUPERVISOR |
| 97 Nhật ký hệ thống | `/admin/audit-logs` | `GET /audit-logs` | SUPERVISOR |
| 93 Quản trị nhân viên | `/admin/staff` | `GET/POST /staff`, `PATCH /staff/{id}`, `POST /staff/{id}/lock`, `/unlock`, `/reset-password` | SUPERVISOR |
| 94 Vai trò & quyền (chỉ đọc) | `/admin/roles` | `GET /staff/permissions` | SUPERVISOR |
| 16, 17 Chuyển bàn, gộp bàn | `/tables/:id` | `POST /tables/{id}/transfer`, `POST /tables/{id}/merge` | WAITER, SUPERVISOR (`TABLE_TRANSFER`) |
| 18 Tách bill | `/tables/:id/summary` | `POST /orders/{id}/split` | WAITER, SUPERVISOR |
| 10 Size/topping khi gọi món | `/tables/:id/order`, `/tables/:id/search` | `GET /menu/{id}/modifiers`, `modifier_option_ids` trong `POST /orders/{id}/items` | Theo quyền gọi món |
| 03 Sơ đồ bàn theo khu vực | `/tables` | `GET /areas`, `area_id` trong `GET /tables` | Mọi vai trò |
| 22, 80, 81 Khách hàng và ưu đãi | `/tables/:id/summary` | `GET/POST /customers`, `POST /orders/{id}/customer`, `GET /orders/{id}/eligible-rewards`, `POST/DELETE /orders/{id}/rewards` | CUSTOMER_ACCESS, REWARD_APPLY, OVERRIDE |
| 40–48, 107 QR gọi món | `/qr/:token` (khách), `/tables/:id` (mã QR, xác nhận món) | `/tables/{id}/qr-session`, `/public/qr/{token}*` | QR_SESSION_MANAGE |
| 20 Thanh toán nhiều lần, hoàn tiền | `/tables/:id/summary` | `GET/POST /orders/{id}/payments`, `POST /payments/{id}/cancel`, `/refunds` | PROCESS_PAYMENT, PAYMENT_REFUND |
| 97 Báo cáo nhật ký + tải Excel | `/admin/audit-logs` | `GET /audit-logs/summary`, `GET /audit-logs/export` | SUPERVISOR |
| 98 Hồ sơ của tôi + đổi mật khẩu | `/profile` (bấm chip tên ở góc trên phải) | `GET /auth/me`, `POST /auth/change-password` | Mọi vai trò |
| 23 Hóa đơn, VAT, hóa đơn điện tử | `/tables/:id/summary` (nút “Hóa đơn”), `/admin/settings` (VAT, phí phục vụ) | `GET /orders/{id}/invoice`, `PUT /orders/{id}/vat-request`, `GET /orders/{id}/e-invoice`, `POST /orders/{id}/e-invoice/retry`, `PATCH /outlet/settings`; `service_charge`, `tax_total`, `pricing_rates` trong đơn | PROCESS_PAYMENT, PAYMENT_REFUND (gửi lại), OUTLET_SETTINGS |
| Duyệt bằng PIN | Hộp “Cần quản lý duyệt” khi hủy/làm lại món, hoàn tiền, ưu đãi ngoại lệ; `/profile` (đặt PIN); `/admin/staff` (xóa PIN, mở khóa) | `POST /auth/approve` + header `X-Approval-Token`, `PUT /auth/pin`, `POST /staff/{id}/reset-pin`, `POST /staff/{id}/unlock`; đăng nhập `423` | Mọi vai trò xin mã; người duyệt cần quyền của thao tác |
| Sửa số khách, hủy phiên bàn, phiên bản đơn | `/tables/:id` (Sửa số khách, Hủy phiên), gửi bếp, tách bill | `PATCH /tables/{id}/session`, `POST /tables/{id}/session/cancel`, `expected_version` (gửi bếp, tách bill), header `X-Device-Id` | TABLE_OPEN |
| KDS: ưu tiên món, thu hồi món, điều phối | `/tables/:id/order` (ô ưu tiên), `/kitchen/orders/:orderId/items/:itemId` (Thu hồi), `/kitchen/expeditor` | `PATCH /orders/{id}/items/{item_id}/priority`, `POST .../recall`, `GET /kitchen/expeditor` | ORDER_WRITE, KITCHEN_ACTION, VIEW_KDS |

Màn 35 (Chi tiết món, KDS) thuộc Pha 1 và đã làm: `/kitchen/orders/:orderId/items/:itemId`, dùng `GET /orders/{id}`, `GET /kitchen/queue`, `start-cooking`, `mark-ready`, `void`, `refire` (xem `README.md`).

FE cũng đã dùng `POST /orders/{id}/payments` với `method: "VNPAY"` và `POST /payments/{id}/check` cho màn 21 (thanh toán VNPay ở POS, `src/components/PaymentPanel.tsx`).

Còn thiếu của Pha 3 (đã có API, FE chưa làm): `expected_version` cho thêm/sửa/xóa món, hủy món, làm lại món (hiện chỉ gửi bếp và tách bill); dòng phí/VAT và ô yêu cầu hóa đơn VAT trên trang QR của khách (`PUT /public/qr/{token}/vat-request`); xem phiên bản đơn (`GET /orders/{id}/versions`). Backend cần thêm `PUT` và các header `X-Approval-Token`, `X-Device-Id` vào CORS nếu FE chạy khác domain với API.

Chưa làm dù đã có API (đối chiếu `docs/api/openapi.json` ngày 02/12/2026; chi tiết ở `docs/api/api-catalog.md` và `specs/00x-*/contracts/`):

| Màn / tính năng | API đã có | Ghi chú cho FE |
|---|---|---|
| Xem phiên bản đơn | `GET /orders/{id}/versions` (SUPERVISOR) | Chưa có thiết kế |
| 79 Quy tắc điểm thưởng, quản lý ưu đãi | `GET/POST /loyalty-rules`, `GET/POST /rewards`, `PATCH /rewards/{id}` | Màn hội viên (`/admin/members`) đã có, màn quy tắc điểm và ưu đãi chưa có |
| Điều chỉnh điểm hội viên | `POST /customers/{id}/points/adjust`, `GET /customers/{id}/reward-usage` | |
| Quản lý khu vực, tùy chọn món ở màn quản trị | `POST /areas`, `PATCH /areas/{id}`, `POST /menu/{id}/modifiers`, `PATCH /menu/modifiers/{id}`, `POST /menu/modifiers/{id}/options`, `PATCH /menu/modifier-options/{id}` | FE mới dùng phần đọc |
| Mã hội viên trên QR | `POST /public/qr/{token}/member`, `GET /orders/{id}/pending-member` | Khách nhập số điện thoại trên trang QR; FE đã có `getPendingMember` |
| Báo cáo giám sát | `GET /ops/metrics` (SUPERVISOR) | Chưa có thiết kế |
| 41, 42, 103 Ảnh và mô tả món; quản lý trạm bếp | `image_url`, `description` trong `GET/POST /menu`, `PATCH /menu/{id}`, `GET /public/qr/{token}/menu`; `POST /kitchen/stations`, `PATCH /kitchen/stations/{id}` | `image_url` là đường dẫn (`/menu-images/...` trong `public/` hoặc https), chưa có API tải ảnh lên. Xem api-catalog A23 |

Lưu ý cho màn 93, 94, 98 (đã làm): đổi mật khẩu, khóa tài khoản, đặt lại mật khẩu hoặc đổi vai trò làm token cũ của người bị tác động trả `401`; `src/api/client.ts` tự gọi `redirectToLogin()` khi gặp `401`. Riêng đổi mật khẩu của chính mình, backend trả token mới và FE lưu lại bằng `saveAuth` nên không bị đăng xuất. Backend chặn quản lý tự đổi vai trò, tự khóa/mở khóa hoặc tự đặt lại mật khẩu (409); FE ẩn các nút này ở dòng của chính mình. Màn 94 đã sửa được quyền (tick từng ô, “Đã sửa”, khôi phục mặc định) và mọi nút/route đã chuyển sang đọc `permissions` từ `GET /auth/me`. Backend chưa có API tạo vai trò mới; role “System Admin” riêng chưa có. Lưu ý: `schema.d.ts` trên main chưa có `PUT /staff/permissions/{permission}`, `POST /staff/permissions/reset` và các trường `default_roles`, `locked_roles`, `customized`, nên FE tạm khai báo type tay.

Nguồn đối chiếu: danh sách endpoint trong `src/api/schema.d.ts` (sinh từ `docs/api/openapi.json`) và `docs/api/api-catalog.md`. Số màn là số màn trong Figma (110 màn, chốt ngày 30/10/2026).

## Endpoint backend đang có (Pha 1)

`/auth/login`, `/auth/me`, `/auth/change-password`, `/staff`, `/staff/{id}`, `/staff/{id}/lock|unlock|reset-password`, `/staff/permissions`, `/tables`, `/tables/{id}`, `/tables/{id}/open-session`, `/tables/{id}/mark-clean`, `/menu`, `/menu/{id}`, `/menu/categories`, `/menu/categories/{id}`, `/orders`, `/orders/{id}`, `/orders/{id}/items`, `/orders/{id}/items/{item_id}`, `/orders/{id}/send-to-kitchen`, `/orders/{id}/request-billing`, `/orders/{id}/pay`, `/orders/{id}/close`, `/orders/{id}/items/{item_id}/void|refire|start-cooking|mark-ready|pickup|served`, `/kitchen/queue`, `/kitchen/stations`, `/audit-logs`, `/orders/{id}/versions`, và WebSocket `/ws`.

Các nhóm `areas`, `modifiers`, `rewards`, `qr-session`, `public/qr`, chuyển/gộp bàn, tách đơn, thanh toán v2 và VNPay ở POS đã có API và FE đã làm (xem bảng “Đã làm”). Hóa đơn VAT, mã hội viên trên QR, quản lý khu vực/tùy chọn món/ưu đãi đã có API nhưng FE chưa làm (bảng “Chưa làm dù đã có API”). Hoàn điểm khi hoàn tiền do backend tự làm trong `POST /payments/{id}/refunds`, FE không cần gọi thêm. Danh sách endpoint ở mục trên là của Pha 1; danh sách đầy đủ xem `docs/api/openapi.json`.

## Bảng thiếu API

| Màn | Tính năng | API cần có | Hiện trạng backend | Ghi chú cho FE |
|---|---|---|---|---|
| 50 | Khách tự thanh toán trên trang QR | API công khai tạo link VNPay từ trang QR của khách | Chưa có. Phía POS (màn 21) đã có VNPay; khách trên trang QR hiện chỉ gửi yêu cầu thanh toán (`POST /public/qr/{token}/request-bill`) | Chờ PO chốt có cho khách tự trả qua QR không |
| 25 | Lịch sử đơn: phương thức thanh toán, nhân viên, hoàn tiền, xuất ca | Thêm vào `GET /orders` (hoặc API ca/hoàn tiền) | `GET /orders` dạng danh sách có bộ lọc đã có từ 12/10 và FE đã dùng cho màn 25; chỉ thiếu các trường này (hiện trả mã, bàn, giờ, số món, tiền, trạng thái) | Cột Thanh toán/Nhân viên, chip Hoàn tiền và “Xuất ca” chờ backend |
| 93 | Nhân viên: ảnh đại diện, số điện thoại, email, ca làm việc, lần đăng nhập gần nhất, xóa nhân viên | Thêm trường vào `StaffDetailOut`; API ca làm việc; API xóa | Chưa có. `StaffDetailOut` mới thêm `has_pin`, `login_locked_until`, `pin_locked_until` | FE chỉ hiện họ tên, tên đăng nhập, vai trò, trạng thái, ngày tạo; khóa tài khoản thay cho xóa |
| 94 | Tạo vai trò mới | `POST` vai trò | Chưa có. Sửa quyền từng vai trò đã có (`PUT /staff/permissions/{permission}`, `POST /staff/permissions/reset`), vẫn 4 vai trò cố định | Màn 94 sửa được quyền, chưa thêm được vai trò |
| 98 | Hồ sơ: sửa họ tên, ảnh đại diện, liên hệ, phiên đăng nhập, xác thực 2 bước | API tự sửa hồ sơ (`PATCH /auth/me`), danh sách phiên, 2FA | Chưa có. Đặt PIN của chính mình đã có (`PUT /auth/pin`) | FE chỉ có xem thông tin và đổi mật khẩu |

## Màn 79, 80, 81 (CRM)

| Màn | Tên trong Figma | Nội dung |
|---|---|---|
| 79 | Quy tắc điểm thưởng | Quy tắc tích điểm và đổi điểm |
| 80 | Tra cứu hội viên | Tìm hội viên, xem điểm và lịch sử |
| 81 | Kiểm tra khuyến mãi | Kiểm tra khuyến mãi áp dụng cho một đơn |

Đã kiểm tra trong Figma ngày 30/10: tên màn và nội dung khớp nhau, không có lệch cần sửa trong thiết kế. Ba màn thuộc Pha 2 (CRM). Cập nhật 02/12/2026: backend đã có API cho cả ba màn (`/customers`, `/loyalty-rules`, `/rewards`, `/orders/{id}/eligible-rewards`). FE đã làm màn 80, 81 (xem bảng “Đã làm”); màn 79 chưa làm.

## Điều kiện để bắt đầu một màn Pha 2

1. Endpoint đã có trong `docs/api/openapi.json` (không dùng endpoint “đề xuất” ở bảng trên khi chưa được backend xác nhận).
2. Chạy `npm run gen:api`, dùng kiểu sinh ra thay vì tự khai báo.
3. Mọi `POST`, `PATCH`, `DELETE` dùng `createIdempotencyKey()` và có trạng thái bận, chống bấm đúp, xử lý offline như các màn Pha 1 (xem `README.md`).
4. Xác định role được phép trước khi vẽ nút; nếu backend chưa có quy tắc role thì hỏi, không đoán.
