#!/bin/bash
# Take an emulator screenshot: tools/shot-emu.sh out.png  (QEMU monitor screendump -> PNG)
cd "$(dirname "$0")/.."; python3 -c "
import socket,time
s=socket.socket(socket.AF_UNIX); s.connect('out/emu/mon.sock'); time.sleep(.3); s.recv(4096)
s.send(b'screendump /tmp/lumi-emu.ppm\n'); time.sleep(2)"
python3 tools/ppm2png.py /tmp/lumi-emu.ppm "${1:-/tmp/lumi-emu.png}"
