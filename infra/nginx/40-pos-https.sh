#!/bin/sh
# Chạy mỗi lần container nginx khởi động (/docker-entrypoint.d/ của image nginx chính thức).
# Bật HTTPS cho TLS_DOMAIN chỉ khi đã có chứng chỉ Let's Encrypt; chưa có thì bỏ qua, nginx
# vẫn phục vụ HTTP như trước. Xin chứng chỉ: Actions -> TLS staging -> Run workflow.
set -eu

target=/etc/nginx/conf.d/zz-pos-https.conf
rm -f "$target"

if [ -z "${TLS_DOMAIN:-}" ]; then
    echo "pos-https: TLS_DOMAIN trống, chỉ chạy HTTP"
    exit 0
fi

case "$TLS_DOMAIN" in
    *[!A-Za-z0-9.-]*)
        echo "pos-https: TLS_DOMAIN không hợp lệ: $TLS_DOMAIN" >&2
        exit 1
        ;;
esac

cert_dir="/etc/letsencrypt/live/$TLS_DOMAIN"
if [ ! -s "$cert_dir/fullchain.pem" ] || [ ! -s "$cert_dir/privkey.pem" ]; then
    echo "pos-https: chưa có chứng chỉ cho $TLS_DOMAIN, chỉ chạy HTTP"
    exit 0
fi

sed "s/__TLS_DOMAIN__/$TLS_DOMAIN/g" /etc/nginx/pos-https/staging-https.conf > "$target"
echo "pos-https: đã bật HTTPS cho $TLS_DOMAIN"
