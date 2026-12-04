# Công cụ làm việc với DB (TOOL-S1-03)

DB staging chạy PostgreSQL 16 trong container `db` của `infra/compose/compose.staging.yml`
(database `pos_staging`, user `pos_app`). Compose **không publish cổng 5432** ra ngoài, nên
truy cập qua container hoặc SSH tunnel — không mở cổng DB công khai.

## 1. psql trong container (nhanh nhất)

```bash
cd infra/compose
docker compose -f compose.staging.yml exec db psql -U pos_app -d pos_staging
```

Lệnh hay dùng: `\dt` (liệt kê bảng), `\d "order"` (cấu trúc bảng; `order` là từ khóa nên phải
đặt trong dấu nháy kép), `\q` (thoát).

## 2. GUI (DBeaver / DataGrip / pgAdmin) qua SSH tunnel

1. Trên server staging, tạm thời cho DB nghe ở localhost, hoặc dùng tunnel tới IP container.
2. Mở tunnel: `ssh -L 5433:127.0.0.1:5432 <user>@<staging-host>` (host/user: xem
   `docs/runbooks/server-inventory-staging.md`).
3. Trong GUI kết nối `localhost:5433`, database `pos_staging`, user `pos_app`.
   Mật khẩu lấy từ `POSTGRES_PASSWORD` trong `.env.staging` (không commit file này).

> Lưu ý: bước 1 cần sửa compose (ví dụ `ports: ["127.0.0.1:5432:5432"]`) — nhờ mentor/DevOps
> duyệt trước khi áp dụng lên staging.

## 3. Migration (Alembic)

```bash
cd backend
alembic upgrade head        # áp dụng migration mới nhất
alembic current             # xem phiên bản hiện tại
alembic revision --autogenerate -m "mo ta ngan"   # tạo migration mới từ thay đổi model
```

Luôn đọc lại file migration được sinh ra trước khi commit (autogenerate không bắt được hết
thay đổi, nhất là CHECK constraint).

## 4. Quy tắc an toàn

- Không chạy `DROP`/`DELETE`/`TRUNCATE` tay trên staging nếu chưa báo mentor.
- Không dán mật khẩu DB vào chat, commit hay screenshot.
- Dữ liệu thử nghiệm: dùng DB local hoặc SQLite in-memory như test (`backend/tests/conftest.py`).

## 5. Sao lưu và khôi phục DB staging

**Sao lưu** (không cần SSH): GitHub → Actions → **Backup staging DB** → Run workflow, ô `label`
ghi lý do ngắn (vd `truoc-dien-tap`, `truoc-demo`). Job chạy `pg_dump` trên server, kiểm tra
bản sao đọc lại được, lưu ở `~/backups/pos-staging/pos_staging_<UTC>_<label>.dump` (quyền 600)
và giữ 20 bản mới nhất. Nên bấm trước mỗi buổi diễn tập, trước demo và trước khi Reset staging data.

**Tự động hằng đêm:** workflow này tự chạy lúc 02:17 giờ Việt Nam (phút lẻ: GitHub hay bỏ lịch đúng đầu giờ) với nhãn `daily`. Bản tự động
và bản bấm tay dùng chung giới hạn 20 bản, nên một bản bấm tay sẽ bị xoá sau khoảng 20 ngày;
muốn giữ lâu hơn thì chép nó ra chỗ khác. Job lỗi thì GitHub gửi email cho người sửa lịch chạy gần nhất.

**Tự động khi deploy** (`scripts/deploy-staging.sh`):
- Trước `alembic upgrade`, script `pg_dump` vào `~/backups/pos-staging/pre-deploy/pos_staging_<UTC>_<sha7>.dump`
  và giữ 10 bản mới nhất. Backup lỗi thì deploy dừng, không chạy migration.
- Sau khi đã đổi sang bản mới, nếu một bước bất kỳ lỗi hoặc `/ready` không lên sau 60 giây, script quay
  api về image trước đó, trả lại bản FE trước đó, reload nginx, rồi để job đỏ. Log ghi `ROLLED BACK`
  và đường dẫn bản backup.
- Script **không** tự khôi phục DB, vì dữ liệu ghi sau lúc backup sẽ mất. Migration thường chỉ thêm
  cột/bảng nên bản cũ vẫn chạy được. Nếu bản cũ lỗi với schema mới, khôi phục tay theo các bước dưới,
  dùng file trong `pre-deploy/`.

**Khôi phục** (SSH vào server, chỉ khi cần và đã báo nhóm — thao tác này **ghi đè** dữ liệu hiện tại):

```bash
cd ~/actions-runner/_work/DU-AN-THUC-TAP/DU-AN-THUC-TAP   # thư mục checkout của runner
ls -1t ~/backups/pos-staging/                             # chọn bản cần khôi phục
COMPOSE="docker compose --env-file ~/secrets/pos-staging/.env.staging -f infra/compose/compose.staging.yml"
$COMPOSE stop api                                         # ngừng ghi trong lúc khôi phục
$COMPOSE exec -T db pg_restore -U pos_app -d pos_staging --clean --if-exists --no-owner \
  < ~/backups/pos-staging/<ten-file>.dump
$COMPOSE start api
curl -s http://127.0.0.1/ready                            # phải thấy "database":"connected"
```

Đường dẫn checkout của runner có thể khác; tìm bằng `ls ~/actions-runner/_work`. Bản sao không
nằm trong repo và không rời khỏi server.
