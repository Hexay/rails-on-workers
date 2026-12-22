#!/usr/bin/env bash
# Redeploy the current app Worker several times; print timings of the first requests after each deploy, then the
# CPU and wall time Cloudflare logged for them. Do not edit src/ while it runs: each deploy bundles it again.
# usage: tools/cold-start.sh URL [samples]
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
URL="$1"
TAIL="$ROOT/.wrangler/cold-tail.json"
mkdir -p "$ROOT/.wrangler"
cd "$ROOT"
export WRANGLER_HIDE_BANNER=true WRANGLER_SEND_METRICS=false
setsid timeout 600 npx wrangler tail --format json > "$TAIL" 2>&1 &
PID=$!
trap 'kill -TERM -- -$PID 2>/dev/null' EXIT

get() { curl -s -m 30 -o /dev/null -D - -w 'total=%{time_total} status=%{http_code}\n' "$URL" | tr -d '\r' | awk -F': ' '/^x-isolate-request/ {n=$2} /^total=/ {print $0, "isolate-request=" n}'; }

for i in $(seq "${2:-4}"); do
  OUT="$(timeout 100 npx wrangler deploy 2>&1)" || { echo "deploy failed"; echo "$OUT" | grep -v '^\s*$' | tail -n 8; exit 1; }
  echo "deploy $i: $(echo "$OUT" | grep -i 'startup time')"
  # an old isolate may answer first, so only isolate-request=1 is a cold sample
  for _ in 1 2 3 4; do echo "  $(get)"; done
done
sleep 5 # the last events arrive late
echo "logged for each request, in order:"
grep -o '"cpuTime": *[0-9]*\|"wallTime": *[0-9]*\|"outcome": *"[^"]*"' "$TAIL" | tr -d '" ' | paste -sd' ' | sed 's/ wallTime/\nwallTime/g'
