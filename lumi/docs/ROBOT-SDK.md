# Lumi robot SDK

Lumi is **face, conversation and AI assistant software**. The body (wheels, joints, sensors) can be any board that implements the interface (HAL) below. On the Lumi side the code is one file, `robot.mjs`; on the body side you need a few one-line JSON messages.

```
 speech/UI/AI  ──►  server.mjs (srv/)  ──►  robot.mjs (safety rules)  ──►  driver  ──►  body (Arduino, ESP32, ROS, your board)
 ("go forward")     /api/robot/*            speed cap, command TTL, e-stop   sim|serial|http|file
```

## 1. Enabling it
`data/robot.json` (or the environment variable `LUMI_ROBOT='{"driver":"sim"}'`):

| Key | Meaning | Default |
|---|---|---|
| `driver` | `sim`, `serial`, `http`, `file`, or `base` (pogo-UART body under the head, see [BASE-MODULE.md](BASE-MODULE.md)) | none (no body) |
| `maxSpeed` | Speed cap 0.05 to 1 (multiplied into every command) | 0.5 |
| `ttl` | Command lifetime in ms (the robot stops by itself if no follow-up arrives) | 500 |
| `ai` | If `true`, the AI (for example "go forward") may move the body | off |
| `path`/`baud` | serial: device (`/dev/ttyUSB0`) and speed | 115200 |
| `url`/`token` | http: robot address and Bearer token | |

Once a body is connected, the app list gets a **Robot** view (direction buttons, emergency stop, sensors, LED, joints).

## 2. Commands (Lumi to body), values always -1..1
| Command | JSON | Description |
|---|---|---|
| Drive | `{"t":"drive","lin":0.2,"ang":0}` | `lin` forward (+) / backward (-), `ang` turn left (+) / right (-). **`maxSpeed` is already multiplied in** |
| Joint | `{"t":"servo","id":"head","pos":0.5}` | Only ids listed in `caps.servos` |
| LED | `{"t":"led","rgb":[255,0,0]}` | Only when `caps.led` is present |

Stopping is sent as `drive` 0,0. If the next `drive` does not arrive within `ttl`, Lumi sends 0,0 by itself. (It is safest to make the body also stop after more than 1 second without a command.)

## 3. State (body to Lumi)
- Serial: one JSON object per line (`\n`). Announce capabilities with `{"t":"hello","caps":{"drive":true,"led":true,"servos":["pan"],"sensors":["distance_cm"]}}` and report state with `{"t":"state","distance_cm":23.5,"battery":88}`.
- HTTP: Lumi fetches JSON (`{"battery":88,"caps":{...}}`) with `GET {url}/state` every 0.5 seconds and sends commands with `POST {url}/cmd`.
- Sensor names are free-form (numbers or strings). Common names: `distance_cm` (front distance), `battery` (%), `bump` (0/1). The robot view shows whatever is reported.

## 4. Your own driver (file)
Put the file at `data/drivers/mine.mjs` and set `{"driver":"file","path":"mine.mjs"}`. Files outside `data/drivers/` are rejected.
```js
export default (opts) => ({
  name: 'mine', caps: { drive: true },
  open(emit) { emit({ connected: true }); },     // report state with emit({sensor: value})
  send(m) { /* m = {t:'drive'|'servo'|'led', ...}: translate to your board's protocol */ },
  close() {},
});
```
Examples are in `docs/examples/` (Arduino serial, ESP32 HTTP, GPIO driver).

## 5. Safety (the same rules for drivers, the AI and the UI, enforced by `robot.mjs`)
1. Speed cap `maxSpeed`.
2. Command lifetime `ttl` (the robot stops by itself if the UI freezes or the user lets go).
3. **Emergency stop** `{"t":"estop"}`: all commands are rejected until `reset` is sent.
4. AI movement must be enabled with `ai:true`, happens only when the user asked for it, and lasts at most 3 seconds at a time.

These software safeguards **do not replace a hardware emergency stop.** For robots with large wheels, always fit a physical switch that cuts power.

## 6. Developing without a body
`{"driver":"sim"}` is a virtual robot in a 4x3 m room (walls, collisions, battery, distance sensor). The robot view in the web demo uses this driver.
Tests: `node test/robot.test.cjs` (virtual, serial with a fake tty, HTTP, your own driver, speech to command) and `node test/robot-ui.test.cjs` (UI).

## 7. Writing an app
A UI app (view) is a `<section class=card id=name>` in `index.html` plus that view's JavaScript. `robot-ui.js` is the smallest real example: an app-list button (`data-card`), `OPEN.<name>` for what to do when opened, and `post('/api/...')` to call the server. Actions the AI can invoke are added as tags in `ai.mjs` (for example `<move>`).
