#!/usr/bin/env bash
# Drive the wasm image build on buildbox. APP picks the app whose Gemfile goes into the image (default: railsapp).
# usage: [APP=apps/writebook] remote.sh start | wait [n] | tail [n] | fetch | sh '<cmd in container>'
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
APP="${APP:-railsapp}"
RDIR='rails-on-workers-build'
NAME='rails-on-workers-build'
SSH="ssh -o BatchMode=yes buildbox"

case "${1:-}" in
  start)
    $SSH "mkdir -p ~/$RDIR"
    scp -q "$HERE/build-in-container.sh" "buildbox:$RDIR/build.sh"
    rsync -a --delete --include='Gemfile*' --exclude='*' "$ROOT/$APP/" "buildbox:$RDIR/gemfile/"
    rsync -a --delete "$HERE/patches/" "buildbox:$RDIR/patches/"
    rsync -a --delete "$HERE/nokogiri/" "buildbox:$RDIR/nokogiri/"
    # a stopped container is started again, as it already has the packages and gems
    $SSH "cd ~/$RDIR && rm -f done && echo /work/out/$APP > outdir && \
      setsid nohup sh -c 'docker start -a $NAME || { [ -z \"\$(docker ps -aq --filter name=^$NAME\$)\" ] && docker run --name $NAME --cpus 5 --cpu-shares 512 --memory 10g -e JOBS=5 -v \$HOME/$RDIR:/work ruby:3.4-bookworm bash /work/build.sh; }; echo \"exit=\$?\" > done' > build.log 2>&1 < /dev/null &"
    echo started ;;
  wait)
    $SSH "cd ~/$RDIR && until [ -f done ]; do sleep 5; done; cat done; grep -v '^+' build.log | tail -n ${2:-40}" ;;
  tail)
    $SSH "tail -n ${2:-40} ~/$RDIR/build.log" ;;
  fetch)
    BUILD="$ROOT/build"
    [ "$APP" = railsapp ] || BUILD="$ROOT/build/$APP"
    mkdir -p "$BUILD/image"
    rsync -a --info=stats1 "buildbox:$RDIR/out/$APP/" "$BUILD/image/"
    node "$ROOT/tools/strip.mjs" "$BUILD/image/ruby-unpacked.wasm" "$BUILD/image/ruby-bare.wasm"
    rm -rf "$BUILD/fs"
    (cd "$ROOT" && node --no-warnings tools/extract-vfs.mjs "$BUILD/image/ruby.wasm" "$BUILD/fs") ;;
  sh)
    $SSH "docker run --rm --cpus 5 --memory 10g -v \$HOME/$RDIR:/work -w /work/app ruby:3.4-bookworm bash -lc $(printf '%q' "$2")" ;;
  *) echo "usage: $0 start|wait|tail|fetch|sh"; exit 2 ;;
esac
