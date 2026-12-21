#!/usr/bin/env bash
# Check that every local stylesheet, script and icon the Posts page links to is served with the right headers.
# usage: tools/assets-check.sh BASE_URL
set -u
BASE="$1"
FAILED=0
LINKS="$(curl -s "$BASE/posts" | grep -o '<\(link\|script\)[^>]*>' | grep -o '\(href\|src\)="/[^"]*"' | cut -d'"' -f2 | sort -u)"
[ -n "$LINKS" ] || { echo "FAIL: no asset links on /posts"; exit 1; }
for path in $LINKS; do
  HEAD="$(curl -s -o /dev/null -D - "$BASE$path" | tr -d '\r')"
  STATUS="$(echo "$HEAD" | head -n 1 | cut -d' ' -f2)"
  TYPE="$(echo "$HEAD" | grep -i '^content-type:' | cut -d' ' -f2-)"
  CACHE="$(echo "$HEAD" | grep -i '^cache-control:' | cut -d' ' -f2-)"
  OK=ok
  [ "$STATUS" = 200 ] || OK=FAIL
  echo "$HEAD" | grep -qi '^x-isolate-request' && OK="FAIL (served by Rails)"
  case "$path" in /assets/*) echo "$CACHE" | grep -q immutable || OK="FAIL (not cacheable)" ;; esac
  [ "$OK" = ok ] || FAILED=1
  echo "$OK $path -> $STATUS $TYPE; $CACHE"
done
exit $FAILED
