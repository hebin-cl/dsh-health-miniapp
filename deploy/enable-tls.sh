#!/usr/bin/env bash
#
# DNS 指向本机后运行：签发 dsh 证书并把站点切到 HTTPS。
#
#   sudo ./enable-tls.sh dsh.example.com
#
# 幂等：证书已存在时复用；站点文件每次重写为同一份内容。
# 只改 /etc/nginx/sites-available/dsh.example.com 这一个文件，不碰官网。

set -euo pipefail

DOMAIN="${1:-dsh.example.com}"
SITE="/etc/nginx/sites-available/${DOMAIN}"
WEBROOT="/var/www/certbot"

if [[ $EUID -ne 0 ]]; then echo '请用 sudo 运行。' >&2; exit 2; fi

echo "==> 1/3 签发证书（$DOMAIN）"
mkdir -p "$WEBROOT"
certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" \
  --non-interactive --agree-tos --keep-until-expiring 2>&1 | tail -5

echo "==> 2/3 重写站点配置（80 跳转 + 443 反代）"
SNIPPET=""
if [ -f /etc/nginx/snippets/ziyan-ssl-options.conf ]; then
  SNIPPET='    include /etc/nginx/snippets/ziyan-ssl-options.conf;'
fi

cat > "$SITE" <<NGINX
# DSH 手机端入口（dsh-companion）
# 由 remote/deploy/enable-tls.sh 生成；只服务 ${DOMAIN}，不影响官网。
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    location /.well-known/acme-challenge/ {
        root ${WEBROOT};
    }

    location / {
        return 301 https://\$host\$request_uri;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name ${DOMAIN};

    ssl_certificate     /etc/letsencrypt/live/${DOMAIN}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${DOMAIN}/privkey.pem;
${SNIPPET}

    server_tokens off;
    client_max_body_size 16m;

    # 只放行小程序真正用到的两组接口，其余一律 404。
    location /__companion/ {
        proxy_pass http://127.0.0.1:15482;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 10s;
        proxy_send_timeout 600s;
        proxy_read_timeout 600s;
        proxy_buffering off;
        add_header Cache-Control "no-store" always;
    }

    location /api/dsh-health/ {
        proxy_pass http://127.0.0.1:15482;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_connect_timeout 10s;
        proxy_send_timeout 120s;
        proxy_read_timeout 120s;
        proxy_buffering off;
        add_header Cache-Control "no-store" always;
    }

    location / {
        return 404;
    }
}
NGINX

ln -sfn "$SITE" "/etc/nginx/sites-enabled/${DOMAIN}"

echo "==> 3/3 校验并重载"
nginx -t
systemctl reload nginx

echo
echo "完成。验证："
echo "  curl -I https://${DOMAIN}/__companion/ping      # 预期 401"
echo "  curl -H 'x-companion-token: <令牌>' https://${DOMAIN}/__companion/ping"
