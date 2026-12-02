# Tasks: Bộ dựng layout nhà hàng cho admin

- **Input**: [spec.md](spec.md), [plan.md](plan.md)
- **Tiến độ (02/12)**: đã code T001-T008; chưa commit.

- [x] T001 [US1] Migration `0021_table_layout`, cột mới trong `RestaurantTable`.
- [x] T002 [US1] Schema `TableCreate`, `TableUpdate`; `pos_x`, `pos_y` trong `TableOut`, `TableDashboardItem`.
- [x] T003 [US1] `POST /tables`, `PATCH /tables/{id}`, `_lock_table` và dashboard lọc bàn đã ẩn, event `TABLE_LAYOUT_CHANGED`.
- [x] T004 [US2] Khóa bàn không AVAILABLE; chặn xóa bàn có bàn gộp.
- [x] T005 `areas.py` bỏ bàn đã ẩn khỏi số đếm.
- [x] T006 Test `tests/test_table_layout.py`.
- [x] T007 Sinh lại `docs/api/openapi.json`, `docs/erd.md`, `schema.d.ts`; cập nhật `api-catalog.md`.
- [x] T008 [US1] [US2] Frontend: `AdminLayoutPage`, route, menu, API client, CSS `nova-layout-*`.
- [ ] T009 Kiểm tay trên trình duyệt bằng chuột và cảm ứng; đổi số migration nếu R10 vào main trước.
