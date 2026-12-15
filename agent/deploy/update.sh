#!/bin/bash
# Deploy a new version of the agent service (run as the gauss-agent user on the server).
set -euo pipefail
cd /opt/gauss-agent
git -c "http.https://github.com/.extraheader=Authorization: Basic $(printf 'x-access-token:%s' "$(grep '^GITHUB_TOKEN=' /etc/gauss-agent.env | cut -d= -f2-)" | base64 -w0)" pull --ff-only
cd agent && npm ci && npm run build
pm2 restart gauss-agent --update-env
