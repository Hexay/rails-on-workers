#!/usr/bin/env bash
# Boot the Worker in local workerd, run a command against it, then stop it.
# usage: [APP=apps/writebook] tools/smoke.sh [command ...]
# {} in the command is replaced by the base URL; the default is GET /up twice. Without APP it is the demo.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-8787}"
CONFIGS=(-c router/wrangler.jsonc -c wrangler.jsonc)
[ -z "${APP:-}" ] || CONFIGS=(-c "$APP/router.jsonc" -c "$APP/wrangler.jsonc")
[ -z "${ROUTER:-}" ] || CONFIGS[1]="$ROUTER" # another Worker in front of the app
LOG="$ROOT/.wrangler/smoke-$PORT.log"
BASE="http://127.0.0.1:$PORT"
mkdir -p "$(dirname "$LOG")"
# an empty database each time: rate limits are stored there and would carry over from the last run
STATE="$(mktemp -d)"

cd "$ROOT"
tools/dev-secret.sh "${APP:-.}"
WRANGLER_SEND_METRICS=false WRANGLER_HIDE_BANNER=true setsid npx wrangler dev "${CONFIGS[@]}" --local --port "$PORT" --persist-to "$STATE" > "$LOG" 2>&1 < /dev/null &
PID=$!
trap 'kill -TERM -- -$PID 2>/dev/null; wait $PID 2>/dev/null; rm -rf "$STATE"' EXIT

curl -s -o /dev/null --retry 60 --retry-connrefused --retry-delay 1 --max-time 120 "$BASE/up" \
  || { echo "server did not start"; tail -n 30 "$LOG"; exit 1; }
if [ $# -eq 0 ]; then
  for i in 1 2; do curl -s -o /dev/null -D - -w 'total=%{time_total}s\n' "$BASE/up" | grep -i '^HTTP\|^x-\(isolate\|wasm\)\|total='; done
else
  "${@//\{\}/$BASE}"
fi
STATUS=$?
echo "== log tail"; grep -v '^\s*$\|explorer/api\|Useful routes\|curl -X\|OpenAPI' "$LOG" | tail -n "${LOG_TAIL:-8}" | cut -c1-300
exit $STATUS
