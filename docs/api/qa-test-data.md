# Dữ liệu mẫu test API — thêm / sửa / xóa

Dành cho QA. Mọi payload dưới đây đã được chạy thử trên DB vừa migrate và seed (50/50 bước đúng mã trạng thái mong đợi, ngày 08/10/2026).

- API contract đầy đủ: [`openapi.json`](openapi.json) (import vào Postman/Swagger).
- Chạy cả luồng tự động: import [`pos-api.postman_collection.json`](pos-api.postman_collection.json) vào Postman → đặt biến `baseUrl` và `password` → **Run collection** (chạy theo thứ tự, id tự lấy từ bước trước).

## 1. Chuẩn bị

**Dữ liệu seed** (`backend/scripts/seed_dev_data.py`): staging **tự seed sau mỗi lần deploy** (CI/CD), chạy lại nhiều lần không tạo trùng. Dữ liệu QA tự tạo thêm không bị xóa.

| Loại | Dữ liệu |
|---|---|
| Tài khoản | `admin` (SUPERVISOR), `cashier` (CASHIER), `waiter` (WAITER), `kitchen` (KITCHEN). Chi nhánh 2 (không có menu, cho TC_API_03_004 / TC_EXT_019): `qa2_admin` (SUPERVISOR), `qa2_cashier` (CASHIER). Khu thử nghiệm QA 3 (outlet riêng, không phải chi nhánh thật; đủ menu mẫu, 9 trạm bếp, bàn Q3-1..Q3-3 — chạy trọn luồng có ghi dữ liệu mà không đụng dữ liệu demo): `qa3_admin` (SUPERVISOR), `qa3_cashier` (CASHIER), `qa3_waiter` (WAITER), `qa3_kitchen` (KITCHEN). Mật khẩu chung: **staging** — BE nhắn riêng (biến `SEED_PASSWORD` trên server, không nằm trong repo); **máy local** — hằng `DEV_SEED_PASSWORD` trong file seed |
| Trạm bếp | Bếp Á, Bếp Âu, Bếp Ấn, Bếp bánh ngọt, Bếp lạnh, Bếp bánh mì, Quầy đồ uống nhẹ, Quầy bar, Quầy rượu vang (9 trạm, mỗi nhóm món một trạm) |
| Nhóm món | Món Á (1), Món Âu (2), Món Ấn (3), Bánh ngọt (4), Món lạnh (5), Bánh mì các loại (6), Đồ uống nhẹ (7), Đồ uống có cồn (8), Rượu vang (9) |
| Món | 70 món, mỗi món có thời gian chế biến (`prep_minutes`). Món Á: Nem cuốn tôm thịt 115.000, Chả giò hải sản 135.000, Phở bò tái nạm đặc biệt 185.000, Bún thịt nướng 165.000, Cơm sườn nướng mật ong 175.000 và 5 món khác. Đồ uống nhẹ: Trà đào cam sả 85.000, Cà phê phin truyền thống 75.000, Nước ép cam tươi 95.000 và 6 món khác. 7 nhóm còn lại: Món Âu 7 món (Thăn bò Úc sốt tiêu đen 695.000…), Món Ấn 8 món (Gà Tikka Masala 265.000…), Bánh ngọt 7 món (Tiramisu 145.000…), Món lạnh 7 món (Salad Caesar gà 195.000…), Bánh mì 7 món (Croissant bơ 65.000…), Đồ uống có cồn 8 món (Mojito 195.000…), Rượu vang 7 món (Champagne chai 3.200.000…). Danh sách đầy đủ ở `SEED_MENU` trong file seed. 8 món của menu cũ (Gỏi cuốn, Chả giò, Phở bò, Bún chả, Cơm tấm sườn, Trà đá, Cà phê sữa đá, Nước cam), 3 nhóm cũ và trạm Bếp chính không còn dùng: seed ẩn đi (món hết hàng, nhóm/trạm tắt), không xóa |
| Tùy chọn món | Phở bò tái nạm đặc biệt: `Thêm topping` (tùy ý, tối đa 2: Thêm trứng +5.000, Thêm thịt +15.000). Cà phê phin truyền thống: `Độ ngọt` (tùy ý, tối đa 1: Ít đường, Không đường). Riêng khu QA 3, Trà đào cam sả: `Size` **bắt buộc** chọn 1 (Vừa, Lớn +3.000) |
| Bàn | 14 bàn, đều AVAILABLE. Tầng 1: B1, B2 (4 ghế), B3, B4 (2 ghế), B5, B6 (6 ghế). Tầng 2: B7–B9 (4 ghế), B10, B11 (6 ghế). Sân vườn: B12, B13 (4 ghế), B14 (2 ghế). Sơ đồ chỉ để minh họa. Khu QA 3: Tầng 1 có Q3-1, Q3-2; Sân vườn có Q3-3. Khu QA 2 không chia khu |

**Header bắt buộc**

| Header | Khi nào | Giá trị |
|---|---|---|
| `Authorization` | Mọi API trừ `/auth/login`, `/health`, `/ready`, `/version` | `Bearer <access_token>` từ `POST /api/v1/auth/login` |
| `Idempotency-Key` | Mọi `POST` tạo mới/đổi trạng thái và `PATCH`/`DELETE` món trong order | UUID mới cho mỗi lần bấm. Gửi lại **cùng key + cùng body** → trả lại kết quả cũ, không tạo trùng. **Cùng key + khác body** → `409` |
| `Content-Type` | Request có body | `application/json` |

Không cần `Idempotency-Key`: `PATCH /menu/{id}`, `PATCH /menu/categories/{id}` (bản chất đã idempotent).

**Mã lỗi chung:** `400` thiếu `Idempotency-Key` · `401` chưa đăng nhập/token sai · `403` sai role · `404` không thấy (hoặc thuộc outlet khác) · `409` sai trạng thái/trùng · `422` dữ liệu không hợp lệ.

## 2. Nhóm món — chỉ SUPERVISOR

| Thao tác | Request | Body mẫu hợp lệ | Kết quả |
|---|---|---|---|
| Thêm | `POST /api/v1/menu/categories` | `{"name": "Tráng miệng", "sort_order": 4}` | `201` |
| Sửa | `PATCH /api/v1/menu/categories/{id}` | `{"sort_order": 5}` hoặc `{"name": "Món ngọt"}` | `200` |
| Ẩn (thay cho xóa) | `PATCH /api/v1/menu/categories/{id}` | `{"is_active": false}` | `200`, món trong nhóm giữ nguyên |
| Xem | `GET /api/v1/menu/categories?active_only=true` | — | `200` |

| Case sai | Body | Kết quả |
|---|---|---|
| Trùng tên trong cùng outlet | `{"name": "Món chính"}` | `409` |
| Tên rỗng / dài > 100 ký tự | `{"name": ""}` | `422` |
| `sort_order` âm hoặc > 10000 | `{"name": "X", "sort_order": -1}` | `422` |
| Sửa với body rỗng | `{}` | `422` |
| Role khác SUPERVISOR | bất kỳ | `403` |

## 3. Món trong menu — thêm/sửa chỉ SUPERVISOR

| Thao tác | Request | Body mẫu hợp lệ | Kết quả |
|---|---|---|---|
| Thêm | `POST /api/v1/menu` | `{"name": "Chè khúc bạch", "price": "30000", "station_id": "<id trạm>", "category_id": "<id nhóm>"}` | `201` |
| Sửa giá | `PATCH /api/v1/menu/{id}` | `{"price": "32000"}` | `200`, **order cũ giữ giá cũ** |
| Hết món | `PATCH /api/v1/menu/{id}` | `{"is_available": false}` | `200`, thêm món này vào order → `409` |
| Bỏ gán nhóm/trạm | `PATCH /api/v1/menu/{id}` | `{"category_id": null}` | `200` |
| Tìm | `GET /api/v1/menu?q=phở&category_id=<id>&available_only=true` | — | `200` |

Không có API xóa món: dùng "hết món" (`is_available: false`) để giữ lịch sử order.

| Case sai | Body | Kết quả |
|---|---|---|
| Giá ≤ 0 | `{"name": "X", "price": "0"}` | `422` |
| Giá > 2 chữ số thập phân | `{"name": "X", "price": "1000.555"}` | `422` |
| Tên rỗng / dài > 255 ký tự | `{"name": "", "price": "10000"}` | `422` |
| `station_id` / `category_id` không tồn tại | `{"name": "X", "price": "10000", "category_id": "00000000-0000-0000-0000-000000000000"}` | `404` |
| `name`/`price`/`is_available` = null khi sửa | `{"price": null}` | `422` |
| Role khác SUPERVISOR | bất kỳ | `403` |

## 4. Bàn & order — thêm / sửa / bỏ món

| Bước | Request | Role | Body mẫu | Kết quả |
|---|---|---|---|---|
| Mở bàn | `POST /api/v1/tables/{table_id}/open-session` | CASHIER, WAITER, SUPERVISOR | `{"guest_count": 2}` | `201`, bàn → OCCUPIED |
| Tạo order | `POST /api/v1/orders` | CASHIER, WAITER, SUPERVISOR | `{"table_session_id": "<id>"}` | `201`, order NEW |
| Thêm món | `POST /api/v1/orders/{order_id}/items` | CASHIER, WAITER, SUPERVISOR | `{"items": [{"menu_item_id": "<id>", "quantity": 2, "note": "ít đường"}, {"menu_item_id": "<id>", "quantity": 1}]}` | `201`, món CREATED |
| **Sửa món** (chưa gửi bếp) | `PATCH /api/v1/orders/{order_id}/items/{item_id}` | CASHIER, WAITER, SUPERVISOR | `{"quantity": 3, "note": "không đá"}` · chỉ ghi chú: `{"note": "thêm chanh"}` · xóa ghi chú: `{"note": null}` | `200` |
| **Bỏ món** (chưa gửi bếp) | `DELETE /api/v1/orders/{order_id}/items/{item_id}` | CASHIER, WAITER, SUPERVISOR | — | `200`, món → VOIDED (vẫn hiện trong order, không tính tiền) |
| Xem order | `GET /api/v1/orders/{order_id}` | mọi role | — | `200`, có `menu_item_name`, `line_total`, `subtotal` |
| Danh sách order | `GET /api/v1/orders?status=SENT&status=SERVED&table_id=&created_from=&created_to=&limit=50&offset=0` | mọi role | — | `200`, mới nhất trước, mỗi dòng có `table_code`, `item_count`, `subtotal` (không tính món VOIDED); `status` sai → `422` |
| Gửi bếp | `POST /api/v1/orders/{order_id}/send-to-kitchen` | CASHIER, WAITER, SUPERVISOR | — | `200`, món CREATED → SENT |
| Hủy món đã gửi bếp | `POST /api/v1/orders/{order_id}/items/{item_id}/void` | SUPERVISOR | `{"reason": "khách đổi ý"}` | `200`, món → VOIDED, phiếu bếp đang chờ/đang nấu → **CANCELLED** (biến khỏi hàng đợi bếp) |
| Làm lại món đã phục vụ | `POST /api/v1/orders/{order_id}/items/{item_id}/refire` | SUPERVISOR | — | `200` |

| Case sai | Body / điều kiện | Kết quả |
|---|---|---|
| Mở bàn đang có khách | bàn OCCUPIED | `409` |
| `guest_count` = 0 hoặc > 100 | `{"guest_count": 0}` | `422` |
| `quantity` = 0 hoặc > 50 | `{"items": [{"menu_item_id": "<id>", "quantity": 0}]}` | `422` |
| `items` rỗng | `{"items": []}` | `422` |
| Thêm món đang hết | món `is_available=false` | `409` |
| Sửa món body rỗng / `quantity: null` | `{}` | `422` |
| Sửa/bỏ món **đã gửi bếp** | món SENT trở đi | `409` (phải dùng void) |
| Gọi thêm món sau khi order đã gửi bếp (CASHIER/WAITER) | thêm món → sửa/bỏ món mới → gửi bếp đợt 2 | `201` / `200` (PO chốt 12/10); sửa món **đã gửi** vẫn `409` |
| KITCHEN mở bàn / tạo order / thêm-sửa-bỏ món / gửi bếp | bất kỳ | `403` |
| Thêm/sửa món, tạo order mới, gửi bếp khi order BILLING/PAID/CLOSED hoặc **bàn đang BILLING** | — | `409` |
| Thiếu `Idempotency-Key` | — | `400` |

## 5. Bếp, thanh toán, dọn bàn

| Bước | Request | Role | Điều kiện | Kết quả |
|---|---|---|---|---|
| Xem hàng đợi | `GET /api/v1/kitchen/queue?station_id=&status=&delayed_only=` | KITCHEN, SUPERVISOR | — | `200`, có `sla_status` |
| Bắt đầu nấu | `POST .../items/{item_id}/start-cooking` | KITCHEN, SUPERVISOR | món SENT | `200` → PREPARING |
| Nấu xong | `POST .../items/{item_id}/mark-ready` | KITCHEN, SUPERVISOR | món PREPARING | `200` → READY |
| Lấy món | `POST .../items/{item_id}/pickup` | WAITER, SUPERVISOR | món READY | `200` → PICKED_UP |
| Mang ra bàn | `POST .../items/{item_id}/served` | WAITER, SUPERVISOR | món PICKED_UP | `200` → SERVED |
| Yêu cầu thanh toán | `POST /api/v1/orders/{id}/request-billing` | CASHIER, WAITER, SUPERVISOR | order SENT/SERVED | `200` → order BILLING, **bàn BILLING** (khóa gọi thêm) |
| Thanh toán | `POST /api/v1/orders/{id}/pay` | CASHIER, SUPERVISOR (WAITER → `403`) | order BILLING | `200` → PAID, bàn BILLING → CLEANING |
| Đóng order | `POST /api/v1/orders/{id}/close` | CASHIER, SUPERVISOR | order PAID | `200` → CLOSED |
| Dọn bàn xong | `POST /api/v1/tables/{id}/mark-clean` | WAITER, SUPERVISOR | bàn CLEANING | `200` → AVAILABLE |

**SLA bếp** (món đang nấu, tính từ `started_at` theo giờ server): < 8 phút NORMAL · ≥ 8 WARNING · ≥ 12 DELAYED · ≥ 15 CRITICAL. Ngưỡng lấy từ bộ test BVA DSG-QA-06, chờ PO xác nhận. Món chưa bắt đầu nấu luôn NORMAL, `elapsed_minutes = null`.

## 6. Reset dữ liệu staging

Test xong bàn/đơn/phiếu bếp vẫn nằm lại trên staging (chỉ có 6 bàn B1–B6). Trước mỗi đợt test, mỗi lần diễn tập và trước buổi demo thì reset:

1. GitHub → tab **Actions** → **Reset staging data** → **Run workflow** (nhánh `main`).
2. `with_fixtures` (mặc định bật): tạo sẵn dữ liệu mẫu. `dry_run` (**mặc định bật** từ 28/10): chỉ xem trước sẽ xóa gì — muốn xóa thật phải tự tắt ô này. `purge_extra_menu` (mặc định tắt): xóa món, nhóm món ngoài menu mẫu.
3. Mở log của job để lấy `order_id` / `item_id` của dữ liệu mẫu.

| Reset làm gì | Chi tiết |
|---|---|
| Xóa | Mọi phiên bàn, order, món, phiếu bếp, version, Idempotency-Key |
| Đưa về | Mọi bàn `AVAILABLE`, mọi món `is_available = true` |
| Giữ nguyên | Menu, nhóm món, trạm bếp, 4 tài khoản, audit log (có thêm 1 dòng `STAGING_DATA_RESET`) |

| Dữ liệu mẫu (`with_fixtures`) | Dùng cho |
|---|---|
| **B6**: order `SERVED`, 2 món `SERVED` | Refire (TC_EXT_012/013), thanh toán. Tìm nhanh: `GET /api/v1/orders?status=SERVED` |
| **B5**: order `SENT`, 1 món chờ bếp (`QUEUED`), 1 món đang nấu 9 phút (`WARNING`), 1 món đang nấu 16 phút (`CRITICAL`) | Hàng đợi bếp, SLA (TC_EXT_014), `?delayed_only=true` |
| **Q2-1** (chi nhánh "Chi nhánh QA 2 (không menu)"): order NEW rỗng | Truy cập chéo chi nhánh (TC_EXT_019): tài khoản chi nhánh 1 gọi `GET /orders/{id}` → `404` |
| **Khu thử nghiệm QA 3**: món `Nước ép cam tươi` hết hàng (`is_available=false`) | Gọi món hết hàng mà không đụng dữ liệu demo. Đăng nhập `qa3_waiter` |
| **Q3-3** (khu thử nghiệm QA 3): order NEW rỗng, 5 dòng audit `QA_FIXTURE_EQUAL_TIMESTAMP` cùng `created_at` | Phân trang audit khi trùng thời điểm (P2-AUD-002). Đăng nhập `qa3_admin`, gọi `GET /api/v1/audit-logs?order_id=<id>&limit=2&offset=0`. Thứ tự bảo đảm: `created_at` tăng dần, rồi `id` tăng dần (không theo `sequence` trong payload). `order_id` lấy ở log của lần Reset; `audit_log` không bị xóa khi reset nên mỗi lần có thêm 1 bộ, order cũ không còn tra theo `order_id` được |
| **Q3-3**: mã QR đã hết hạn, `token` in trong log của lần Reset | `GET /api/v1/public/qr/<token>` trả `410` (màn 54). Mã hợp lệ thì tự cấp: `qa3_waiter` mở Q3-1 rồi gọi `POST /api/v1/tables/{id}/qr-session`; thu hồi bằng `DELETE`, cấp lại thì mã cũ trả `401`. Quy tắc và mã lỗi: mục A10 của `api-catalog.md` |
| **B1–B4** trống | Test thủ công mở bàn → gọi món |

Reset cũng xóa khách hàng, sổ điểm và ưu đãi đã áp (`customer`, `points_ledger`, `order_reward`), đưa số lượt dùng ưu đãi về 0, nhưng giữ luật điểm (`loyalty_rule`) và danh sách ưu đãi (`reward`). Luật mặc định có ở khu demo và khu QA 3, khu QA 2 chưa có luật nên không tích điểm.

Lưu ý: reset xóa dữ liệu của **mọi người** đang test trên staging — báo nhóm trước khi chạy. Không chạy được trên production (script tự chặn).

## 7. Tra cứu audit và version (bằng chứng actor)

Đăng nhập `admin` (SUPERVISOR), gọi trên Swagger `/docs`. Role khác → `403`.

| Cần | Request | Ghi chú |
|---|---|---|
| Mọi thao tác trên 1 order và các món của nó | `GET /api/v1/audit-logs?order_id=<id>` | Cũ nhất trước; mỗi dòng có `action`, `entity_id`, `staff_username`, `staff_role`, `created_at` |
| Chỉ 1 loại thao tác | `GET /api/v1/audit-logs?entity_id=<item_id>&action=ORDER_ITEM_REFIRED` | `action`, `entity_id` lặp lại được |
| Lịch sử version của order | `GET /api/v1/orders/<id>/versions` | `version_number`, `created_by_username`, `created_by_role`, `snapshot`. Không phải số version nào cũng có snapshot (thêm món chỉ tăng `current_version`) |

Lưu ý: **Reset staging data** xóa order và version nhưng giữ audit log.
