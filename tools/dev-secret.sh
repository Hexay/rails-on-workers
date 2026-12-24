#!/usr/bin/env bash
# Give a local app its own SECRET_KEY_BASE, unless it has one. usage: tools/dev-secret.sh directory-of-wrangler.jsonc
set -euo pipefail
[ -f "$1/.dev.vars" ] || (umask 077; echo "SECRET_KEY_BASE=$(openssl rand -hex 64)" > "$1/.dev.vars")
