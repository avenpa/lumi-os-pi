#!/bin/bash
# Builds a Lumi OS disk image (only mmdebstrap, which creates the rootfs, needs sudo):
#   ./os/build.sh pi    -> os/out/lumi-<VERSION>-pi.img.xz  (SD card image for Raspberry Pi 5 and Zero 2 W; one image for both. release.sh also builds the face/ display program)
#   ./os/build.sh emu   -> os/out/emu/{disk.img,vmlinuz,initrd.img}  (boot it in QEMU with ./os/emu.sh)
#   ./os/build.sh radxa -> os/out/lumi-<VERSION>-radxa.img.xz  (Radxa Zero 3W SD card; uses Radxa's vendor 5.10 kernel + u-boot because mainline has no Wi-Fi (AIC8800) driver)
# Only the needed packages are installed with mmdebstrap from the same repositories as Raspberry Pi OS (trixie arm64),
# customized by customize.sh, then the disk is assembled with mke2fs -d (tar straight to ext4) and mtools (FAT). Runs natively on an arm64 host (no emulation).
# Packages are fetched at the repository's current versions and recorded in versions-<type>.lock. To rebuild identically, pass the locked versions with --include pkg=ver.
set -euo pipefail
export PATH=/usr/sbin:/sbin:$PATH   # mkfs.vfat, sfdisk and mke2fs live in sbin
cd "$(dirname "$0")"; T=${1:-pi}; V=$(cat ../VERSION); O=out; export ARCH=${ARCH:-arm64}; SUF=${ARCH/#arm64/}; SUF=${SUF:+-$SUF}; mkdir -p $O/cache $O/$T$SUF   # ARCH=amd64 is emu only (emulator on an x86 PC with KVM): $O/emu-amd64
[[ $T = pi || $T = emu || $T = radxa ]] || { echo "사용: $0 pi|radxa, [ARCH=amd64] $0 emu"; exit 1; }
[[ $ARCH = arm64 || ( $ARCH = amd64 && $T = emu ) ]] || { echo "pi·radxa 는 arm64 만"; exit 1; }
APP=$(./release.sh)
RXK=linux-image-5.10.160-39-rk356x   # radxa: dtb is merged for this exact kernel (the version is in the name, so apt does not upgrade it by itself)
K=$(mktemp -d); chmod 755 $K; trap 'rm -rf $K' EXIT   # keys apt trusts (Debian + Raspberry Pi), in a place the _apt user can read
cp /usr/share/keyrings/debian-archive-keyring.gpg $K/; cp raspberrypi-archive-keyring.pgp $K/raspberrypi.gpg; chmod 644 $K/*
# Empty stand-in for netplan.io: NetworkManager only needs libnetplan and netplan-generator, not the netplan CLI (25 MB of python)
mkdir -p $K/np/DEBIAN; printf 'Package: netplan.io\nVersion: 99:1+lumi\nArchitecture: all\nDepends: netplan-generator\nMaintainer: Lumi\nDescription: netplan CLI stub (Lumi OS)\n' > $K/np/DEBIAN/control
dpkg-deb -b --root-owner-group $K/np $K/netplan.io.deb >/dev/null; chmod 644 $K/netplan.io.deb
[ $T = radxa ] && { cp radxa/radxa-archive-keyring.pgp $K/radxa.gpg; chmod 644 $K/radxa.gpg; }
PKGS="systemd-sysv udev dbus polkitd libpam-systemd kmod iproute2 iputils-ping procps less nano ca-certificates curl tzdata
  systemd-timesyncd systemd-zram-generator network-manager wpasupplicant openssh-server nodejs
  libcairo2 libpangocairo-1.0-0 libdrm2 libcurl4t64 libpulse0 libgdk-pixbuf-2.0-0 libqrencode4 libsndfile1 passt bubblewrap sudo git jq openssh-client fonts-pretendard fonts-dejavu-mono pipewire pipewire-pulse wireplumber alsa-utils plymouth"
if [ $T = pi ]; then PKGS+=" raspi-firmware linux-image-rpi-2712 linux-image-rpi-v8 firmware-brcm80211 fdisk"
# radxa: vendor kernel (camera rkisp, I2S, DRM) + AIC8800 Wi-Fi built with dkms inside the image; the compiler and headers are removed afterwards (customize.sh). radxa-firmware provides the bcmdhd firmware for the older board revision (AP6212)
elif [ $T = radxa ]; then PKGS+=" $RXK linux-headers-${RXK#linux-image-} aic8800-firmware radxa-firmware dkms gcc make libc6-dev bc python-is-python3 initramfs-tools fdisk"
else PKGS+=" linux-image-$ARCH initramfs-tools"; fi
BRCM=(--dpkgopt='path-exclude=/usr/lib/firmware/brcm/*' --dpkgopt='path-include=/usr/lib/firmware/brcm/brcmfmac43455*' --dpkgopt='path-include=/usr/lib/firmware/brcm/brcmfmac43436*' --dpkgopt='path-include=/usr/lib/firmware/brcm/brcmfmac43430*model-zero-2-w*' --dpkgopt='path-exclude=/usr/lib/firmware/cypress/*' --dpkgopt='path-include=/usr/lib/firmware/cypress/cyfmac43455*')
[ $T = radxa ] && BRCM=()
REPOS=(); [ $T = pi ] && REPOS=("deb http://archive.raspberrypi.com/debian trixie main")
[ $T = radxa ] && REPOS=("deb https://radxa-repo.github.io/bookworm bookworm main")   # vendor kernel, u-boot and Wi-Fi only; pinned at priority 100 (setup-hook before customize) so it does not override Debian packages
D="main contrib non-free non-free-firmware"
# Files left out: unused Pretendard weights (Thin, ExtraLight, ExtraBold, Black) and Wi-Fi firmware for chips other than Pi 5/4/400/CM4/3B+ (CYW43455) and Zero 2 W (CYW43436/43436s depending on board; the kernel also looks for the 43430 and 43430b0 names)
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

# tar -> ext4 image. If mke2fs can read the tar directly (libarchive build) use that; otherwise extract as root (preserves ownership) and pass the directory
ext4_from_tar() { local img=$1 size=$2 tar=$3
  if mke2fs -q -t ext4 -L rootfs -d "$tar" "$img" "$size" 2>/dev/null; then return; fi
  local d; d=$(mktemp -d); sudo tar -xpf "$tar" -C "$d"; sudo mke2fs -q -t ext4 -L rootfs -d "$d" "$img" "$size"; sudo rm -rf "$d"; sudo chown "$(id -u):$(id -g)" "$img"
}
sudo chown -R "$(id -u):$(id -g)" $O/$T$SUF $O/cache versions-$T$SUF.lock
R=$O/$T$SUF/rootfs.tar; MB=$(( $(stat -c %s $R) / 1048576 ))
if [ $T = emu ]; then # QEMU virt takes the kernel from outside: a single ext4 with no partition table
  tar -xf $R -C $O/emu$SUF --wildcards --transform='s,.*/vmlinuz-.*,vmlinuz,;s,.*/initrd.img-.*,initrd.img,' './boot/vmlinuz-*' './boot/initrd.img-*'
  rm -f $O/emu$SUF/disk.img; ext4_from_tar $O/emu$SUF/disk.img $(( MB + 2048 ))M $R
  echo "$O/emu$SUF/disk.img"; exit
fi
if [ $T = radxa ]; then # GPT: 0-16 MiB is u-boot (idbloader at sector 64, u-boot.itb at sector 16384), p1 FAT /boot/firmware 512M (extlinux, Image, initrd, dtb; boot flag), p2 ext4 /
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
# Raspberry Pi: MBR (p1 FAT /boot/firmware 512M, p2 ext4 /). On first boot p2 is grown to the end of the card (lumi-grow)
rm -rf $O/pi/boot; mkdir -p $O/pi/boot; tar -xf $R -C $O/pi/boot --strip-components=3 ./boot/firmware
tar --delete --wildcards -f $R './boot/firmware/?*'
rm -f $O/pi/boot.img $O/pi/root.img; mkfs.vfat -n bootfs -F 32 -C $O/pi/boot.img $(( 512 * 1024 )) >/dev/null
MTOOLS_SKIP_CHECK=1 mcopy -s -i $O/pi/boot.img $O/pi/boot/* ::/
ext4_from_tar $O/pi/root.img $(( MB * 12 / 10 + 512 ))M $R
I=$O/lumi-$V-pi.img; RS=$(stat -c %s $O/pi/root.img); rm -f $I; truncate -s $(( 4 + 512 ))M $I; truncate -s +$RS $I
printf 'label: dos\nlabel-id: 0x6d6f6d6f\nstart=8192, size=1048576, type=c\nstart=1056768, type=83\n' | sfdisk -q $I
dd if=$O/pi/boot.img of=$I bs=1M seek=4 conv=notrunc status=none; dd if=$O/pi/root.img of=$I bs=1M seek=516 conv=notrunc status=none
xz -T2 -6 -f $I; rm -f $O/pi/boot.img $O/pi/root.img; echo $I.xz
