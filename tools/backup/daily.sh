#!/usr/bin/env bash
# Save the named apps to backups/daily/ and keep the newest KEEP files of each. For a timer, see docs/backup.md
# usage: [KEEP=14] [RETRY_AFTER=600] tools/backup/daily.sh demo|<name under apps/> ...
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="$ROOT/backups/daily"
KEEP="${KEEP:-14}" RETRY_AFTER="${RETRY_AFTER:-600}"
[ $# -ge 1 ] || { sed -n 's/^# usage: /usage: /p' "$0"; exit 2; }
[[ "$KEEP" =~ ^[1-9][0-9]*$ ]] || { echo "KEEP must be a number above 0"; exit 2; }
umask 077
mkdir -p "$DIR"
exec 9> "$DIR/.lock"
flock -n 9 || { echo "another run is at work"; exit 1; }

save_and_prune() {
  local app="$1" stamp='[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]-[0-9][0-9]-[0-9][0-9]Z.sqlite3'
  rm -f "${DIR:?}/$app-"$stamp.part
  "$ROOT/tools/backup.sh" "$app" save "$DIR/$app-$(date -u +%Y-%m-%dT%H-%M-%SZ).sqlite3" < /dev/null 9>&- || return 1
  local files=("$DIR/$app-"$stamp)
  local extra=$((${#files[@]} - KEEP))
  [ "$extra" -le 0 ] || rm -f -- "${files[@]:0:$extra}"
}

# One after another: runs that renew an expired Cloudflare login at the same time can invalidate each other's.
save_all() {
  FAILED=()
  local app
  for app in "$@"; do save_and_prune "$app" || { echo "$app: not saved"; FAILED+=("$app"); }; done
}

save_all "$@"
[ ${#FAILED[@]} -eq 0 ] && exit 0
echo "trying again in $RETRY_AFTER seconds: ${FAILED[*]}"
sleep "$RETRY_AFTER"
save_all "${FAILED[@]}"
[ ${#FAILED[@]} -eq 0 ]
