#!/bin/bash
# Lumi OS 에뮬레이터: ./build.sh emu 결과를 QEMU virt(aarch64, 2코어, Pi 5 와 같은 1GB)로 띄운다. KVM 이 없어 TCG(느림).
# 포트는 PORT(기기 서버)·SHARE·WWW 로 바꿀 수 있다(상시로 띄울 땐 시험이 쓰는 8791·8792 를 피한다)
# 기기 서버 -> 이 서버 127.0.0.1:${PORT:-8792}, 폰에서 올리기(기기 8793) -> 127.0.0.1:8793(view.mjs 가 <공개 주소>/share 로), 업데이트 폴더 out/www -> 기기 안에서 10.0.2.2:8791
# 화면: VNC 웹소켓 127.0.0.1:5701(emu/view.mjs 가 emulate.avenpa.com 으로), QEMU 모니터(out/$E/mon.sock)에 screendump. 부팅 기록: out/$E/console.log
# 소리: 기기 안엔 소리 장치(HDA)가 있지만 나가는 곳은 없다(audiodev none)
# DEBUG=1: 시험용 root 셸을 시리얼(out/$E/serial.sock)에 연다. 실제 기기 이미지에는 없다
set -euo pipefail; cd "$(dirname "$0")/out"
# ARCH=amd64: x86 PC 에서 KVM 으로(빠름). 이미지는 ARCH=amd64 ./build.sh emu 가 만든 out/emu-amd64
ARCH=${ARCH:-arm64}; SUF=${ARCH/#arm64/}; SUF=${SUF:+-$SUF}; E=emu$SUF
if [ $ARCH = amd64 ]; then CON=ttyS0; QEMU=(qemu-system-x86_64 -M q35 -smp 2); [ -w /dev/kvm ] && QEMU+=(-accel kvm -cpu host) || QEMU+=(-accel tcg -cpu max)
else CON=ttyAMA0; QEMU=(qemu-system-aarch64 -M virt -cpu max,pauth=off,sve=off,sme=off -smp 2); fi
python3 -m http.server ${WWW:-8791} --bind 127.0.0.1 -d www$SUF >/dev/null 2>&1 & trap "kill $!" EXIT
"${QEMU[@]}" -m 1024 -nodefaults \
  -kernel $E/vmlinuz -initrd $E/initrd.img -append "root=LABEL=rootfs rw console=$CON quiet loglevel=3 logo.nologo vt.global_cursor_default=0 splash plymouth.ignore-serial-consoles${DEBUG:+ systemd.debug_shell=$CON}" \
  -drive file=$E/disk.img,if=virtio,format=raw \
  -netdev user,id=n,hostfwd=tcp:127.0.0.1:${PORT:-8792}-:8080,hostfwd=tcp:127.0.0.1:${SHARE:-8793}-:8793 -device virtio-net-pci,netdev=n \
  -device virtio-gpu-pci,xres=960,yres=544 -device virtio-tablet-pci -device virtio-keyboard-pci \
  -audiodev none,id=snd0 -device intel-hda -device hda-duplex,audiodev=snd0 -vnc 127.0.0.1:1,websocket=127.0.0.1:5701 \
  $([ "${DEBUG:-}" ] && echo "-serial unix:$E/serial.sock,server,nowait" || echo "-serial file:$E/console.log") -monitor unix:$E/mon.sock,server,nowait -display none
