# Implementation Plan: Bộ dựng layout nhà hàng cho admin

- **Branch**: `feat/layout-nha-hang`
- **Date**: 2026-12-02
- **Spec**: [spec.md](spec.md)

## Thiết kế

- Migration `0021_table_layout`: `restaurant_table.pos_x`, `pos_y` (nullable), `is_active` (mặc định true). Nhánh R10 cũng dùng số 0021: nhánh vào main sau đổi thành 0022 và trỏ `down_revision` vào migration kia.
- `POST /api/v1/tables` (`TableCreate`), `PATCH /api/v1/tables/{id}` (`TableUpdate`, thay `TableAreaAssign`). Xóa mềm bằng `is_active: false`.
- `_lock_table` lọc `is_active`; dashboard `GET /tables` và đếm bàn của `GET /areas` bỏ bàn đã ẩn; dashboard trả thêm `pos_x`, `pos_y`.
- Realtime: event `TABLE_LAYOUT_CHANGED` trên kênh `tables`.
- Audit: `TABLE_CREATED`, `TABLE_UPDATED` (before/after), `TABLE_AREA_CHANGED` (giữ nguyên), `TABLE_DEACTIVATED`.
- Frontend: `pages/AdminLayoutPage.tsx` dùng Pointer Events (không thêm thư viện kéo thả, chạy cả chuột và cảm ứng); `TableFigure` chuyển sang `components/TableFigure.tsx`. Bàn là `<button>`, phím mũi tên dời bàn, Enter sửa, Delete xóa.
- Route `/admin/layout` cần `TABLE_LAYOUT_MANAGE`; mục menu "Sơ đồ nhà hàng".

## Constitution Check

| Nguyên tắc | Đáp ứng |
|---|---|
| II. An toàn khi gửi lại | `POST /tables` bắt buộc `Idempotency-Key`; PATCH giữ như cũ theo quyết định Q11 |
| III. Phân quyền | `TABLE_LAYOUT_MANAGE`, lọc theo `outlet_id`, outlet khác 404 |
| IV. Dấu vết | Mọi thay đổi bàn ghi audit |
