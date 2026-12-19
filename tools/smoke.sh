#!/usr/bin/env bash
# Boot the Worker in local workerd, hit it cold and warm, print headers + body, then stop it.
# usage: tools/smoke.sh ['ruby code'] [path]
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-8787}"
LOG="${LOG:-$ROOT/.wrangler/smoke.log}"
CODE="${1:-RUBY_DESCRIPTION}"
URLPATH="${2:-/}"
mkdir -p "$(dirname "$LOG")"

cd "$ROOT"
WRANGLER_SEND_METRICS=false setsid npx wrangler dev --local --port "$PORT" > "$LOG" 2>&1 < /dev/null &
PID=$!
trap 'kill -TERM -- -$PID 2>/dev/null' EXIT

req() {
  curl -s -D - --max-time "${REQ_TIMEOUT:-30}" --get --data-urlencode "e=$CODE" "http://127.0.0.1:$PORT$URLPATH" \
    | grep -iv '^date\|^content-length\|^transfer-encoding\|^content-type' | head -n "${LINES_MAX:-40}"
}

curl -s -o /dev/null --retry 60 --retry-connrefused --retry-delay 1 --max-time 120 "http://127.0.0.1:$PORT/__ping" \
  || { echo "server did not start"; tail -n 30 "$LOG"; exit 1; }
echo "== cold"; req
echo "== warm"; req
echo "== log tail"; grep -v '^\s*$' "$LOG" | tail -n "${LOG_TAIL:-12}"
