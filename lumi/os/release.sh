#!/bin/bash
# 앱 업데이트 묶음: os/out/www/lumi-<VERSION>.tar.gz + latest.json(버전·sha256·ed25519 서명). ARCH=amd64 면 www-amd64/lumi-<VERSION>-amd64.tar.gz + latest-amd64.json
# (기기는 아키텍처마다 다른 lumi-face 를 받아야 한다: amd64 이미지의 LUMI_UPDATE 는 latest-amd64.json). NOBUILD=1 = 다른 서버에서 만든 묶음을 그대로 서명·올리기만
# 비밀키 ~/.secrets/lumi-update.key 는 이미지·저장소에 넣지 않는다(공개키는 files/usr/lib/lumi/update.pub).
set -euo pipefail
cd "$(dirname "$0")/.."; V=$(cat VERSION); ARCH=${ARCH:-arm64}; SUF=${ARCH/#arm64/}; SUF=${SUF:+-$SUF}; W=os/out/www$SUF; B=lumi-$V$SUF.tar.gz L=latest$SUF.json; mkdir -p $W
# 기기는 서버(JS) + 화면 프로그램(lumi-face) + OS 부분(os/: guard 가 서명을 다시 확인하고 깐다). 웹 화면 파일은 안 씀.
if [ -z "${NOBUILD:-}" ]; then
if [ -z "${NOTEST:-}" ]; then   # 묶기 전에 시험(NOTEST=1 로 건너뜀): 하나라도 틀리면 묶음을 안 만든다. face.test 는 face/build.sh 가 SDK 안에서 돌린다
  node os/os.test.cjs >&2; node os/legal.test.cjs >&2; node test/safety.test.mjs >&2; node test/terms.test.mjs >&2; node face/eyes.test.cjs >&2; node test/agent.test.cjs >&2; node test/robot.test.cjs >&2; node test/home.test.cjs >&2; node test/license.test.cjs >&2
fi
TEST=${NOTEST:+0} face/build.sh >&2   # 기기 화면 프로그램(trixie SDK 에서 -s 로 심볼 빼서 컴파일) -> 묶음 맨 위 lumi-face
# 리버스 엔지니어링 막기: 서버 JS 는 주석·변수 이름을 지운 압축본으로 넣고, 파일 그대로가 아니라 스테이징 폴더에서 묶는다(묶음 안 모양은 그대로: VERSION·*.mjs·lumi-face·os/).
STG=$(mktemp -d); trap 'rm -rf "$STG"' EXIT
APP="server.mjs ai.mjs robot.mjs $(ls srv/*.mjs)"   # 기기 서버 = server.mjs + srv/ + 웹과 같이 쓰는 ai·robot.mjs (docs/GUIDE.md). 웹 화면 파일은 안 넣는다
cp VERSION "$STG/"; mkdir "$STG/srv"; for f in $APP; do node os/min.mjs "$f" > "$STG/$f"; done
cp "face/out$SUF/lumi-face" "$STG/"; cp -a os/files "$STG/os"
cp os/legal/THIRD-PARTY.txt os/legal/SOURCE-OFFER.txt os/legal/NOTICE "$STG/"   # 압축본은 주석(라이선스 머리글)을 지우니 고지문을 따로 넣는다. OTA 가 /opt/lumi 를 바꾸므로 묶음에도 있어야 한다
rm -f "$STG/os/etc/lumi.conf" "$STG/os/usr/lib/lumi/update.pub"
tar -c --owner=0 --group=0 --numeric-owner --mode=go-w --sort=name --mtime=@0 -C "$STG" VERSION server.mjs ai.mjs robot.mjs srv lumi-face os THIRD-PARTY.txt SOURCE-OFFER.txt NOTICE | gzip -9n > $W/$B
fi
if [ -r ~/.secrets/lumi-update.key ]; then   # 서명 키가 있는 서버에서만 latest.json 을 만든다(다른 서버는 이미지 굽기용 묶음만)
  S=$(sha256sum $W/$B | cut -d' ' -f1)
  # 키에 암호를 걸어 둘 수 있다(서버가 털려도 키 파일만으로는 서명 못 하게): openssl pkcs8 -topk8 -v2 aes-256-cbc -in ~/.secrets/lumi-update.key -out 새파일 로 바꿔 두면
  # 여기서 암호를 한 번 묻는다(또는 환경변수 LUMI_KEY_PASS). 암호는 명령 인자가 아니라 파일 설명자로 넘긴다. 암호가 틀리면 서명 없이 멈춘다
  PASS=; if grep -q 'ENCRYPTED' ~/.secrets/lumi-update.key; then PASS=${LUMI_KEY_PASS-}; [ -n "$PASS" ] || { read -rsp '서명 키 암호: ' PASS < /dev/tty; echo >&2; }; fi
  sign() { local o; printf "$@" > $W/.msg; o=$(openssl pkeyutl -sign -inkey ~/.secrets/lumi-update.key ${PASS:+-passin fd:3} -rawin -in $W/.msg 3<<<"$PASS" | base64 -w0 || true); rm -f $W/.msg; [ -n "$o" ] || { echo "release: 서명 실패(키 암호를 확인)" >&2; exit 1; }; printf %s "$o"; }
  SIG=$(sign '%s\n%s' "$V" "$S")   # 옛 기기(0.1.2 까지)가 보는 서명: "버전\nsha256"
  SIG2=$(sign 'lumi-update-v2\n%s\n%s\n%s' "$V" "$S" "$ARCH")   # 0.1.3 부터(srv/update.mjs·guard): 기기 종류까지 묶어 다른 CPU 묶음을 안 받는다
  printf '{"version":"%s","url":"%s","sha256":"%s","arch":"%s","sig":"%s","sig2":"%s"}\n' "$V" "$B" "$S" "$ARCH" "$SIG" "$SIG2" > $W/$L
fi
echo $PWD/$W/$B
# PUBLISH=1 일 때만 올린다(build.sh 도 이 스크립트를 부르므로, 안 그러면 이미지를 구울 때마다 실제 업데이트 채널에 올라간다).
# 올리는 곳은 R2 버킷(R2_BUCKET)의 ota/ 아래다: 묶음 = ota/lumi-<V>[-arch].tar.gz, latest = ota/g1/latest[-arch].json. 묶음 먼저, latest.json 은 마지막(없는 묶음을 가리키지 않게)
if [ "${PUBLISH:-}" = 1 ] && [ -f $W/$L ]; then
  CF=https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID:?set CF_ACCOUNT_ID}/r2/buckets/${R2_BUCKET:?set R2_BUCKET}/objects
  # 토큰(CLOUDFLARE_API_TOKEN)은 curl 인자(-H …)가 아니라 --config 로 넘긴다: 인자는 ps·/proc/<pid>/cmdline 에 누구나 보인다. printf 는 셸 내장이라 토큰이 어떤 프로세스의 인자에도 안 나온다(process substitution = 파이프)
  put() { curl -fsS -X PUT --config <(printf 'header = "Authorization: Bearer %s"\n' "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}") -H "Content-Type: $3" --data-binary @$W/$1 "$CF/${2//\//%2F}" >/dev/null; }   # 키의 / 는 %2F
  put $B ota/$B application/gzip; put $L ota/g1/$L application/json
  echo "$R2_BUCKET/ota/g1/$L" >&2
else echo "올리지 않음(PUBLISH=1 로 올린다)" >&2; fi
