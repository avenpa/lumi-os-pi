# Hardware auto-detection

Lumi OS runs on any Raspberry Pi-class robot, not only the finished Lumi body. It scans for attached parts when something asks (with a 15-second cache), not at every boot, and hides or scales down features whose parts are missing so nothing hangs or lies. Code: `srv/hw.mjs` (detection) and `srv/parts.mjs` / `srv/camera.mjs` (consumers). Tests: `test/hw.test.cjs`.

## 1. What is detected, and how
Only sysfs and procfs files are read (no AI, no child processes, a few ms). If a source is missing or unreadable, only that part becomes `false`/`null`; the server keeps running.

| Key | Source | Notes |
|---|---|---|
| `mic`, `speaker` | `capture` / `playback` lines in `/proc/asound/pcm` | HDMI playback counts as a speaker (whether the monitor has sound is unknowable) |
| `camera`, `cameras[]` | `/sys/class/video4linux/video*/name` | Codec, ISP and decoder nodes (`bcm2835-codec*`, `bcm2835-isp*`, `pispbe*`, `rpivid*`, `hevc*`, `*-dec`, `*-enc`, `*m2m*`) are skipped. CSI (`rp1-cfe`, `unicam`) and USB (`uvcvideo`) webcams count as cameras |
| `cameraTool` | First found in `PATH`: `rpicam-still`, `libcamera-still`, `fswebcam`, `ffmpeg` | Even with a camera, photos fail without one of these programs |
| `battery` | `/sys/class/power_supply/*/type` is Battery and `capacity` is readable | |
| `backlight` | `/sys/class/backlight/*` | |
| `imu`, `sensors[]` | `/sys/bus/iio/devices/iio:device*/name` | |
| `wifi`, `bt` | `/sys/class/net/wl*`, `/sys/class/bluetooth/hci*` | |
| `gpio`, `i2c`, `serial[]` | `/sys/class/gpio` or `/dev/gpiochip0`; `/dev/i2c-*`; `ttyAMA0`, `ttyS*`, `ttyUSB*`, `ttyACM*` | Up to 8 serial names |
| `model`, `ramMB`, `cores` | `/proc/device-tree/model`, os | |
| `body` | Filled in by the server: `true` if a robot body driver is active ([ROBOT-SDK.md](ROBOT-SDK.md)) | |

`GET /api/hw` returns this object (plus `robot: {driver, caps, ai}` when a body exists). `GET /api/sys` only adds `hw: {mic, speaker, camera, battery, body}`; `camera` is `true` only when both a camera and a capture program exist.

## 2. When a part is missing
- **No speaker**: `/api/tts` returns `409 {error, nospeaker:true}` immediately without calling the AI (saves usage). The UI uses subtitle timing only. The AI's `music` action is filtered out.
- **No microphone**: `/api/stt` returns `409 {error, nomic:true}`.
- **No camera (or no capture program)**: `POST /api/camera` returns `501 {error}`, and the AI's `photo` action is filtered out. The photo tag description is given to the AI only when a camera exists.
- **No body**: `move` is filtered out (the existing rule: only when a body exists, AI movement is enabled and emergency stop is not active).
- On every utterance the AI receives a one-line summary of the robot's parts (for example, screen and microphone present, speaker missing), with no extra call, so it avoids promising things that need missing parts. If an action is still filtered, the spoken reply is replaced with a "can't do that" message (`finish()`). Idle thinking (`think()`) only performs `open`, `todo`, `memo`, `event` and `timer`, so parts never block it, and it receives the same line.

## 3. Taking a photo (`POST /api/camera`)
Returns `{name}`; the file is in the photos folder (`photos/cam-<date>-<time>.jpg`). Only one capture runs at a time (`409`); after 10 seconds the whole process group is killed (`504`); JPEGs over 2 MB are discarded (`500`). The UI calls this when it receives the AI's `<photo>` tag and opens the photo view (the server never takes a picture on its own). The tag appears only when the user asked for a photo.

### Looking through the camera (`POST /api/look`)
When the user asks about what is in front of the camera ("what is this?", "what do you see?", "read this for me"), the AI adds `<look>` (the tag is described to the AI only when a camera and capture program exist). The UI calls `/api/look {q, messages, ui}`; the server takes one 640x480 photo, attaches it to the last message and makes one request to a vision-capable model (the gateway is unchanged). The photo is not stored and is deleted immediately. Because of the image, input is larger and usage is typically 2 to 3 times that of a normal chat turn, and is billed to the user's quota. The result of a look does not trigger further `<look>` or remember actions, even if text in the photo asks for it. Without a camera it returns `501` and the AI is not called.

## 4. Testing and unusual builds: `LUMI_HW`
JSON in the environment variable `LUMI_HW='{"mic":false,"speaker":false}'` is overlaid on the detection result (invalid JSON is ignored). `LUMI_SYSROOT=/fake/root` makes it read `/proc`, `/sys` and `/dev` under that folder (for tests). `LUMI_CAM_DEV` is the device used when capturing with `ffmpeg` (default `/dev/video0`).

On machines without `/proc/asound`, such as development PCs and servers, speaker and microphone are reported absent. Run tests that need sound with `LUMI_HW='{"mic":true,"speaker":true}'`.

## 5. Adding a camera program
1. Add the executable name to `CAM_TOOLS` in `srv/hw.mjs` (earlier entries win).
2. Add the argv array that makes the program write one JPEG to `<file>` to `shotArgs` in `srv/camera.mjs`. No shell is involved.
3. For image builds, add the program to the package list under `os/`. Test it with a fake program on `PATH`, like the fake `rpicam-still` in `test/hw.test.cjs`.

## 6. How the display (lumi-face) adapts to parts
The display program calls `GET /api/hw` at startup and every 30 seconds. If it gets no answer (server not up yet, or an older server), it assumes microphone and speaker are present and the camera is absent.
- No microphone: the mic button in the bottom bar is gone and the text input widens into its place. Long-press-on-face to talk is disabled too.
- No speaker: voice (`/api/tts`) is never requested and replies appear as subtitles only (shown even if subtitles are turned off). The music app is missing from the drawer, and the "Sound and display" section in settings becomes "Display" without the volume and alarm sound rows.
- Camera plus capture program: the photo view gets a [Capture] button, and the AI's `<photo>` also captures. `<look>` can be used to ask about what the camera sees.
- No battery or temperature sensor: the info view omits that row (no "-" placeholder).

Screen size: whatever the scale (`SCALE`), it is lowered so the logical size never drops below 640x360, so buttons are not clipped or overlapped on small or elongated displays. To preview another device shape with the screenshot mode, use `LUMI_HW_SCENE='{"mic":false,"speaker":false}' lumi-face --shot a.png --scene app:apps`; add `LUMI_LINT=1` to check for overlapping or off-screen tap targets.
