#!/usr/bin/env bash
# Exercise the Posts CRUD flow (session cookie + CSRF + DB writes) against a running instance.
# usage: tools/crud-check.sh BASE_URL
set -u
BASE="$1"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT
TITLE="hello-$(date +%s)-$RANDOM"

token() { curl -s -b "$JAR" -c "$JAR" "$BASE/posts" | grep -o 'name="authenticity_token" value="[^"]*"' | head -n 1 | cut -d'"' -f4; }
post() { curl -s -o /dev/null -w '%{http_code}' -b "$JAR" -c "$JAR" "$@"; }
count() { curl -s -b "$JAR" "$BASE/posts" | grep -o '[0-9]* posts\? stored' | cut -d' ' -f1; }

T="$(token)"
[ -n "$T" ] || { echo "FAIL: no CSRF token on /posts"; curl -s -i "$BASE/posts" | head -n 20; exit 1; }
BEFORE="$(count)"
echo "create            -> $(post --data-urlencode "authenticity_token=$T" --data-urlencode "post[title]=$TITLE" --data-urlencode "post[body]=from crud-check" "$BASE/posts") (want 302)"
echo "duplicate title   -> $(post --data-urlencode "authenticity_token=$T" --data-urlencode "post[title]=$TITLE" "$BASE/posts") (want 422)"
echo "blank title       -> $(post --data-urlencode "authenticity_token=$T" --data-urlencode "post[title]=" "$BASE/posts") (want 422)"
echo "no csrf token     -> $(post --data-urlencode "post[title]=x-$TITLE" "$BASE/posts") (want 422)"
AFTER="$(count)"
ID="$(curl -s -b "$JAR" "$BASE/posts" | grep -B0 -A0 -o "href=\"/posts/[0-9]*\">$TITLE" | grep -o '[0-9]*' | head -n 1)"
echo "count             -> $BEFORE before, $AFTER after create (want +1), new id=$ID"
echo "show              -> $(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/posts/$ID") (want 200)"
# per-form CSRF tokens: the delete button carries its own
DT="$(curl -s -b "$JAR" "$BASE/posts" | tr -d '\n' | grep -o "action=\"/posts/$ID\".*" | grep -o 'name="authenticity_token" value="[^"]*"' | head -n 1 | cut -d'"' -f4)"
echo "delete            -> $(post --data-urlencode "authenticity_token=$DT" --data-urlencode "_method=delete" "$BASE/posts/$ID") (want 303)"
echo "count             -> $(count) after delete (want $BEFORE)"
echo "show deleted      -> $(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/posts/$ID") (want 404)"
