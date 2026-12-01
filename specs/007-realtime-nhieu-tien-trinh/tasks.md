# Tasks: Realtime qua Redis, API chạy nhiều tiến trình

- **Input**: [spec.md](spec.md), [plan.md](plan.md)
- **Ước lượng**: nửa ngày code, nửa ngày test tải lại.
- **Tiến độ (01/12)**: đã code xong T001–T006; T007 chạy trên CI; T008 sau khi deploy.

- [x] T001 [US1] `REDIS_URL` trong config; `ConnectionManager` gửi/nghe qua Redis, rơi về đẩy trong tiến trình khi không có Redis.
- [x] T002 [US1] Lifespan trong `app/main.py` gọi `start_listener`/`stop_listener`.
- [x] T003 [US2] Redis lỗi khi publish thì đẩy trong tiến trình; task nghe tự nối lại.
- [x] T004 [US3] `Dockerfile` đọc `UVICORN_WORKERS`; compose staging thêm `redis`, api 4 tiến trình.
- [x] T005 Test `tests/test_realtime_redis.py`; CI có service Redis.
- [x] T006 Runbook test tải và giám sát: ghi chú `/ops/metrics` theo tiến trình.
- [ ] T007 Toàn bộ test đạt trên CI (SC-001).
- [x] T009 Sửa cạn kết nối DB khi chạy 200 người dùng: `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `DB_POOL_TIMEOUT_SECONDS`; threadpool = số kết nối (`tests/test_db_pool.py`).
- [ ] T008 Deploy, kiểm `docker compose ps` có `redis` healthy, màn bếp nhận sự kiện; chạy lại test tải 20 rồi 200 người dùng (SC-002).
