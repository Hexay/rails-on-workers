#!/usr/bin/env bash
# Tail the deployed app Worker, send requests until one shows up in the tail, print its outcome and CPU time.
# usage: tools/tail-one.sh URL
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/.wrangler/tail.json"
mkdir -p "$ROOT/.wrangler"
cd "$ROOT"
export WRANGLER_HIDE_BANNER=true WRANGLER_SEND_METRICS=false
setsid timeout 45 npx wrangler tail --format json > "$OUT" 2>&1 &
PID=$!
trap 'kill -TERM -- -$PID 2>/dev/null' EXIT

# the tail takes a few seconds to attach and drops requests made before that
for _ in $(seq 20); do
  curl -s -o /dev/null -D - -w 'http=%{http_code} total=%{time_total}s\n' --max-time 60 "$1" | grep -i '^x-\|http=' | tr -d '\r' | paste -sd' '
  sleep 1.5
  grep -q '"cpuTime"' "$OUT" && break
done
grep -o '"outcome": *"[^"]*"\|"cpuTime": *[0-9]*\|"wallTime": *[0-9]*\|"message": *"[^"]*"' "$OUT" | cut -c1-300 | head -n 20
