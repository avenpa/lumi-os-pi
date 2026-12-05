#!/bin/bash
# Called by build.sh inside mmdebstrap: turns the rootfs ($1) into a Lumi device. $2 = pi|emu|radxa, $3 = app bundle (release.sh), $4 = architecture suffix (-amd64, empty for arm64)
set -euo pipefail
R=$1 T=$2 APP=$(realpath "$3") SUF=${4:-}; cd "$(dirname "$0")"
cp -r files/. "$R"/
ln -sf /usr/share/zoneinfo/Asia/Seoul "$R"/etc/localtime; echo Asia/Seoul > "$R"/etc/timezone   # default time zone for alarms, schedule and sleep times
echo lumi > "$R"/etc/hostname; printf '127.0.0.1 localhost\n127.0.1.1 lumi\n' > "$R"/etc/hosts
: > "$R"/etc/machine-id                                  # regenerated on each device's first boot
rm -f "$R"/etc/ssh/ssh_host_*                             # SSH host keys are per device too (created when ssh is enabled)
chroot "$R" groupadd -f netdev; chroot "$R" groupadd -f input; chroot "$R" groupadd -f render
chroot "$R" useradd -m -u 1000 -s /bin/bash -G netdev,sudo lumi   # no password = locked (sudo works only after an admin password is set with ADMIN_HASH on the SD card). Device groups are not given to the user but per service (SupplementaryGroups): the server and AI commands cannot open touch (input), the display cannot open serial (dialout)
chmod 440 "$R"/etc/sudoers.d/lumi; mkdir -m 700 "$R"/var/lib/lumi-os; cat ../VERSION > "$R"/var/lib/lumi-os/applied   # the OS part contained in the image = this version
chroot "$R" usermod -p '*' root
chroot "$R" /usr/lib/lumi/pam-sudo   # limit wrong sudo password attempts (pam_faillock); the image is built even if this fails
install -d -o 0 -g 1000 -m 1775 "$R"/opt/lumi; install -d -o 1000 -g 1000 "$R"/opt/lumi/releases "$R"/var/lib/lumi "$R"/var/lib/lumi/data "$R"/var/lib/lumi/music "$R"/var/lib/lumi/photos   # music and photos: places updates do not touch
mkdir "$R"/opt/lumi/factory; tar -xzf "$APP" -C "$R"/opt/lumi/factory    # factory version: owned by root, updates cannot delete it
ln -s /opt/lumi/factory "$R"/opt/lumi/current; chown -h 1000:1000 "$R"/opt/lumi/current
chroot "$R" systemctl enable lumi lumi-face lumi-guard lumi-passwd.socket lumi-tune.socket lumi-tune-boot lumi-secupdate.timer ssh NetworkManager systemd-timesyncd
chroot "$R" systemctl disable NetworkManager-wait-online.service || true
chroot "$R" systemctl mask getty@tty1.service serial-getty@.service apt-daily.timer apt-daily-upgrade.timer e2scrub_all.timer fstrim.timer
if [ $T = pi ]; then
  printf 'LABEL=bootfs /boot/firmware vfat defaults 0 2\nLABEL=rootfs / ext4 defaults,noatime,x-systemd.growfs 0 1\n' > "$R"/etc/fstab
  sed -i 's/^ROTATE=normal$/ROTATE=auto/; s/^SCALE=1.5$/SCALE=auto/' "$R"/etc/lumi.conf   # one image for both the OLED and standard boards: lumi-face picks rotation and scale from the display shape
  mv "$R"/etc/lumi.conf "$R"/boot/firmware/lumi.conf; ln -s /boot/firmware/lumi.conf "$R"/etc/lumi.conf
  echo 'console=tty3 root=PARTUUID=6d6f6d6f-02 rootfstype=ext4 fsck.repair=yes rootwait quiet loglevel=3 logo.nologo vt.global_cursor_default=0 consoleblank=0 splash plymouth.ignore-serial-consoles' > "$R"/boot/firmware/cmdline.txt
  cp pi/config.txt "$R"/boot/firmware/config.txt
  cp pi/lumi-grow.service "$R"/etc/systemd/system/; chroot "$R" systemctl enable lumi-grow
  chroot "$R" update-initramfs -u -k all                  # put the boot splash (plymouth Lumi theme) into the initramfs
  # Pi 5: the EEPROM bootloader reads kernel_2712.img directly. Zero 2 W and 3B+: bootcode.bin on the SD card -> start.elf (+fixup.dat). Pi 4, 400 and CM4: EEPROM -> start4.elf (+fixup4.dat), which reads kernel8.img.
  # Other start*.elf/fixup variants (cd, db, x), dtbs for other boards and their sources (only needed when upgrading the kernel via apt) are removed. Pi 4 and 3B+ are included but untested on real hardware: only kernel, initramfs and systemd were checked under QEMU raspi4b
  find "$R"/boot/firmware -maxdepth 1 \( -name 'start*.elf' ! -name start.elf ! -name start4.elf -o -name 'fixup*.dat' ! -name fixup.dat ! -name fixup4.dat \) -delete
  find "$R"/boot/firmware -maxdepth 1 -name '*.dtb' ! -name 'bcm2712*' ! -name 'bcm2710-rpi-zero-2*' ! -name 'bcm2711-rpi-4-b.dtb' ! -name 'bcm2711-rpi-400.dtb' ! -name 'bcm2711-rpi-cm4.dtb' ! -name 'bcm2711-rpi-cm4-io.dtb' ! -name 'bcm2710-rpi-3-b-plus.dtb' -delete
  rm -rf "$R"/usr/lib/raspi-firmware/*
  [ -s "$R"/boot/firmware/LICENCE.broadcom ] || { echo 'customize: boot 에 LICENCE.broadcom(Broadcom 펌웨어 라이선스)이 없다: 재배포 조건이라 멈춘다' >&2; exit 1; }
  install -m 644 legal/LICENSES.txt "$R"/boot/firmware/LICENSES.txt   # so the open-source notice can be read straight from the boot partition
elif [ $T = radxa ]; then
  # Radxa Zero 3W: vendor u-boot (SD sectors 64 and 16384) -> extlinux on the FAT p1 -> Image + initrd + lumi.dtb. lumi.dtb = board dtb + camera (OV5647) + sound (I2S3) + pogo UART (UART2)
  printf 'LABEL=bootfs /boot/firmware vfat defaults 0 2\nPARTUUID=6d6f6d6f-0000-4000-8000-000000000012 / ext4 defaults,noatime,x-systemd.growfs 0 1\n' > "$R"/etc/fstab
  sed -i 's/^ROTATE=normal$/ROTATE=auto/; s/^SCALE=1.5$/SCALE=auto/' "$R"/etc/lumi.conf
  install -d "$R"/boot/firmware; install -m 644 legal/LICENSES.txt "$R"/boot/firmware/LICENSES.txt
  mkdir -p "$R"/boot/firmware/extlinux; mv "$R"/etc/lumi.conf "$R"/boot/firmware/lumi.conf; ln -s /boot/firmware/lumi.conf "$R"/etc/lumi.conf
  cp pi/lumi-grow.service "$R"/etc/systemd/system/; chroot "$R" systemctl enable lumi-grow
  install -m 644 radxa/radxa-archive-keyring.pgp "$R"/etc/apt/trusted.gpg.d/radxa.gpg   # vendor kernel security fixes via apt (priority 100)
  # Wi-Fi: move the AIC8800 modules dkms built at install time into extra/, then remove dkms, headers and compiler (saves 150 MB in the image)
  KV=$(ls "$R"/lib/modules | grep rk356x | tail -1)
  chroot "$R" apt-get install -y -q aic8800-sdio-dkms >&2 || { tail -n 60 "$R"/var/lib/dkms/aic8800-sdio/*/build/make.log >&2; exit 1; }
  ls "$R"/lib/modules/$KV/updates/dkms/aic8800*.ko* >/dev/null   # stops here if the build failed
  mkdir -p "$R"/lib/modules/$KV/extra; cp "$R"/lib/modules/$KV/updates/dkms/*.ko* "$R"/lib/modules/$KV/extra/
  chroot "$R" apt-get purge -y -q --auto-remove aic8800-sdio-dkms dkms linux-headers-$KV gcc make libc6-dev bc python-is-python3 python3 >&2
  chroot "$R" depmod $KV
  chroot "$R" update-initramfs -u -k $KV 2>/dev/null || chroot "$R" update-initramfs -c -k $KV
  D=$(ls -d "$R"/usr/lib/linux-image-$KV/rockchip); X=$(mktemp -d)
  for o in lumi-audio lumi-uart; do dtc -q -@ -I dts -O dtb -o $X/$o.dtbo radxa/$o.dts; done
  fdtoverlay -i $D/rk3566-radxa-zero-3w-aic8800ds2.dtb -o "$R"/boot/firmware/lumi.dtb $D/overlays/radxa-zero3-rpi-camera-v1.3.dtbo $X/lumi-audio.dtbo $X/lumi-uart.dtbo
  fdtoverlay -i $D/rk3566-radxa-zero-3w-ap6212.dtb -o "$R"/boot/firmware/lumi-ap6212.dtb $D/overlays/radxa-zero3-rpi-camera-v1.3.dtbo $X/lumi-audio.dtbo $X/lumi-uart.dtbo   # older board revision (Wi-Fi AP6212): point extlinux's fdt at this one
  printf 'default lumi\ntimeout 0\nmenu title Lumi OS\nlabel lumi\n  kernel /Image\n  initrd /initrd.img\n  fdt /lumi.dtb\n  append root=PARTUUID=6d6f6d6f-0000-4000-8000-000000000012 rootfstype=ext4 fsck.repair=yes rootwait console=tty3 quiet loglevel=3 logo.nologo vt.global_cursor_default=0 consoleblank=0 splash plymouth.ignore-serial-consoles\n' > "$R"/boot/firmware/extlinux/extlinux.conf
  mkdir -p "$R"/etc/kernel/postinst.d "$R"/etc/initramfs/post-update.d
  install -m 755 radxa/zz-lumi-boot "$R"/etc/kernel/postinst.d/zz-lumi-boot; install -m 755 radxa/zz-lumi-boot "$R"/etc/initramfs/post-update.d/zz-lumi-boot
  chroot "$R" /etc/kernel/postinst.d/zz-lumi-boot
  # u-boot binaries: extracted from the Radxa package; build.sh writes them to the start of the SD card (not left in the image rootfs)
  (cd "$R"/tmp && chroot "$R" sh -c 'cd /tmp && apt-get download -q u-boot-rk2410' >&2); dpkg-deb -x "$R"/tmp/u-boot-rk2410_*.deb $X/ub; rm -f "$R"/tmp/*.deb
  mkdir -p "$R"/usr/lib/lumi-uboot; cp $X/ub/usr/lib/u-boot/radxa-zero3/idbloader.img $X/ub/usr/lib/u-boot/radxa-zero3/u-boot.itb "$R"/usr/lib/lumi-uboot/; rm -rf $X
  rm -f "$R"/boot/System.map-*
else
  echo 'LABEL=rootfs / ext4 defaults,noatime 0 1' > "$R"/etc/fstab
  printf 'LUMI_SHARE_URL=https://emulate.avenpa.com/share\n' >> "$R"/etc/lumi.conf   # phones cannot reach the emulator directly: emu/view.mjs relays uploads through the public address. The Google-link relay is the same as on a real device
  cp emu/lumi-proxy.socket emu/lumi-proxy.service "$R"/etc/systemd/system/; chroot "$R" systemctl enable lumi-proxy.socket
  chroot "$R" update-initramfs -c -k all
fi
[ -n "$SUF" ] && sed -i "s#/latest.json#/latest$SUF.json#" "$R"/etc/lumi.conf   # each architecture has its own bundle (lumi-face)
# Open-source obligations (GPL/LGPL written source offer, third-party notices): exact package version list + notices. build.sh keeps each package's copyright file (path-include)
# /usr/share/doc is not deleted here. The same notices are in the app bundle (release.sh), so OTA leaves them in /opt/lumi/current
D="$R"/usr/share/doc/lumi; install -d -m 755 "$D"
install -m 644 legal/SOURCE-OFFER.txt legal/THIRD-PARTY.txt legal/NOTICE "$D"/
{ printf '# Lumi OS %s (%s%s) 꾸러미 목록: 이름, 버전, 아키텍처, 소스 꾸러미, 소스 버전 (탭으로 나눔)\n' "$(cat ../VERSION)" "$T" "$SUF"
  chroot "$R" dpkg-query -W -f '${Package}\t${Version}\t${Architecture}\t${source:Package}\t${source:Version}\n' | sort; } > "$D"/packages.txt
chmod 644 "$D"/packages.txt
chroot "$R" dpkg-query -W -f '${Package}=${Version}\n' > versions-$T$SUF.lock
