# Tasks: Màn POS theo vai trò và chạy khi mất mạng (PWA)

- **Input**: [spec.md](spec.md), [plan.md](plan.md)
- **Tiến độ (04/12)**: xong Pha A (T001-T004), Pha B trừ T008 và phần 2 trình duyệt của T010.

## Pha A — Cài được, xem khi mất mạng (US1)
- [x] T001 Thêm `vite-plugin-pwa`; viết manifest (tên, màu, icon 192/512, `display: standalone`); precache bản build; trả `index.html` cho mọi đường dẫn trừ `/api`.
- [x] T002 Runtime cache NetworkFirst (chờ mạng 4 giây) cho các GET trong plan mục 1; không cache `/ws` và `/public/qr`; xóa cache API khi đăng xuất. Thao tác ghi khi mất mạng vẫn bị chặn như cũ tới Pha B.
- [x] T003 `OfflineBanner`: hiện "dữ liệu lúc HH:MM" khi đang dùng bản lưu.
- [x] T004 Kiểm tay: build + `vite preview`, mở các màn để lưu; tắt cả server giao diện lẫn backend rồi tải lại: sơ đồ bàn (17 bàn), chi tiết bàn, gọi món (đủ thực đơn) vẫn mở. Chưa thử nút "Cài đặt ứng dụng" trên điện thoại thật.

## Pha B — Outbox (US2, US3)
- [x] T005 `src/offline/outbox.ts` + `sync.ts`: lưu theo staff, mã tạm, gửi tuần tự (Idempotency-Key = khóa mục), chờ 2/4/8/30 giây khi lỗi mạng hoặc 5xx, mục phụ thuộc mục lỗi thành "blocked". Vitest 6 test (`npm test`), gồm test chống mất mục thêm vào trong lúc đang gửi.
- [x] T006 `apiRequest` xếp hàng theo bảng route `QUEUE_ROUTES` (mở bàn, tạo đơn, thêm/sửa/bỏ món chưa gửi, gửi bếp, yêu cầu thanh toán) thay cho cờ trên từng hàm; route khác khi mất mạng vẫn báo lỗi như Pha A.
- [x] T007 Lớp hiển thị lạc quan: bàn mở tạm trên sơ đồ, món " · chờ gửi" ở chi tiết bàn và màn gọi món, tạm tính cộng cả món chờ.
- [ ] T008 Nút bị chặn khi mất mạng: mờ và hiện "Cần có mạng" (hủy món đã gửi, làm lại, hoàn tiền, ưu đãi ngoại lệ, chuyển/gộp/tách, VNPay, quản trị). Hiện mới báo lỗi khi bấm, chưa làm mờ trước.
- [x] T009 Màn "Chưa gửi được" (`/offline-queue`): Gửi lại / Thêm vào phiên đang có của bàn / Chuyển bàn / Bỏ; số đếm trên băng báo; xác nhận khi đăng xuất còn hàng đợi. 401: dừng gửi, giữ hàng đợi tới khi đăng nhập lại (chưa có hộp thoại hỏi đăng nhập).
- [ ] T010 Kiểm tay 04/12, 1 trình duyệt, backend tắt: mở B10, gọi 2 Bia chai + 1 Bia tươi, gửi bếp → bật backend → khoảng 30 giây sau hàng đợi rỗng, server có phiên 2 khách, đơn SENT 275.000 ₫ đúng món. Chưa thử 2 trình duyệt cùng mở một bàn (luồng 409 mới có test tự động).

## Pha C — Chế độ POS (US4)
- [ ] T011 `PosShell` và route `/pos/*`; `getHomePath` đưa WAITER, CASHIER, KITCHEN về `/pos`; nút chuyển qua lại giữa POS và giao diện quản lý.
- [ ] T012 POS Phục vụ trên điện thoại: lưới bàn, gọi món, món sẵn sàng, nút to (CSS `nova-pos-*`).
- [ ] T013 POS Thu ngân trên máy tính bảng nằm ngang: danh sách bàn chờ thanh toán và `PaymentPanel`.
- [ ] T014 Bếp: nút toàn màn hình; giữ màn sáng (Wake Lock) nếu trình duyệt hỗ trợ.
- [ ] T015 Kiểm ở 375px, 768px nằm ngang và 1280px; báo QA sửa các test đang dựa vào menu trái.

## Pha D — Thu tiền mặt khi mất mạng (US5)
- [ ] T016 [BE] `POST /payments` tiền mặt nhận `expected_total`, lệch thì trả 409 kèm tổng thật; viết test.
- [ ] T017 Thu tiền mặt đưa vào hàng đợi; hiện "Đã thu, chưa đồng bộ"; khi 409 thì đưa vào "Chưa gửi được" kèm số chênh lệch.

## Sau go-live, nếu cần
- [ ] T018 Bọc Capacitor để có file cài Android, máy in, két tiền.
