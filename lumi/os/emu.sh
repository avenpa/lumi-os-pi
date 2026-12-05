#!/bin/bash
# Lumi OS emulator: boots the ./build.sh emu output in QEMU virt (aarch64, 2 cores, 1 GB like a Pi 5). No KVM on arm64, so TCG (slow).
# Ports can be changed with PORT (device server), SHARE and WWW (avoid 8791 and 8792, which the tests use, for a long-running instance).
# Device server -> host 127.0.0.1:${PORT:-8792}; phone upload (device 8793) -> 127.0.0.1:8793 (view.mjs exposes it at <public address>/share); update folder out/www -> 10.0.2.2:8791 from inside the guest.
# Display: VNC websocket 127.0.0.1:5701 (served by emu/view.mjs), plus screendump through the QEMU monitor (out/$E/mon.sock). Boot log: out/$E/console.log
# Sound: the guest has an audio device (HDA) but its output goes nowhere (audiodev none).
# DEBUG=1 opens a test root shell on the serial socket (out/$E/serial.sock). Real device images do not have it.
set -euo pipefail; cd "$(dirname "$0")/out"
# ARCH=amd64: on an x86 PC with KVM (fast). The image is out/emu-amd64, built by ARCH=amd64 ./build.sh emu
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
