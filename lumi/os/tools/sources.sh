#!/bin/bash
# GPL/LGPL 소스 제공 서면(os/legal/SOURCE-OFFER.txt)을 지키려고, 이미지에 든 꾸러미의 소스를 그대로 모아 둔다:
#   os/tools/sources.sh <lockfile> <outdir>
# lockfile = versions-pi.lock 같은 "꾸러미=버전" 줄들, 또는 이미지 안 /usr/share/doc/lumi/packages.txt(탭: 이름 버전 아키텍처 소스 소스버전).
# 살아 있는 저장소(deb.debian.org·archive.raspberrypi.com)에 그 버전이 있으면 거기서, 없으면 snapshot.debian.org 에서 받고 sha 를 확인한다.
# 결과: <outdir>/pool/(소스 파일) · INDEX.tsv · FAILED.txt · SHA256SUMS. 이미 받은 파일은 건너뛴다(다시 돌려도 된다). 올리지는 않는다.
set -euo pipefail
[ $# = 2 ] && [ -r "$1" ] || { echo "사용: $0 <lockfile> <outdir>" >&2; exit 1; }
exec node "$(dirname "$(readlink -f "$0")")/sources.mjs" "$@"
