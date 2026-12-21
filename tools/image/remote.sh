#!/usr/bin/env bash
# Drive the wasm image build on buildbox.
# usage: remote.sh start | wait | tail [n] | fetch | sh '<cmd in container>'
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
RDIR='rails-on-workers-build'
NAME='rails-on-workers-build'
SSH="ssh -o BatchMode=yes buildbox"

case "${1:-}" in
  start)
    $SSH "mkdir -p ~/$RDIR"
    scp -q "$HERE/build-in-container.sh" "buildbox:$RDIR/build.sh"
    scp -q "$ROOT/railsapp/Gemfile" "buildbox:$RDIR/Gemfile.app"
    rsync -a --delete "$HERE/patches/" "buildbox:$RDIR/patches/"
    $SSH "cd ~/$RDIR && rm -f done && docker rm -f $NAME >/dev/null 2>&1; \
      setsid nohup sh -c 'docker run --name $NAME --cpus 5 --memory 10g -e JOBS=5 -v \$HOME/$RDIR:/work ruby:3.4-bookworm bash /work/build.sh; echo \"exit=\$?\" > done' > build.log 2>&1 < /dev/null &"
    echo started ;;
  wait)
    $SSH "cd ~/$RDIR && until [ -f done ]; do sleep 15; done; cat done; grep -v '^+' build.log | tail -n ${2:-40}" ;;
  tail)
    $SSH "tail -n ${2:-40} ~/$RDIR/build.log" ;;
  fetch)
    mkdir -p "$ROOT/build/image"
    rsync -a --info=stats1 "buildbox:$RDIR/out/" "$ROOT/build/image/" ;;
  sh)
    $SSH "docker run --rm --cpus 5 --memory 10g -v \$HOME/$RDIR:/work -w /work/app ruby:3.4-bookworm bash -lc $(printf '%q' "$2")" ;;
  *) echo "usage: $0 start|wait|tail|fetch|sh"; exit 2 ;;
esac
