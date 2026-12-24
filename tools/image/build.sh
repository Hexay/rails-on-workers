#!/usr/bin/env bash
# Build the wasm Ruby image with an app's gems, in Docker. See docs/image.md
# usage: [APP=apps/writebook] [BUILD_HOST=ssh-name] [JOBS=4] tools/image/build.sh [start | wait | tail [n] | fetch]
# Without a command it does start, wait and fetch. APP defaults to railsapp, BUILD_HOST to this machine.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
APP="${APP:-railsapp}"
JOBS="${JOBS:-4}"
NAME='rails-on-workers-build'
if [ -n "${BUILD_HOST:-}" ]; then
  DIR="$NAME" # under the home directory there
  REMOTE="$BUILD_HOST:$DIR"
  on_host() { ssh -o BatchMode=yes "$BUILD_HOST" "$1"; }
else
  DIR="$ROOT/build/docker"
  REMOTE="$DIR"
  on_host() { bash -c "$1"; }
fi

start() {
  on_host "mkdir -p '$DIR'"
  rsync -a "$HERE/build-in-container.sh" "$REMOTE/build.sh"
  rsync -a --delete --include='Gemfile*' --exclude='*' "$ROOT/$APP/" "$REMOTE/gemfile/"
  rsync -a --delete "$HERE/patches/" "$REMOTE/patches/"
  rsync -a --delete "$HERE/nokogiri/" "$REMOTE/nokogiri/"
  rsync -a --delete "$HERE/commonmarker/" "$REMOTE/commonmarker/"
  local limits="--cpus $JOBS --cpu-shares 512 --memory 10g -e JOBS=$JOBS"
  local run="docker run --name $NAME $limits -v \"\$PWD\":/work ruby:3.4-bookworm bash /work/build.sh"
  # a stopped container is started again, as it already has the packages and gems
  on_host "cd '$DIR' && rm -f done && echo '/work/out/$APP' > outdir && printf '%s\n' \
    'if docker container inspect $NAME >/dev/null 2>&1; then docker start -a $NAME; else $run; fi; echo \"exit=\$?\" > done' > run.sh && \
    { setsid nohup bash run.sh > build.log 2>&1 < /dev/null & }"
  echo "started, see: $0 tail"
}

wait_done() {
  on_host "cd '$DIR' && until [ -f done ]; do sleep 5; done; grep -v '^+' build.log | tail -n 20; cat done; grep -qx exit=0 done"
}

fetch() {
  local out="$ROOT/build"
  [ "$APP" = railsapp ] || out="$ROOT/build/$APP"
  mkdir -p "$out/image"
  rsync -a "$REMOTE/out/$APP/" "$out/image/"
  node "$ROOT/tools/strip.mjs" "$out/image/ruby-unpacked.wasm" "$out/image/ruby-bare.wasm"
  rm -rf "${out:?}/fs"
  (cd "$ROOT" && node --no-warnings tools/extract-vfs.mjs "$out/image/ruby.wasm" "$out/fs")
}

case "${1:-all}" in
  all) start && wait_done && fetch ;;
  start) start ;;
  wait) wait_done ;;
  tail) on_host "tail -n ${2:-40} '$DIR/build.log'" ;;
  fetch) fetch ;;
  *) echo "usage: $0 [start | wait | tail [n] | fetch]"; exit 2 ;;
esac
