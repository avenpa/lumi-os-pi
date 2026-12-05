#!/bin/bash
# Lumi OS 이미지 굽기(한 줄, rootfs 만드는 mmdebstrap 만 sudo):
#   ./os/build.sh pi   -> os/out/lumi-<VERSION>-pi.img.xz  (Raspberry Pi 5·Zero 2 W SD 카드에 굽는다. 한 이미지로 둘 다. 화면 프로그램 face/ 도 release.sh 가 같이 빌드)
#   ./os/build.sh emu  -> os/out/emu/{disk.img,vmlinuz,initrd.img}  (./os/emu.sh 로 QEMU 에서 띄운다)
#   ./os/build.sh radxa -> os/out/lumi-<VERSION>-radxa.img.xz (Radxa Zero 3W SD 카드. Radxa 저장소의 벤더 커널 5.10 + u-boot: 메인라인엔 Wi‑Fi(AIC8800) 드라이버가 없다)
# Raspberry Pi OS(trixie arm64)와 같은 저장소에서 mmdebstrap 으로 필요한 패키지만 깔고, customize.sh 로 꾸민 뒤
# mke2fs -d(tar 그대로 ext4) + mtools(FAT) 로 디스크를 만든다. 이 서버가 arm64 라 에뮬레이션 없이 돈다.
# shortcut: 패키지는 저장소의 그날 버전을 받고 versions-<종류>.lock 에 남긴다. 똑같이 다시 구우려면 lock 의 버전을 --include pkg=ver 로 넘긴다
set -euo pipefail
export PATH=/usr/sbin:/sbin:$PATH   # mkfs.vfat·sfdisk·mke2fs 는 sbin 에 있다(PATH 에 없는 셸에서 Pi 이미지가 마지막에 멈췄다, 11-18)
cd "$(dirname "$0")"; T=${1:-pi}; V=$(cat ../VERSION); O=out; export ARCH=${ARCH:-arm64}; SUF=${ARCH/#arm64/}; SUF=${SUF:+-$SUF}; mkdir -p $O/cache $O/$T$SUF   # ARCH=amd64 는 emu 만(x86 PC 에서 KVM 으로 띄우는 에뮬레이터): $O/emu-amd64
[[ $T = pi || $T = emu || $T = radxa ]] || { echo "사용: $0 pi|radxa, [ARCH=amd64] $0 emu"; exit 1; }
[[ $ARCH = arm64 || ( $ARCH = amd64 && $T = emu ) ]] || { echo "pi·radxa 는 arm64 만"; exit 1; }
APP=$(./release.sh)
RXK=linux-image-5.10.160-39-rk356x   # radxa: 이 커널에 맞춰 dtb 를 합쳐 둔다(이름에 버전이 있어 apt 가 저절로 안 올림)
K=$(mktemp -d); chmod 755 $K; trap 'rm -rf $K' EXIT   # apt 가 믿는 키(Debian + Raspberry Pi). apt(_apt 사용자)가 읽을 수 있는 곳에
cp /usr/share/keyrings/debian-archive-keyring.gpg $K/; cp raspberrypi-archive-keyring.pgp $K/raspberrypi.gpg; chmod 644 $K/*
# netplan.io 자리에 빈 꾸러미: NetworkManager 는 libnetplan·netplan-generator 만 쓰고, netplan 명령(python 25MB)은 안 쓴다
mkdir -p $K/np/DEBIAN; printf 'Package: netplan.io\nVersion: 99:1+lumi\nArchitecture: all\nDepends: netplan-generator\nMaintainer: Lumi\nDescription: netplan CLI stub (Lumi OS)\n' > $K/np/DEBIAN/control
dpkg-deb -b --root-owner-group $K/np $K/netplan.io.deb >/dev/null; chmod 644 $K/netplan.io.deb
[ $T = radxa ] && { cp radxa/radxa-archive-keyring.pgp $K/radxa.gpg; chmod 644 $K/radxa.gpg; }
PKGS="systemd-sysv udev dbus polkitd libpam-systemd kmod iproute2 iputils-ping procps less nano ca-certificates curl tzdata
  systemd-timesyncd systemd-zram-generator network-manager wpasupplicant openssh-server nodejs
  libcairo2 libpangocairo-1.0-0 libdrm2 libcurl4t64 libpulse0 libgdk-pixbuf-2.0-0 libqrencode4 libsndfile1 passt bubblewrap sudo git jq openssh-client fonts-pretendard fonts-dejavu-mono pipewire pipewire-pulse wireplumber alsa-utils plymouth"
if [ $T = pi ]; then PKGS+=" raspi-firmware linux-image-rpi-2712 linux-image-rpi-v8 firmware-brcm80211 fdisk"
# radxa: 벤더 커널(카메라 rkisp·I2S·DRM) + Wi‑Fi AIC8800 은 dkms 로 이미지 안에서 빌드한 뒤 컴파일러·헤더는 지운다(customize.sh). 옛 판(AP6212)용 bcmdhd 펌웨어는 radxa-firmware
elif [ $T = radxa ]; then PKGS+=" $RXK linux-headers-${RXK#linux-image-} aic8800-firmware radxa-firmware dkms gcc make libc6-dev bc python-is-python3 initramfs-tools fdisk"
else PKGS+=" linux-image-$ARCH initramfs-tools"; fi
BRCM=(--dpkgopt='path-exclude=/usr/lib/firmware/brcm/*' --dpkgopt='path-include=/usr/lib/firmware/brcm/brcmfmac43455*' --dpkgopt='path-include=/usr/lib/firmware/brcm/brcmfmac43436*' --dpkgopt='path-include=/usr/lib/firmware/brcm/brcmfmac43430*model-zero-2-w*' --dpkgopt='path-exclude=/usr/lib/firmware/cypress/*' --dpkgopt='path-include=/usr/lib/firmware/cypress/cyfmac43455*')
[ $T = radxa ] && BRCM=()
REPOS=(); [ $T = pi ] && REPOS=("deb http://archive.raspberrypi.com/debian trixie main")
[ $T = radxa ] && REPOS=("deb https://radxa-repo.github.io/bookworm bookworm main")   # 벤더 커널·u-boot·Wi‑Fi 만. 우선순위 100(customize 전 setup-hook)이라 Debian 꾸러미를 안 덮는다
D="main contrib non-free non-free-firmware"
# 안 까는 파일: 안 쓰는 Pretendard 굵기(Thin·ExtraLight·ExtraBold·Black), Pi 5·4·400·CM4·3B+(CYW43455)·Zero 2 W(판에 따라 CYW43436/43436s, 커널은 43430·43430b0 이름으로도 찾는다) 칩 말고 다른 Wi‑Fi 펌웨어
sudo mmdebstrap --mode=root --variant=apt --arch=$ARCH --include="$(echo $PKGS | tr ' ' ,)" --include=$K/netplan.io.deb --hook-dir=/usr/share/mmdebstrap/hooks/file-mirror-automount \
  --keyring=$K \
  --dpkgopt='path-exclude=/usr/share/doc/*' --dpkgopt='path-include=/usr/share/doc/*/copyright' --dpkgopt='path-exclude=/usr/share/man/*' \
  --dpkgopt='path-exclude=/usr/share/locale/*' --dpkgopt='path-include=/usr/share/locale/ko/*' \
  --dpkgopt='path-exclude=/usr/share/fonts/opentype/pretendard/Pretendard-[TEB][hxl]*' \
  "${BRCM[@]}" \
  --skip=download/empty --skip=essential/unlink \
  --setup-hook="mkdir -p \"\$1\"/var/cache/apt/archives" --setup-hook="sync-in $O/cache /var/cache/apt/archives" \
  --setup-hook="mkdir -p \"\$1\"/etc/apt/preferences.d; printf 'Package: *\\nPin: origin radxa-repo.github.io\\nPin-Priority: 100\\n' > \"\$1\"/etc/apt/preferences.d/radxa" \
  --customize-hook="sync-out /var/cache/apt/archives $O/cache" --customize-hook='rm -f "$1"/var/cache/apt/archives/*.deb' \
  --customize-hook="./customize.sh \"\$1\" $T $APP $SUF" \
  trixie $O/$T$SUF/rootfs.tar \
  "deb http://deb.debian.org/debian trixie $D" "deb http://deb.debian.org/debian trixie-updates $D" \
  "deb http://deb.debian.org/debian-security trixie-security $D" "${REPOS[@]}"

# tar -> ext4 이미지. mke2fs 가 tar 를 바로 읽으면(libarchive 있는 빌드) 그대로, 아니면 root 로 풀어서(소유자 보존) 디렉터리째
ext4_from_tar() { local img=$1 size=$2 tar=$3
  if mke2fs -q -t ext4 -L rootfs -d "$tar" "$img" "$size" 2>/dev/null; then return; fi
  local d; d=$(mktemp -d); sudo tar -xpf "$tar" -C "$d"; sudo mke2fs -q -t ext4 -L rootfs -d "$d" "$img" "$size"; sudo rm -rf "$d"; sudo chown "$(id -u):$(id -g)" "$img"
}
sudo chown -R "$(id -u):$(id -g)" $O/$T$SUF $O/cache versions-$T$SUF.lock
R=$O/$T$SUF/rootfs.tar; MB=$(( $(stat -c %s $R) / 1048576 ))
if [ $T = emu ]; then # 커널을 바깥에서 넘기는 QEMU virt: 파티션 없이 ext4 하나
  tar -xf $R -C $O/emu$SUF --wildcards --transform='s,.*/vmlinuz-.*,vmlinuz,;s,.*/initrd.img-.*,initrd.img,' './boot/vmlinuz-*' './boot/initrd.img-*'
  rm -f $O/emu$SUF/disk.img; ext4_from_tar $O/emu$SUF/disk.img $(( MB + 2048 ))M $R
  echo "$O/emu$SUF/disk.img"; exit
fi
if [ $T = radxa ]; then # GPT: 0~16 MiB 는 u-boot(idbloader 섹터 64, u-boot.itb 섹터 16384), p1 FAT /boot/firmware 512M(extlinux·Image·initrd·dtb, 부팅 표시), p2 ext4 /
  E=$O/radxa; rm -rf $E/boot $E/uboot; mkdir -p $E/boot $E/uboot
  tar -xf $R -C $E/boot --strip-components=3 ./boot/firmware; tar -xf $R -C $E/uboot --strip-components=4 ./usr/lib/lumi-uboot
  tar --delete --wildcards -f $R './boot/firmware/?*' './usr/lib/lumi-uboot'
  rm -f $E/boot.img $E/root.img; mkfs.vfat -n bootfs -F 32 -C $E/boot.img $(( 512 * 1024 )) >/dev/null
  MTOOLS_SKIP_CHECK=1 mcopy -s -i $E/boot.img $E/boot/* ::/
  ext4_from_tar $E/root.img $(( MB * 12 / 10 + 512 ))M $R
  I=$O/lumi-$V-radxa.img; RS=$(stat -c %s $E/root.img); rm -f $I; truncate -s $(( 16 + 512 ))M $I; truncate -s +$(( RS + 1048576 )) $I
  printf 'label: gpt\nlabel-id: 6d6f6d6f-0000-4000-8000-000000000010\nstart=32768, size=1048576, type=linux, uuid=6d6f6d6f-0000-4000-8000-000000000011, name=bootfs, attrs="LegacyBIOSBootable"\nstart=1081344, size=%d, type=linux, uuid=6d6f6d6f-0000-4000-8000-000000000012, name=rootfs\n' $(( RS / 512 )) | sfdisk -q $I
  dd if=$E/uboot/idbloader.img of=$I seek=64 conv=notrunc status=none; dd if=$E/uboot/u-boot.itb of=$I seek=16384 conv=notrunc status=none
  dd if=$E/boot.img of=$I bs=1M seek=16 conv=notrunc status=none; dd if=$E/root.img of=$I bs=1M seek=528 conv=notrunc status=none
  xz -T2 -6 -f $I; rm -rf $E/boot $E/boot.img $E/root.img; echo $I.xz; exit
fi
# 라즈베리 파이: MBR(p1 FAT /boot/firmware 512M, p2 ext4 /). 첫 부팅 때 p2 를 카드 끝까지 늘린다(lumi-grow)
rm -rf $O/pi/boot; mkdir -p $O/pi/boot; tar -xf $R -C $O/pi/boot --strip-components=3 ./boot/firmware
tar --delete --wildcards -f $R './boot/firmware/?*'
rm -f $O/pi/boot.img $O/pi/root.img; mkfs.vfat -n bootfs -F 32 -C $O/pi/boot.img $(( 512 * 1024 )) >/dev/null
MTOOLS_SKIP_CHECK=1 mcopy -s -i $O/pi/boot.img $O/pi/boot/* ::/
ext4_from_tar $O/pi/root.img $(( MB * 12 / 10 + 512 ))M $R
I=$O/lumi-$V-pi.img; RS=$(stat -c %s $O/pi/root.img); rm -f $I; truncate -s $(( 4 + 512 ))M $I; truncate -s +$RS $I
printf 'label: dos\nlabel-id: 0x6d6f6d6f\nstart=8192, size=1048576, type=c\nstart=1056768, type=83\n' | sfdisk -q $I
dd if=$O/pi/boot.img of=$I bs=1M seek=4 conv=notrunc status=none; dd if=$O/pi/root.img of=$I bs=1M seek=516 conv=notrunc status=none
xz -T2 -6 -f $I; rm -f $O/pi/boot.img $O/pi/root.img; echo $I.xz
