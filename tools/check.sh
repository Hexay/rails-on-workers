#!/usr/bin/env bash
# Run every check against the current snapshot in parallel; prints full output only for failures.
# usage: tools/check.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cd "$ROOT"

workerd() {
  timeout 100 tools/smoke.sh bash -c 'tools/assets-check.sh {} && tools/crud-check.sh {}' > "$OUT/crud.raw"
  local status=$?
  cat "$OUT/crud.raw"
  [ $status -eq 0 ] || return 1
  [ "$(grep -c '(want 302)\|(want 422)\|(want 200)\|(want 303)\|(want 404)' "$OUT/crud.raw")" -eq 7 ] || return 1
  ! sed -n 's/.*-> \([0-9]*\) (want \([0-9]*\)).*/\1 \2/p' "$OUT/crud.raw" | awk '$1 != $2' | grep -q .
}

declare -A PIDS
npm run -s verify:isolation > "$OUT/isolation" 2>&1 & PIDS[isolation]=$!
npm run -s verify:lazy > "$OUT/lazy" 2>&1 & PIDS[lazy]=$!
npm run -s verify -- /up /posts / > "$OUT/verify" 2>&1 & PIDS[verify]=$!
node --no-warnings tools/snapshot/recovery.mjs build/image/snapshot.wasm > "$OUT/recovery" 2>&1 & PIDS[recovery]=$!
workerd > "$OUT/workerd" 2>&1 & PIDS[workerd]=$!

FAILED=0
for name in "${!PIDS[@]}"; do
  if wait "${PIDS[$name]}"; then echo "pass $name"; else echo "FAIL $name"; cat "$OUT/$name"; FAILED=1; fi
done
exit $FAILED
