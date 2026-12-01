# Feature Specification: Realtime qua Redis, API chạy nhiều tiến trình

- **Feature Branch**: `feat/realtime-redis-workers`
- **Created**: 2026-12-01
- **Status**: Draft
- **Hạng mục backlog**: R11 (Redis pub/sub cho WebSocket), mở đường cho R4 (200 người dùng đồng thời).
- **Nguồn**: BRD NFR giờ cao điểm 200 người dùng; ADR 0002 (realtime WebSocket); kết quả test tải 01/12.

## Bối cảnh

Test tải ngày 01/12 trên staging cho thấy API chạy **một tiến trình uvicorn** bị giới hạn bởi CPU một lõi: khoảng 20 request/giây, p50 phía server khoảng 700 ms, hàng đợi bếp p95 2,7 giây, CPU container `api` lên 89% một lõi trong khi máy chủ chỉ dùng 3–5% và `db` 7–21%.

Muốn dùng nhiều lõi thì phải chạy nhiều tiến trình. Nhưng WebSocket bàn/bếp đang giữ kết nối trong bộ nhớ của tiến trình: sự kiện phát ra ở tiến trình A không tới màn bếp đang nối vào tiến trình B.

## Phạm vi

| Làm | Không làm (lý do) |
|---|---|
| Sự kiện realtime đi qua Redis pub/sub, mọi tiến trình cùng nhận | Lưu lại sự kiện để phát lại khi client mất kết nối (client đã tự tải lại định kỳ) |
| API chạy `UVICORN_WORKERS` tiến trình (staging mặc định 4) | Gom `/ops/metrics` của nhiều tiến trình (ghi chú giới hạn, làm sau nếu cần) |
| Không có Redis thì chạy như cũ (dev, test, 1 tiến trình) | Dùng Redis làm cache hay hàng đợi việc |

## User Scenarios & Testing

### User Story 1 - Màn bếp nhận món mới dù API chạy nhiều tiến trình (Priority: P1)

Waiter gửi bếp; request rơi vào tiến trình 2, màn bếp nối WebSocket vào tiến trình 4.

**Acceptance Scenarios**:

1. **Given** có `REDIS_URL`, **When** một tiến trình phát sự kiện `kitchen`/`tables`, **Then** mọi WebSocket cùng outlet và kênh ở mọi tiến trình nhận đúng một lần.
2. **Given** outlet khác hoặc kênh khác, **Then** không nhận.
3. **Given** sự kiện từ Redis sai định dạng hoặc kênh lạ, **Then** bỏ qua, ghi log.

### User Story 2 - Redis trục trặc không làm hỏng nghiệp vụ (Priority: P1)

**Acceptance Scenarios**:

1. **Given** Redis không trả lời, **When** gửi bếp, **Then** đơn vẫn lưu bình thường; sự kiện đẩy cho client cùng tiến trình; log cảnh báo.
2. **Given** Redis mất rồi có lại, **Then** tiến trình tự nối lại (chờ 1, 2, 5, 10 giây), không cần khởi động lại API.
3. **Given** không đặt `REDIS_URL`, **Then** hành vi như trước R11.

### User Story 3 - API dùng được nhiều lõi CPU (Priority: P1)

**Acceptance Scenarios**:

1. **Given** staging chạy 4 tiến trình, **When** chạy lại test tải 20 rồi 200 người dùng (docs/runbooks/load-test.md), **Then** "thêm món" p95 ≤ 1 giây, "gửi bếp" p95 ≤ 2 giây, không có 5xx, `verify` không ghi trùng.

## Requirements

- **FR-001**: `REDIS_URL` có giá trị thì `publish()` gửi envelope `{outlet_id, channel, message}` lên kênh Redis `pos:realtime`; mỗi tiến trình nghe kênh này và đẩy cho WebSocket của mình. Tiến trình gửi không đẩy thẳng (tránh nhận hai lần).
- **FR-002**: `publish()` không bao giờ raise; Redis lỗi thì đẩy trong tiến trình và ghi log `WARNING`.
- **FR-003**: Task nghe Redis khởi động cùng app (lifespan) và dừng khi tắt; mất kết nối thì thử lại có giãn cách.
- **FR-004**: Số tiến trình đặt qua `UVICORN_WORKERS` (image mặc định 1, compose staging mặc định 4).
- **FR-006**: Số luồng chạy endpoint sync mỗi tiến trình bằng `DB_POOL_SIZE + DB_MAX_OVERFLOW` (mặc định 10 + 10), để request dư xếp hàng thay vì giữ luồng chờ kết nối DB.
- **FR-005**: Redis chỉ làm kênh pub/sub: không lưu xuống đĩa, không mở cổng ra ngoài mạng Docker.

## Success Criteria

- **SC-001**: Toàn bộ test cũ đạt khi không có Redis; test mới đạt với Redis giả và Redis thật trên CI.
- **SC-002**: Test tải 200 người dùng đạt ngưỡng ở User Story 3.

## Giới hạn đã biết

- `GET /api/v1/ops/metrics` phần `api` đếm theo **từng tiến trình**: mỗi lần gọi rơi vào một tiến trình ngẫu nhiên, nên chỉ thấy khoảng 1/N số request. Phần `kitchen` và `payments` đọc từ DB nên vẫn đúng. Khi test tải, lấy số đo từ Locust.
- Pool kết nối DB tính theo tiến trình. Test tải 200 người dùng ngày 01/12 (sau R11) bị 1.612 lỗi 504: mỗi tiến trình chạy tối đa 40 luồng nhưng chỉ có 15 kết nối DB (5 + 10 tràn), request giữ luồng chờ kết nối 30 giây (`QueuePool limit ... connection timed out`). Sửa (FR-006): pool 10 + 10 tràn, số luồng mỗi tiến trình bằng số kết nối (20), chờ kết nối tối đa 10 giây. 4 tiến trình tối đa 80 kết nối, dưới giới hạn 100 mặc định của Postgres.
