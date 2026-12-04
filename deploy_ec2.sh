#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Mixtape Studio — One-Command EC2 Deployment & Hardening Script (Ubuntu 24.04)
# Usage:
#   sudo bash deploy_ec2.sh
# Optional env vars:
#   APP_USER=mixtape APP_PASS=yourStrongPass DOMAIN=mix.example.com sudo -E bash deploy_ec2.sh
# ==============================================================================

if [ "$(id -u)" -ne 0 ]; then
  echo "Please run as root: sudo bash deploy_ec2.sh"
  exit 1
fi

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="/opt/mixtape-studio"
RUN_USER="${SUDO_USER:-ubuntu}"
if ! id "$RUN_USER" >/dev/null 2>&1; then
  RUN_USER="root"
fi

APP_USER="${APP_USER:-mixtape}"
ENABLE_BASIC_AUTH="${ENABLE_BASIC_AUTH:-false}"
GENERATED_PASS=0
if [ "$ENABLE_BASIC_AUTH" = "true" ] && [ -z "${APP_PASS:-}" ]; then
  APP_PASS="$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 20)"
  GENERATED_PASS=1
fi

echo "==> [1/7] Installing system packages, Nginx, SQLite, FFmpeg, Firewall & Fail2Ban..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y \
  python3 python3-venv python3-pip \
  ffmpeg sqlite3 \
  nginx apache2-utils \
  ufw fail2ban unattended-upgrades \
  curl unzip git rsync

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]; then
  echo "==> Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v deno >/dev/null 2>&1; then
  echo "==> Installing Deno..."
  curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh
fi

echo "==> [2/7] Syncing application files to $APP_DIR..."
mkdir -p "$APP_DIR"
rsync -a --delete \
  --exclude 'backend/.venv' \
  --exclude 'frontend/node_modules' \
  --exclude 'frontend/dist' \
  --exclude 'workspace' \
  --exclude '.git' \
  "$SRC_DIR/" "$APP_DIR/"
mkdir -p "$APP_DIR/workspace/raw" "$APP_DIR/workspace/clips" "$APP_DIR/workspace/exports"
chown -R "$RUN_USER:$RUN_USER" "$APP_DIR"

echo "==> [3/7] Setting up Python venv, yt-dlp, and SQLite database..."
sudo -u "$RUN_USER" python3 -m venv "$APP_DIR/backend/.venv"
sudo -u "$RUN_USER" "$APP_DIR/backend/.venv/bin/pip" install --upgrade pip
sudo -u "$RUN_USER" "$APP_DIR/backend/.venv/bin/pip" install -r "$APP_DIR/backend/requirements.txt"

# Initialize SQLite database schema immediately
sudo -u "$RUN_USER" bash -c "cd '$APP_DIR/backend' && '$APP_DIR/backend/.venv/bin/python' -c 'from app.services.db import init_db; init_db()'"

echo "==> [4/7] Building frontend production bundle..."
sudo -u "$RUN_USER" bash -c "cd '$APP_DIR/frontend' && npm ci && npm run build"

echo "==> [5/7] Configuring systemd service (127.0.0.1:8000)..."
cat > /etc/systemd/system/mixtape-backend.service <<EOF
[Unit]
Description=Mixtape Studio FastAPI Backend
After=network.target

[Service]
User=$RUN_USER
Group=$RUN_USER
WorkingDirectory=$APP_DIR/backend
Environment="PATH=$APP_DIR/backend/.venv/bin:/usr/local/bin:/usr/bin:/bin"
ExecStart=$APP_DIR/backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now mixtape-backend

echo "==> [6/7] Hardening server (UFW firewall, Fail2Ban, Nginx + Rate Limiting)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

systemctl enable --now fail2ban
dpkg-reconfigure -f noninteractive unattended-upgrades || true

BASIC_AUTH_BLOCK=""
if [ "$ENABLE_BASIC_AUTH" = "true" ]; then
  htpasswd -cb /etc/nginx/.htpasswd "$APP_USER" "$APP_PASS"
  chmod 640 /etc/nginx/.htpasswd
  chown root:www-data /etc/nginx/.htpasswd
  BASIC_AUTH_BLOCK=$'    auth_basic "Mixtape Studio";\n    auth_basic_user_file /etc/nginx/.htpasswd;'
fi

cat > /etc/nginx/conf.d/mixtape-ratelimit.conf <<'EOF'
limit_req_zone $binary_remote_addr zone=api_general:10m rate=10r/s;
limit_req_zone $binary_remote_addr zone=api_heavy:10m rate=2r/s;
EOF

SERVER_NAME="${DOMAIN:-_}"
cat > /etc/nginx/sites-available/mixtape-studio <<EOF
server {
    listen 80;
    server_name $SERVER_NAME;

    server_tokens off;
    client_max_body_size 200M;

    # Security Headers
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "geolocation=(), camera=()" always;

$BASIC_AUTH_BLOCK

    root $APP_DIR/frontend/dist;
    index index.html;

    location /api/ingest/ {
        limit_req zone=api_heavy burst=5 nodelay;
        proxy_pass http://127.0.0.1:8000/api/ingest/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    location /api/export {
        limit_req zone=api_heavy burst=3 nodelay;
        proxy_pass http://127.0.0.1:8000/api/export;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    location /api/ {
        limit_req zone=api_general burst=20 nodelay;
        proxy_pass http://127.0.0.1:8000/api/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }

    location / {
        try_files \$uri \$uri/ /index.html;
    }
}
EOF

rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/mixtape-studio /etc/nginx/sites-enabled/mixtape-studio
nginx -t
systemctl restart nginx

if [ -n "${DOMAIN:-}" ]; then
  echo "==> Configuring HTTPS via Let's Encrypt for $DOMAIN..."
  apt-get install -y certbot python3-certbot-nginx
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email || \
    echo "WARNING: Certbot failed (check DNS A-record for $DOMAIN). Site is still live on HTTP."
fi

echo "==> [7/7] Running initial health & database checks..."
sleep 2
HEALTH_JSON="$(curl -fsS http://127.0.0.1:8000/api/health)"
DB_TABLES="$(sqlite3 "$APP_DIR/workspace/studio.db" ".tables")"
PUBLIC_IP="$(curl -fsS --max-time 3 http://checkip.amazonaws.com 2>/dev/null || echo "<EC2_PUBLIC_IP>")"

echo ""
echo "=================================================================="
echo "  Mixtape Studio Deployed & Hardened!"
echo "=================================================================="
echo "  URL:          http://${DOMAIN:-$PUBLIC_IP}"
if [ "$ENABLE_BASIC_AUTH" = "true" ]; then
  echo "  Basic Auth:   Username: $APP_USER"
  if [ "$GENERATED_PASS" -eq 1 ]; then
    echo "                Password: $APP_PASS  (save this now!)"
  else
    echo "                Password: (as provided via APP_PASS)"
  fi
fi
echo "  Backend API:  $HEALTH_JSON"
echo "  SQLite DB:    $APP_DIR/workspace/studio.db (tables: $DB_TABLES)"
echo "  Firewall:     UFW active (22, 80, 443 only), Fail2Ban active"
echo "=================================================================="
