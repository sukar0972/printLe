#!/usr/bin/env bash
# Run against a fresh Compose project with no bootstrap admin (see CI).
set -euo pipefail
auth="http://127.0.0.1:${1:-8080}/api/auth"
cookies=$(mktemp)
trap 'rm -f "$cookies"' EXIT

code=$(docker compose logs --no-color server | sed -n 's/.*First administrator setup code: //p' | tail -1)
test -n "$code"
curl -fsS "$auth/setup" | jq -e --arg code "$code" '.required and (has("setupCode") | not) and (tostring | contains($code) | not)' >/dev/null
csrf=$(curl -fsS -c "$cookies" "$auth/csrf" | jq -er '.token')
admin=$(jq -n --arg password "$(openssl rand -hex 24)" '{email:"admin@example.org",displayName:"Admin",password:$password}')

check_setup() {
  local actual
  actual=$(curl -sS -b "$cookies" -H "X-XSRF-TOKEN: $csrf" -H 'Content-Type: application/json' \
    --data-binary @- -o /dev/null -w '%{http_code}' "$auth/setup")
  if [[ "$actual" != "$1" ]]; then
    echo "Expected setup HTTP $1, got $actual" >&2
    exit 1
  fi
}

check_setup 400 <<<"$admin"
jq '.setupCode = "wrong"' <<<"$admin" | check_setup 400
valid=$(jq --arg code "$code" '.setupCode = $code' <<<"$admin")
check_setup 204 <<<"$valid"
check_setup 409 <<<"$valid"
curl -fsS "$auth/setup" | jq -e '.required == false' >/dev/null
