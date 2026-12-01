# Implementation Plan: Realtime qua Redis, API chạy nhiều tiến trình

- **Branch**: `feat/realtime-redis-workers`
- **Date**: 2026-12-01
- **Spec**: [spec.md](spec.md)

## Thiết kế

- `app/core/realtime.py`: `ConnectionManager` giữ WebSocket của tiến trình như cũ. Thêm:
  - `start_listener()` (gọi trong lifespan): có `REDIS_URL` thì tạo client Redis sync (timeout 0,5 giây) để publish và một task `redis.asyncio` subscribe kênh `pos:realtime`.
  - `publish()`: có client Redis thì gửi envelope JSON lên kênh; lỗi thì rơi về đẩy trong tiến trình.
  - `dispatch_envelope()`: kiểm định dạng, kênh hợp lệ, có client nghe thì `broadcast()`.
- Endpoint REST là hàm sync chạy trong threadpool, nên publish dùng client Redis **sync** (không cần event loop); task nghe dùng client async trong event loop của tiến trình.
- `Dockerfile`: `CMD` đọc `UVICORN_WORKERS` (mặc định 1). Migration vẫn chạy riêng bằng `alembic upgrade head` trước khi lên api (deploy-staging.sh), nên nhiều tiến trình không chạy migration chồng nhau.
- `compose.staging.yml`: service `redis:7-alpine` (không lưu đĩa, không publish cổng, healthcheck `redis-cli ping`); api có `REDIS_URL`, `UVICORN_WORKERS: ${UVICORN_WORKERS:-4}`, chờ redis healthy.
- CI: thêm service Redis cho job test, chạy `tests/test_realtime_redis.py` với `REDIS_TEST_URL`.

## Constitution Check

| Nguyên tắc | Đáp ứng |
|---|---|
| I. BRD, PO chốt | NFR 200 người dùng của BRD; không đổi nghiệp vụ |
| II. An toàn khi gửi lại | Không đổi đường ghi; sự kiện realtime chỉ là thông báo, client tải lại dữ liệu từ API |
| III. Phân quyền | Không đổi: WebSocket vẫn xác thực JWT và lọc outlet ở endpoint `/ws` |
| IV. Dấu vết | Không có thay đổi dữ liệu nghiệp vụ |
| V. Test, CI | Test Redis giả (gửi, nhận chéo tiến trình, sai định dạng, Redis lỗi, Redis không chạy) và Redis thật trên CI |
| VI. Migration | Không có |
| VIII. Đơn giản | Thêm hạ tầng Redis: xem Complexity Tracking |

## Project Structure

```text
backend/app/core/realtime.py           # Redis pub/sub, start/stop listener
backend/app/core/config.py             # REDIS_URL
backend/app/main.py                    # lifespan gọi start_listener/stop_listener
backend/requirements.txt               # redis==5.2.1
backend/Dockerfile                     # UVICORN_WORKERS
backend/tests/test_realtime_redis.py   # MỚI
infra/compose/compose.staging.yml      # service redis; REDIS_URL, UVICORN_WORKERS cho api
.github/workflows/backend-ci.yml       # service redis cho test
docs/runbooks/load-test.md, monitoring.md
```

## Complexity Tracking

| Thêm gì | Vì sao cần | Phương án đơn giản hơn bị loại vì |
|---|---|---|
| Container Redis | Nhiều tiến trình cần một kênh chung để phát sự kiện WebSocket | **Postgres LISTEN/NOTIFY**: mỗi tiến trình phải giữ một kết nối DB riêng chỉ để nghe, psycopg sync trong threadpool khó tích hợp vào event loop; payload giới hạn 8 KB. **Sticky session ở nginx**: sự kiện phát ở tiến trình khác vẫn không tới. **Tăng CPU một tiến trình**: không có, một tiến trình Python chỉ dùng một lõi |
| Thư viện `redis` | Client chính thức, có cả sync và asyncio | — |

Redis không lưu dữ liệu (tắt RDB/AOF): mất container chỉ mất các sự kiện đang bay, dữ liệu nghiệp vụ vẫn ở Postgres.
