#!/usr/bin/env bash
# Usage: test/bombadil/run.sh [time-limit] [extra bombadil args...]
#
# Starts a throwaway printLe stack with Docker Compose (Fake Printer on, its own
# project name, port and volumes), seeds test accounts, and runs the Bombadil
# spec against it. The stack and its volumes are removed afterwards.
#   BOMBADIL_PORT=18080      host port for the web container (127.0.0.1 only)
#   BOMBADIL_PROJECT=name    Compose project name (default: printle-bombadil)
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
cleanup() {
  status=$?
  if [ "${BOMBADIL_KEEP:-}" != 1 ] && [ "${BOMBADIL_REUSE:-}" != 1 ]; then
    "${compose[@]}" logs --no-color server >"$work/server.log" 2>&1 || true
    "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "$work/bin"
  if [ "$status" -ne 0 ]; then echo "Bombadil trace and server log kept in $work" >&2; else rm -rf "$work"; fi
  exit "$status"
}
trap cleanup EXIT

[ -d "$here/node_modules/@antithesishq/bombadil" ] || npm --prefix "$here" ci --no-audit --no-fund

# Bombadil looks for Chrome/Chromium on PATH; fall back to Playwright's newest Chromium.
if [ -n "${CHROME:-}" ] || ! command -v chromium >/dev/null && ! command -v google-chrome >/dev/null && ! command -v chromium-browser >/dev/null; then
  chrome=${CHROME:-$(ls -d "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"/chromium-*/chrome-linux*/chrome 2>/dev/null | sort -V | tail -1)}
  if [ ! -x "$chrome" ]; then
    echo "No Chrome found. Install one, set CHROME, or run: npx playwright install chromium" >&2
    exit 1
  fi
  mkdir -p "$work/bin" && ln -sf "$chrome" "$work/bin/chromium" && export PATH="$work/bin:$PATH"
fi

base="http://127.0.0.1:$port"
if [ "${BOMBADIL_REUSE:-}" != 1 ]; then
  # Start from empty volumes so every run sees the same first state.
  "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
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
