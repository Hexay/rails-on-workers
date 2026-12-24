#!/usr/bin/env bash
# Check saving and loading of an app in a local Worker. Rewinding needs Cloudflare, so it is not covered.
# usage: tools/backup/check.sh demo|<name under apps/>
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
NAME="${1:?usage: tools/backup/check.sh demo|name}"
export BACKUP_TOKEN=local ADMIN_PASSWORD="${ADMIN_PASSWORD:-local-only-password}" PORT="${PORT:-8788}"
SCRIPT="$NAME-on-workers-app" USE=(node "apps/$NAME/check.mjs" {}) APP="apps/$NAME"
[ "$NAME" != demo ] || { SCRIPT=rails-on-workers-app USE=(node tools/backup/demo_use.mjs {}) APP=; }
export APP ROUTER="$ROOT/tools/backup/.local-$NAME.jsonc"
trap 'rm -f "$ROUTER"' EXIT
printf '{ "name": "%s", "main": "local_worker.mjs", "compatibility_date": "2026-12-01", "vars": { "BACKUP_TOKEN": "local" },\n  "durable_objects": { "bindings": [{ "name": "RAILS", "class_name": "RailsApp", "script_name": "%s" }] } }\n' \
  "$NAME-backup-check" "$SCRIPT" > "$ROUTER"
"$ROOT/tools/smoke.sh" node --no-warnings tools/backup/check.mjs {} "${USE[@]}"
