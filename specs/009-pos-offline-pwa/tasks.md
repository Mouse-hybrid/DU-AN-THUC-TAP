# Tasks: Màn POS theo vai trò và chạy khi mất mạng (PWA)

- **Input**: [spec.md](spec.md), [plan.md](plan.md)
- **Tiến độ (04/12)**: xong Pha A (T001-T004), Pha B trừ phần 2 trình duyệt của T010, Pha C trừ phần kiểm tay còn lại của T015, Pha D.

## Pha A — Cài được, xem khi mất mạng (US1)
- [x] T001 Thêm `vite-plugin-pwa`; viết manifest (tên, màu, icon 192/512, `display: standalone`); precache bản build; trả `index.html` cho mọi đường dẫn trừ `/api`.
- [x] T002 Runtime cache NetworkFirst (chờ mạng 4 giây) cho các GET trong plan mục 1; không cache `/ws` và `/public/qr`; xóa cache API khi đăng xuất. Thao tác ghi khi mất mạng vẫn bị chặn như cũ tới Pha B.
- [x] T003 `OfflineBanner`: hiện "dữ liệu lúc HH:MM" khi đang dùng bản lưu.
- [x] T004 Kiểm tay: build + `vite preview`, mở các màn để lưu; tắt cả server giao diện lẫn backend rồi tải lại: sơ đồ bàn (17 bàn), chi tiết bàn, gọi món (đủ thực đơn) vẫn mở. Chưa thử nút "Cài đặt ứng dụng" trên điện thoại thật.

## Pha B — Outbox (US2, US3)
- [x] T005 `src/offline/outbox.ts` + `sync.ts`: lưu theo staff, mã tạm, gửi tuần tự (Idempotency-Key = khóa mục), chờ 2/4/8/30 giây khi lỗi mạng hoặc 5xx, mục phụ thuộc mục lỗi thành "blocked". Vitest 6 test (`npm test`), gồm test chống mất mục thêm vào trong lúc đang gửi.
- [x] T006 `apiRequest` xếp hàng theo bảng route `QUEUE_ROUTES` (mở bàn, tạo đơn, thêm/sửa/bỏ món chưa gửi, gửi bếp, yêu cầu thanh toán) thay cho cờ trên từng hàm; route khác khi mất mạng vẫn báo lỗi như Pha A.
- [x] T007 Lớp hiển thị lạc quan: bàn mở tạm trên sơ đồ, món " · chờ gửi" ở chi tiết bàn và màn gọi món, tạm tính cộng cả món chờ.
- [x] T008 `Button needsNetwork` (hook `useOnline`): mất mạng thì mờ, khóa và ghi "Cần có mạng". Gắn cho: hủy món, làm lại món (chi tiết bàn, tóm tắt đơn, màn bếp), chuyển/gộp bàn, tách bill, xác nhận đã thanh toán, đóng đơn (tóm tắt và lịch sử), thẻ/VNPay, hủy lần thu, hoàn tiền, kiểm tra/hủy link VNPay, tìm khách, áp ưu đãi và ưu đãi ngoại lệ, lấy món/đã mang ra, nút bếp bắt đầu/xong. Màn quản trị: `AppShell` khóa cả trang bằng `fieldset disabled` kèm dòng "Cần có mạng". Kiểm 04/12 bằng cách giả lập mất mạng ở màn Thu ngân và Cài đặt.
- [x] T009 Màn "Chưa gửi được" (`/offline-queue`): Gửi lại / Thêm vào phiên đang có của bàn / Chuyển bàn / Bỏ; số đếm trên băng báo; xác nhận khi đăng xuất còn hàng đợi. Phiên hết hạn hoặc 401 khi còn thao tác chờ gửi: không đưa về màn đăng nhập mà hiện `ReloginDialog` hỏi mật khẩu đúng nhân viên đó, giữ nguyên màn đang dùng; đăng nhập xong bộ gửi chạy tiếp; Hủy thì ra màn đăng nhập (hàng đợi vẫn giữ trên máy). Không còn hàng đợi thì như cũ. Kiểm 04/12: hộp thoại hiện ở sơ đồ bàn, sai mật khẩu thì báo lỗi; chưa thử đăng nhập đúng trong hộp thoại.
- [ ] T010 Kiểm tay 04/12, 1 trình duyệt, backend tắt: mở B10, gọi 2 Bia chai + 1 Bia tươi, gửi bếp → bật backend → khoảng 30 giây sau hàng đợi rỗng, server có phiên 2 khách, đơn SENT 275.000 ₫ đúng món. Chưa thử 2 trình duyệt cùng mở một bàn (luồng 409 mới có test tự động).

## Pha C — Chế độ POS (US4)
- [x] T011 Đổi cách làm so với plan: chế độ POS là một kiểu hiển thị của `AppShell` (class `nova-app-shell--pos`), không tạo `PosShell` và route `/pos/*` riêng, để mọi link `/tables/...` có sẵn vẫn dùng được. Lưu theo máy ở `nova.uiMode`; mặc định bật cho WAITER, CASHIER, KITCHEN, tắt cho SUPERVISOR. Nút "Giao diện quản lý" / "Chế độ POS" trên thanh trên (bếp không có nút này). `getHomePath`: CASHIER ở chế độ POS về `/cashier`.
- [x] T012 Chế độ POS: bỏ menu trái, thanh nút lớn cố định ở dưới (Tổng quan, Bàn, Thu ngân, Lịch sử, Bếp tùy quyền), nút tối thiểu 48px. Dùng lại các màn bàn, gọi món, món sẵn sàng có sẵn.
- [x] T013 `/cashier` (`CashierPage`, cần PROCESS_PAYMENT): trái là bàn `BILLING`, phải là `OrderSummaryPage` nhúng (có `PaymentPanel`); dưới 1280px tổng tiền và thanh toán lên trước danh sách món; dưới 760px còn 1 cột.
- [x] T014 Bếp: nút "Toàn màn hình" (chỉ hiện khi trình duyệt cho phép), giữ màn sáng bằng Wake Lock, tự xin lại khi quay lại tab.
- [ ] T015 Đã kiểm bằng tài khoản quản lý ở 375px, 1024×768 và 1280px: thanh dưới, màn Thu ngân chọn B5/B7, nút chuyển chế độ. Chưa kiểm: đăng nhập bằng tài khoản phục vụ/thu ngân thật, nút toàn màn hình trên Chrome thật (khung trình duyệt trong app từ chối toàn màn hình). Cần báo QA: phục vụ và thu ngân giờ mặc định không có menu trái, test e2e bấm menu trái cần bấm thanh dưới hoặc đặt `localStorage["nova.uiMode"]="admin"` trước.

## Pha D — Thu tiền mặt khi mất mạng (US5)
- [x] T016 [BE] `POST /orders/{id}/payments` nhận `expected_total` (mọi hình thức); khác tổng đơn thì 409, câu báo nêu tổng thật và số chênh, không ghi khoản thu. Test `test_expected_total_mismatch_rejects_without_recording`; đã sinh lại openapi.json, schema.d.ts, cập nhật api-catalog.
- [x] T017 Thu tiền mặt luôn gửi `expected_total`; mất mạng thì vào hàng đợi (thẻ, VNPay không), dòng "Đã thu, chưa đồng bộ", số còn lại trừ luôn; 409 thì nằm ở "Chưa gửi được" kèm câu báo chênh lệch của server. Kiểm tay 04/12: B7 còn 335.000 ₫, tắt backend, thu tiền mặt khách đưa 400.000 ₫ → bật backend → đơn PAID, thối 65.000 ₫. Trường hợp 409 mới có test tự động (BE + Vitest), chưa kiểm tay.

## Sau go-live, nếu cần
- [ ] T018 Bọc Capacitor để có file cài Android, máy in, két tiền.
