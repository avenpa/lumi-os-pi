#!/bin/bash
# build.sh 가 mmdebstrap 안에서 부른다: rootfs($1) 를 루미 기기로 꾸민다. $2 = pi|emu|radxa, $3 = 앱 묶음(release.sh), $4 = 아키텍처 꼬리표(-amd64, arm64 면 비움)
set -euo pipefail
R=$1 T=$2 APP=$(realpath "$3") SUF=${4:-}; cd "$(dirname "$0")"
cp -r files/. "$R"/
ln -sf /usr/share/zoneinfo/Asia/Seoul "$R"/etc/localtime; echo Asia/Seoul > "$R"/etc/timezone   # 알람·일정·잠 시각은 한국 시간
echo lumi > "$R"/etc/hostname; printf '127.0.0.1 localhost\n127.0.1.1 lumi\n' > "$R"/etc/hosts
: > "$R"/etc/machine-id                                  # 기기마다 첫 부팅 때 새로
rm -f "$R"/etc/ssh/ssh_host_*                             # SSH 호스트 키도 기기마다(ssh 켤 때 만든다)
chroot "$R" groupadd -f netdev; chroot "$R" groupadd -f input; chroot "$R" groupadd -f render
chroot "$R" useradd -m -u 1000 -s /bin/bash -G netdev,sudo lumi   # 비밀번호 없음 = 잠김(sudo 는 SD 카드 ADMIN_HASH 로 관리자 비밀번호를 정한 뒤부터). 장치 그룹은 사용자에 안 붙이고 서비스마다(SupplementaryGroups): 서버·AI 명령은 터치(input)를, 화면은 시리얼(dialout)을 못 연다
chmod 440 "$R"/etc/sudoers.d/lumi; mkdir -m 700 "$R"/var/lib/lumi-os; cat ../VERSION > "$R"/var/lib/lumi-os/applied   # 이미지에 든 OS 부분 = 이 버전
chroot "$R" usermod -p '*' root
chroot "$R" /usr/lib/lumi/pam-sudo   # sudo 비밀번호 틀린 횟수 제한(pam_faillock). 실패해도 이미지는 만든다
install -d -o 0 -g 1000 -m 1775 "$R"/opt/lumi; install -d -o 1000 -g 1000 "$R"/opt/lumi/releases "$R"/var/lib/lumi "$R"/var/lib/lumi/data "$R"/var/lib/lumi/music "$R"/var/lib/lumi/photos   # 음악·사진: 업데이트로 안 바뀌는 곳
mkdir "$R"/opt/lumi/factory; tar -xzf "$APP" -C "$R"/opt/lumi/factory    # 공장 버전: root 것, 업데이트가 못 지운다
ln -s /opt/lumi/factory "$R"/opt/lumi/current; chown -h 1000:1000 "$R"/opt/lumi/current
chroot "$R" systemctl enable lumi lumi-face lumi-guard lumi-passwd.socket lumi-tune.socket lumi-tune-boot lumi-secupdate.timer ssh NetworkManager systemd-timesyncd
chroot "$R" systemctl disable NetworkManager-wait-online.service || true
chroot "$R" systemctl mask getty@tty1.service serial-getty@.service apt-daily.timer apt-daily-upgrade.timer e2scrub_all.timer fstrim.timer
if [ $T = pi ]; then
  printf 'LABEL=bootfs /boot/firmware vfat defaults 0 2\nLABEL=rootfs / ext4 defaults,noatime,x-systemd.growfs 0 1\n' > "$R"/etc/fstab
  sed -i 's/^ROTATE=normal$/ROTATE=auto/; s/^SCALE=1.5$/SCALE=auto/' "$R"/etc/lumi.conf   # 한 이미지로 OLED판·기본판: 화면 모양을 보고 돌림·배율을 고른다(lumi-face)
  mv "$R"/etc/lumi.conf "$R"/boot/firmware/lumi.conf; ln -s /boot/firmware/lumi.conf "$R"/etc/lumi.conf
  echo 'console=tty3 root=PARTUUID=6d6f6d6f-02 rootfstype=ext4 fsck.repair=yes rootwait quiet loglevel=3 logo.nologo vt.global_cursor_default=0 consoleblank=0 splash plymouth.ignore-serial-consoles' > "$R"/boot/firmware/cmdline.txt
  cp pi/config.txt "$R"/boot/firmware/config.txt
  cp pi/lumi-grow.service "$R"/etc/systemd/system/; chroot "$R" systemctl enable lumi-grow
  chroot "$R" update-initramfs -u -k all                  # 부팅 화면(plymouth 루미 테마)을 initramfs 에
  # Pi 5 는 EEPROM 부트로더가 kernel_2712.img 를 바로 읽고, Zero 2 W·3B+ 는 SD 의 bootcode.bin → start.elf(+fixup.dat), Pi 4·400·CM4 는 EEPROM → start4.elf(+fixup4.dat) 가 kernel8.img 를 읽는다.
  # 그것 말고 다른 판(cd·db·x) start*.elf·fixup, 이 보드들 말고 다른 dtb, 그 원본(apt 로 커널 올릴 때만 씀)은 뺀다. Pi 4·3B+ 도 넣었다: 실물로는 아직 시험 전, QEMU raspi4b 로 커널·initramfs·systemd 까지만 봤다
  find "$R"/boot/firmware -maxdepth 1 \( -name 'start*.elf' ! -name start.elf ! -name start4.elf -o -name 'fixup*.dat' ! -name fixup.dat ! -name fixup4.dat \) -delete
  find "$R"/boot/firmware -maxdepth 1 -name '*.dtb' ! -name 'bcm2712*' ! -name 'bcm2710-rpi-zero-2*' ! -name 'bcm2711-rpi-4-b.dtb' ! -name 'bcm2711-rpi-400.dtb' ! -name 'bcm2711-rpi-cm4.dtb' ! -name 'bcm2711-rpi-cm4-io.dtb' ! -name 'bcm2710-rpi-3-b-plus.dtb' -delete
  rm -rf "$R"/usr/lib/raspi-firmware/*
  [ -s "$R"/boot/firmware/LICENCE.broadcom ] || { echo 'customize: boot 에 LICENCE.broadcom(Broadcom 펌웨어 라이선스)이 없다: 재배포 조건이라 멈춘다' >&2; exit 1; }
  install -m 644 legal/LICENSES.txt "$R"/boot/firmware/LICENSES.txt   # 부팅 칸에서 오픈소스 안내를 바로 볼 수 있게
elif [ $T = radxa ]; then
  # Radxa Zero 3W: 벤더 u-boot(SD 의 섹터 64·16384) → p1 FAT 의 extlinux → Image + initrd + lumi.dtb. lumi.dtb = 보드 dtb + 카메라(OV5647) + 소리(I2S3) + 포고 UART(UART2)
  printf 'LABEL=bootfs /boot/firmware vfat defaults 0 2\nPARTUUID=6d6f6d6f-0000-4000-8000-000000000012 / ext4 defaults,noatime,x-systemd.growfs 0 1\n' > "$R"/etc/fstab
  sed -i 's/^ROTATE=normal$/ROTATE=auto/; s/^SCALE=1.5$/SCALE=auto/' "$R"/etc/lumi.conf
  install -d "$R"/boot/firmware; install -m 644 legal/LICENSES.txt "$R"/boot/firmware/LICENSES.txt
  mkdir -p "$R"/boot/firmware/extlinux; mv "$R"/etc/lumi.conf "$R"/boot/firmware/lumi.conf; ln -s /boot/firmware/lumi.conf "$R"/etc/lumi.conf
  cp pi/lumi-grow.service "$R"/etc/systemd/system/; chroot "$R" systemctl enable lumi-grow
  install -m 644 radxa/radxa-archive-keyring.pgp "$R"/etc/apt/trusted.gpg.d/radxa.gpg   # 벤더 커널 보안 수정을 apt 로(우선순위 100)
  # Wi‑Fi: dkms 가 설치 때 빌드한 AIC8800 모듈을 extra/ 로 옮기고 dkms·헤더·컴파일러는 지운다(이미지 -150MB)
  KV=$(ls "$R"/lib/modules | grep rk356x | tail -1)
  chroot "$R" apt-get install -y -q aic8800-sdio-dkms >&2 || { tail -n 60 "$R"/var/lib/dkms/aic8800-sdio/*/build/make.log >&2; exit 1; }
  ls "$R"/lib/modules/$KV/updates/dkms/aic8800*.ko* >/dev/null   # 빌드가 안 됐으면 여기서 멈춘다
  mkdir -p "$R"/lib/modules/$KV/extra; cp "$R"/lib/modules/$KV/updates/dkms/*.ko* "$R"/lib/modules/$KV/extra/
  chroot "$R" apt-get purge -y -q --auto-remove aic8800-sdio-dkms dkms linux-headers-$KV gcc make libc6-dev bc python-is-python3 python3 >&2
  chroot "$R" depmod $KV
  chroot "$R" update-initramfs -u -k $KV 2>/dev/null || chroot "$R" update-initramfs -c -k $KV
  D=$(ls -d "$R"/usr/lib/linux-image-$KV/rockchip); X=$(mktemp -d)
  for o in lumi-audio lumi-uart; do dtc -q -@ -I dts -O dtb -o $X/$o.dtbo radxa/$o.dts; done
  fdtoverlay -i $D/rk3566-radxa-zero-3w-aic8800ds2.dtb -o "$R"/boot/firmware/lumi.dtb $D/overlays/radxa-zero3-rpi-camera-v1.3.dtbo $X/lumi-audio.dtbo $X/lumi-uart.dtbo
  fdtoverlay -i $D/rk3566-radxa-zero-3w-ap6212.dtb -o "$R"/boot/firmware/lumi-ap6212.dtb $D/overlays/radxa-zero3-rpi-camera-v1.3.dtbo $X/lumi-audio.dtbo $X/lumi-uart.dtbo   # 옛 판(Wi‑Fi AP6212): extlinux 의 fdt 를 이걸로
  printf 'default lumi\ntimeout 0\nmenu title Lumi OS\nlabel lumi\n  kernel /Image\n  initrd /initrd.img\n  fdt /lumi.dtb\n  append root=PARTUUID=6d6f6d6f-0000-4000-8000-000000000012 rootfstype=ext4 fsck.repair=yes rootwait console=tty3 quiet loglevel=3 logo.nologo vt.global_cursor_default=0 consoleblank=0 splash plymouth.ignore-serial-consoles\n' > "$R"/boot/firmware/extlinux/extlinux.conf
  mkdir -p "$R"/etc/kernel/postinst.d "$R"/etc/initramfs/post-update.d
  install -m 755 radxa/zz-lumi-boot "$R"/etc/kernel/postinst.d/zz-lumi-boot; install -m 755 radxa/zz-lumi-boot "$R"/etc/initramfs/post-update.d/zz-lumi-boot
  chroot "$R" /etc/kernel/postinst.d/zz-lumi-boot
  # u-boot 바이너리: Radxa 꾸러미에서 꺼내 build.sh 가 SD 앞부분에 쓴다(이미지 rootfs 에는 안 남김)
  (cd "$R"/tmp && chroot "$R" sh -c 'cd /tmp && apt-get download -q u-boot-rk2410' >&2); dpkg-deb -x "$R"/tmp/u-boot-rk2410_*.deb $X/ub; rm -f "$R"/tmp/*.deb
  mkdir -p "$R"/usr/lib/lumi-uboot; cp $X/ub/usr/lib/u-boot/radxa-zero3/idbloader.img $X/ub/usr/lib/u-boot/radxa-zero3/u-boot.itb "$R"/usr/lib/lumi-uboot/; rm -rf $X
  rm -f "$R"/boot/System.map-*
else
  echo 'LABEL=rootfs / ext4 defaults,noatime 0 1' > "$R"/etc/fstab
  printf 'LUMI_SHARE_URL=https://emulate.avenpa.com/share\n' >> "$R"/etc/lumi.conf   # 폰은 에뮬레이터에 못 닿는다: emu/view.mjs(emulate.avenpa.com)가 올리기를 이어 준다. 구글 연결 중계는 실기기와 같게 lumi.avenpa.com
  cp emu/lumi-proxy.socket emu/lumi-proxy.service "$R"/etc/systemd/system/; chroot "$R" systemctl enable lumi-proxy.socket
  chroot "$R" update-initramfs -c -k all
fi
[ -n "$SUF" ] && sed -i "s#/latest.json#/latest$SUF.json#" "$R"/etc/lumi.conf   # 아키텍처마다 다른 묶음(lumi-face)
# 오픈소스 의무(GPL·LGPL 소스 제공 서면·제3자 고지): 꾸러미 정확한 버전 목록 + 안내문. 각 꾸러미의 copyright 는 build.sh 가 지우지 않고 남긴다(path-include)
# 여기서 /usr/share/doc 를 지우지 않는다. 같은 안내문은 앱 묶음(release.sh)에도 들어가 OTA 로 /opt/lumi/current 에 남는다
D="$R"/usr/share/doc/lumi; install -d -m 755 "$D"
install -m 644 legal/SOURCE-OFFER.txt legal/THIRD-PARTY.txt legal/NOTICE "$D"/
{ printf '# Lumi OS %s (%s%s) 꾸러미 목록: 이름, 버전, 아키텍처, 소스 꾸러미, 소스 버전 (탭으로 나눔)\n' "$(cat ../VERSION)" "$T" "$SUF"
  chroot "$R" dpkg-query -W -f '${Package}\t${Version}\t${Architecture}\t${source:Package}\t${source:Version}\n' | sort; } > "$D"/packages.txt
chmod 644 "$D"/packages.txt
chroot "$R" dpkg-query -W -f '${Package}=${Version}\n' > versions-$T$SUF.lock
