# Test chịu tải (Backlog R4)

Mục tiêu theo BRD: giờ cao điểm 200 người dùng đồng thời. **Đạt** khi:

- "thêm món" p95 ≤ 1 giây, "gửi bếp" p95 ≤ 2 giây;
- không có response 5xx;
- `loadtest_data.py verify` báo không ghi trùng (phiếu bếp, phiên bàn, tiền thu).

Bài test dùng outlet riêng **"Load test"** (bàn `LT-001`…, tài khoản `lt_cashier`, `lt_waiter`, `lt_kitchen`, `lt_supervisor`), không đụng dữ liệu QA. Chạy **ngoài giờ QA test** và báo nhóm trước, vì staging sẽ chậm trong lúc chạy.

## Luồng mỗi người dùng ảo

Một người dùng ảo giữ một bàn và lặp lại:

1. Mở bàn, tạo đơn.
2. Thêm món 2–3 lần.
3. Gửi bếp. Bếp bắt đầu nấu và báo xong; phục vụ lấy món, mang ra bàn.
4. Yêu cầu thanh toán, thu tiền mặt hoặc thẻ.
5. Dọn bàn.

Giữa các bước có xem sơ đồ bàn, hàng đợi bếp và chi tiết bàn như màn hình thật. Mỗi bước chờ 1–3 giây.

## Các bước trên staging

**1. Backup database trước.** Vào *Actions → Backup staging DB → Run workflow*, nhãn `truoc-load-test`.

**2. Tạo dữ liệu.** Chạy trên server, trong thư mục checkout mà deploy dùng. Mật khẩu `LOADTEST_PASSWORD` tự chọn, tối thiểu 8 ký tự, không ghi vào repo hay chat nhóm.

```bash
export LOADTEST_PASSWORD='...'
docker compose --env-file .env.staging -f infra/compose/compose.staging.yml \
  exec -e LOADTEST_PASSWORD api python scripts/loadtest_data.py prepare --tables 200
```

**3. Chạy Locust** từ một máy khác, không chạy trên chính server staging để kết quả không bị lẫn tải của Locust:

```bash
python -m venv .venv-load
.venv-load/bin/pip install -r backend/loadtest/requirements.txt
cd backend
LOADTEST_PASSWORD='...' ../.venv-load/bin/locust -f loadtest/locustfile.py \
  --host http://160.191.47.17 --headless -u 200 -r 10 -t 10m --csv loadtest/result
```

- Chạy xong, cuối output in p95 của "thêm món", "gửi bếp", số response 5xx và dòng `ĐẠT` hoặc `KHÔNG ĐẠT`. Không đạt thì exit code 1.
- File `loadtest/result_stats.csv` có số liệu từng bước, đính kèm vào báo cáo.
- Nên chạy thử `-u 20 -t 2m` trước khi chạy 200.

**4. Kiểm ghi trùng:**

```bash
docker compose --env-file .env.staging -f infra/compose/compose.staging.yml \
  exec api python scripts/loadtest_data.py verify
```

**5. Dọn dữ liệu.** Lệnh đầu chỉ đếm số dòng sẽ xóa; thêm `--yes` để xóa thật.

```bash
docker compose --env-file .env.staging -f infra/compose/compose.staging.yml \
  exec api python scripts/loadtest_data.py cleanup
docker compose --env-file .env.staging -f infra/compose/compose.staging.yml \
  exec api python scripts/loadtest_data.py cleanup --yes
```

- Xóa đơn, phiên bàn, thanh toán, phiếu bếp, audit của outlet Load test, và các Idempotency-Key bắt đầu bằng `lt-`.
- Giữ outlet, bàn, món và tài khoản để chạy lại lần sau.

## Xem trong lúc chạy

- `GET /api/v1/ops/metrics` (đăng nhập `lt_supervisor`): p95 và lỗi 5xx theo route. Số đo tính từ lần deploy gần nhất, gồm cả request thật. Từ R11 API chạy nhiều tiến trình và phần `api` chỉ là số của **một** tiến trình (khoảng 1/N số request); lấy số đo chính từ Locust.
- `docker stats`: CPU, RAM của `api`, `db` và `redis`. Với 4 tiến trình, `api` có thể lên tới 400% (4 lõi).

## Trước khi chạy lại

- Dọn dữ liệu lần trước (`cleanup --yes`), nếu không các bàn còn mở làm phần lớn request trả 409 và kết quả không dùng được.
- Kiểm không có deploy hay gate QA đang chạy (tab Actions), nếu không sẽ có 502 lúc container được tạo lại.

## Kết quả 01/12/2026 (1 tiến trình) và R11

- 1 tiến trình uvicorn: khoảng 20 request/giây; p50 phía server khoảng 700 ms; hàng đợi bếp p95 2,7 giây; CPU `api` 89% một lõi, máy chủ chỉ dùng 3–5%, `db` 7–21%. Nghẽn ở CPU của một tiến trình Python.
- R11 (specs/007-realtime-nhieu-tien-trinh): API chạy `UVICORN_WORKERS` tiến trình (staging 4), sự kiện WebSocket đi qua Redis để màn bếp/bàn ở tiến trình nào cũng nhận. Đổi số tiến trình: thêm `UVICORN_WORKERS=` vào `.env.staging` rồi tạo lại api (`up -d --no-deps --force-recreate api`).
- Lần chạy 200 người dùng đầu tiên sau R11 (01/12, 17:32 UTC): 1.612 lỗi 504 dù CPU `api` chỉ khoảng 50%. Log có `QueuePool limit of size 5 overflow 10 reached`: mỗi tiến trình chạy 40 luồng nhưng chỉ có 15 kết nối DB. Đã sửa: số luồng bằng số kết nối (`DB_POOL_SIZE` + `DB_MAX_OVERFLOW`, mặc định 20). Tăng `UVICORN_WORKERS` thì kiểm tổng kết nối (tiến trình x 20) vẫn dưới `max_connections` của Postgres (100).

## Chạy thử ở máy local

Dùng SQLite, chỉ để kiểm tra kịch bản, không dùng để đánh giá hiệu năng:

```bash
cd backend
export DATABASE_URL=sqlite:///./lt.db LOADTEST_PASSWORD=lt-local-pass-1
python -c "from app.db.base import Base, engine; import app.db.models; Base.metadata.create_all(engine)"
python scripts/loadtest_data.py prepare --tables 10
uvicorn app.main:app --port 8010 &
../.venv-load/bin/locust -f loadtest/locustfile.py --host http://127.0.0.1:8010 --headless -u 5 -r 5 -t 60s
```

Kết quả chạy thử ngày 09/11 (5 người dùng, 60 giây, SQLite):

- 900 request, không lỗi;
- "thêm món" p95 79 ms, "gửi bếp" p95 100 ms;
- `verify` báo không ghi trùng.

## Kết quả 02/12/2026 sau các bản sửa kết nối DB (#135, #137, #138)

Chạy 200 người dùng, tăng 1 người/giây, 10 phút, bản `414e68e` (4 tiến trình): 35.625 request, lỗi 0,26%, nhưng **chưa đạt** ngưỡng thời gian ("thêm món" p95 8,4 giây, "gửi bếp" p95 8,7 giây). Đọc theo số người đang chạy:

| Người dùng đồng thời | "Thêm món" p95 | "Gửi bếp" p95 | Đánh giá |
|---|---|---|---|
| ≤ 60 | ≤ 0,9 giây | ≤ 1 giây | Đạt |
| 60–105 | khoảng 1 giây | khoảng 1 giây | Sát ngưỡng |
| 110–120 | 1,2–1,3 giây | 1,5–2 giây | Vượt ngưỡng "thêm món" |
| 125–200 | 2–12 giây | 2–12 giây | Không đạt |

Giới hạn hiện tại khoảng **100 người dùng đồng thời** (an toàn khoảng 60), tối đa khoảng 90–100 request/giây. Muốn đạt 200 cần gấp đôi sức xử lý: thêm CPU/tiến trình và tối ưu truy vấn nặng (hàng đợi bếp, sơ đồ bàn).

## Kết quả 03/12/2026 (bản `73e9412`, 4 tiến trình)

Chạy từ máy ngoài vào staging. Trước khi chạy: backup DB (nhãn `truoc-load-test`) và `cleanup-yes`. Các bước phía server chạy bằng workflow **Ops staging** (`verify`, `cleanup`, `cleanup-yes`), không cần SSH. File CSV của Locust ở [`load-test-results/2026-12-03/`](load-test-results/2026-12-03/).

**20 người dùng, tăng 5 người/giây, 2 phút: đạt.**

| Chỉ số | Kết quả | Ngưỡng |
|---|---|---|
| "Thêm món" p95 | 350 ms (364 request) | 1 giây |
| "Gửi bếp" p95 | 410 ms (142 request) | 2 giây |
| Response 5xx | 0 | 0 |

**200 người dùng, tăng 1 người/giây, 10 phút: chưa đạt.**
- Tổng 34.140 request, lỗi 0,15%.
- "Thêm món" p95 7,8 giây (2.913 request), "gửi bếp" p95 8,7 giây (1.155 request).
- 9 lỗi 503, đều là "Không thể kết nối cơ sở dữ liệu": hết kết nối trong pool lúc tải cao nhất.
- Các lỗi 409 còn lại do luồng giả lập gọi bước sau khi món hoặc bàn chưa đổi trạng thái, không phải lỗi hệ thống.

P95 tổng hợp theo số người dùng đang chạy (lấy từ `lt200-0312_stats_history.csv`):

| Người dùng đồng thời | P95 tổng hợp | Request/giây |
|---|---|---|
| < 40 | 0,3–0,6 giây | ≤ 37 |
| 40–79 | 0,9–1 giây | 56–78 |
| 80–139 | 1,1–1,6 giây | 75–81 |
| 140–199 | 2–3,3 giây | 54–64 |
| 200 | 8–9 giây | khoảng 54 |

Kết luận giống 02/12: chịu được khoảng **80 người dùng đồng thời** với p95 dưới 1 giây, tối đa khoảng 80 request/giây. Muốn đạt 200 cần thêm CPU/tiến trình (kèm kết nối DB) và tối ưu truy vấn nặng.

**Kiểm ghi trùng** (`verify`) sau cả 2 lần chạy: 0 món có hơn 1 phiếu bếp, 0 bàn có hơn 1 phiên đang mở, 0 đơn thu tiền vượt tổng món.

**Dọn dữ liệu** (`cleanup-yes`) sau mỗi lần chạy:
- Lần 20 người dùng: 147 đơn, 147 phiên bàn, 706 phiếu bếp, 131 thanh toán.
- Lần 200 người dùng: 1.186 đơn, 1.188 phiên bàn, 5.768 phiếu bếp, 1.005 thanh toán.

## Realtime nhiều tiến trình (03/12/2026, bản `c65e412`)

Workflow **Ops staging**, thao tác `realtime-evidence` (`scripts/realtime_evidence.py`), run [47041691124](https://github.com/Mouse-hybrid/DU-AN-THUC-TAP/actions/runs/47041691124).
- **Đúng một lần:** 12 WebSocket nằm ở 3 tiến trình (pid 8, 10, 11, lấy từ `pong`). Mỗi kết nối nhận mỗi sự kiện gửi qua Redis đúng 1 lần.
- **Cách ly:** kết nối của outlet khác và của kênh khác không nhận sự kiện không phải của mình.
- **Redis tắt 20 giây:** `/health` vẫn 200, WebSocket vẫn trả lời ping. Bật lại sau 8 giây là nhận lại sự kiện, không trùng.

## Khóa đồng thời (test trên Postgres của CI)

`tests/test_concurrency_postgres.py` chạy 5 vòng mỗi trường hợp:

| Trường hợp | Kết quả đúng |
|---|---|
| gửi bếp 2 lần cùng lúc | 1 phiếu bếp |
| 2 thu ngân trả hết 1 đơn | 1 lần thu |
| gộp bàn A vào B và B vào A cùng lúc | 1 thành công, 1 bị 409, không kẹt |
| chuyển 2 bàn vào cùng 1 bàn trống | 1 thành công, 1 bị 409 |
| 2 đơn cùng đổi điểm của 1 khách, số điểm chỉ đủ 1 đơn | 1 đơn trả được, 1 đơn bị 409 |
| trả 2 hóa đơn tách của cùng bàn cùng lúc | cả hai trả được, bàn sang CLEANING |

Trường hợp cuối từng có nguy cơ kẹt khóa, vì mỗi lần trả khóa đơn của mình rồi khóa đơn còn lại. Từ 09/11, mọi API thu tiền khóa phiên bàn trước (`lock_order_for_payment`).
