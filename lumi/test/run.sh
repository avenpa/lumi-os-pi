#!/bin/bash
# 시험 한 번에: test/run.sh [이름…]   (cwd 아무 곳. 이름 = brain agent os … , 안 주면 기기 없이 도는 것 전부)
# 하나씩 차례로 돈다(같은 포트를 쓰는 시험이 있다). 출력은 /tmp/lumi-test/<이름>.log, 끝에 통과/실패만 모아 보인다(파이프로 받지 않아 남은 서버가 멈추게 하지 않는다)
# 진짜 AI(사용자 한도에 청구)를 쓰는 live·google 시험은 이름으로 콕 집어야만 돈다: test/run.sh live google
set -u
{ # 통째로 먼저 읽는다: 도는 중에 이 파일이 바뀌어도 bash 가 바뀐 줄을 이어 읽다 깨지지 않게
cd "$(dirname "$0")/.."
# 시험이 고정 포트(87xx~89xx)를 써서 둘이 같이 돌리면 서로 깨진다: 같은 잠금 파일로 차례를 기다린다(다른 시험 스크립트도 flock /tmp/lumi-test.lock 로 감쌀 것)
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
