# Tasks: Màn POS theo vai trò và chạy khi mất mạng (PWA)

- **Input**: [spec.md](spec.md), [plan.md](plan.md)
- **Tiến độ (04/12)**: xong Pha A (T001-T004).

## Pha A — Cài được, xem khi mất mạng (US1)
- [x] T001 Thêm `vite-plugin-pwa`; viết manifest (tên, màu, icon 192/512, `display: standalone`); precache bản build; trả `index.html` cho mọi đường dẫn trừ `/api`.
- [x] T002 Runtime cache NetworkFirst (chờ mạng 4 giây) cho các GET trong plan mục 1; không cache `/ws` và `/public/qr`; xóa cache API khi đăng xuất. Thao tác ghi khi mất mạng vẫn bị chặn như cũ tới Pha B.
- [x] T003 `OfflineBanner`: hiện "dữ liệu lúc HH:MM" khi đang dùng bản lưu.
- [x] T004 Kiểm tay: build + `vite preview`, mở các màn để lưu; tắt cả server giao diện lẫn backend rồi tải lại: sơ đồ bàn (17 bàn), chi tiết bàn, gọi món (đủ thực đơn) vẫn mở. Chưa thử nút "Cài đặt ứng dụng" trên điện thoại thật.

## Pha B — Outbox (US2, US3)
- [ ] T005 `src/offline/outbox.ts`: lưu theo staff, mã tạm, gửi tuần tự, chờ tăng dần khi lỗi, dừng các mục con khi mục cha lỗi; test cho phần thay mã tạm và thứ tự gửi (repo FE chưa có test runner: thêm Vitest, chỉ dùng cho `src/offline`).
- [ ] T006 `apiRequest` nhận `offline: "queue" | "block"`; đánh dấu từng hàm API: mở bàn, tạo đơn, thêm/sửa/bỏ món chưa gửi, gửi bếp, yêu cầu thanh toán là `queue`; các thao tác còn lại là `block`.
- [ ] T007 Lớp hiển thị lạc quan: bàn mở tạm trên sơ đồ, món "Chờ gửi" ở chi tiết bàn và màn gọi món.
- [ ] T008 Nút bị chặn khi mất mạng: mờ và hiện "Cần có mạng" (hủy món đã gửi, làm lại, hoàn tiền, ưu đãi ngoại lệ, chuyển/gộp/tách, VNPay, quản trị).
- [ ] T009 Màn "Chưa gửi được": Gửi lại / Đổi bàn / Bỏ; số đếm trên thanh trên; xác nhận khi đăng xuất còn hàng đợi; 401 thì hỏi đăng nhập lại đúng người.
- [ ] T010 Kiểm tay theo kịch bản US2, US3 với 2 trình duyệt cùng mất mạng mở cùng một bàn.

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
