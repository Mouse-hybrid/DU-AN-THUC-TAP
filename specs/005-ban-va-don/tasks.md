# Tasks: Phiên bản đơn, sửa số khách, hủy phiên bàn

- **Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/ban-va-don.md](contracts/ban-va-don.md)
- **Ước lượng**: khoảng 1 ngày (backlog R8 1,5 ngày, bỏ phần bỏ gộp).
- **Tiến độ (30/11)**: đã code xong, trừ T008 (đang chạy toàn bộ test). T007 chỉ chạy trên Postgres của CI.

- [x] T001 Migration `0019_order_version_device.py`; `OrderVersion.device_id`.
- [x] T002 `device_id_var` + đọc `X-Device-Id` trong middleware (`app/core/observability.py`).
- [x] T003 [US1] `ensure_expected_version` và query `expected_version` ở 7 API (`app/api/v1/orders.py`).
- [x] T004 [US2] `PATCH /tables/{id}/session`.
- [x] T005 [US3] `POST /tables/{id}/session/cancel`; `TABLE_SESSION_CANCELLED` vào `EXCEPTION_ACTIONS`.
- [x] T006 Test `tests/test_order_version_session.py`: 409 + `current_version`, không gửi thì như cũ, replay cùng key, device_id, sửa số khách (409/422/audit), hủy phiên (có món 409, đã thu tiền 409, bàn phụ 409, bàn chính trả bàn phụ, QR hết hiệu lực).
- [x] T007 Test Postgres: hai request cùng `expected_version` đồng thời, một thành công.
- [ ] T008 Toàn bộ test cũ đạt (SC-001).
- [x] T009 Sinh lại openapi, schema.d.ts, erd; api-catalog; backlog R8.
