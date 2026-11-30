# Contract: KDS bản thu gọn

## 1. Thêm món — `POST /api/v1/orders/{id}/items` (đổi)

Mỗi dòng nhận thêm `priority` (không bắt buộc, mặc định `NORMAL`):

```json
{ "items": [{ "menu_item_id": "…", "quantity": 1, "priority": "VIP" }] }
```

QR (`POST /public/qr/{token}/orders`): chỉ nhận `NORMAL` hoặc `ALLERGY`, giá trị khác 422.

## 2. Đổi ưu tiên — `PATCH /api/v1/orders/{id}/items/{item_id}/priority`

Quyền `ORDER_WRITE`, Idempotency-Key. Body `{ "priority": "RUSH" }`. **200** `OrderOut`. **409** món đã phục vụ, đã hủy, hoặc đơn đã đóng. **422** giá trị lạ.

## 3. Thu hồi — `POST /api/v1/orders/{id}/items/{item_id}/recall`

Quyền `KITCHEN_ACTION`, Idempotency-Key. Body `{ "reason": "Bấm xong nhầm" }`. **200** `OrderOut`. **409** món không ở `READY`.

## 4. Hàng đợi bếp — `GET /api/v1/kitchen/queue` (đổi)

Mỗi dòng thêm `priority`. Thứ tự: `RUSH`, `VIP`, `ALLERGY`, `NORMAL`, rồi món vào hàng trước đứng trước.

## 5. Điều phối — `GET /api/v1/kitchen/expeditor`

Quyền `VIEW_KDS` hoặc `SERVE_FOOD`.

```json
[
  {
    "table_session_id": "…",
    "table_code": "B5",
    "state": "PARTIAL_READY",
    "ready_count": 1,
    "total": 4,
    "top_priority": "VIP",
    "oldest_queued_at": "2026-11-30T05:10:00Z",
    "items": [
      { "order_id": "…", "order_item_id": "…", "menu_item_name": "Phở bò",
        "quantity": 2, "status": "READY", "priority": "VIP", "note": null }
    ]
  }
]
```

`state`: `ALL_READY` (mọi món `READY`), `PARTIAL_READY` (có món `READY`), `IN_PROGRESS`.
