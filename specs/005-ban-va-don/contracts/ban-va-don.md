# Contract: Phiên bản đơn, sửa số khách, hủy phiên bàn

## 1. `expected_version` (query, không bắt buộc)

Áp cho:

| API |
|---|
| `POST /api/v1/orders/{id}/items` |
| `PATCH /api/v1/orders/{id}/items/{item_id}` |
| `DELETE /api/v1/orders/{id}/items/{item_id}` |
| `POST /api/v1/orders/{id}/send-to-kitchen` |
| `POST /api/v1/orders/{id}/items/{item_id}/void` |
| `POST /api/v1/orders/{id}/items/{item_id}/refire` |
| `POST /api/v1/orders/{id}/split` |

Ví dụ: `POST /api/v1/orders/{id}/items?expected_version=3`.

**409** khi lệch:

```json
{
  "detail": {
    "message": "Đơn đã được thay đổi ở máy khác (phiên bản 4), hãy tải lại rồi thử lại",
    "current_version": 4
  }
}
```

FE lấy `current_version` từ `GET /orders/{id}` (trường đã có).

## 2. Header `X-Device-Id` (không bắt buộc)

Chuỗi `A-Z a-z 0-9 . _ : -`, tối đa 64 ký tự. Lưu vào phiên bản đơn. Sai định dạng thì bỏ qua.

## 3. Sửa số khách — `PATCH /api/v1/tables/{table_id}/session`

Quyền `TABLE_OPEN`, Idempotency-Key.

```json
{ "guest_count": 4 }
```

**200**: `TableSessionOut`. **404** bàn khác outlet. **409** không có phiên đang mở, hoặc bàn phụ đã gộp. **422** ngoài 1–100.

## 4. Hủy phiên — `POST /api/v1/tables/{table_id}/session/cancel`

Quyền `TABLE_OPEN`, Idempotency-Key.

```json
{ "reason": "Khách về trước khi gọi món" }
```

**200**: `TableOut` (bàn `AVAILABLE`). **409** phiên đã có món chưa hủy, đã thu tiền, không có phiên mở, hoặc là bàn phụ. **422** thiếu lý do.
