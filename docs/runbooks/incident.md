# Xử lý sự cố (staging, dùng lại cho production)

Runbook cho người trực khi hệ thống lỗi. Production chưa có server. Khi có, các bước giống hệt,
chỉ đổi file env và file compose (`compose.prod.yml`, Pha 4).

## 0. Nguyên tắc

- Báo nhóm trước mọi thao tác **ghi**: restart, rollback, khôi phục DB. Ghi giờ bắt đầu.
- Đọc trước, sửa sau. Các lệnh ở mục 2 và 3 chỉ đọc, chạy thoải mái.
- Không dán secret (`.env.staging`, DSN, mật khẩu) vào chat hay issue. Che số điện thoại và token trong log trước khi gửi.
- Không reset dữ liệu staging khi chưa báo QA. Không reboot server, đổi firewall hay SSH khi chưa được duyệt
  (xem `server-inventory-staging.md`).

## 1. Biết có sự cố từ đâu

| Nguồn | Dấu hiệu |
|---|---|
| Workflow **Uptime staging** (15 phút/lần, gọi từ ngoài server) | Job đỏ, GitHub gửi email: `/health` không trả lời 3 lần liền |
| Sentry (`monitoring.md` mục 2) | Email "new issue" hoặc lỗi lặp nhiều |
| Job deploy trong **Backend CI** | Đỏ. Log có `ROLLED BACK` nghĩa là bản mới lỗi và đã tự quay về bản cũ |
| QA, nhân viên quán | Báo kèm mã `X-Request-ID` (lỗi 500 có `request_id` trong body) |

## 2. Kiểm nhanh (khoảng 5 phút, chỉ đọc)

Từ máy bất kỳ:

```bash
curl -s https://staging.novapos.io.vn/health    # {"status":"ok"}
curl -s https://staging.novapos.io.vn/ready     # phải có "database":"connected"
curl -s https://staging.novapos.io.vn/version   # commit đang chạy
```

Trên server (SSH, tài khoản thường dùng):

```bash
cd ~/actions-runner/_work/DU-AN-THUC-TAP/DU-AN-THUC-TAP   # thư mục checkout của runner
COMPOSE="docker compose --env-file ~/secrets/pos-staging/.env.staging -f infra/compose/compose.staging.yml"
$COMPOSE ps                      # api, db, redis, nginx phải "running"/"healthy"
df -h /                          # ổ đầy thì DB và log đều lỗi
$COMPOSE logs api --since 30m | tail -n 100
```

Rồi trả lời 2 câu: sự cố bắt đầu lúc nào, có trùng một lần deploy không (so `/version` với tab Actions).

## 3. Triệu chứng và việc làm

| Triệu chứng | Kiểm | Xử lý |
|---|---|---|
| `/health` không trả lời | `$COMPOSE ps`: container nào không chạy hoặc khởi động lại liên tục | Đọc log container đó (mục 4). Nginx chết: `$COMPOSE run --rm --no-deps -T nginx nginx -t`, cấu hình đúng thì `$COMPOSE restart nginx` |
| `/ready` báo DB lỗi | `$COMPOSE logs db --since 30m`, `df -h /` | Ổ đầy: xóa backup cũ trong `~/backups/pos-staging/` (giữ bản mới nhất), báo nhóm. DB container dừng: `$COMPOSE up -d db` |
| Lỗi 5xx tăng ngay sau deploy | So `/version` với PR vừa merge; Sentry lọc theo `release` | Quay về bản trước (mục 6) |
| Một màn hình lỗi, các màn khác bình thường | Lấy `request_id` từ người báo, tìm log (mục 4) và Sentry | Ghi issue kèm `request_id`, sửa qua PR như bình thường |
| Realtime không cập nhật (bếp, bàn) | `$COMPOSE ps redis`, log api có lỗi Redis | `$COMPOSE restart redis`. Redis không lưu dữ liệu nên restart an toàn; trong lúc đó các màn hình vẫn tự tải lại định kỳ |
| Chậm | `GET /api/v1/ops/metrics` (Supervisor), Sentry Performance | Xem `load-test.md`. Hiện chịu được khoảng 80 người cùng lúc |
| VNPay: khách trả rồi mà đơn chưa ghi nhận | Tab Actions, workflow **Reconcile VNPay** (10 phút/lần) có chạy và xanh không | Bấm chạy tay workflow đó. Khoản `UNKNOWN` thì đối chiếu với trang quản trị VNPay, chưa có quy trình tự động |

## 4. Xem log

```bash
$COMPOSE logs api --since 2h | grep '<request_id>'     # một lỗi cụ thể
$COMPOSE logs api --since 30m | grep '"status": 5'    # các request lỗi 5xx gần đây
$COMPOSE logs nginx --since 30m | tail -n 50
$COMPOSE logs db --since 30m | tail -n 50
```

Log xoay vòng, giữ khoảng 7 ngày. Lỗi cũ hơn thì tra Sentry.

## 5. Khởi động lại (thao tác ghi, báo nhóm trước)

```bash
$COMPOSE restart api && $COMPOSE restart nginx   # sau api phải restart nginx để nhận lại địa chỉ api
$COMPOSE restart redis                           # an toàn, không mất dữ liệu
$COMPOSE restart nginx
```

- Không `restart db` khi đang giờ phục vụ nếu `/ready` vẫn báo connected.
- Không chạy `down -v`: lệnh này **xóa volume dữ liệu DB**.
- Restart xong, chạy lại 3 lệnh `curl` ở mục 2.

## 6. Quay về bản trước

1. **Tự động:** khi deploy lỗi sau lúc đã đổi sang bản mới, script deploy tự quay về image api và bản FE trước đó
   (log có `ROLLED BACK`). Người trực chỉ cần kiểm mục 2, rồi tìm lỗi trong PR vừa merge.
2. **Bản mới lên được nhưng chạy sai:** trên GitHub mở PR gây lỗi, bấm **Revert**, merge PR revert đó.
   Deploy tự chạy với code cũ. Cách này giữ lịch sử rõ ràng, nên dùng trước.
3. **Cần nhanh hơn:** Actions → Backend CI → chọn run trên `main` của bản tốt gần nhất → **Re-run jobs** →
   chỉ chạy lại job `deploy-staging`. Job dùng đúng commit của run đó.
   Lần merge kế tiếp vào `main` sẽ deploy lại bản mới nhất, nên vẫn phải làm bước 2.

Migration đã chạy thì không tự đảo ngược. Migration thường chỉ thêm cột/bảng nên code cũ vẫn chạy.
Nếu code cũ lỗi với schema mới thì làm mục 7.

## 7. Khôi phục DB (thao tác ghi đè, cần nhóm đồng ý)

Làm theo `db-tools.md` mục 5. Mỗi lần deploy đều có bản backup tự động trong
`~/backups/pos-staging/pre-deploy/` (tên file có 7 ký tự đầu của commit). Dữ liệu ghi sau lúc backup sẽ mất,
nên ghi lại giờ của bản backup và báo cho người dùng biết khoảng thời gian bị mất.

## 8. Sau sự cố

Mở issue GitHub nhãn `incident`, ghi ngắn:
- Giờ bắt đầu, giờ phát hiện, giờ khôi phục.
- Ảnh hưởng: màn nào, bao nhiêu bàn/đơn, có mất dữ liệu không.
- Nguyên nhân và các bước đã làm (lệnh, run Actions, PR revert).
- Việc cần làm để không lặp lại, kèm người nhận.
