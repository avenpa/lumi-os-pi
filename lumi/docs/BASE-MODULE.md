# Base module (wheels)

An optional add-on that docks to the pogo pins under the head. The head is used unchanged; a wheeled body is docked to the pogo pads on its underside. Without the base it is a desk assistant; with it, a rolling robot. No physical motor or body has been built or tested: the spec and firmware were tested only against a fake serial port.

## 1. Docking face
- Six pogo pads, 2.54 mm pitch, 2x3, centered on the underside of the head and 15 mm back: **column 1 5V/5V, column 2 GND/GND, column 3 TX/RX** (3.3 V logic). The pads are gold-plated PCB; the **spring pogo pins are on the base side**.
- Eight N42 magnets (4 in the head, 4 in the base; Ø5×2 mm each, and 4 more on the outside) and two alignment pin holes (asymmetric, so it cannot be docked backwards).
- Power: two 5 V pads give about 2 A at most (assuming 1 A per spring pin). `hwsim.mjs` calculates the head-side margin (design target: motor and servo peak total below about 1.5 A).

## 2. Connection (head Pi 5 to base board)
Pi 5 GPIO14 (TX) and GPIO15 (RX) go to the pogo TX and RX. The image enables `/dev/ttyAMA0` with `dtparam=uart0=on`, and the `lumi` user is in the `dialout` group. (Not yet tested on real hardware: if the path differs on a Pi 5, put the right one, `/dev/serial0` or `ttyAMA0`, in `path`.)
`data/robot.json`:
```json
{"driver":"base","maxSpeed":0.5,"ai":false}
```
- `base` = pogo UART serial plus dock detection. If the base sends no line for 3 seconds (`timeout`), because the head was lifted or power is off, the state becomes **disconnected** and `drive` is rejected. It recovers automatically when docked again.
- Communication uses the serial protocol in [ROBOT-SDK.md](ROBOT-SDK.md) (one JSON object per line, 115200 baud). When the base announces its capabilities with `hello`, the robot UI adapts to them.

## 3. Base parts (estimated cost roughly $25-35)
| Part | Spec | Notes |
|---|---|---|
| Board | RP2040 Zero or ESP32-C3 SuperMini | 3.3 V UART, firmware `examples/lumi-base.ino` |
| Motor driver | DRV8833 | 5 V input |
| Motors | 2x N20 gear motor, 6 V | Run at 5 V (lower speed). Stall current is high, so the firmware caps PWM |
| Wheels | About 40 mm diameter x 2, plus a caster or skid | |
| Cliff sensors | 2x TCRT5000 IR | The **base itself** stops at a desk edge |
| Docking | 6 spring pogo pins, 8 magnets, alignment pins | |
| Body shell | 3D printed | A decorative body (88x30x64 mm), lid and wheels exist and fit the head underside. Wheels are fixed with set screws and the inside is empty. The motor and board mounting and the wheel-axle-to-motor coupling are **not designed yet** (it is unverified whether the parts above fit in 88x30x64 mm) |

## 4. Safety
- The base firmware **stops by itself after 1 second without a command**, and blocks forward motion if the cliff sensors see no floor (independent of the Pi and the AI).
- The head's emergency stop is software only. If the robot will roll anywhere other than a desk, or near people, fit a **physical switch** that cuts base power.
- Power is shared across two pogo pins, so a larger motor can melt them. Stay under 2 A.
