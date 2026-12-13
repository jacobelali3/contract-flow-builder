#!/usr/bin/env bash
set -euo pipefail
umask 077
workspace=${1:-$(cd "$(dirname "$0")/.." && pwd)}
port=${MCP_VERIFICATION_PORT:-3017}
verification=$(mktemp -d /tmp/contract-visualiser-reverify.XXXXXX)

printf 'Testing commit %s using %s\n' "$(git -C "$workspace" rev-parse --short HEAD)" "$verification"
rsync -a --exclude=.git --exclude=.next --exclude=node_modules --exclude='.env*' \
  --exclude=.contract-visualiser --exclude=tsconfig.tsbuildinfo --exclude=test-results --exclude=playwright-report \
  "$workspace/" "$verification/"
ln -s "$workspace/node_modules" "$verification/node_modules"
cd "$verification"

export CONTRACT_VISUALISER_DB_PATH="$verification/acceptance.sqlite"
export CONTRACT_VISUALISER_MCP_ENABLED=true
export CONTRACT_VISUALISER_MCP_HOST="127.0.0.1:$port"
export CONTRACT_VISUALISER_MCP_SCOPE=draft
export CONTRACT_VISUALISER_MCP_TOKEN="$(openssl rand -hex 32)"
export CONTRACT_VISUALISER_MCP_PROJECT_ID="$(node --import tsx -e 'const {getProjectService}=require("./lib/server/service.ts"); const svc=getProjectService(); const project=svc.createProject({kind:"human",id:"local-engineer"},{name:"MCP acceptance project"}); process.stdout.write(project.projectId);')"
export ACCEPTANCE_MCP_PROJECT_ID="$CONTRACT_VISUALISER_MCP_PROJECT_ID"
export ACCEPTANCE_MCP_TOKEN="$CONTRACT_VISUALISER_MCP_TOKEN"
export PLAYWRIGHT_BASE_URL="http://$CONTRACT_VISUALISER_MCP_HOST"
export PLAYWRIGHT_EXTERNAL_SERVER=true
export PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="${PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH:-$HOME/.cache/ms-playwright/chromium-1161/chrome-linux/chrome}"

node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port "$port" > "$verification/next.log" 2>&1 &
server_pid=$!
cleanup() {
  kill -TERM "$server_pid" 2>/dev/null || true
  wait "$server_pid" 2>/dev/null || true
}
trap cleanup EXIT
for attempt in $(seq 1 30); do
  if [[ $(curl -s -o /dev/null -w '%{http_code}' --max-time 1 "$PLAYWRIGHT_BASE_URL/api/mcp") == 401 ]]; then
    break
  fi
  if ! kill -0 "$server_pid" 2>/dev/null || [[ $attempt == 30 ]]; then
    cat "$verification/next.log" >&2
    exit 1
  fi
  sleep 1
done
npm run test:e2e -- tests/mcp-live.spec.ts --workers=1
