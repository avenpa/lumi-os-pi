#!/bin/bash
# Run tests: test/run.sh [name...]   (any cwd; names: brain agent os ...; with none, everything that needs no device)
# Tests run one at a time (some share ports). Output goes to $LUMI_TEST_LOG/<name>.log (default /tmp/lumi-test); a pass/fail summary is printed at the end. Not piped, so leftover servers cannot hang the run.
# live and google tests use a real AI and are not included in this repository; they run only when named explicitly.
set -u
{ # the whole block is read first, so editing this file while it runs cannot break bash's line-by-line reading
cd "$(dirname "$0")/.."
# Tests use fixed ports (87xx-89xx), so two concurrent runs would break each other: wait on a shared lock file (other test scripts should also wrap themselves in flock /tmp/lumi-test.lock).
exec 9>/tmp/lumi-test.lock; flock -w 1800 9 || { echo "다른 시험이 30분 넘게 돌고 있어요(/tmp/lumi-test.lock)"; exit 1; }
OUT=${LUMI_TEST_LOG:-/tmp/lumi-test}; mkdir -p "$OUT"
declare -A T=(
  [brain]=test/brain.test.cjs [robot]=test/robot.test.cjs [home]=test/home.test.cjs [hw]=test/hw.test.cjs
  [agent]=test/agent.test.cjs [proactive]=test/proactive.test.cjs [license]=test/license.test.cjs
  [robot-ui]=test/robot-ui.test.cjs [fx]=test/fx.test.mjs [worker]=test/worker.test.mjs [heart]=test/heart.test.mjs [srv]=test/srv.test.mjs [i18n]=test/i18n.test.mjs [web-i18n]=test/web-i18n.test.cjs [sync]=test/sync.test.mjs [link]=test/link.test.mjs
  [os]=os/os.test.cjs [tune]=os/tune.test.cjs [legal]=os/legal.test.cjs [safety]=test/safety.test.mjs [terms]=test/terms.test.mjs [eyes]=face/eyes.test.cjs
  [live]=test/live.test.cjs [google]=test/google.test.cjs
)
ALL="brain robot home hw srv fx worker heart agent proactive license robot-ui i18n web-i18n sync link os tune legal safety terms eyes"
[ $# -gt 0 ] && LIST="$*" || LIST=$ALL
fail=0
for n in $LIST; do
  f=${T[$n]:-}; [ -n "$f" ] || { echo "?? $n (없는 이름: ${!T[*]})"; fail=1; continue; }
  if [ "$n" = eyes ] && [ ! -x face/out/lumi-face ]; then echo "-- eyes (face/build.sh 먼저: face/out/lumi-face 없음)"; continue; fi
  if [ "$n" = sync ] && [ ! -d "${LUMI_SITE:-/nonexistent}/worker" ]; then echo "-- sync (LUMI_SITE 에 lumi-site 저장소가 없음)"; continue; fi
  t0=$SECONDS; timeout 600 node "$f" > "$OUT/$n.log" 2>&1 < /dev/null; rc=$?
  if [ $rc = 0 ]; then echo "ok $n ($((SECONDS - t0))s)"; else echo "FAIL $n (exit $rc) -> $OUT/$n.log"; fail=1; fi
done
exit $fail
}
