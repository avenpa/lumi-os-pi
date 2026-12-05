#!/bin/bash
# App update bundle: os/out/www/lumi-<VERSION>.tar.gz + latest.json (version, sha256, ed25519 signature). With ARCH=amd64: www-amd64/lumi-<VERSION>-amd64.tar.gz + latest-amd64.json
# (each architecture needs its own lumi-face; LUMI_UPDATE in an amd64 image points at latest-amd64.json). NOBUILD=1 = only sign and publish a bundle built elsewhere
# The private key ~/.secrets/lumi-update.key is never put in an image or the repository (the public key is files/usr/lib/lumi/update.pub).
set -euo pipefail
cd "$(dirname "$0")/.."; V=$(cat VERSION); ARCH=${ARCH:-arm64}; SUF=${ARCH/#arm64/}; SUF=${SUF:+-$SUF}; W=os/out/www$SUF; B=lumi-$V$SUF.tar.gz L=latest$SUF.json; mkdir -p $W
# The device runs the server (JS) + the display program (lumi-face) + the OS part (os/, which guard re-verifies and installs). Web UI files are not used.
if [ -z "${NOBUILD:-}" ]; then
if [ -z "${NOTEST:-}" ]; then   # tests run before bundling (skip with NOTEST=1): if any fails no bundle is made. face.test is run by face/build.sh inside the SDK
  node os/os.test.cjs >&2; node os/legal.test.cjs >&2; node test/safety.test.mjs >&2; node test/terms.test.mjs >&2; node face/eyes.test.cjs >&2; node test/agent.test.cjs >&2; node test/robot.test.cjs >&2; node test/home.test.cjs >&2; node test/license.test.cjs >&2
fi
TEST=${NOTEST:+0} face/build.sh >&2   # device display program (compiled in the trixie SDK, stripped with -s) -> lumi-face at the top of the bundle
# Deter reverse engineering: server JS is shipped minified (comments and variable names removed) and bundled from a staging folder instead of the files as they are (layout inside the bundle is unchanged: VERSION, *.mjs, lumi-face, os/).
STG=$(mktemp -d); trap 'rm -rf "$STG"' EXIT
APP="server.mjs ai.mjs robot.mjs $(ls srv/*.mjs)"   # device server = server.mjs + srv/ + ai.mjs and robot.mjs (shared with the web app; see docs/GUIDE.md). Web UI files are not included
cp VERSION "$STG/"; mkdir "$STG/srv"; for f in $APP; do node os/min.mjs "$f" > "$STG/$f"; done
cp "face/out$SUF/lumi-face" "$STG/"; cp -a os/files "$STG/os"
cp os/legal/THIRD-PARTY.txt os/legal/SOURCE-OFFER.txt os/legal/NOTICE "$STG/"   # minified files lose their comments (license headers), so the notices are added separately; OTA replaces /opt/lumi, so the bundle must carry them too
rm -f "$STG/os/etc/lumi.conf" "$STG/os/usr/lib/lumi/update.pub"
tar -c --owner=0 --group=0 --numeric-owner --mode=go-w --sort=name --mtime=@0 -C "$STG" VERSION server.mjs ai.mjs robot.mjs srv lumi-face os THIRD-PARTY.txt SOURCE-OFFER.txt NOTICE | gzip -9n > $W/$B
fi
if [ -r ~/.secrets/lumi-update.key ]; then   # latest.json is only created where the signing key exists (elsewhere only the bundle for image building is made)
  S=$(sha256sum $W/$B | cut -d' ' -f1)
  # The key can be password-protected so the key file alone cannot sign: convert it with openssl pkcs8 -topk8 -v2 aes-256-cbc -in ~/.secrets/lumi-update.key -out <new file>
  # and this script asks for the password once (or reads LUMI_KEY_PASS). The password is passed through a file descriptor, not a command argument. A wrong password stops without signing
  PASS=; if grep -q 'ENCRYPTED' ~/.secrets/lumi-update.key; then PASS=${LUMI_KEY_PASS-}; [ -n "$PASS" ] || { read -rsp '서명 키 암호: ' PASS < /dev/tty; echo >&2; }; fi
  sign() { local o; printf "$@" > $W/.msg; o=$(openssl pkeyutl -sign -inkey ~/.secrets/lumi-update.key ${PASS:+-passin fd:3} -rawin -in $W/.msg 3<<<"$PASS" | base64 -w0 || true); rm -f $W/.msg; [ -n "$o" ] || { echo "release: 서명 실패(키 암호를 확인)" >&2; exit 1; }; printf %s "$o"; }
  SIG=$(sign '%s\n%s' "$V" "$S")   # signature read by older devices (up to 0.1.2): "version\nsha256"
  SIG2=$(sign 'lumi-update-v2\n%s\n%s\n%s' "$V" "$S" "$ARCH")   # from 0.1.3 (srv/update.mjs, guard): also covers the architecture so a device never accepts a bundle for another CPU
  printf '{"version":"%s","url":"%s","sha256":"%s","arch":"%s","sig":"%s","sig2":"%s"}\n' "$V" "$B" "$S" "$ARCH" "$SIG" "$SIG2" > $W/$L
fi
echo $PWD/$W/$B
# Only publishes when PUBLISH=1 (build.sh also calls this script; without the guard every image build would publish to the live update channel).
# Target is the R2 bucket (R2_BUCKET) under ota/: bundle = ota/lumi-<V>[-arch].tar.gz, latest = ota/g1/latest[-arch].json. Bundle first, latest.json last (so it never points at a missing bundle)
if [ "${PUBLISH:-}" = 1 ] && [ -f $W/$L ]; then
  CF=https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID:?set CF_ACCOUNT_ID}/r2/buckets/${R2_BUCKET:?set R2_BUCKET}/objects
  # The token (CLOUDFLARE_API_TOKEN) is passed with --config rather than a curl argument (-H ...): arguments are visible to everyone in ps and /proc/<pid>/cmdline. printf is a shell builtin, so the token appears in no process's arguments (process substitution = pipe)
  put() { curl -fsS -X PUT --config <(printf 'header = "Authorization: Bearer %s"\n' "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}") -H "Content-Type: $3" --data-binary @$W/$1 "$CF/${2//\//%2F}" >/dev/null; }   # the / in the key is %2F
  put $B ota/$B application/gzip; put $L ota/g1/$L application/json
  echo "$R2_BUCKET/ota/g1/$L" >&2
else echo "올리지 않음(PUBLISH=1 로 올린다)" >&2; fi
