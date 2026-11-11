#!/usr/bin/env bash
set -Eeuo pipefail

APP_DIR="/opt/home-for-rent/backend"
DEPLOY_KEY="/root/.ssh/home_for_rent_deploy"
SERVICE="home-for-rent"
APP_USER="homeforrent"

trap 'echo "Triển khai thất bại tại dòng $LINENO." >&2' ERR

if [[ "$EUID" -ne 0 ]]; then
  echo "Hãy chạy bằng root hoặc sudo."
  exit 1
fi

exec 9>/run/lock/home-for-rent-deploy.lock
flock -n 9 || {
  echo "Một lần triển khai khác đang chạy."
  exit 1
}

cd "$APP_DIR"

if [[ ! -f .env || ! -f "$DEPLOY_KEY" ]]; then
  echo "Thiếu file .env hoặc SSH deploy key."
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Code trên VPS có thay đổi chưa commit. Hãy kiểm tra trước."
  exit 1
fi

echo "=== Lấy code từ GitHub ==="
export GIT_SSH_COMMAND="ssh -i $DEPLOY_KEY -o IdentitiesOnly=yes -o BatchMode=yes"
git pull --ff-only origin main

echo "=== Cài thư viện ==="
umask 022
npm ci --omit=dev

echo "=== Kiểm tra cú pháp ==="
node --check server.js

if ! id "$APP_USER" >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home \
    --shell /usr/sbin/nologin "$APP_USER"
fi

chmod 600 .env
NODE_BIN="$(command -v node)"

echo "=== Tạo dịch vụ backend ==="
cat > "/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=Home For Rent Backend
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
User=$APP_USER
Group=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env
Environment=NODE_ENV=production
ExecStart=$NODE_BIN $APP_DIR/server.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=30
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$SERVICE"
systemctl restart "$SERVICE"

echo "=== Kiểm tra backend ==="
READY=0

for ((attempt = 1; attempt <= 30; attempt++)); do
  HTTP_CODE="$(curl --silent --output /dev/null \
    --write-out '%{http_code}' --max-time 2 \
    http://127.0.0.1:5000/api/users/me || true)"

  if [[ "$HTTP_CODE" == "401" ]] &&
     systemctl is-active --quiet "$SERVICE"; then
    READY=1
    break
  fi

  sleep 1
done

if [[ "$READY" -ne 1 ]]; then
  echo "Backend chưa khởi động thành công."
  echo "Xem log: journalctl -u $SERVICE -n 50 --no-pager"
  exit 1
fi

echo "Triển khai thành công!"
echo "Commit: $(git rev-parse --short HEAD)"
systemctl --no-pager --full status "$SERVICE"