#!/usr/bin/env bash
# Run every check against the current snapshot in parallel; prints full output only for failures.
# usage: tools/check.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cd "$ROOT"

workerd() { timeout 100 tools/smoke.sh bash -c 'node tools/browser-check.mjs {} & tools/assets-check.sh {} && node tools/app-check.mjs {} && wait $!'; }

declare -A PIDS
npm run -s verify:isolation > "$OUT/isolation" 2>&1 & PIDS[isolation]=$!
npm run -s verify:lazy > "$OUT/lazy" 2>&1 & PIDS[lazy]=$!
npm run -s verify -- /up /posts / > "$OUT/verify" 2>&1 & PIDS[verify]=$!
node --no-warnings tools/snapshot/recovery.mjs build/image/snapshot.wasm > "$OUT/recovery" 2>&1 & PIDS[recovery]=$!
node --no-warnings tools/snapshot/jobcheck.mjs build/image/snapshot.wasm > "$OUT/jobs" 2>&1 & PIDS[jobs]=$!
node --no-warnings tools/snapshot/cachecheck.mjs build/image/snapshot.wasm > "$OUT/cache" 2>&1 & PIDS[cache]=$!
node --no-warnings tools/snapshot/storagecheck.mjs build/image/snapshot.wasm > "$OUT/storage" 2>&1 & PIDS[storage]=$!
node --no-warnings tools/snapshot/expirycheck.mjs build/image/snapshot.wasm > "$OUT/expiry" 2>&1 & PIDS[expiry]=$!
node --no-warnings tools/snapshot/logcheck.mjs build/image/snapshot.wasm > "$OUT/log" 2>&1 & PIDS[log]=$!
node --no-warnings tools/backup/copycheck.mjs > "$OUT/copy" 2>&1 & PIDS[copy]=$!
workerd > "$OUT/workerd" 2>&1 & PIDS[workerd]=$!

FAILED=0
for name in "${!PIDS[@]}"; do
  if wait "${PIDS[$name]}"; then echo "pass $name"; else echo "FAIL $name"; cat "$OUT/$name"; FAILED=1; fi
done
exit $FAILED
