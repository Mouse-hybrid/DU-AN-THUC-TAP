#!/bin/sh
# Chạy mỗi lần container nginx khởi động (/docker-entrypoint.d/ của image nginx chính thức).
# Bật HTTPS cho TLS_DOMAIN chỉ khi đã có chứng chỉ Let's Encrypt; chưa có thì bỏ qua, nginx
# vẫn phục vụ HTTP như trước. Xin chứng chỉ: Actions -> TLS staging -> Run workflow.
set -eu

target=/etc/nginx/conf.d/zz-pos-https.conf
prod_target=/etc/nginx/conf.d/zz-pos-prod.conf
rm -f "$target" "$prod_target"

check_domain() {
    case "$1" in
        *[!A-Za-z0-9.-]*)
            echo "pos-https: tên miền không hợp lệ: $1" >&2
            exit 1
            ;;
    esac
}

has_cert() {
    [ -s "/etc/letsencrypt/live/$1/fullchain.pem" ] && [ -s "/etc/letsencrypt/live/$1/privkey.pem" ]
}

if [ -z "${TLS_DOMAIN:-}" ]; then
    echo "pos-https: TLS_DOMAIN trống, chỉ chạy HTTP"
else
    check_domain "$TLS_DOMAIN"
    if has_cert "$TLS_DOMAIN"; then
        sed "s/__TLS_DOMAIN__/$TLS_DOMAIN/g" /etc/nginx/pos-https/staging-https.conf > "$target"
        echo "pos-https: đã bật HTTPS cho $TLS_DOMAIN"
    else
        echo "pos-https: chưa có chứng chỉ cho $TLS_DOMAIN, chỉ chạy HTTP"
    fi
fi

# Tên miền production (compose.prod.yml): có chứng chỉ thì chuyển sang nginx production; chưa có
# thì chỉ phục vụ đường dẫn kiểm quyền của Let's Encrypt và trả 503, để không ai vào nhầm staging.
if [ -n "${PROD_TLS_DOMAIN:-}" ]; then
    check_domain "$PROD_TLS_DOMAIN"
    if has_cert "$PROD_TLS_DOMAIN"; then
        sed "s/__PROD_DOMAIN__/$PROD_TLS_DOMAIN/g" /etc/nginx/pos-https/prod-edge.conf > "$prod_target"
        echo "pos-https: đã bật production cho $PROD_TLS_DOMAIN"
    else
        cat > "$prod_target" <<EOF
server {
    listen 80;
    server_name $PROD_TLS_DOMAIN www.$PROD_TLS_DOMAIN;
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/acme;
        default_type text/plain;
    }
    location / {
        return 503;
    }
}
EOF
        echo "pos-https: chưa có chứng chỉ cho $PROD_TLS_DOMAIN, trả 503"
    fi
fi
