# Lumi OS for Raspberry Pi

A Linux image that boots straight into Lumi: two eyes on the screen, a few apps, and a voice you talk to. No desktop and no browser on the device: the screen is a C++ program drawing to DRM/KMS.

<p align="center">
  <img src="docs/face.png" width="640" alt="Lumi's eyes on the face screen">
</p>

| Apps | Timer |
|---|---|
| <img src="docs/apps.png" width="400"> | <img src="docs/timer.png" width="400"> |

## Status

This is a source release, as is.

- Version 0.2.10. Avenpa does not ship images or over-the-air updates for it. You build the image yourself. See [CHANGELOG.md](CHANGELOG.md).
- What was tested is in [lumi/docs/SUPPORTED.md](lumi/docs/SUPPORTED.md). In short: the QEMU emulator image boots and runs; the Raspberry Pi 5 image was built but has not booted on a real board; Pi 4, 400, CM4 and 3B+ were booted only in QEMU (`raspi4b`); motors and servos were never driven.
- Talking to Lumi, Google sync and updates went through Avenpa's servers. The update server is gone, and the AI on a Pi was not checked after 2026-12-05.
- Comments and docs are in English. The device's own words are in Korean and English (`L('한국어', 'English')` in the server, `tr()` in the screen program).

## What is in it

- **Eyes**: moods (happy, sleepy, curious, ...), blinking, gaze, reactions to touch. The eye engine exists in JavaScript (`lumi/eyes.js`) and C++ (`lumi/face/eyes.cpp`), and a test compares their pixels.
- **Apps**: chat, timer and stopwatch, alarms, notes, to-do, calendar, music, photos, mail, Drive, a web reader, a terminal, an info page.
- **Device server** (`lumi/server.mjs`, `lumi/srv/`): Node with no dependencies, listening on 127.0.0.1 only.
- **OS image** (`lumi/os/`): Raspberry Pi OS (Debian trixie, arm64) with only the packages Lumi needs, built with `mmdebstrap`; signed updates with rollback; a guard service; QEMU images for testing.
- **Robot body SDK** (`lumi/robot.mjs`, [docs](lumi/docs/ROBOT-SDK.md)): wheels, servos and LEDs through a simulator, a serial line or HTTP.

## Layout

| Path | What is in it |
|---|---|
| `lumi/server.mjs`, `lumi/srv/` | The device server and its modules |
| `lumi/face/` | The screen program `lumi-face` (C++, DRM/KMS) |
| `lumi/index.html`, `lumi/app.js`, ... | The same screen as a web page, for development and tests |
| `lumi/os/` | Image build, update signing, the emulator ([README](lumi/os/README.md)) |
| `lumi/test/` | Tests that run without a device |
| `lumi/docs/` | Design notes, see below |

## Run it

The web version runs anywhere with Node 22:

```sh
cd lumi
LUMI_DATA=/tmp/lumi-data node server.mjs   # http://127.0.0.1:8790
test/run.sh                                 # all tests that need no device and no AI
```

Build an image (on an arm64 Linux host, `sudo` for `mmdebstrap`):

```sh
cd lumi
./os/build.sh pi      # os/out/lumi-<version>-pi.img.xz for Raspberry Pi 5, Zero 2 W (and 4, 400, CM4, 3B+, untested)
./os/build.sh emu     # an image for QEMU, then ./os/emu.sh
```

To sign your own updates, make an ed25519 key, put its public half in `lumi/os/files/usr/lib/lumi/update.pub` and point `LUMI_UPDATE` in `lumi/os/files/etc/lumi.conf` to where you host `latest.json`. See `lumi/os/release.sh`.

## Documentation

| | |
|---|---|
| [Software guide](lumi/docs/GUIDE.md) | What is where: the server modules, the screen program, the web UI, how to add an app or an API route. Start here. |
| [OS image](lumi/os/README.md) | Building images, displays and audio, the emulator, signed updates and rollback, the guard. |
| [Support status](lumi/docs/SUPPORTED.md) | What has been tested and what has not. |
| [Hardware detection](lumi/docs/HARDWARE.md) | How the device finds its screen, audio, sensors and motors. |
| [Robot SDK](lumi/docs/ROBOT-SDK.md) | Wheels, servos and LEDs through the sim, serial or HTTP drivers, with [examples](lumi/docs/examples). |
| [Base module](lumi/docs/BASE-MODULE.md) | A draft spec for a wheeled base with pogo-pin docking. |
| [Smart home](lumi/docs/SMART-HOME.md) | The Home Assistant link. |
| [Lumi docs](https://docs.avenpa.com/open-source/pi/) | An overview on the web, next to the Lumi user guide. |

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md). Reports from real boards are the most useful thing right now.

## License

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). A built image also contains the Linux kernel and Debian / Raspberry Pi OS packages under their own licences (GPL, LGPL and others). If you distribute an image, those licences' duties are yours; `lumi/os/legal/` and `lumi/os/tools/sources.sh` help with them.

"Lumi" and the Lumi eyes are how Avenpa's own product looks. The code is yours to use under the license. Please give your own product its own name.
