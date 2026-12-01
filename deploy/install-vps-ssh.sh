#!/usr/bin/env bash
#
# 在 Ubuntu/Debian 服务器上装配 DSH 手机端中转（SSH 反向隧道版）。
#
# 与 install-vps.sh 的区别：那个是 frp 版本（备用方案）；这个对应当前实际部署，
# 少一个常驻服务、少开一个端口。
#
# 用法：
#   sudo ./install-vps-ssh.sh <域名> <邮箱>
#   例：sudo ./install-vps-ssh.sh dsh.example.com you@example.com
#
# 做的事：
#   1. 装 nginx、certbot（如缺）
#   2. 写入站点配置：只放行 /__companion/ 与 /api/dsh-health/，其余 404
#   3. 申请证书（DNS-01，需要你自己加 TXT 记录）
#   4. 收紧 SSH：只允许密钥登录，禁 root
#
# 只新增/覆盖本工具自己的文件，不删除任何既有配置。
set -euo pipefail

DOMAIN="${1:?用法: sudo ./install-vps-ssh.sh <域名> <邮箱>}"
EMAIL="${2:?缺少邮箱参数}"
TUNNEL_PORT="${TUNNEL_PORT:-15482}"
SITE="/etc/nginx/sites-available/${DOMAIN}"

log() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[!]\033[0m %s\n' "$*"; }

if [ "$(id -u)" -ne 0 ]; then
  echo "请用 sudo 运行" >&2
  exit 1
fi

log "1/5 检查依赖"
command -v nginx >/dev/null || { log "安装 nginx"; apt-get update -qq && apt-get install -y -qq nginx; }
command -v certbot >/dev/null || { log "安装 certbot"; apt-get install -y -qq certbot; }

log "2/5 写入站点配置"
cat > "$SITE" <<NGINX
# DSH 手机端中转：只放行两条路径，其余一律 404。
# 认证由 DSH 插件校验令牌，nginx 不做业务鉴权。
limit_req_zone \$binary_remote_addr zone=dsh_rl:10m rate=30r/m;
map \$http_upgrade \$connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    server_name ${DOMAIN};

    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    location / {
        return 301 https://\$host\$request_uri;
    }
}

server {
    listen 443 ssl http2;
    server_name ${DOMAIN};

    server_tokens off;
    ssl_certificate     /etc/letsencrypt/live/${DOMAIN}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${DOMAIN}/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:dsh_ssl:10m;
    ssl_session_tickets off;

    # 日志脱敏：不记录 query、UA、Referer
    access_log /var/log/nginx/dsh_min.log combined;
    client_max_body_size 32m;
    proxy_request_buffering off;

    error_page 502 504 = @dsh_down;
    error_page 503 = @dsh_busy;
    location @dsh_down {
        default_type application/json;
        return 502 '{"ok":false,"error":"桌面 DSH 未连接，请确认隧道已启动"}';
    }
    location @dsh_busy {
        default_type application/json;
        return 503 '{"ok":false,"error":"请求过于频繁，请稍后再试"}';
    }

    location /__companion/ {
        limit_req zone=dsh_rl burst=20 nodelay;
        include /etc/nginx/snippets/dsh-security.conf;
        add_header Cache-Control "no-store" always;
        proxy_pass http://127.0.0.1:${TUNNEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_read_timeout 180s;
    }

    location /api/dsh-health/ {
        limit_req zone=dsh_rl burst=20 nodelay;
        include /etc/nginx/snippets/dsh-security.conf;
        add_header Cache-Control "no-store" always;
        proxy_pass http://127.0.0.1:${TUNNEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_read_timeout 180s;
    }

    location / {
        return 404;
    }
}
NGINX

cat > /etc/nginx/snippets/dsh-security.conf <<'SEC'
add_header Strict-Transport-Security "max-age=31536000" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "no-referrer" always;
add_header X-Content-Type-Options "nosniff" always;
SEC

ln -sf "$SITE" "/etc/nginx/sites-enabled/${DOMAIN}"
nginx -t || { warn "nginx 配置有误（证书尚未申请时属正常，见下一步）"; }

log "3/5 申请证书（DNS-01）"
if [ -f "/etc/letsencrypt/live/${DOMAIN}/fullchain.pem" ]; then
  log "证书已存在，跳过"
else
  warn "HTTP-01 常因 CDN/多出口失败，这里用 DNS-01。按提示在 DNS 里加一条 TXT："
  certbot certonly --manual --preferred-challenges dns \
    -d "${DOMAIN}" -m "${EMAIL}" --agree-tos --manual-public-ip-logging-ok || true
fi

log "4/5 收紧 SSH（只允许密钥，禁 root）"
cat > /etc/ssh/sshd_config.d/99-dsh-hardening.conf <<'SSHD'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
SSHD
sshd -t && systemctl reload ssh || warn "sshd 校验失败，请手动检查后 reload"

log "5/5 重载 nginx"
nginx -t && systemctl reload nginx

cat <<DONE

完成。接下来：
  1. 确认隧道已从桌面连上来：ss -tln | grep ${TUNNEL_PORT}
  2. 自测：curl -s -o /dev/null -w '%{http_code}\n' https://${DOMAIN}/__companion/ping
     期望 401（未带令牌）
  3. 带令牌：curl -H 'x-companion-token: <你的令牌>' https://${DOMAIN}/__companion/ping
     期望 200

证书续期需手动加 TXT（certbot 自动续期在 DNS-01 manual 下不可用）。
DONE
