#!/usr/bin/env bash
# Usage: test/print-flow/run.sh
#
# Builds and starts a throwaway printLe stack (its own Compose project, port and volumes,
# Fake Printer on, server on the internal network only), seeds it with test/bombadil/seed.sh,
# and runs check.py: upload → hold → release → what the Fake Printer received → completion.
# No real printer, credentials or external network are involved. The stack is always removed.
#   PRINT_FLOW_PORT=18081        host port for the web container (127.0.0.1 only)
#   PRINT_FLOW_ARTIFACTS=dir     where to write summary.json, requests.json, fake-printer.json,
#                                delivered-selection.pdf and the Compose/server logs
#                                (default: a new directory under $TMPDIR, kept on failure)
#   PRINT_FLOW_KEEP=1            leave the stack running afterwards and print how to remove it
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)

port=${PRINT_FLOW_PORT:-18081}
if [[ ! "$port" =~ ^[0-9]+$ ]]; then echo "PRINT_FLOW_PORT must be a number" >&2; exit 1; fi
project=printle-print-flow-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')
# Test-only credentials, the same ones the Bombadil runner uses.
export PRINTLE_PORT="127.0.0.1:$port"
export PRINTLE_DATABASE_PASSWORD=print-flow-db-password
export PRINTLE_BOOTSTRAP_ADMIN_EMAIL=admin@bombadil.test
export PRINTLE_BOOTSTRAP_ADMIN_PASSWORD=bombadil-admin-pass-1
export BOMBADIL_USER_EMAIL=user@bombadil.test
export BOMBADIL_USER_PASSWORD=bombadil-user-pass-1
# The Bombadil override turns the Fake Printer on and keeps the server off the edge network.
compose=(docker compose -p "$project" -f "$root/compose.yaml" -f "$root/test/bombadil/compose.yaml")

if [ -n "${PRINT_FLOW_ARTIFACTS:-}" ]; then artifacts=$PRINT_FLOW_ARTIFACTS; mkdir -p "$artifacts"; keep_artifacts=1
else artifacts=$(mktemp -d "${TMPDIR:-/tmp}/print-flow.XXXXXX"); keep_artifacts=""; fi
artifacts=$(cd "$artifacts" && pwd)

started=""
cleanup() {
  status=$?
  if [ -n "$started" ]; then
    "${compose[@]}" logs --no-color --timestamps >"$artifacts/compose-services.log" 2>&1 || true
    if [ "${PRINT_FLOW_KEEP:-}" = 1 ]; then
      echo "Stack left running on http://127.0.0.1:$port; remove it with: docker compose -p $project down -v" >&2
    else
      "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 \
        || { echo "Could not remove Compose project $project" >&2; if [ "$status" -eq 0 ]; then status=1; fi; }
    fi
  fi
  if [ "$status" -ne 0 ] || [ -n "$keep_artifacts" ]; then echo "Print-flow artifacts: $artifacts" >&2; else rm -rf "$artifacts"; fi
  exit "$status"
}
trap cleanup EXIT

fail() { echo "$*" >&2; exit 1; }
# The project name is new, but check anyway so this can never take over (or later delete) another stack.
# Every Docker query must succeed: a failed query is not an empty answer.
label="label=com.docker.compose.project=$project"
existing=$("${compose[@]}" ps -aq) || fail "Could not check whether Compose project $project exists"
vols=$(docker volume ls -q --filter "$label") || fail "Could not check whether Compose project $project exists"
nets=$(docker network ls -q --filter "$label") || fail "Could not check whether Compose project $project exists"
[ -z "$existing$vols$nets" ] || fail "Compose project $project already exists"
started=1
echo "Starting printLe ($project on 127.0.0.1:$port)…"
"${compose[@]}" up -d --build --wait --wait-timeout 600 >"$artifacts/compose-up.log" 2>&1 \
  || { tail -50 "$artifacts/compose-up.log" >&2; exit 1; }

# Refuse to seed or print unless the stack really is isolated: Fake Printer on, server on internal
# networks only, and the port we talk to is this project's web container.
server=$("${compose[@]}" ps -q server) || fail "Could not find the server container"
[[ "$server" =~ ^[0-9a-f]{12,64}$ ]] || fail "Expected one server container, got: $server"
env=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$server") || fail "Could not inspect the server container"
grep -qx 'PRINTLE_FAKE_PRINTER=true' <<<"$env" || fail "The server does not run the Fake Printer"
networks=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$server") || fail "Could not inspect the server's networks"
[ -n "${networks// /}" ] || fail "The server container has no networks to check"
for net in $networks; do
  internal=$(docker network inspect -f '{{.Internal}}' "$net") || fail "Could not inspect network $net"
  [ "$internal" = true ] || fail "The server can reach the outside network $net"
done
published=$("${compose[@]}" port web 80) || fail "Could not read the web container's port"
[ "$published" = "127.0.0.1:$port" ] || fail "127.0.0.1:$port is not Compose project $project's web port (got: $published)"

"$root/test/bombadil/seed.sh" "http://127.0.0.1:$port"
# Lets check.py compare the server's stored job file with what the Fake Printer received.
PRINT_FLOW_JOB_DIR_CMD=$(printf '["docker","compose","-p","%s","-f","%s","-f","%s","exec","-T","server","tar","-cf","-","-C","/var/lib/printle/jobs","."]' \
  "$project" "$root/compose.yaml" "$root/test/bombadil/compose.yaml") \
  python3 "$here/check.py" "http://127.0.0.1:$port" "$artifacts"
