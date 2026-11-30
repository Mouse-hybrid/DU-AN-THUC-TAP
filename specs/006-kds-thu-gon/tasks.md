# Tasks: KDS bản thu gọn

- **Input**: [spec.md](spec.md), [plan.md](plan.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/kds-thu-gon.md](contracts/kds-thu-gon.md)
- **Ước lượng**: khoảng 1 ngày.
- **Tiến độ (30/11)**: đã code xong; T007 chạy trên CI.

- [x] T001 Migration `0020_order_item_priority.py`; `OrderItem.priority`; `app/core/kitchen.py`.
- [x] T002 [US1] Thêm món nhận `priority` (nhân viên, QR giới hạn); refire → `RUSH`; `PATCH .../priority`.
- [x] T003 [US1] `GET /kitchen/queue` xếp theo ưu tiên, trả `priority`.
- [x] T004 [US2] `POST .../recall`; `ORDER_ITEM_RECALLED` vào `EXCEPTION_ACTIONS`.
- [x] T005 [US3] `GET /kitchen/expeditor`.
- [x] T006 Test `tests/test_kds_thu_gon.py`.
- [ ] T007 Toàn bộ test cũ đạt (SC-001).
- [x] T008 Sinh lại openapi, schema.d.ts, erd; api-catalog; backlog R7.
