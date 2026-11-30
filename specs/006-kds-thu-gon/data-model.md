# Data Model: KDS bản thu gọn

Migration `0020_order_item_priority.py`.

## order_item (đã có) — thêm 1 cột

| Cột | Kiểu | Mặc định |
|---|---|---|
| `priority` | `String(10)` + CHECK `NORMAL, VIP, ALLERGY, RUSH` | `NORMAL` |

## audit_log — action mới

| Action | Ngoại lệ? |
|---|---|
| `ORDER_ITEM_PRIORITY_CHANGED` | không |
| `ORDER_ITEM_RECALLED` | **có** |
