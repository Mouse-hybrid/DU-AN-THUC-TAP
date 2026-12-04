# Runbook: production (novapos.io.vn)

Cập nhật 03/12/2026. Production chạy **chung server** `160.191.47.17` với staging nhưng tách riêng
mọi thứ có dữ liệu.

| | Staging | Production |
|---|---|---|
| Compose | `infra/compose/compose.staging.yml` (project `compose`) | `infra/compose/compose.prod.yml` (project `pos-prod`) |
| Secrets | `~/secrets/pos-staging/.env.staging` | `~/secrets/pos-prod/.env.prod` |
| DB | `pos_staging`, volume riêng | `pos_prod`, volume riêng |
| Giao diện FE | `~/pos-staging-frontend` | `~/pos-prod-frontend` |
| Deploy | Tự động khi merge vào `main` | Bấm tay: Actions → **Deploy production** |
| Dữ liệu mẫu, tài khoản test | Có (seed mỗi lần deploy) | Không bao giờ |
| Backup hằng đêm | 02:00, giữ 20 bản | 02:30, giữ 30 bản ở `~/backups/pos-prod` |

## Đường đi của request

nginx của staging giữ cổng 80/443 cho cả server. Request tới `novapos.io.vn` được chuyển sang
nginx của production qua mạng Docker `pos_edge` (`infra/nginx/https/prod-edge.conf`).
`www.novapos.io.vn` chuyển về `novapos.io.vn`. Truy cập bằng IP vẫn vào staging như cũ.

Hạn chế đã biết (shortcut): mỗi lần deploy staging, nginx staging khởi động lại vài giây, nên
production cũng gián đoạn vài giây; màn bếp và phục vụ tự kết nối lại. Nếu điều này gây phiền
trong giờ mở cửa, tách nginx cửa ngõ ra compose riêng.

## Mở production lần đầu

1. Tạo secrets trên server (giá trị **khác** staging), quyền 600:
   ```bash
   mkdir -p ~/secrets/pos-prod && chmod 700 ~/secrets/pos-prod
   cp ~/pos-staging-git/actions-runner/_work/DU-AN-THUC-TAP/DU-AN-THUC-TAP/.env.prod.example ~/secrets/pos-prod/.env.prod
   chmod 600 ~/secrets/pos-prod/.env.prod
   nano ~/secrets/pos-prod/.env.prod   # đặt POSTGRES_PASSWORD, JWT_SECRET_KEY mới
   ```
2. Thêm `PROD_TLS_DOMAIN=novapos.io.vn` vào `~/secrets/pos-staging/.env.staging`.
3. Actions → **TLS staging** → Run workflow (lần đầu tick `test_cert`, xong chạy lại bỏ tick).
   Workflow xin chứng chỉ cho `novapos.io.vn` và `www.novapos.io.vn`. Từ đây, khi production
   chưa chạy, `https://novapos.io.vn` trả lỗi 502; trước khi có chứng chỉ thì trả 503.
4. (Nên làm) GitHub → Settings → Environments → tạo `production`, thêm người duyệt.
5. Actions → **Deploy production** → Run workflow, ô "Use workflow from" chọn `main` (hoặc một tag
   phát hành). Nhánh khác bị từ chối.
6. Kiểm tra: `curl -s https://novapos.io.vn/ready` ra `"environment":"production","database":"connected"`.

7. Khởi tạo dữ liệu tối thiểu (chạy 1 lần trên SSH; mật khẩu được hỏi khi chạy, không lưu lại):
   ```bash
   cd ~/pos-staging-git/actions-runner/_work/DU-AN-THUC-TAP/DU-AN-THUC-TAP
   cp ~/secrets/pos-prod/.env.prod .env.prod
   docker compose --env-file .env.prod -f infra/compose/compose.prod.yml run --rm \
     -e BOOTSTRAP_OUTLET_NAME="Tên nhà hàng" -e BOOTSTRAP_OUTLET_ADDRESS="Địa chỉ" \
     -e BOOTSTRAP_ADMIN_USERNAME=quanly -e BOOTSTRAP_STATIONS="Bếp nóng,Bếp lạnh,Quầy bar" \
     api python scripts/bootstrap_prod.py
   rm .env.prod
   ```
   Script tạo nhà hàng, 1 tài khoản quản lý và các trạm bếp; chạy lại không tạo trùng, không đổi
   mật khẩu. Sau đó quản lý đăng nhập `https://novapos.io.vn`, nhập menu, bàn, nhân viên trên màn quản trị.

## Quay lại bản trước

- Deploy lỗi thì script tự quay lại image và FE trước (giống staging).
- Muốn chủ động quay lại: gắn tag cho bản ổn định trước mỗi lần deploy
  (`git tag v1.0.0 <sha> && git push origin v1.0.0`), rồi Run **Deploy production** từ tag cũ.
- Khôi phục DB: bản trước deploy ở `~/backups/pos-prod/pre-deploy`, bản hằng đêm ở
  `~/backups/pos-prod`. Cách khôi phục như `db-tools.md` mục 5, thay `compose.staging.yml` bằng
  `compose.prod.yml`, `.env.staging` bằng `.env.prod`, DB `pos_staging` bằng `pos_prod`.

## Lưu ý

- Workflow `Reset staging data`, test tải, seed QA chỉ chạy trên compose staging, không đụng production.
- Test tải trên staging dùng chung CPU và RAM với production: không chạy trong giờ nhà hàng mở cửa.
