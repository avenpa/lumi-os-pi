# Smart home (Home Assistant)

The robot turns lights, plugs, fans, air conditioners, curtains, humidifiers, vacuums and scenes on and off. It connects only to [Home Assistant](https://www.home-assistant.io) (Hue, SmartThings, Tuya and Matter devices show up once they are connected to Home Assistant). Code: `srv/home.mjs` (connection, listing, actuation, speech matching), `server.mjs` (`/api/home` and the connect page) and `face/apps-home.inc` (UI). Tests: `test/home.test.cjs` (a fake Home Assistant, no AI).

## 1. Connecting
1. On the robot, open the app drawer > **Smart home** (or Settings > Smart home) and tap **Connect**. A QR code appears with a two-line hint. The URL contains a token, so it is not shown as text.
2. Scan it with a phone on the same Wi-Fi to open a page where you enter the address and token.
   - Address: usually `http://homeassistant.local:8123`
   - Token: Home Assistant > your profile > Security > **Long-lived access tokens** > Create token
3. The robot calls `GET /api/` at that address; if it is Home Assistant and the token works, it saves the credentials.

The address and token are stored only in `data/home-secret.json` (mode 0600). The token is never included in `/api/home` responses, logs or AI prompts. To disconnect, use **Disconnect** at the bottom of the smart-home screen (it deletes the file).

The connect page is served under `/<token>/home` by the same listener as music and photo upload (`0.0.0.0:8793`, token URL, closes after 10 minutes). The device server (127.0.0.1:8790) is still not exposed to the LAN. The page is plain HTTP, so someone sniffing the same Wi-Fi at the moment you paste could see the token (typing a token of more than 180 characters on the on-screen keyboard is impractical, which is why it works this way). If that worries you, create a dedicated token in Home Assistant for the robot after connecting, and delete it when no longer needed.

## 2. What it controls
| Kind | Home Assistant domain | UI | Speech |
|---|---|---|---|
| Lights | `light` | On/off, brightness bar (only for dimmable lights) | "turn off the living room light", "turn off all lights", "set the living room light to 30 percent", "brighter/dimmer" |
| Plugs, switches | `switch`, `input_boolean` | On/off | "turn on the desk plug" |
| Fans, humidifiers | `fan`, `humidifier` | On/off | "turn on the fan" |
| Air conditioners, heating | `climate` | On/off, temperature - / + | "set the AC to 22 degrees", "turn the temperature up" |
| Curtains, blinds | `cover` | Open/close (stop while moving) | "close the curtains" |
| Vacuums | `vacuum` | Start, return to dock | "start the vacuum", "stop the vacuum" |
| Scenes | `scene`, `script` | Tap to run | "movie mode" |

The **Turn all lights off** button at the top of the screen turns off only lights that are on (`POST /api/home {id:"all:light", do:"off"}`). It does not touch plugs or air conditioners (a refrigerator may be plugged in).

Asking "is the living room light on?" returns the current state. English works the same way ("turn off the lights", "set the thermostat to 21 degrees"). The speech patterns themselves are matched in Korean and English.

**Not controlled**: door locks (`lock`), alarm panels (`alarm_control_panel`), garage doors and gates (`cover` with `garage`, `door` or `gate`). They must not be opened by a stray sentence or a mis-tap, so they are never listed. Even if you know an id, `/api/home` cannot act on it (only listed devices can be actuated). Up to 80 devices and 24 scenes are shown.

## 3. By voice (no AI involved)
Smart-home utterances are handled at the very start of `/api/chat` by `say()` in `srv/home.mjs`, matched against device and room names. Because the AI is not called, no quota is used, it is fast, and there is no path for a web page or email that the AI has read to trick it into calling `/api/home`. The token file belongs to the same account (`lumi`) as the commands the AI runs, but scripts created by the AI run inside a filesystem sandbox (bwrap, `sandbox()` in `agent.mjs`) in which `/var/lib/lumi` appears as an empty folder (since 0.1.8; before that only a text check existed). Limitation: on a device where bubblewrap could not be installed (for example offline during an update) only the text check remains, and commands a person types in the terminal are not blocked. If that worries you, create a separate Home Assistant account for the robot that can see only lights and plugs.

- If a device name appears in the sentence verbatim, that device is used ("turn on the living room floor lamp").
- Room name plus kind ("living room lights") selects all of that kind in that room. Room names are read from Home Assistant areas.
- For an unknown room (for example "turn off the master bedroom light" when there is none), it says it could not find it instead of turning off other lights.
- A sentence with neither a kind word nor a device name ("play some music") goes straight to normal conversation without waiting on Home Assistant.
- Long sentences (over 60 characters) and scheduled requests such as "in 10 minutes" are not handled here; they fall through to normal conversation.

## 4. API (on-device only, 127.0.0.1:8790)
- `GET /api/home` returns `{linked:false}` or `{linked:true, host, items:[{id,name,kind,area,ok,on,dim?,bri?,temp?,cur?,min?,max?,step?,pos?,moving?}], scenes:[{id,name}]}`. If Home Assistant is unreachable: `{linked:true, error, items:[]}`. `?fresh=1` skips the 4-second cache.
- `POST /api/home` `{id, do, v?}`: `id` is a listed device (or `all:light` with `off`). `do` is one of `on`, `off`, `toggle`, `bri` (v 1-100), `temp` (v degrees), `open`, `close`, `stop`, `pos` (v 0-100), `run`. Response `{ok, item}` or 409 `{ok:false, error}`.
- `POST /api/home` `{unlink:true}` disconnects.

## 5. Connecting another hub
Change only `toItem()` (state to UI shape) and `service()` (action to call) in `srv/home.mjs` to fit that hub; the UI and speech handling stay as they are. The device server cannot receive a cloud OAuth callback (it is not exposed to the LAN), so the hub must allow pasting a token from a phone.
