#!/bin/bash
# One-time server setup for the Gauss agent + PR previews. Run as root on the preview server:
#   ssh -t chessperiment 'sudo bash -s' < agent/deploy/setup.sh
# Safe to re-run. Does NOT touch the Chessperiment or gauss-api setup.
set -euo pipefail

REPO_URL="https://github.com/ItzMassel/WPP-Gauss.git"
APP_USER="gauss-agent"
APP_DIR="/opt/gauss-agent"
ENV_FILE="/etc/gauss-agent.env"

echo "==> user"
id "$APP_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$APP_USER"
chmod 750 "/home/$APP_USER"

echo "==> directories"
install -d -o "$APP_USER" -g "$APP_USER" -m 755 /opt/gauss-previews
install -d -o "$APP_USER" -g "$APP_USER" -m 700 /var/lib/gauss-agent
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$APP_DIR"

echo "==> claude code CLI"
command -v claude >/dev/null 2>&1 || npm install -g @anthropic-ai/claude-code
command -v pm2 >/dev/null 2>&1 || npm install -g pm2

echo "==> env file"
if [ ! -f "$ENV_FILE" ]; then
  install -m 640 -o root -g "$APP_USER" /dev/null "$ENV_FILE"
  echo "AGENT_ENABLED=false" >> "$ENV_FILE"
  echo "AGENT_ACCESS_CODES=$(openssl rand -base64 12)" >> "$ENV_FILE"
  echo "GITHUB_TOKEN=" >> "$ENV_FILE"
  echo "GITHUB_REPO=ItzMassel/WPP-Gauss" >> "$ENV_FILE"
  echo "created $ENV_FILE (add GITHUB_TOKEN, then set AGENT_ENABLED=true)"
fi

echo "==> code"
if [ ! -d "$APP_DIR/.git" ]; then
  echo "Clone needs the GitHub token from $ENV_FILE; fill it in, then re-run this script."
  TOKEN="$(grep '^GITHUB_TOKEN=' "$ENV_FILE" | cut -d= -f2-)"
  if [ -n "$TOKEN" ]; then
    sudo -u "$APP_USER" git -c "http.https://github.com/.extraheader=Authorization: Basic $(printf 'x-access-token:%s' "$TOKEN" | base64 -w0)" clone "$REPO_URL" "$APP_DIR"
  else
    exit 0
  fi
fi

echo "==> nginx helper + sudoers"
install -m 755 -o root -g root "$APP_DIR/agent/deploy/gauss-preview-nginx.sh" /usr/local/sbin/gauss-preview-nginx.sh
echo "$APP_USER ALL=(root) NOPASSWD: /usr/local/sbin/gauss-preview-nginx.sh" > /etc/sudoers.d/gauss-agent
chmod 440 /etc/sudoers.d/gauss-agent
visudo -cf /etc/sudoers.d/gauss-agent

install -m 644 "$APP_DIR/agent/deploy/nginx-agent.conf" /etc/nginx/sites-enabled/gauss-agent
nginx -t && systemctl reload nginx

echo "==> build + start"
sudo -u "$APP_USER" bash -c "cd $APP_DIR/agent && npm ci && npm run build"
sudo -u "$APP_USER" pm2 startOrRestart "$APP_DIR/agent/deploy/ecosystem.config.cjs" --update-env
sudo -u "$APP_USER" pm2 save
env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$APP_USER" --hp "/home/$APP_USER" >/dev/null || true

cat <<MSG

Done. Remaining manual steps:
  1. Log Claude in as the service user:   sudo -iu $APP_USER claude     (then /login)
  2. Put a fine-grained GitHub token into $ENV_FILE (GITHUB_TOKEN=...)
  3. Set AGENT_ENABLED=true in $ENV_FILE and:  sudo -u $APP_USER pm2 restart gauss-agent --update-env
Access code(s): $(grep '^AGENT_ACCESS_CODES=' "$ENV_FILE" | cut -d= -f2-)
MSG
