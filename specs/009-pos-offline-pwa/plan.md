# Plan: Màn POS theo vai trò và chạy khi mất mạng (PWA)

- **Input**: [spec.md](spec.md)
- **Phạm vi code**: gần như toàn bộ là frontend. Backend chỉ thêm 1 việc nhỏ (B1).

## Kiến trúc

```
Trang React ── GET  ──► Service worker ──► mạng ──► /api/v1
     │                     └─ mất mạng: trả bản lưu gần nhất (cache)
     └─ POST/PATCH/DELETE ──► outbox (localStorage, theo staff_id)
                                 └─ có mạng: gửi lần lượt, thay mã tạm bằng mã thật
```

### 1. Cài được và mở khi mất mạng (US1)
- Thêm `vite-plugin-pwa` (devDependency). Lý do thêm phụ thuộc: tự tạo manifest, và sinh danh sách file cần lưu sẵn cho bản build có tên file băm. Viết tay phần này dễ hỏng mỗi lần build.
- Lưu sẵn: toàn bộ JS, CSS, `index.html`, icon. Mọi đường dẫn trả về `index.html`, trừ `/api`.
- Đọc API: dùng NetworkFirst (thử mạng trước, quá 4 giây thì lấy bản lưu) cho `GET /api/v1/{menu,menu/categories,tables,tables/*,orders/*,kitchen/*,dashboard,auth/me,outlet/settings}`. Khi trả bản lưu, gắn header `X-From-Cache` để trang hiện giờ dữ liệu.
- Không lưu: `/api/v1/ws`, `/api/v1/public/qr/*` (trang khách QR), và các thứ có dữ liệu nhạy cảm như danh sách khách hàng hay nhật ký.
- `OfflineBanner` hiện thêm "dữ liệu lúc HH:MM" và số thao tác đang chờ.

### 2. Outbox (US2, US3, US5)
- File mới `src/offline/outbox.ts`, khoảng 150 dòng, lưu trong `localStorage` (khóa `nova.outbox.<staffId>`). Hàng đợi chỉ vài trăm mục nên `localStorage` đủ dùng, không cần IndexedDB.
- Mỗi mục: `{ id, createdAt, method, path, body, idempotencyKey, creates?: tempId, dependsOn: tempId[], status: pending|sending|failed, error? }`.
- Mã tạm có dạng `tmp-<uuid>`. Lúc gửi:
  - Thay mọi `tmp-*` trong `path` và `body` bằng mã thật đã biết.
  - Response tạo mới thì lưu `tempId → id thật`.
- Gửi tuần tự từng mục.
  - Mục lỗi 4xx: đánh dấu `failed` và dừng các mục có `dependsOn` trỏ tới nó; các mục độc lập vẫn gửi tiếp.
  - Lỗi mạng hoặc 5xx: dừng cả vòng, thử lại sau (chờ 2 → 4 → 8 → 30 giây) hoặc khi trình duyệt báo `online`.
  - Lỗi 401: dừng, hỏi đăng nhập lại.
- `apiRequest` chỉ nhận thêm tham số `offline: "queue" | "block"` cho thao tác ghi:
  - Có mạng: chạy như cũ.
  - Mất mạng và `queue`: đưa vào outbox, rồi trả về kết quả tạm do nơi gọi tự dựng.
  - Mất mạng và `block`: báo lỗi "Cần có mạng".
- Màn hình đọc dữ liệu đã lưu rồi chồng các thao tác đang chờ lên (lớp hiển thị lạc quan). Làm cho 3 chỗ: sơ đồ bàn (bàn mở tạm), chi tiết bàn / gọi món (món tạm có nhãn "Chờ gửi"), thanh toán (khoản thu "Chưa đồng bộ").
- Màn "Chưa gửi được": nằm trong menu POS và có số đếm.
  - Mỗi mục có 3 nút: Gửi lại, Đổi bàn (chỉ với thao tác mở bàn bị từ chối: gắn các món con sang phiên đang có hoặc sang bàn khác), Bỏ.

### 3. Chế độ POS (US4)
- `PosShell`: thanh trên gồm tên quán, trạng thái mạng, số đang chờ và nút đăng xuất. Thanh dưới có 3–4 nút lớn theo vai trò. Không có menu trái.
- Route `/pos`:
  - Phục vụ: `/pos/tables` dùng lại `TablesPage`, `TableDetailPage`, `OrderPage` trong `PosShell`.
  - Thu ngân: `/pos/cashier`, màn mới chia 2 cột: danh sách bàn `BILLING` và `PaymentPanel` có sẵn.
  - Bếp: `/kitchen` hiện có, thêm nút toàn màn hình (Fullscreen API).
- `getHomePath`: WAITER, CASHIER, KITCHEN về `/pos`; SUPERVISOR giữ như cũ. Thêm nút "Chế độ POS" và "Giao diện quản lý".
- Dùng lại component có sẵn, chỉ đổi khung. CSS riêng `nova-pos-*`: vùng bấm tối thiểu 48px, chữ to hơn.

### Backend
- **B1**: `POST /payments` loại tiền mặt nhận thêm `expected_total`. Nếu tổng của server khác số này thì trả 409 kèm tổng thật. Mục đích: khoản thu tạo lúc mất mạng không đóng đơn sai số tiền (US5.2). Cần 1 test.
- Không cần đổi gì thêm: các thao tác ghi đã bắt buộc `Idempotency-Key` và lưu response để trả lại khi gửi trùng.

## Rủi ro và giới hạn

- Hai máy cùng mất mạng không thấy thao tác của nhau. Màn "Chưa gửi được" xử lý trường hợp này chứ không ngăn được nó.
- iOS Safari giới hạn bộ nhớ của PWA và có thể xóa cache sau khoảng 7 ngày không mở. Nên dùng máy Android hoặc PC cho POS.
- Bếp không biết món mới trong lúc máy phục vụ đang mất mạng. Cần quy trình: mất mạng lâu thì gọi miệng hoặc in phiếu tay.
- Dữ liệu lưu trên máy gồm thực đơn, bàn và đơn, không có thông tin khách. Đăng xuất thì xóa cache API.

## Thứ tự làm

1. Pha A (US1): cài được và xem khi mất mạng. Ít rủi ro, dùng được ngay.
2. Pha B (US2, US3): outbox cho mở bàn, gọi món, gửi bếp, và màn "Chưa gửi được".
3. Pha C (US4): chế độ POS theo vai trò.
4. Pha D (US5, B1): thu tiền mặt khi mất mạng.
5. Sau đó, nếu cần: bọc Capacitor để có file cài Android.
