# Runbook: tên miền và HTTPS

Cập nhật 30/11/2026. Tên miền `novapos.io.vn` (Pavietnam, hạn 30/11/2027).

| Địa chỉ | Dùng cho | Server | Trạng thái |
|---|---|---|---|
| `staging.novapos.io.vn` | Staging, QA, demo | `160.191.47.17` | HTTPS chạy từ 03/12/2026 |
| `novapos.io.vn`, `www.novapos.io.vn` | Production (go-live 18/12) | `160.191.47.17` (chung server) | Bản ghi A có từ 03/12; mở production theo `production.md` |
| `http://160.191.47.17` | Gate QA, script | `160.191.47.17` | Giữ nguyên, vẫn HTTP |

## Cách hoạt động

- nginx (container) nghe cổng 80 và 443. Cổng do Docker mở, **không cần sửa UFW** trên server (Docker tự thêm luật iptables cho cổng đã publish). Chỉ cần tường lửa của nhà cung cấp VPS (nếu có) cho qua 443.
- `infra/nginx/40-pos-https.sh` chạy mỗi lần nginx khởi động:
  - `TLS_DOMAIN` trống, hoặc chưa có chứng chỉ: chỉ HTTP như trước;
  - có chứng chỉ: bật `infra/nginx/https/staging-https.conf`. Vào tên miền bằng HTTP sẽ chuyển sang HTTPS.
- Truy cập bằng IP luôn là HTTP, không chuyển hướng, để gate QA không đổi.
- Chứng chỉ Let's Encrypt (miễn phí, 90 ngày) do workflow **TLS staging** xin qua certbot, kiểm quyền tên miền bằng webroot (`/.well-known/acme-challenge/`). Workflow chạy lại 03:30 thứ Hai hằng tuần; certbot chỉ gia hạn khi còn dưới 30 ngày.
- Chứng chỉ nằm ở `~/pos-letsencrypt`, thư mục kiểm quyền ở `~/pos-acme` trên server, ngoài checkout nên giữ qua các lần deploy.

## Bật HTTPS cho staging (lần đầu)

Điều kiện: WHOIS của VNNIC báo `novapos.io.vn` đã cấp phát, và `staging.novapos.io.vn` trỏ về `160.191.47.17`:

```bash
curl -s "https://dns.google/resolve?name=staging.novapos.io.vn&type=A"
```

Các bước:

1. **Người có quyền vào server** sửa `~/secrets/pos-staging/.env.staging`, thêm dòng:

   ```text
   TLS_DOMAIN=staging.novapos.io.vn
   ```

   Không dán nội dung file này vào chat hay ảnh chụp (có mật khẩu, khóa VNPay).
2. Actions → **TLS staging** → Run workflow, **tick `test_cert`**. Chứng chỉ thử không được trình duyệt tin, nhưng xác nhận được DNS, cổng 80 và webroot đều đúng mà không tốn hạn mức của Let's Encrypt.
   - Bấm Run là đồng ý [Let's Encrypt Subscriber Agreement](https://letsencrypt.org/repository/).
   - Ô `email` để trống được. Từ 06/2025 Let's Encrypt không còn gửi email nhắc hết hạn; email chỉ dùng cho thông báo về tài khoản và thay đổi điều khoản.
3. Chạy lại **TLS staging**, **bỏ tick `test_cert`**. Bước cuối của workflow gọi `https://staging.novapos.io.vn/ready` phải ra `"database":"connected"`.
4. Đổi `VNPAY_RETURN_URL` trong `.env.staging` thành `https://staging.novapos.io.vn/api/v1/payments/vnpay/return`, rồi deploy lại (Re-run job deploy của lần merge gần nhất). Từ đây khách VNPay quay về bằng HTTPS.
5. (Pha 4) Khai URL IPN `https://staging.novapos.io.vn/api/v1/payments/vnpay/ipn` trên trang quản lý VNPay sandbox, rồi đặt `VNPAY_IPN_ENABLED=true`.

## Kiểm tra

```bash
curl -sI http://staging.novapos.io.vn/health      # 301 -> https://
curl -s  https://staging.novapos.io.vn/version    # SHA đang chạy
curl -s  http://160.191.47.17/health              # IP vẫn HTTP, 200
```

## Lỗi thường gặp

| Hiện tượng | Nguyên nhân | Cách xử lý |
|---|---|---|
| certbot báo `NXDOMAIN` hoặc `DNS problem` | VNNIC chưa cấp phát, hoặc bản ghi A sai | Kiểm WHOIS và lệnh `dns.google` ở trên |
| certbot báo `Timeout during connect` | Cổng 80 bị chặn từ ngoài | Kiểm tường lửa của nhà cung cấp VPS |
| Workflow xong nhưng `https://` không vào được | Cổng 443 bị chặn ở tường lửa nhà cung cấp | Mở 443 trên trang quản lý VPS |
| `too many certificates already issued` | Vượt hạn mức Let's Encrypt (5 lần/tuần cho cùng tên miền) | Dùng `test_cert` khi thử; chờ 1 tuần |
| Trình duyệt báo chứng chỉ không tin cậy | Đang dùng chứng chỉ thử | Chạy lại workflow, bỏ tick `test_cert` |

## Tắt HTTPS (rollback)

Xóa dòng `TLS_DOMAIN` trong `.env.staging`, rồi deploy lại. nginx quay về chỉ HTTP; truy cập bằng IP không bị ảnh hưởng ở bất kỳ bước nào.
