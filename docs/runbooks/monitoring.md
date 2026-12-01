# Giám sát staging (Backlog R3)

Bốn phần, đều đã có trong code từ 09/11. Phần cần người làm tay đánh dấu **[tay]**.

## 1. Log và request_id

- API ghi log JSON ra stdout, mỗi request một dòng `"message": "request"` có `route` (mẫu route, không phải đường dẫn thật), `status`, `duration_ms`, `request_id`. Không ghi query string, body, header.
- Mọi response có header `X-Request-ID`. Lỗi 500 trả thêm `request_id` trong body.
- Tìm log của một lỗi QA báo (chạy trên server, trong thư mục checkout mà deploy dùng):

  ```bash
  docker compose --env-file .env.staging -f infra/compose/compose.staging.yml logs api --since 2h | grep '<request_id>'
  ```

- Chạy local: log dạng text. Muốn xem dạng JSON thì đặt `LOG_FORMAT=json`.
- **Xoay vòng log** (`infra/compose/compose.staging.yml`, ADR 0004): mỗi container (api, db, nginx) giữ tối đa 5 file × 20 MB, cũ nhất bị xóa trước. Với lượng log staging hiện tại thì đủ khoảng 7 ngày; ngày nhiều request thì ít hơn. Cần tra lỗi cũ hơn thì dùng Sentry. Kiểm cấu hình đang chạy:

  ```bash
  docker inspect --format '{{.HostConfig.LogConfig}}' $(docker compose --env-file .env.staging -f infra/compose/compose.staging.yml ps -q api)
  ```

## 2. Sentry (lỗi và độ trễ)

- Chỉ bật khi có `SENTRY_DSN`; không có thì app chạy bình thường, không gửi gì.
- **[tay]** Tạo dự án Sentry loại FastAPI, lấy DSN ở *Settings → Client Keys*, thêm `SENTRY_DSN=...` vào `~/secrets/pos-staging/.env.staging` trên server rồi chạy lại deploy. Không commit DSN, không dán vào chat nhóm.
- Gửi kèm `environment` (staging) và `release` (commit đang chạy) để biết lỗi thuộc bản nào. Lấy mẫu 10% request để đo độ trễ (`SENTRY_TRACES_SAMPLE_RATE`).
- Không gửi: body, cookie, query string, header `Authorization`, `Idempotency-Key`, mã QR trong URL, số điện thoại trong thông báo lỗi.
- **[tay]** Trong Sentry, bật *Alerts → Issue alert* "khi có lỗi mới" và "khi một lỗi xảy ra hơn 10 lần trong 1 giờ", gửi email cho nhóm BE.
- **Gửi sự kiện thử** (evidence P2-MON-001/002, issue #118): Actions → **Sentry test event** → Run workflow. Script `scripts/sentry_test_event.py` chạy trong container `api` đang chạy, gửi một lỗi cố ý có số điện thoại và mã QR **giả**. Summary của run in `event_id` và `marker`. Trên Sentry, tìm tag `test_marker=<marker>` rồi kiểm:
  - `environment` = `staging`, `release` = SHA đang chạy (`GET /version`), có tag `request_id`;
  - nội dung lỗi có `[phone]` và `/public/qr/[token]`, không còn `0900000000` hay `FAKE-QR-TOKEN…`.
  - Chưa đặt `SENTRY_DSN` thì workflow dừng với mã 2 và câu báo, không gửi gì.

## 3. Báo cáo GET /api/v1/ops/metrics (Supervisor)

| Nhóm | Chỉ số | Khoảng thời gian |
|---|---|---|
| `api` | số request, tỉ lệ lỗi 5xx, p50/p95, 20 route chậm nhất | từ lúc API khởi động (deploy là reset); **theo từng tiến trình** (xem dưới) |
| `kitchen` | món nấu xong, món trễ (nấu lâu hơn ngưỡng DELAYED 12 phút), tỉ lệ trễ, món đang nấu đã quá ngưỡng | `hours` giờ gần nhất (mặc định 24) |
| `payments` | số lần theo trạng thái, tỉ lệ thành công (không tính lần hủy) | `hours` giờ gần nhất |
| `alerts` | chỉ số vượt ngưỡng | — |

Từ R11 (specs/007) API chạy nhiều tiến trình uvicorn (`UVICORN_WORKERS`, staging 4). Phần `api` được đếm trong bộ nhớ của từng tiến trình, mỗi lần gọi rơi vào một tiến trình bất kỳ, nên chỉ thấy khoảng 1/N số request và hai lần gọi liền nhau có thể ra số khác nhau. Tỉ lệ lỗi và p95 vẫn dùng được làm dấu hiệu; phần `kitchen` và `payments` đọc từ DB nên đúng cho toàn hệ thống.

Ngưỡng cảnh báo mặc định (đổi qua env, chờ PO chốt số):

| Env | Mặc định | Ý nghĩa |
|---|---|---|
| `ALERT_API_ERROR_RATE` | 0.05 | lỗi 5xx trên 5% số request |
| `ALERT_PAYMENT_SUCCESS_RATE` | 0.95 | thanh toán thành công dưới 95% |
| `ALERT_KITCHEN_LATE_RATE` | 0.2 | món trễ trên 20% số món nấu xong |
| `ALERT_MIN_SAMPLES` | 20 | chưa đủ số mẫu này thì không cảnh báo |

Hạn chế: số đo API giữ trong bộ nhớ từng tiến trình. Từ R11 staging chạy 4 tiến trình nên phần `api` chỉ là mẫu của một tiến trình (xem mục 3); cần số tổng thì đưa sang Prometheus hoặc gom qua Redis (chưa làm).

## 4. Báo khi staging ngừng

- Workflow `.github/workflows/uptime-staging.yml` chạy 15 phút một lần trên máy của GitHub, gọi `/health` qua nginx. Thử 3 lần cách nhau 30 giây, vẫn lỗi thì job đỏ và GitHub gửi email cho người sửa lịch chạy gần nhất.
- Chạy tay: *Actions → Uptime staging → Run workflow*.
- Đổi địa chỉ (khi có domain): *Settings → Secrets and variables → Actions → Variables*, đặt `STAGING_URL`.
- GitHub tự tắt lịch chạy nếu repo không có hoạt động 60 ngày; khi đó bật lại ở tab Actions.
