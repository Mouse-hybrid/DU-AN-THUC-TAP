# Quickstart: thử VAT, phí phục vụ và hóa đơn điện tử

Mặc định VAT và phí phục vụ **tắt** trên staging. Bật chỉ khi QA đồng ý, vì mọi ca thanh toán mới sẽ đổi số tiền. Thử xong thì tắt lại (đặt về 0).

## 1. Bật cấu hình

Supervisor gọi `PATCH /api/v1/outlet/settings`:

```json
{ "vat_rate": "8", "prices_include_vat": false, "service_charge_rate": "5" }
```

Tắt lại: `{ "vat_rate": "0", "service_charge_rate": "0" }`.

## 2. Tính tiền (US1)

1. Mở bàn, gọi món tổng 300.000đ, gửi bếp, yêu cầu thanh toán.
2. Áp ưu đãi giảm 30.000đ.
3. **Kết quả đúng** ở `GET /orders/{id}`:

   | Dòng | Số |
   |---|---|
   | `subtotal` | 300.000 |
   | `discount_total` | 30.000 |
   | `service_charge` | 13.500 |
   | `tax_total` | 22.680 |
   | `total`, `amount_due` | 306.180 |

4. Thu 200.000đ tiền mặt, rồi Supervisor đổi VAT sang 10%. **Kết quả đúng:** đơn này vẫn còn phải thu 106.180đ (tỉ lệ đã chốt lúc yêu cầu thanh toán).
5. Thu nốt 106.180đ. Đơn PAID.

## 3. Tách bill (US2, P2-PAY-008)

1. Đơn 300.000đ (6 phần 50.000đ), chưa gửi bếp. Tách 4 phần sang bill mới.
2. Gửi bếp và yêu cầu thanh toán cả hai bill.
3. **Kết quả đúng** (VAT 8%, phí 5%):
   - bill 100.000đ: phí 5.000, VAT 8.400, phải trả 113.400;
   - bill 200.000đ: phí 10.000, VAT 16.800, phải trả 226.800.

## 4. Hóa đơn (US3)

- `GET /orders/{id}/invoice` của đơn ở bước 2: có món, các dòng tiền như bảng trên, hai lần thanh toán, `is_preview: false`.
- Đơn chưa thanh toán: `is_preview: true`.

## 5. Hóa đơn điện tử (US4)

1. Với đơn đã PAID, thu ngân gọi `PUT /orders/{id}/vat-request`:

   ```json
   {
     "buyer_tax_code": "0123456789",
     "buyer_name": "Công ty Test",
     "buyer_address": "1 Lê Lợi",
     "buyer_email": "test@example.com"
   }
   ```

   **Kết quả đúng:** `status: "PENDING"`.

2. Trong vòng 5 phút (hoặc bấm tay Actions → **Send e-invoices** → Run workflow), `GET /orders/{id}/e-invoice` ra `status: "ISSUED"`, `provider_invoice_no` dạng `STUB-XXXXXXXX`.
3. Mã số thuế `12345` → 422. Gửi lại thông tin khác sau khi `ISSUED` → 409.

### Thử đường lỗi

Cần đặt `EINVOICE_STUB_FAIL=true` trong `.env.staging` rồi khởi động lại `api` (BE làm, báo trước). Khi đó:

- phiếu mới chuyển `RETRYING`, `attempts` tăng sau mỗi lần job chạy tới hạn (5, 10, 20, 40 phút);
- lần thứ 5 lỗi thì `FAILED`, audit có `EINVOICE_FAILED`;
- thanh toán và đóng bàn vẫn chạy bình thường suốt thời gian này;
- tắt `EINVOICE_STUB_FAIL`, Supervisor gọi `POST /orders/{id}/e-invoice/retry` với `{"reason": "..."}` → `ISSUED`.

## Chạy job bằng tay trên staging

```bash
docker compose --env-file .env.staging -f infra/compose/compose.staging.yml \
  exec -T api python scripts/send_einvoices.py --dry-run
```
