#!/bin/bash
# Builds lumi-face inside the same Debian trixie as the device (SDK = os/out/sdk, created once with mmdebstrap) -> face/out/{lumi-face,face.test} (face/out-x/ with OUT=out-x).
# A binary built with this host's compiler fails on the device's older glibc; one built in the SDK also runs on this host (tests, screenshots).
# ARCH=amd64 builds for x86 PCs (SDK and output are sdk-amd64, out-amd64)
set -euo pipefail; cd "$(dirname "$0")"; ARCH=${ARCH:-arm64}; SUF=${ARCH/#arm64/}; SUF=${SUF:+-$SUF}; S=../os/out/sdk$SUF
[ -x $S/usr/bin/g++ ] || sudo mmdebstrap --mode=root --variant=apt --arch=$ARCH --keyring=/usr/share/keyrings/debian-archive-keyring.gpg \
  --include=build-essential,pkg-config,libcairo2-dev,libpango1.0-dev,libdrm-dev,libcurl4-openssl-dev,libpulse-dev,nlohmann-json3-dev,libgdk-pixbuf-2.0-dev,libqrencode-dev,libsndfile1-dev,libvterm-dev,fonts-pretendard,fonts-dejavu-mono \
  --dpkgopt='path-exclude=/usr/share/doc/*' --dpkgopt='path-exclude=/usr/share/man/*' trixie $S "deb http://deb.debian.org/debian trixie main"
# Keep concurrent builds apart: per output (OUT) a src-<OUT> directory inside the SDK, one build at a time (flock)
O=${OUT:-out$SUF}; D=/src-$O; exec 9>/tmp/lumi-face-build.lock; flock 9
sudo rm -rf $S$D; sudo mkdir $S$D; sudo cp *.cpp *.h *.inc Makefile $S$D/
sudo chroot $S make -s -C $D -j2 lumi-face face.test
# run face.test inside the same SDK (skipped with TEST=0); /proc is needed so the binary can find its own location
if [ "${TEST:-1}" = 1 ]; then
  sudo mountpoint -q $S/proc || sudo mount -t proc proc $S/proc
  sudo chroot $S sh -c "cd $D && ./face.test" | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || { echo "face.test 실패" >&2; exit 1; }
fi
mkdir -p $O; cp $S$D/lumi-face $S$D/face.test $O/
