#!/usr/bin/env bash
# Build an app kept in its own repository. apps/<name>/ has `upstream` (URL and commit), a Gemfile, and `config/`,
# whose files are laid over the app's. The Ruby image must exist: APP=apps/<name> tools/image/build.sh. See docs/apps.md
# usage: tools/app.sh <name> snapshot | dev | deploy
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="${1:?app name}"
APP="$ROOT/apps/$NAME"
BUILD="$ROOT/build/apps/$NAME"
read -r URL COMMIT EXTRA < "$APP/upstream"

snapshot() {
  local repo="$BUILD/upstream.git" tree="$BUILD/app"
  [ -d "$repo" ] || git init -q --bare "$repo"
  git -C "$repo" cat-file -e "$COMMIT^{commit}" 2>/dev/null || git -C "$repo" fetch -q --depth 1 "$URL" "$COMMIT"
  rm -rf "$tree" && mkdir -p "$tree"
  # the parts of a Rails app that exist at run time
  # shellcheck disable=SC2086 -- a list of directories
  git -C "$repo" archive "$COMMIT" app config db lib public vendor config.ru Rakefile $EXTRA | tar x -C "$tree"
  cp -r "$APP/config" "$tree/"
  cp "$APP/Gemfile" "$tree/"
  echo "$COMMIT" > "$tree/REVISION"
  (cd "$ROOT" && node --no-warnings tools/snapshot/build.mjs "$BUILD/image/ruby-bare.wasm" "$BUILD/fs" "$tree" src/boot.rb \
    "$BUILD/image/snapshot.wasm")
}

case "${2:-}" in
  snapshot) snapshot ;;
  dev) cd "$ROOT" && tools/dev-secret.sh "$APP" && npx wrangler dev -c "$APP/router.jsonc" -c "$APP/wrangler.jsonc" --local --port "${PORT:-8787}" ;;
  deploy) if [ -x "$APP/deploy.sh" ]; then exec "$APP/deploy.sh"; fi
    cd "$ROOT" && npx wrangler deploy -c "$APP/wrangler.jsonc" && npx wrangler deploy -c "$APP/router.jsonc" ;;
  *) echo "usage: $0 <name> snapshot|dev|deploy"; exit 2 ;;
esac
