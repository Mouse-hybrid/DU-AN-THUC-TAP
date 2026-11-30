# Implementation Plan: KDS bản thu gọn

- **Branch**: `feat/kds-thu-gon`
- **Date**: 2026-11-30
- **Spec**: [spec.md](spec.md)

## Thiết kế

- **Ưu tiên**: cột `order_item.priority` (`String(10)` + CHECK, mặc định `NORMAL`, migration `0020`). Hằng `PRIORITY_RANK` trong `app/core/kitchen.py` dùng chung cho hàng đợi và màn điều phối. Hàng đợi xếp bằng `CASE` theo rank rồi `queued_at` trong SQL.
- **Thu hồi** (research R-1): `READY → PREPARING`, phiếu bếp mới nhất của món `DONE → IN_PROGRESS`, xóa `done_at`, giữ `started_at`. Không dùng trạng thái `RECALLED` có sẵn trong enum: món thu hồi vẫn đang nấu, các luồng sau (mark-ready, pickup) chạy như cũ.
- **Điều phối**: một truy vấn lấy món đang làm của outlet, gom theo phiên bàn trong Python.

## Constitution Check

| Nguyên tắc | Đáp ứng |
|---|---|
| I. BRD, PO chốt | Thứ tự `ALLERGY`/`VIP` ghi NEEDS CLARIFICATION; phần chưa chốt (nhận món) không làm |
| II. An toàn khi gửi lại | API ghi mới có Idempotency-Key; khóa đơn qua `_load_order_item_or_404` |
| III. Phân quyền | `ORDER_WRITE` đổi ưu tiên, `KITCHEN_ACTION` thu hồi, `VIEW_KDS`/`SERVE_FOOD` điều phối; lọc outlet |
| IV. Dấu vết | `ORDER_ITEM_PRIORITY_CHANGED`, `ORDER_ITEM_RECALLED` (ngoại lệ) |
| V. Test, CI | Test xếp hàng, refire→RUSH, đổi ưu tiên, thu hồi, điều phối, quyền, outlet |
| VI. Migration | Một cột có mặc định, CHECK, downgrade |
| VIII. Đơn giản | Không thêm bảng; gom theo bàn bằng Python |

## Project Structure

```text
backend/app/core/kitchen.py            # MỚI: PRIORITIES, PRIORITY_RANK, priority_order_by()
backend/app/db/models.py               # OrderItem.priority
backend/app/api/v1/orders.py           # add items nhận priority; refire -> RUSH; PATCH priority; POST recall
backend/app/api/v1/qr.py               # khách QR: chỉ NORMAL/ALLERGY
backend/app/api/v1/kitchen.py          # queue xếp theo ưu tiên; GET /expeditor
backend/app/schemas/orders.py, kitchen.py
backend/migrations/versions/0020_order_item_priority.py
backend/tests/test_kds_thu_gon.py
```

## Complexity Tracking

Không có.
