#!/usr/bin/env bash
# Usage: test/bombadil/seed.sh <base-url>
#
# Prepares a fresh printLe stack for a Bombadil run through the public API:
# finishes the setup wizard, turns on the Fake Printer, registers it, and adds
# a USER account. Reads the admin and user credentials from the environment
# (see run.sh). Talks only to the given printLe instance.
set -euo pipefail
base=${1:?base URL}
# Seeding changes accounts and settings: only ever do it to a local test instance.
# Exact host and numeric port, so nothing like http://127.0.0.1:1@elsewhere gets through.
if [[ ! "$base" =~ ^http://(127\.0\.0\.1|localhost):[0-9]+/?$ ]]; then
  echo "seed.sh only seeds a local instance (http://127.0.0.1:PORT)" >&2; exit 1
fi
base=${base%/}
jar=$(mktemp)
trap 'rm -f "$jar"' EXIT

token() { curl -fsS --max-time 30 -b "$jar" -c "$jar" "$base/api/auth/csrf" | sed -E 's/.*"token":"([^"]+)".*/\1/'; }
field() { # name pattern value: stop unless the value parsed from a response looks right
  if [[ ! "$3" =~ ^$2$ ]]; then echo "seed.sh: unexpected $1 in response: ${3:0:200}" >&2; exit 1; fi
}
uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
call() { # method path [json]
  local method=$1 path=$2 body=${3:-}
  local args=(-fsS --max-time 30 -b "$jar" -c "$jar" -X "$method" -H "X-XSRF-TOKEN: $(token)")
  if [ -n "$body" ]; then args+=(-H 'Content-Type: application/json' --data-binary "$body"); fi
  curl "${args[@]}" "$base$path"
}

curl -fsS --max-time 30 -b "$jar" -c "$jar" -H "X-XSRF-TOKEN: $(token)" \
  --data-urlencode "email=$PRINTLE_BOOTSTRAP_ADMIN_EMAIL" --data-urlencode "password=$PRINTLE_BOOTSTRAP_ADMIN_PASSWORD" \
  "$base/api/auth/login" >/dev/null

call PUT /api/admin/fake-printer '{"enabled":true}' >/dev/null
path=$(curl -fsS --max-time 30 -b "$jar" "$base/api/admin/fake-printer" | sed -E 's/.*"path":"([^"]+)".*/\1/')
field "Fake Printer path" "/api/fake-printer/ipp/[A-Za-z0-9_-]+" "$path"
# The page suggests ipp://127.0.0.1:<port>/..., which printer validation rejects as loopback.
# The Compose service name resolves to the server container's own network address instead.
printer=$(call POST /api/printers/ipp "{\"name\":\"Fake Printer\",\"uri\":\"ipp://server:8080$path\"}")
printer_id=$(sed -E 's/.*"id":"([^"]+)".*/\1/' <<<"$printer")
field "printer id" "$uuid" "$printer_id"

# Hold jobs until released, keep quotas on, sign-up off.
call PUT /api/admin/system/workflow "{\"holdJobs\":true,\"quotaEnabled\":true,\"signupMode\":\"NONE\",\"allowedEmails\":[],\"defaultPrinterId\":\"$printer_id\"}" >/dev/null
call POST /api/admin/system/setup/complete >/dev/null
call POST /api/admin/users "{\"email\":\"$BOMBADIL_USER_EMAIL\",\"displayName\":\"Bombadil User\",\"password\":\"$BOMBADIL_USER_PASSWORD\",\"role\":\"USER\"}" >/dev/null
# The admin prints without a page limit, so long runs keep producing jobs; the user keeps the default limit.
admin_id=$(curl -fsS --max-time 30 -b "$jar" "$base/api/auth/me" | sed -E 's/.*"id":"([^"]+)".*/\1/')
field "admin id" "$uuid" "$admin_id"
call PUT "/api/admin/users/$admin_id" "{\"email\":\"$PRINTLE_BOOTSTRAP_ADMIN_EMAIL\",\"displayName\":\"Administrator\",\"role\":\"ADMIN\",\"status\":\"ACTIVE\",\"monthlyPageQuota\":null,\"quotaExempt\":true}" >/dev/null
call POST /api/auth/logout >/dev/null
echo "Seeded $base: Fake Printer $printer_id, users $PRINTLE_BOOTSTRAP_ADMIN_EMAIL and $BOMBADIL_USER_EMAIL"
