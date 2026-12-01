#!/usr/bin/env bash
#
# 在腾讯云服务器上装配：frps + 可选的 systemd + nginx 反向代理。
#
# 前置：
#   1. 域名已解析到本机，且已完成 ICP 备案。
#   2. 已把 frps 二进制放到 /usr/local/bin/frps（见 README 的获取步骤）。
#   3. Ubuntu/Debian，已装 nginx 与 certbot。
#
# 用法：
#   sudo ./install-vps.sh dsh.example.com 'FRP_TOKEN' '邮箱@example.com'
#
# 脚本只新增/覆盖本工具自己的文件，不删除任何东西。

set -euo pipefail

DOMAIN="${1:-}"
FRP_TOKEN="${2:-}"
EMAIL="${3:-}"

if [[ -z "$DOMAIN" || -z "$FRP_TOKEN" ]]; then
  echo "用法: $0 <域名> <frp token> [邮箱]" >&2
  exit 2
fi
if [[ $EUID -ne 0 ]]; then
  echo "请用 root 或 sudo 运行。" >&2
  exit 2
fi
if ! command -v frps >/dev/null 2>&1; then
  echo "找不到 frps。先下载 frp 并把 frps 放到 /usr/local/bin/。" >&2
  exit 2
fi
if ! command -v nginx >/dev/null 2>&1; then
  echo "找不到 nginx。先 apt install nginx。" >&2
  exit 2
fi

echo "==> 1/4 写 frps 配置 /etc/frp/frps.toml"
install -d -m 750 /etc/frp
cat > /etc/frp/frps.toml <<EOF
bindPort = 7000

auth.method = "token"
auth.token = "${FRP_TOKEN}"

allowPorts = [{ start = 15482, end = 15482 }]
transport.maxPoolCount = 5
EOF
chmod 640 /etc/frp/frps.toml

echo "==> 2/4 安装 systemd 单元 frps.service"
cat > /etc/systemd/system/frps.service <<'EOF'
[Unit]
Description=frp server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/frps -c /etc/frp/frps.toml
Restart=always
RestartSec=5
LimitNOFILE=1048576

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now frps
systemctl --no-pager --lines=0 status frps || true

echo "==> 3/4 写 nginx 站点"
cat > "/etc/nginx/sites-available/dsh.conf" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name ${DOMAIN};

    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    location / {
        return 301 https://\$host\$request_uri;
    }
}
EOF
ln -sfn /etc/nginx/sites-available/dsh.conf /etc/nginx/sites-enabled/dsh.conf
nginx -t
systemctl reload nginx

echo "==> 4/4 申请证书并补上 443 段"
if [[ -n "$EMAIL" ]]; then
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect || {
    echo "certbot 失败：确认域名已备案且解析到本机，80 端口可达。" >&2
    exit 1
  }
else
  echo "未提供邮箱，跳过 certbot。可手动执行："
  echo "  certbot --nginx -d ${DOMAIN} --redirect"
fi

# certbot --nginx 会就地改写站点文件，这里再补上我们的反代段。
if ! grep -q '127.0.0.1:15482' /etc/nginx/sites-available/dsh.conf; then
  echo "==> 追加反代到 15482"
  python3 - "$DOMAIN" <<'PY'
import sys, re, pathlib
domain = sys.argv[1]
path = pathlib.Path('/etc/nginx/sites-available/dsh.conf')
text = path.read_text()
block = """
    location / {
        proxy_pass http://127.0.0.1:15482;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 10s;
        proxy_send_timeout 600s;
        proxy_read_timeout 600s;
        proxy_buffering off;
        client_max_body_size 16m;
    }
"""
# 插到第一个含 listen 443 的 server 块末尾（最后一个 } 之前）
idx = text.find('listen 443')
if idx == -1:
    print('没找到 443 server 块，请手工按 deploy/nginx-dsh.conf 补上。')
    sys.exit(0)
end = text.rfind('}')
text = text[:end] + block + text[end:]
path.write_text(text)
print('ok')
PY
  nginx -t && systemctl reload nginx
fi

echo
echo "完成。检查："
echo "  systemctl status frps"
echo "  curl -I https://${DOMAIN}/__companion/ping   # 预期 401（说明链路通、鉴权在）"
