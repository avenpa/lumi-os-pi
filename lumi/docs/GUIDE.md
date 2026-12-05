# Lumi software guide (structure and how to change it)

`lumi/` contains all the software that runs on one robot: the device server (Node, no dependencies), the display program `lumi-face` (C++), the OS image and updates (`os/`), and the web UI files, which are also reused by a separate website project (not included in this repository).
This document covers only "what is where and how to change it".

## 1. Overview

```
 display (lumi-face, C++)  ──HTTP 127.0.0.1:8790──>  server.mjs  ──>  srv/*.mjs  ──>  AI gateway · Google · web
 web UI (index.html...)    ──┘  (tests, website)      route table     features
 guard (root, os/)         ──/api/sys every 10 s──┘
```

| Location | What | Shipped to the device |
|---|---|---|
| `server.mjs` | Device server entry: route table (`ROUTES`), request checks, startup. No feature code | Yes (minified) |
| `srv/` | Device server feature modules (chapter 2) | Yes (minified) |
| `ai.mjs` | Shared part of AI reply building (prompt, tags, regexes, `chat()`), status text shared by device and web (`stateLines`, `weatherLine`), action-cleanup helpers (`saidOk`, `oneShot`, `notInRoutine`, `stepVol`, `lastOpen`) and fences (`fence`, `unfence`). **It also runs in a web Worker, so it must not use `node:` modules** | Yes |
| `robot.mjs` | Body SDK (wheels, servos, LED; drivers sim/serial/file). A website demo can bundle it for browsers (`docs/ROBOT-SDK.md`) | Yes |
| `web.mjs` | Server side of the web version of Lumi. The website build copies it together with `ai.mjs` (after changing it, rebuild and redeploy the website for the change to take effect). Action cleanup and status text use the same `ai.mjs` pieces as the device | No |
| `index.html` `app.js` `apps.js` `i18n.js` `eyes.js` `expressions.js` `clips.js` `brain.js` `qr.js` `robot-ui.js` `vendor/` | Web UI. The device does not use it (the device UI is `face/`). The website reads these exact names and locations, so **do not move them**. `eyes.js` and its neighbors are the reference implementation of `face/eyes.cpp` (change both together) | No |
| `face/` | Device display `lumi-face`: draws directly to DRM (no Wayland, X or Chrome) | Yes (binary) |
| `os/` | Image building, OTA packaging, the guard, and the configuration that goes into the image (`os/README.md`) | Only `os/files` |
| `test/` | Server and shared-JS tests. `test/run.sh` runs them together | No |
| `docs/` | Design documents (this file, hardware detection, smart home, body SDK) | No |
| `data/` `music/` `photos/` | Runtime data of the development server (git-ignored). On a device: `/var/lib/lumi/{data,music,photos}` | n/a |

## 2. Device server `srv/`

Each module is one feature. Modules may import each other, but **at top level (while the module loads) only values from `core.mjs` may be used**: call other modules only inside functions, so a circular import never reads a value that is not created yet.
Anything that runs over time (timers, connections) is wrapped in a `startX()` function that `server.mjs` calls in order at startup.

| Module | Role | Main routes |
|---|---|---|
| `core.mjs` | Foundation: paths (`ROOT`, `DATA`, `HOME`, `VAR`), per-request language (`L`, `RX`, `reqPick`), errors `oops(text, code)`, request bodies `body`/`jbody`, files `read`/`fcached`/`put`, `sh`, `touch`. **Imports no other srv module** | n/a |
| `gateway.mjs` | Calling the AI, `run(model, input)`: only the Avenpa gateway (https `*.avenpa.com`), per-model time limits, 45-second deadline per utterance | n/a |
| `chat.mjs` | Conversation routing `route()`, action cleanup of replies `finish()`, status text `ctx()`, fencing of read text `outside()`, spoken commands `doCmd()`, utterance route table `TALKS` | `/api/chat` `/api/do` `/api/search` `/api/read` `/api/mail` `/api/doc` `/api/memo` `/api/save` `/api/recall` `/api/send` `/api/reply` `/api/look` |
| `safety.mjs` | Handling of suicide and self-harm statements: risk level `riskOf`, model guidance, fixed help text, a one-line voice message (same rules as the web `worker/safety.js`; the 2-day window is stored in `crisis.json`) | n/a |
| `legal.mjs` | Consent to the terms of service and privacy policy: current version (`LEGAL_VERSION`, `legal.json` fetched from the website), `needTerms`, `GET/POST /api/terms`, and `keepTerms` so an old setup copy cannot erase consent | `legal.json` |
| `webread.mjs` | Search (text versions of Naver and DuckDuckGo) and page reading (body chunks) | `/api/page` |
| `safeget.mjs` | Outbound GET: blocks private IPs and DNS rebinding (pinned address), in-screen browser pages | `/api/web` |
| `memory.mjs` | Memory, mood, bond, conversation log (`chat.jsonl`), learning, recall | `/api/memory` `/api/hist` `/api/history` |
| `think.mjs` | Idle thinking: the AI is used only for new mail and next-day preparation (once); everything else (every 10 minutes, end of conversation) uses rules to speak first (`heart.mjs`). Night cleanup (once at sleep time or 3-6 AM): selecting memories, folding personality. Thought journal `thoughts.jsonl` | `/api/think` `/api/thoughts` |
| `heart.mjs` | This user's own Lumi (personality, tone, mood, days together, speaking first): applies the same rules as web Lumi (`persona.mjs`) to the device state `data/_persona.json`. Synced with the account through `_persona` (the later change wins). The system text contains a field that changes only at night; mood goes in `<참고>` | n/a |
| `persona.mjs` | Generated file: a copy of `worker/persona.js` from the web project, not edited by hand. Rules only, no AI calls | n/a |
| `jobs.mjs` | Bundling of delegated jobs (`agent.mjs`) `A` | `/api/tasks` |
| `agent.mjs` | Delegated-job and make engine: shell allowlist `readOnly`, `SAFE`/`SECRET`, isolation of make scripts (bwrap) | n/a |
| `google.mjs` | Google connection (QR, sealed token), tokens, API calls `g()`, proxy calls for the UI (block list `GBLOCK`) | `/api/google` `/api/google/off` `/api/g/...` |
| `gapps.mjs` | Reading and writing mail (send after preview), Drive documents, memos, saving, Google Photos | `/api/mailsend` `/api/g/save` |
| `ring.mjs` | What to say when an alarm, medication, timer or event rings (formal/casual speech, same rules as the ESP32 Lumi) and short replies after ringing (took it = medication log, only 10 minutes, understood; no AI). Replies are kept in `data/rang.json` and synced to the account (dismissing the same notification on the phone, one line in the conversation) | `/api/ring` `/api/ring/answer` |
| `ringtalk.mjs` | Generated file: a copy of `worker/ringtalk.js` from the web project, not edited by hand | n/a |
| `link.mjs`, `wsc.mjs` | One body: the robot joins the same control channel (ctl, WebSocket) as the ESP32 Lumi (`wsc` is a small dependency-free WebSocket client). The web UI controls eyes, sound, brightness, speech, listening and updates, and the eyes react during web conversations. The display reports status every 0.5 seconds and fetches pending commands | `/api/link/poll` |
| `sense.mjs` | Body scan `scan()` (board, display, sound, camera, input, USB, I2C, sensors) and current status `stats()` (per-core %, clocks, temperature, throttling, power, memory, storage, top processes). Reads only sysfs/procfs and never throws | n/a |
| `tune.mjs` | Client for the internal-settings root helper (`/run/lumi-tune.sock` to `/usr/lib/lumi/tune`: get, power, led, rotate, apply). Without the helper, those tools and UI rows are hidden | `/api/tune` |
| `sync.mjs` | Syncing with the account (app data, memory, conversations; every 30 seconds) and computer tasks. The display notices changes through `/api/data/stamp` (every 5 seconds) and rereads. Only shared setting keys (`SHARED_SETUP`) are synced, and when "follow" is off in the web UI, settings are not synced | `/api/pc` |
| `license.mjs` | Device key, license token, and fetching with the token attached, `osFetch` | n/a |
| `update.mjs` | OTA: verify signature, download while hashing (sha256), unpack, check, switch the `current` link; automatic updates | `/api/update` |
| `device.mjs` | Wi-Fi (nmcli), brightness, SSH, factory reset, admin password helper | `/api/net` `/api/bri` `/api/dev` `/api/factory` `/api/admin` |
| `share.mjs` | Uploading from a phone (same Wi-Fi, token URL, 10 minutes) | `/api/share` |
| `camera.mjs` | Taking photos, looking through the camera | `/api/camera` |
| `files.mjs` | Static files (web UI, music and photos only), app data `data/<name>.json` | `/api/data/...` `/api/music` `/api/photos` |
| `term.mjs` | A single terminal (pty via `script`), keeps 64 KB of output | `/api/term` |
| `parts.mjs` | Attached things: body `ROBOT`, parts `HW()` (detected by `hw.mjs`), smart home `HA` (`home.mjs`) | `/api/robot...` `/api/hw` `/api/home` |
| `system.mjs` | One-page device status (what the guard watches) | `/api/sys` |
| `hw.mjs`, `home.mjs` | Hardware detection (sysfs reads only, `docs/HARDWARE.md`) and Home Assistant (`docs/SMART-HOME.md`) | n/a |

A `POST /api/*` that is not in the route table goes to `api()` in `ai.mjs` (speech-to-text and so on); everything else is served as static files.

### The path of one request
1. `handle()` in `server.mjs`: is the Host `127.0.0.1:<port>` or `localhost:<port>`? For POST, is the `x-lumi: 1` header present? Was it not sent by a make script (`A.fromMake`)? For POST, call `touch()`.
2. If the route is device-only (`DEVICE_ONLY`) and this is not a device, return an explanatory message only.
3. Look up `ROUTES`: string routes match exactly, regex routes are tried in order. Method `'GET'` means everything that is not POST.
4. A handler's return value becomes a 200 JSON response. Other code throws `oops(text, code)` or calls `reply(code, value)`. A handler that already answered directly (a stream, for example) returns `DONE`.
5. Thrown errors become JSON `{error}` in one place; network errors are converted to human-readable text.

### Adding a route or feature
- Put the feature in the right `srv/` module as a function and export it, then add one line to `ROUTES` in `server.mjs`. Read the request body with `c.jbody(maxBytes)` (malformed JSON gives 400) and the query with `c.u.searchParams`.
- User-visible text always goes through `L('Korean polite form', 'English')`. `test/i18n.test.mjs` catches Korean characters on the English side.
- Write files with `put(file, text[, 0o600])` (write to a sibling name, then one rename). Only appends (the conversation log) use `appendFileSync`.
- When passing text from outside (web pages, mail, documents, command output) to the AI, wrap it with `outside()` (`< >` inside become `‹ ›`, so the text cannot close the fence). Do the same for values in the display status (`ctx()`). For replies at a step after such text was read (step > 0), `finish()` removes actions such as saving, sending and moving (`AFTER_READ`).
- Device commands run on their own only if they are read-only commands on the allowlist (`readOnly` in `agent.mjs`). Anything else is only typed into the terminal and a person must press Enter.
- New srv files are bundled automatically (`os/release.sh` minifies every `srv/*.mjs`). Using values from another srv module at top level can crash startup through a circular import; do startup work in a `startX()` function.

## 3. Display `face/`
- `main.cpp` (startup, scaling, rotation) to `screen.cpp` (DRM, page flip) to `ui.cpp` (eyes, view transitions, subtitles, bottom bar, Korean 2-set keyboard, conversation) to `apps.cpp` (app drawer and apps).
- `apps.cpp` textually includes `apps-data.inc` (state and server/Google calls), `apps-cards.inc` (drawing app views), `apps-setup.inc` (settings), `apps-tools.inc` (tool apps) and `apps-home.inc` (smart home). They are not compiled separately and share the same static state.
- `talk.cpp` server calls and voice, `media.cpp` sound, photos and QR, `term.cpp` terminal (libvterm), `ext.cpp` apps installed through the terminal, `eyes.cpp` eye engine (pixel-identical to `eyes.js`; `face/eyes.test.cjs` compares them).
- Build with `face/build.sh` (`-s` strips symbols) inside the SDK chroot (`os/out/sdk`, trixie). New shared libraries on the device side must be loaded with `dlopen` (app OTA cannot install packages).
- Render one frame: `face/out/lumi-face --shot a.png --scene welcome:1` (`--taps`; `LUMI_LINT=1` checks overlap and text; `LUMI_HW_SCENE` simulates missing parts).

## 4. OS and updates `os/`
- `build.sh pi|radxa|emu` builds an image (mmdebstrap, sudo); `customize.sh` unpacks the app bundle into `/opt/lumi/factory` and sets the `current` link.
- App bundle `release.sh`: tests, then `face/build.sh`, then server JS minification (`min.mjs`, which removes comments and internal names), then a tar of `VERSION server.mjs ai.mjs robot.mjs srv/ lumi-face os/`, then signing (`latest.json`). It publishes only when `PUBLISH=1`.
- On the device: `/opt/lumi/{factory,releases/<version>,current}` (the app), `/var/lib/lumi/{data,music,photos}` (user data, unchanged by updates), `/var/lib/lumi-os` (root-owned guard records).
- Update flow: `srv/update.mjs` downloads and unpacks, writes `pending.json{prev,next}`, switches the link and exits. systemd starts the new version. The guard `files/usr/lib/lumi/guard` (root) checks that the new version appears in `/api/sys` within 90 seconds; if not, it rolls back to `prev` and records that version in `bad`. If it keeps dying, it falls back to `factory`. For the OS part (`os/`), the guard re-verifies the signature of the `os-part.tgz` that the server handed over and installs it.
- Details: `os/README.md`.

## 5. Tests
```
test/run.sh                 # everything that runs without a device (sequentially; logs in /tmp/lumi-test/<name>.log). /tmp/lumi-test.lock serializes runs
test/run.sh agent os        # selected tests only
```
- The live-AI and Google integration tests (`live`, `google`) are not included in this repository.
- Tests use fixed ports in the 87xx to 89xx range. Long-running servers should avoid that range.
- `face/eyes.test.cjs` needs a prior `face/build.sh`. `test/sync.test.mjs` needs the website repository (set `LUMI_SITE` if it is elsewhere) and is skipped without it.
- Write test output to a file (piping into `tail` can hang because leftover servers keep the pipe open).

## 6. Development server
```
node server.mjs                                         # http://127.0.0.1:8790, data in lumi/data
LUMI_DATA=/tmp/d PORT=8931 LUMI_HW='{"mic":true,"speaker":true}' node server.mjs   # fix the hardware profile (a dev machine has no sound device)
LUMI_ROBOT='{"driver":"sim"}'                           # virtual body
LUMI_AI=http://127.0.0.1:<port>                         # non-device only: a fake or local gateway
```
Environment variables: `LUMI_HOME` (device OS; if set, this is a device), `LUMI_UPDATE` and `LUMI_PUBKEY` (OTA), `LUMI_LOGIN`, `LUMI_URL` and `LUMI_LINK` (login and relay), `LUMI_GAPI` (fake Google), `LUMI_SYNC=1` (sync when not a device), `LUMI_DEBUG` (print AI usage), `LUMI_AI_TSCALE` (shorten AI time limits in tests).
