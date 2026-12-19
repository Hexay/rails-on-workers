#!/usr/bin/env bash
# Tail the deployed Worker, fire one request, print outcome/cpu/exception fields. usage: tools/tail-one.sh URL
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/.wrangler/tail.json"
mkdir -p "$ROOT/.wrangler"
cd "$ROOT"
export WRANGLER_HIDE_BANNER=true WRANGLER_SEND_METRICS=false
timeout 45 npx wrangler tail --format json > "$OUT" 2>&1 &
sleep 12
curl -s -o /dev/null -D - -w 'http=%{http_code} total=%{time_total}s\n' --max-time 60 "$1" | grep -i '^x-\|http='
wait
grep -o '"outcome": *"[^"]*"\|"cpuTime": *[0-9]*\|"wallTime": *[0-9]*\|"name": *"[^"]*"\|"message": *"[^"]*"' "$OUT" | cut -c1-300 | head -n 20
