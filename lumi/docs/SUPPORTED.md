# Support status (facts only)

| Item | Status | Evidence |
|---|---|---|
| Screen, conversation, apps (web UI) | Tested | Automated tests under `test/`, web demo |
| Emulator image (QEMU, arm64 and x86) | Boot and run tested | `os/emu.sh` |
| Raspberry Pi 5 image | **Build only**; booting on a real board has not been tested | `os/build.sh pi` |
| Raspberry Pi 4, 400, CM4, 3B+ (same Pi image) | Firmware (`start4.elf`, `fixup4.dat`) and dtbs are included. Only a QEMU raspi4b boot was checked; **no real board tested** | `os/customize.sh`, `os/pi/config.txt` (`[pi4]`, `[pi3]`) |
| Virtual robot (sim) | Tested | `test/robot.test.cjs`, `test/robot-ui.test.cjs`, web demo |
| Serial driver | Protocol tested against a fake tty; **no real board tested** | `test/robot.test.cjs` |
| HTTP driver | Protocol tested against a local server; **no real board tested** | `test/robot.test.cjs` |
| Base module (wheels, pogo-pin docking) | Draft spec and firmware only; **no physical unit**. A decorative body shell exists, but the motor mounting is not designed yet | `docs/BASE-MODULE.md`, `test/robot.test.cjs` (including dock disconnect) |
| Driving real motors or servos | **Not tested** | No drive hardware available |
| Other boards (Jetson, Orange Pi, ...) | **Not supported.** Images exist only for Raspberry Pi 5 and Zero 2 W (plus 4, 400, CM4, 3B+ untested) and Radxa Zero 3W | |
| ROS | Not supported directly; it can be attached through the HTTP driver | |

"Any robot" means: if you implement the hardware abstraction (HAL) described in `docs/ROBOT-SDK.md`, it attaches. Only the rows marked "Tested" above have been exercised. Please report results from real boards and motors as issues.
