#!/usr/bin/env bash
# Usage: test/bombadil/run.sh [time-limit] [extra bombadil args...]
#
# Starts a throwaway printLe stack with Docker Compose (Fake Printer on, its own
# project name, port and volumes), seeds test accounts, and runs the Bombadil
# spec against it. The stack and its volumes are removed afterwards.
#   BOMBADIL_PORT=18080      host port for the web container (127.0.0.1 only)
#   BOMBADIL_PROJECT=name    Compose project name (default: printle-bombadil); must not exist yet
#   BOMBADIL_KEEP=1          leave the stack running afterwards (to inspect it)
#   BOMBADIL_REUSE=1         use an already running, already seeded stack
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
project=${BOMBADIL_PROJECT:-printle-bombadil}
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
  if [ -n "$started" ] && [ "${BOMBADIL_KEEP:-}" != 1 ]; then
    "${compose[@]}" logs --no-color server >"$work/server.log" 2>&1 || true
    "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || echo "Could not remove Compose project $project" >&2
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
  if [ ! -x "$chrome" ]; then
    echo "No Chrome found. Install one, set CHROME, or run: npx playwright install chromium" >&2
    exit 1
  fi
  mkdir -p "$work/bin" && ln -sf "$chrome" "$work/bin/chromium" && export PATH="$work/bin:$PATH"
fi

base="http://127.0.0.1:$port"
if [ "${BOMBADIL_REUSE:-}" != 1 ]; then
  # Never take over (or later delete) a project that is already running, e.g. a developer's own stack.
  if [ -n "$("${compose[@]}" ps -aq 2>/dev/null)" ]; then
    echo "Compose project $project already exists. Stop it, pick BOMBADIL_PROJECT, or set BOMBADIL_REUSE=1." >&2
    exit 1
  fi
  started=1
  echo "Starting printLe ($project on $base); the first build takes a few minutes…"
  "${compose[@]}" up -d --build --wait --wait-timeout 600 >"$work/compose.log" 2>&1 \
    || { cat "$work/compose.log" >&2; exit 1; }
  "$here/seed.sh" "$base"
fi

flags=(--headless)
if [ "${BOMBADIL_NO_SANDBOX:-}" = 1 ]; then flags+=(--no-sandbox); fi
if [ "${BOMBADIL_KEEP_GOING:-}" != 1 ]; then flags+=(--exit-on-violation); fi

cd "$here"
npx bombadil browser test "${flags[@]}" --time-limit "$limit" \
  --output-path "$work/trace" "$@" \
  "$base/" printle.spec.ts
