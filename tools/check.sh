#!/usr/bin/env bash
# Run every check against the current snapshot in parallel; prints full output only for failures.
# usage: tools/check.sh
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
cd "$ROOT"

crud() {
  timeout 100 tools/smoke.sh tools/crud-check.sh {} | tee "$OUT/crud.raw"
  [ "$(grep -c '(want 302)\|(want 422)\|(want 200)\|(want 303)\|(want 404)' "$OUT/crud.raw")" -eq 7 ] || return 1
  ! sed -n 's/.*-> \([0-9]*\) (want \([0-9]*\)).*/\1 \2/p' "$OUT/crud.raw" | awk '$1 != $2' | grep -q .
}

declare -A PIDS
npm run -s verify:isolation > "$OUT/isolation" 2>&1 & PIDS[isolation]=$!
npm run -s verify:lazy > "$OUT/lazy" 2>&1 & PIDS[lazy]=$!
npm run -s verify -- /up /posts / > "$OUT/verify" 2>&1 & PIDS[verify]=$!
crud > "$OUT/crud" 2>&1 & PIDS[crud]=$!

FAILED=0
for name in "${!PIDS[@]}"; do
  if wait "${PIDS[$name]}"; then echo "pass $name"; else echo "FAIL $name"; cat "$OUT/$name"; FAILED=1; fi
done
exit $FAILED
