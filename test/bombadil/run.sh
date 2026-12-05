#!/usr/bin/env bash
# Usage: test/bombadil/run.sh [time-limit] [extra bombadil args...]
#
# Starts a throwaway printLe stack with Docker Compose (Fake Printer on, its own
# project name, port and volumes), seeds test accounts, and runs the Bombadil
# spec against it. The stack and its volumes are removed afterwards.
#   BOMBADIL_PORT=18080      host port for the web container (127.0.0.1 only)
#   BOMBADIL_PROJECT=name    Compose project name (default: a new printle-bombadil-<random>); must not exist yet
#   BOMBADIL_KEEP=1          leave the stack running afterwards (to inspect it); prints how to reuse it
#   BOMBADIL_REUSE=1         use a stack a BOMBADIL_KEEP=1 run left (needs BOMBADIL_PROJECT); it must
#                            still be isolated: Fake Printer on, server on internal networks only
#   BOMBADIL_KEEP_GOING=1    keep testing after a violation
#   BOMBADIL_NO_SANDBOX=1    pass --no-sandbox to Chrome (containers, Ubuntu 24.04+ AppArmor)
#   BOMBADIL_WORK=dir        parent for the per-run directory (default: $TMPDIR or /tmp)
#   CHROME=path              Chrome/Chromium binary to use
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
limit=${1:-3m}
if [ $# -gt 0 ]; then shift; fi

port=${BOMBADIL_PORT:-18080}
if [[ ! "$port" =~ ^[0-9]+$ ]]; then echo "BOMBADIL_PORT must be a number" >&2; exit 1; fi
# A fresh run gets its own project name, so it can never collide with (or later delete) another stack.
if [ -n "${BOMBADIL_PROJECT:-}" ]; then project=$BOMBADIL_PROJECT
elif [ "${BOMBADIL_REUSE:-}" = 1 ]; then echo "BOMBADIL_REUSE=1 needs BOMBADIL_PROJECT (printed by a BOMBADIL_KEEP=1 run)" >&2; exit 1
else project=printle-bombadil-$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n'); fi
# Test-only credentials; printle.spec.ts uses the same ones.
export PRINTLE_PORT="127.0.0.1:$port"
export PRINTLE_DATABASE_PASSWORD=bombadil-db-password
export PRINTLE_BOOTSTRAP_ADMIN_EMAIL=admin@bombadil.test
export PRINTLE_BOOTSTRAP_ADMIN_PASSWORD=bombadil-admin-pass-1
export BOMBADIL_USER_EMAIL=user@bombadil.test
export BOMBADIL_USER_PASSWORD=bombadil-user-pass-1
compose=(docker compose -p "$project" -f "$root/compose.yaml" -f "$here/compose.yaml")

parent=${BOMBADIL_WORK:-${TMPDIR:-/tmp}}
mkdir -p "$parent"
work=$(mktemp -d "$(cd "$parent" && pwd)/bombadil.XXXXXX")
started=""
cleanup() {
  status=$?
  # Only remove a stack this invocation started.
  if [ -n "$started" ]; then
    "${compose[@]}" logs --no-color server >"$work/server.log" 2>&1 || true
    if [ "${BOMBADIL_KEEP:-}" = 1 ]; then
      echo "Stack left running. Reuse: BOMBADIL_REUSE=1 BOMBADIL_PROJECT=$project BOMBADIL_PORT=$port; remove: docker compose -p $project down -v" >&2
    else
      "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || echo "Could not remove Compose project $project" >&2
    fi
  fi
  rm -rf "$work/bin"
  if [ "$status" -ne 0 ]; then echo "Bombadil trace and server log kept in $work" >&2; else rm -rf "$work"; fi
  exit "$status"
}
trap cleanup EXIT

[ -d "$here/node_modules/@antithesishq/bombadil" ] || npm --prefix "$here" ci --no-audit --no-fund

# Bombadil looks for Chrome/Chromium on PATH. Use $CHROME if set, else fall back to Playwright's newest Chromium.
chrome=${CHROME:-}
if [ -z "$chrome" ] && ! command -v chromium >/dev/null && ! command -v google-chrome >/dev/null && ! command -v chromium-browser >/dev/null; then
  shopt -s nullglob
  candidates=("${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"/chromium-*/chrome-linux*/chrome)
  shopt -u nullglob
  if [ ${#candidates[@]} -gt 0 ]; then chrome=$(printf '%s\n' "${candidates[@]}" | sort -V | tail -1); fi
  if [ -z "$chrome" ]; then echo "No Chrome found. Install one, set CHROME, or run: npx playwright install chromium" >&2; exit 1; fi
fi
if [ -n "$chrome" ]; then
  # The symlink below lives in another directory, so it needs an absolute target.
  case "$chrome" in */*) ;; *) chrome=$(command -v "$chrome" || true);; esac
  if [ -z "$chrome" ] || [ ! -x "$chrome" ] || [ -d "$chrome" ]; then
    echo "No Chrome found. Install one, set CHROME, or run: npx playwright install chromium" >&2
    exit 1
  fi
  chrome="$(cd "$(dirname "$chrome")" && pwd)/$(basename "$chrome")"
  mkdir -p "$work/bin" && ln -sf "$chrome" "$work/bin/chromium" && export PATH="$work/bin:$PATH"
fi

base="http://127.0.0.1:$port"
if [ "${BOMBADIL_REUSE:-}" != 1 ]; then
  # Never take over (or later delete) anything of an existing project: containers, or volumes and
  # networks left behind by an earlier `down`. A lock stops two runs with the same name racing past this.
  if command -v flock >/dev/null; then
    exec 9>"${TMPDIR:-/tmp}/printle-bombadil-$project.lock"
    flock -n 9 || { echo "Another run is using Compose project $project" >&2; exit 1; }
  fi
  label="label=com.docker.compose.project=$project"
  existing=$("${compose[@]}" ps -aq) && vols=$(docker volume ls -q --filter "$label") && nets=$(docker network ls -q --filter "$label") \
    || { echo "Could not check whether Compose project $project exists" >&2; exit 1; }
  if [ -n "$existing$vols$nets" ]; then
    echo "Compose project $project already has containers, volumes or networks. Remove them or pick another BOMBADIL_PROJECT." >&2
    exit 1
  fi
  started=1
  echo "Starting printLe ($project on $base); the first build takes a few minutes…"
  "${compose[@]}" up -d --build --wait --wait-timeout 600 >"$work/compose.log" 2>&1 \
    || { cat "$work/compose.log" >&2; exit 1; }
  "$here/seed.sh" "$base"
else
  # Only reuse a stack started by this script: the Fake Printer is on, the server is on internal
  # networks only (no route to a real printer), and the port really belongs to this project.
  server=$("${compose[@]}" ps -q server) || server=""
  if [ -z "$server" ]; then echo "Compose project $project has no running server to reuse" >&2; exit 1; fi
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$server" | grep -qx 'PRINTLE_FAKE_PRINTER=true' \
    || { echo "Compose project $project does not run the Fake Printer; not reusing it" >&2; exit 1; }
  for net in $(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$server"); do
    [ "$(docker network inspect -f '{{.Internal}}' "$net")" = true ] \
      || { echo "Compose project $project's server can reach outside network $net; not reusing it" >&2; exit 1; }
  done
  [ "$("${compose[@]}" port web 80 2>/dev/null)" = "127.0.0.1:$port" ] \
    || { echo "Port $port is not Compose project $project's web port; not reusing it" >&2; exit 1; }
fi

flags=(--headless)
if [ "${BOMBADIL_NO_SANDBOX:-}" = 1 ]; then flags+=(--no-sandbox); fi
if [ "${BOMBADIL_KEEP_GOING:-}" != 1 ]; then flags+=(--exit-on-violation); fi

cd "$here"
npx bombadil browser test "${flags[@]}" --time-limit "$limit" \
  --output-path "$work/trace" "$@" \
  "$base/" printle.spec.ts
