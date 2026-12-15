#!/usr/bin/env bash
# Usage: test/print-flow/selftest.sh [path/to/run.sh] [path/to/check.py]
#
# Fast checks of the print-flow safety guards, with no Docker daemon, printer or network:
# - run.sh against a stub `docker`: every failed or empty Docker answer, and a web port that
#   belongs to something else, must stop it before seeding (seeding is the first `curl`).
# - check.py against a fixture API (selftest_check.py): a wrong print target must stop it before
#   any upload, and early or duplicate dispatch must fail.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
runner=$(cd "$(dirname "${1:-$here/run.sh}")" && pwd)/$(basename "${1:-$here/run.sh}")
checker=${2:-$here/check.py}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/bin"

cat >"$work/bin/docker" <<'EOF'
#!/usr/bin/env bash
# Stub Docker for run.sh. $STUB_CASE picks which answer is wrong.
args="$*"
case "$args" in
  *" ps -aq") exit 0 ;;
  *" ps -q server") echo 0123456789ab ;;
  *" up "*|*" logs "*|*" down "*) exit 0 ;;
  *" port web 80") if [ "$STUB_CASE" = port-elsewhere ]; then echo 127.0.0.1:9; else echo "127.0.0.1:$PRINT_FLOW_PORT"; fi ;;
  "volume ls"*) if [ "$STUB_CASE" = volume-query-fails ]; then exit 1; fi ;;
  "network ls"*) if [ "$STUB_CASE" = network-query-fails ]; then exit 1; fi ;;
  "inspect -f {{range .Config.Env}}"*) if [ "$STUB_CASE" = inspect-fails ]; then exit 1; fi; echo PRINTLE_FAKE_PRINTER=true ;;
  "inspect -f {{range \$k"*)
    case "$STUB_CASE" in networks-inspect-fails) exit 1 ;; no-networks) echo " " ;; *) echo "stub_backend " ;; esac ;;
  "network inspect"*) if [ "$STUB_CASE" = network-inspect-fails ]; then exit 1; fi; echo true ;;
  *) echo "stub docker: unexpected: $args" >&2; exit 1 ;;
esac
EOF
# Seeding starts with curl; record that it was reached and stop there.
cat >"$work/bin/curl" <<'EOF'
#!/usr/bin/env bash
echo reached >>"$STUB_LOG"; exit 7
EOF
chmod +x "$work/bin/docker" "$work/bin/curl"

failed=0
for case in volume-query-fails network-query-fails inspect-fails networks-inspect-fails no-networks network-inspect-fails port-elsewhere control; do
  log="$work/$case.seed"; : >"$log"
  set +e
  output=$(PATH="$work/bin:$PATH" STUB_CASE=$case STUB_LOG=$log PRINT_FLOW_PORT=18081 TMPDIR="$work" "$runner" 2>&1)
  status=$?
  set -e
  if [ "$case" = control ]; then
    # The stub harness itself works: with every answer right, run.sh does reach seeding.
    if [ -s "$log" ]; then echo "ok    run.sh $case: reaches seeding"; else echo "FAIL  run.sh $case: never reached seeding: $output"; failed=1; fi
  elif [ "$status" -ne 0 ] && [ ! -s "$log" ]; then
    echo "ok    run.sh $case: stopped before seeding ($(grep -v '^Starting\|^Print-flow artifacts' <<<"$output" | head -1))"
  else
    echo "FAIL  run.sh $case: exit $status, seeding reached: $([ -s "$log" ] && echo yes || echo no)"; failed=1
  fi
done

python3 -I "$here/selftest_check.py" "$checker" || failed=1
exit "$failed"
