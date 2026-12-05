#!/bin/bash
# lumi-face 빌드: 기기와 같은 Debian trixie(SDK = os/out/sdk, 처음 한 번 mmdebstrap) 안에서 컴파일 -> face/out/{lumi-face,face.test} (OUT=out-x 면 face/out-x/)
# 이 서버(Ubuntu)의 컴파일러로 만들면 기기의 옛 glibc 에서 안 돈다. 반대로 SDK 에서 만든 건 이 서버에서도 돈다(테스트·화면 찍기)
set -euo pipefail; cd "$(dirname "$0")"; ARCH=${ARCH:-arm64}; SUF=${ARCH/#arm64/}; SUF=${SUF:+-$SUF}; S=../os/out/sdk$SUF   # ARCH=amd64 면 x86 PC 용(SDK·결과가 sdk-amd64, out-amd64)
[ -x $S/usr/bin/g++ ] || sudo mmdebstrap --mode=root --variant=apt --arch=$ARCH --keyring=/usr/share/keyrings/debian-archive-keyring.gpg \
  --include=build-essential,pkg-config,libcairo2-dev,libpango1.0-dev,libdrm-dev,libcurl4-openssl-dev,libpulse-dev,nlohmann-json3-dev,libgdk-pixbuf-2.0-dev,libqrencode-dev,libsndfile1-dev,libvterm-dev,fonts-pretendard,fonts-dejavu-mono \
  --dpkgopt='path-exclude=/usr/share/doc/*' --dpkgopt='path-exclude=/usr/share/man/*' trixie $S "deb http://deb.debian.org/debian trixie main"
# 여러 세션이 같이 빌드해도 안 섞이게: 출력(OUT)마다 SDK 안 src-<OUT>, 한 번에 하나씩(flock)
O=${OUT:-out$SUF}; D=/src-$O; exec 9>/tmp/lumi-face-build.lock; flock 9
sudo rm -rf $S$D; sudo mkdir $S$D; sudo cp *.cpp *.h *.inc Makefile $S$D/
sudo chroot $S make -s -C $D -j2 lumi-face face.test
if [ "${TEST:-1}" = 1 ]; then   # 기기와 같은 SDK 안에서 face.test(TEST=0 이면 건너뜀). /proc 가 있어야 자기 위치를 안다
  sudo mountpoint -q $S/proc || sudo mount -t proc proc $S/proc
  sudo chroot $S sh -c "cd $D && ./face.test" | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || { echo "face.test 실패" >&2; exit 1; }
fi
mkdir -p $O; cp $S$D/lumi-face $S$D/face.test $O/
