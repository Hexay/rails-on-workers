#!/usr/bin/env bash
# Deploy Redmine. A new one lets anyone in as admin/admin, so it is first reached at an address nobody can guess;
# the public address is made only once secure.mjs has succeeded there. Run by `tools/app.sh redmine deploy`.
# The administrator's password is kept in .wrangler/redmine-admin-password.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
mkdir -p .wrangler build
PASSWORD_FILE=.wrangler/redmine-admin-password
LOG=build/deploy-redmine.log
SETUP="redmine-setup-$(openssl rand -hex 12)"
[ -s "$PASSWORD_FILE" ] || openssl rand -hex 16 > "$PASSWORD_FILE"
ADMIN_PASSWORD="$(cat "$PASSWORD_FILE")"
export ADMIN_PASSWORD

deploy() { npx wrangler deploy "$@" > "$LOG" 2>&1 || { tail -n 20 "$LOG"; return 1; }; }
remove_setup() { echo y | npx wrangler delete -c apps/redmine/router.jsonc --name "$SETUP" > /dev/null 2>&1 || echo "delete the Worker $SETUP yourself"; }

# A new address works on some of Cloudflare's servers before others, so one good reply is not enough.
wait_for() {
  local good=0
  for _ in $(seq 180); do
    if curl -s -o /dev/null -D - --max-time 30 "$1/login" | grep -qi '^x-isolate-request'; then good=$((good + 1)); else good=0; fi
    [ "$good" -lt 20 ] || return 0
    sleep 1
  done
  echo "$2 does not answer reliably"
  return 1
}

deploy -c apps/redmine/wrangler.jsonc
grep "Startup Time" "$LOG" || true
npx wrangler secret list -c apps/redmine/wrangler.jsonc | grep -q SECRET_KEY_BASE ||
  openssl rand -hex 64 | npx wrangler secret put SECRET_KEY_BASE -c apps/redmine/wrangler.jsonc > /dev/null

trap remove_setup EXIT
deploy -c apps/redmine/router.jsonc --name "$SETUP"
URL="$(grep -oE "https://$SETUP\.[a-z0-9.-]+workers\.dev" "$LOG" | head -n 1)"
wait_for "$URL" "the setup address"
node apps/redmine/secure.mjs "$URL"

deploy -c apps/redmine/router.jsonc
grep -oE 'https://[a-z0-9.-]+workers\.dev' "$LOG" | head -n 1
