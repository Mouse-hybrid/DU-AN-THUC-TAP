# Bàn giao frontend NOVA POS

Tài liệu cho người nhận tiếp frontend (React 19 + Vite + TypeScript). Cập nhật 03/12/2026, sau Pha 3. Chi tiết từng màn xem `README.md` (checklist kiểm tra tay) và `PHASE2-READINESS.md` (màn nào dùng API nào).

## 1. Build bản production

```powershell
cd frontend
npm ci
$env:VITE_API_BASE_URL = "/api/v1"   # cùng domain với API (khuyến nghị, không cần CORS)
npm run lint
npm run typecheck
npm run build                         # ra thư mục dist/
```

- Khi API ở domain khác, đặt `VITE_API_BASE_URL=https://api.example.com/api/v1` và bật `CORS_ALLOW_ORIGINS` ở backend. Backend cần cho phép method `PUT` và các header `Authorization`, `Content-Type`, `Idempotency-Key`, `X-Approval-Token`, `X-Device-Id`, nếu không trình duyệt chặn đặt PIN, yêu cầu hóa đơn VAT, duyệt PIN.
- Router dùng `BrowserRouter`: web server phải trả `index.html` cho mọi route (`/tables`, `/kitchen`, `/qr/:token`, `/admin/...`). WebSocket đi cùng gốc với API (`/api/v1/ws`), nginx cần cho phép nâng cấp kết nối.
- Trang khách quét QR (`/qr/:token`) không đăng nhập; không đặt nó sau lớp xác thực của web server.
- HTTPS bắt buộc ở production: nút “sao chép link QR” có cách dự phòng cho HTTP nhưng clipboard API chỉ chạy trên HTTPS. Bật HTTPS cũng là điều kiện để bật VNPay IPN.

## 2. Checklist trước go-live (FE)

- [ ] `npm run lint`, `npm run typecheck`, `npm run build` đều sạch trên bản sắp phát hành.
- [ ] `docs/api/openapi.json` và `src/api/schema.d.ts` khớp phiên bản backend đang chạy (`npm run gen:api` rồi xem `git diff`).
- [ ] Đăng nhập đủ 4 vai trò (Quản lý, Thu ngân, Phục vụ, Bếp) và chạy các mục tương ứng trong checklist `README.md` (mục 1–49).
- [ ] Luồng thật trên staging có backend thật: mở bàn → gọi món → gửi bếp → bếp xong → phục vụ → yêu cầu thanh toán → thu tiền mặt/thẻ/VNPay → hóa đơn → đóng đơn.
- [ ] QR: quét bằng điện thoại thật qua HTTPS, gọi món, gửi, yêu cầu thanh toán.
- [ ] Duyệt PIN: mỗi quản lý đã đặt PIN (Hồ sơ); thử hủy món bằng thu ngân với PIN đúng và sai (5 lần sai thì khóa PIN).
- [ ] VAT: VAT và phí phục vụ đang là 0 theo mặc định; chỉ bật ở `/admin/settings` khi chủ quán chốt tỉ lệ. Hóa đơn điện tử đang dùng nhà cung cấp giả lập (stub), chưa phát hành hóa đơn thật.
- [ ] Mất mạng giữa chừng: banner offline hiện, không có request bị gửi, mạng về thì tự tải lại.
- [ ] Cổng thanh toán thẻ: thu ngân tự quẹt máy POS rồi ghi nhận (quyết định ADR 0004), không nối cổng thẻ.

## 3. Tính năng theo vai trò (dùng cho đào tạo)

| Vai trò | Dùng gì |
|---|---|
| Phục vụ (WAITER) | Sơ đồ bàn theo khu vực, mở bàn, gọi món (size/topping, ghi chú, ưu tiên bếp), gửi bếp, xác nhận món khách gọi qua QR, lấy món/phục vụ món (có chuông báo món sẵn sàng), chuyển bàn, gộp bàn, tách bill, sửa số khách, hủy phiên bàn trống, yêu cầu thanh toán, cấp mã QR cho bàn |
| Thu ngân (CASHIER) | Thu tiền (tiền mặt, thẻ, VNPay, chia theo người hoặc %), gắn khách hội viên, áp ưu đãi, xem/in hóa đơn, nhập thông tin hóa đơn VAT, đóng đơn, lịch sử đơn. Hủy món hoặc hoàn tiền cần quản lý nhập PIN tại máy |
| Bếp (KITCHEN) | Hàng đợi bếp theo trạm, bắt đầu nấu, món xong, thu hồi món bấm nhầm, chi tiết món, màn điều phối theo bàn |
| Quản lý (SUPERVISOR) | Tất cả ở trên, cộng: hủy/làm lại món, hoàn tiền, ưu đãi ngoại lệ, duyệt PIN cho nhân viên, quản trị nhân viên (khóa, đặt lại mật khẩu, xóa PIN, mở khóa), phân quyền theo vai trò, thực đơn, hội viên, sơ đồ nhà hàng, cài đặt cửa hàng (QR, VAT, phí phục vụ), nhật ký và báo cáo |

Quyền thật nằm ở backend (`GET /auth/me` trả danh sách quyền); quản lý chỉnh ở `/admin/roles`. FE chỉ ẩn/hiện nút theo quyền đó, backend vẫn kiểm lại.

## 4. Quy ước code cần giữ

- Mọi `POST/PUT/PATCH/DELETE` đi qua `apiRequest` và bắt buộc có `Idempotency-Key` (`createIdempotencyKey()`); mỗi lần mở hộp xác nhận dùng một khóa, bấm lại sau lỗi mạng không tạo thao tác thứ hai.
- 401 tự đưa về đăng nhập; 403 làm tải lại quyền. Riêng xin mã duyệt PIN dùng `keepSessionOn401` để sai PIN không bị đăng xuất.
- Thao tác cần quản lý duyệt bọc bằng `useApprovalPrompt().withApproval(...)`: chạy không mã, gặp 403 thì mở hộp nhập PIN rồi chạy lại kèm `X-Approval-Token`.
- ESLint `--max-warnings 0`, TypeScript strict (`exactOptionalPropertyTypes`), CSS thuần với biến `--nova-*`.
- Không sửa tay `src/api/schema.d.ts`; sinh lại bằng `npm run gen:api`.

## 5. Việc còn tồn đọng

Đã xong ở Pha 4:
- `expected_version` cho mọi thao tác ghi lên đơn: thêm/sửa/xóa món, hủy món, làm lại món (cùng gửi bếp, tách bill). Dùng `withVersion()` trong `src/api/orders.ts`; đơn đã bị máy khác sửa thì backend trả 409, màn báo đúng câu "phiên bản" và tải lại đơn. Khi mất mạng, outbox bỏ query này như trước.
- Trang QR của khách: hiện Tạm tính, Ưu đãi, Phí phục vụ, Thuế VAT, Tổng theo cài đặt cửa hàng.
- Màn quản trị khu vực (Sơ đồ bàn), nhóm size/topping, quy tắc điểm và ưu đãi (PR #167).

FE (đã có API, chưa làm):
- Xem phiên bản đơn (`GET /orders/{id}/versions`).
- `GET /ops/metrics` (báo cáo giám sát).

Chờ backend:
- Ô yêu cầu hóa đơn VAT trên trang QR của khách: backend mới có `PUT /orders/{id}/vat-request` cho nhân viên, chưa có endpoint công khai `/public/qr/{token}/vat-request` (spec 003, T024).

Chờ backend hoặc PO:
- Khách tự thanh toán trên trang QR (chưa có API, chờ PO chốt).
- Lịch sử đơn: cột phương thức thanh toán, nhân viên, hoàn tiền, xuất ca.
- Hồ sơ: sửa thông tin, phiên đăng nhập, 2FA; nhân viên: ảnh, số điện thoại, ca làm việc.
- Tạo vai trò mới.
- Hóa đơn điện tử thật (đang là stub); tỉ lệ VAT và phí phục vụ do chủ quán chốt.

Kiểm thử:
- Các bộ test E2E dùng backend giả từng chạy ở Pha 1, 2 (226 và 465 bước) đã không còn trong repo; chỉ có kiểm tra tay theo checklist `README.md`. Nên đưa test E2E vào repo nếu còn thời gian.
- Toàn bộ Pha 3 mới chỉ thử trên backend giả, chưa thử với backend thật.
- Pha 4 (11/12): đã thử với backend thật chạy local: hai máy cùng sửa một món thì máy sau nhận 409 "phiên bản", số lượng của máy trước được giữ; trang QR hiện đúng phí phục vụ 5% và VAT 8%. Unit test: `src/api/orders.test.ts`.
