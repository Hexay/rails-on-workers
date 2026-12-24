#!/usr/bin/env bash
# Save an app's whole database to a file, load it back, or rewind the app to an earlier time. See docs/backup.md
# usage: tools/backup.sh demo|<name under apps/> save [file] | load file | rewind time | undo bookmark   [--yes]
# It deploys a temporary Worker under a random name for as long as it runs, as the app itself has no such page.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
usage() { sed -n 's/^# usage: /usage: /p' "$0"; exit 2; }
[ $# -ge 2 ] || usage
APP="$1" COMMAND="$2" ARGUMENT="${3:-}"
YES=; [ "${!#}" != --yes ] || YES=1
[ "$ARGUMENT" != --yes ] || ARGUMENT=

CONFIG="$ROOT/apps/$APP/router.jsonc"
[ "$APP" != demo ] || CONFIG="$ROOT/router/wrangler.jsonc"
[ -f "$CONFIG" ] || { echo "no such app: $APP"; exit 2; }
umask 077
case "$COMMAND" in
  save) mkdir -p "$ROOT/backups"; ARGUMENT="$(realpath -m "${ARGUMENT:-$ROOT/backups/$APP-$(date -u +%Y-%m-%dT%H-%M-%SZ).sqlite3}")" ;;
  load) [ -f "$ARGUMENT" ] || { echo "no such file: $ARGUMENT"; exit 2; }; ARGUMENT="$(realpath "$ARGUMENT")" ;;
  rewind) [ -n "$ARGUMENT" ] || usage; ARGUMENT="$(date -u -d "$ARGUMENT" +%Y-%m-%dT%H:%M:%SZ)" ;;
  undo) [ -n "$ARGUMENT" ] || usage ;;
  *) usage ;;
esac
if [ "$COMMAND" != save ] && [ -z "$YES" ]; then
  read -rp "This replaces everything in $APP ($COMMAND $ARGUMENT). Type its name to go on: " ANSWER
  [ "$ANSWER" = "$APP" ] || { echo "nothing was changed"; exit 1; }
fi

cd "$ROOT"
export WRANGLER_HIDE_BANNER=true WRANGLER_SEND_METRICS=false
NAME="backup-$(openssl rand -hex 16)"
WORK="$(mktemp -d)"
cleanup() {
  rm -rf "$WORK"
  echo y | npx wrangler delete -c "$CONFIG" --name "$NAME" > /dev/null 2>&1 || echo "delete the Worker $NAME yourself"
}
trap cleanup EXIT
BACKUP_TOKEN="$(openssl rand -hex 32)"
export BACKUP_TOKEN
echo "BACKUP_TOKEN=$BACKUP_TOKEN" > "$WORK/secrets"
npx wrangler deploy src/backup_worker.mjs -c "$CONFIG" --name "$NAME" --secrets-file "$WORK/secrets" > "$WORK/log" 2>&1 ||
  { tail -n 20 "$WORK/log"; exit 1; }
URL="$(grep -oE "https://$NAME\.[a-z0-9.-]+workers\.dev" "$WORK/log" | head -n 1)"
node --no-warnings tools/backup/client.mjs "$URL" "$COMMAND" "$ARGUMENT"
