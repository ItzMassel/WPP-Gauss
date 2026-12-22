#!/bin/bash
# Installed as /usr/local/sbin/gauss-preview-nginx.sh (root:root, 0755) and whitelisted in sudoers
# for the gauss-agent user, like Chessperiment's deploy-pr-nginx-conf.sh.
#
#   gauss-preview-nginx.sh add <pr>      write + enable gauss-pr-<pr>.chessperiment.app, reload nginx
#   gauss-preview-nginx.sh remove <pr>   remove it again
#
# An exact server_name is required: the existing "*.chessperiment.app" block would beat a regex name.
set -euo pipefail

ACTION="${1:-}"
PR="${2:-}"
if ! [[ "$PR" =~ ^[0-9]{1,7}$ ]]; then echo "PR must be numeric" >&2; exit 1; fi

CONF="/etc/nginx/sites-enabled/gauss-pr-${PR}.chessperiment.app"

case "$ACTION" in
  add)
    cat > "$CONF" <<CONF_EOF
server {
    listen 443 ssl;
    server_name gauss-pr-${PR}.chessperiment.app;
    ssl_certificate /etc/letsencrypt/live/chessperiment.app/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/chessperiment.app/privkey.pem;

    root /opt/gauss-previews/pr-${PR}/dist;
    add_header X-Robots-Tag "noindex, nofollow" always;

    # Same-origin API, exactly like the Vercel rewrite in production (the real Gauss API).
    location /api/ {
        proxy_pass http://127.0.0.1:3010;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }

    # The agent can be used from inside a preview as well.
    location /agent-api/ {
        client_max_body_size 6m;
        proxy_pass http://127.0.0.1:3020/;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }

    location / {
        try_files \$uri /index.html;
    }
}
CONF_EOF
    ;;
  remove)
    rm -f "$CONF"
    ;;
  *)
    echo "usage: $0 add|remove <pr>" >&2
    exit 1
    ;;
esac

nginx -t
systemctl reload nginx
