#!/usr/bin/env bash
# Run an app's own test suite inside the wasm Ruby, on our database, storage and cable, in parallel parts.
# usage: tools/suite/run.sh <name under apps/> [test-file ...]   (run `tools/app.sh <name> snapshot` first)
# Left out: system tests, which need a browser, and tests of libvips. Tests that cannot pass here are listed with the
# reason in apps/<name>/unsupported_tests.json. Failures are listed in build/apps/<name>/suite/*.log.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
NAME="${1:?usage: tools/suite/run.sh name [test-file ...]}"
shift
PARTS="${PARTS:-4}"
WORK="$ROOT/build/apps/$NAME"
GEMS="$ROOT/build/suite_gems"
TREE="$WORK/suite_app"
LOGS="$WORK/suite"

fetch_gem() {
  [ -d "$GEMS/$1/lib" ] && return
  mkdir -p "$GEMS/$1"
  curl -sSfL --max-time 60 "https://rubygems.org/downloads/$1.gem" | tar -xO data.tar.gz | tar -xz -C "$GEMS/$1"
}
fetch_gem mocha-3.1.0
fetch_gem ruby2_keywords-0.0.5

rm -rf "${WORK:?}/suite_app" "${WORK:?}/suite"
mkdir -p "$LOGS"
cp -r "$WORK/app" "$TREE"
read -r _ COMMIT _ <"$ROOT/apps/$NAME/upstream"
git --git-dir="$WORK/upstream.git" archive "$COMMIT" test | tar -x -C "$TREE"

[ $# -gt 0 ] || mapfile -t FILES < <(cd "$TREE" && find test -name '*_test.rb' -not -path 'test/system/*' -not -name 'vips_*' | sort)
[ $# -eq 0 ] || FILES=("$@")
[ "${#FILES[@]}" -ge "$PARTS" ] || PARTS="${#FILES[@]}"
for part in $(seq 0 $((PARTS - 1))); do
  mine=()
  for i in "${!FILES[@]}"; do [ $((i % PARTS)) -ne "$part" ] || mine+=("${FILES[$i]}"); done
  node --no-warnings "$ROOT/tools/suite/run.mjs" "$WORK/image/ruby-bare.wasm" "$WORK/fs" "$TREE" "$GEMS" \
    "$ROOT/apps/$NAME/unsupported_tests.json" "${mine[@]}" \
    > "$LOGS/$part.log" 2>&1 &
done
wait

node -e '
  const total = { pass: 0, fail: 0, skip: 0, unsupported: 0, assertions: 0 };
  let broken = 0;
  for (const file of process.argv.slice(1)) {
    const last = require("fs").readFileSync(file, "utf8").trimEnd().split("\n").at(-1);
    try { const part = JSON.parse(last); for (const key in total) total[key] += part[key]; }
    catch { broken++; console.log(`${file} did not finish: ${last}`); }
  }
  console.log(JSON.stringify(total));
  process.exit(total.fail || broken ? 1 : 0);
' "$LOGS"/*.log
