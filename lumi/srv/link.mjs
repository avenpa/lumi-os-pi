import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PUBLIC, VERSION, HOME, setupJ, DATA } from './core.mjs';
import { glink } from './google.mjs';
import { needTerms } from './legal.mjs';
import { osHeader, device } from './license.mjs';
import { install, latest } from './update.mjs';
import { hw } from './hw.mjs';
import { WS } from './wsc.mjs';
import { scan, stats } from './sense.mjs';
import { tune, tuneGet, tuneHas, POWER, ROTATE } from './tune.mjs';

// ---- One body: the robot joins the same control channel (ctl) as the ESP32 Lumi. The web can drive the robot's eyes, sound and brightness directly, and the robot's eyes react while you chat on the web.
// Only while linked to an account (Google and consent, same conditions as sync) and switched on: gets {id, token, ctl} from lumi.avenpa.com /api/dev/thing and opens the channel (headers Authorization, Client-Id, Protocol-Version),
// then announces itself with hello {kind:"pi"}. On disconnect it retries with 5-60s backoff; on 401 it fetches a new token. If the link is removed (no glink) it closes and rests.
// The screen program (lumi-face) cannot be called by the server, so it polls GET /api/link/poll every 0.5s: it reports its own state (s, vol, bri) and receives queued commands.
// Commands: {t:'face',x} {t:'look',x,y} {t:'vol',v} {t:'bri',v} {t:'set',k,v} (one setting) {t:'talk'} {t:'say',text,mood} {t:'web',what,mood,text}. Handled by this server: update (OTA check), sync (sync with the account now), get_device_status, body scan, status, body (wheel) motion, mcp replies.
const EXPR = new Set(
  'neutral boot happy sad angry surprised sleepy sleep curious dizzy bored scared wink bliss listen think smile love excited laugh shy worried proud annoyed confused relieved cry determined yawn lookL lookR'.split(
    ' '
  )
);
const STATES = new Set(['idle', 'listening', 'speaking']);
const spk = () => (S.opt.speaker ? S.opt.speaker() : hw().speaker); // a robot without a speaker gets no sound tools (the tool list differs per body)
const body = () => {
  try {
    return S.opt.robot?.() || null;
  } catch {
    return null;
  }
}; // wheel/joint/LED body (srv/parts.mjs ROBOT, data/robot.json); none means a screen-only robot
const caps = () => [
  'web',
  'say',
  'update',
  'sync',
  'brightness',
  ...(spk() ? ['volume'] : []),
  ...(body() ? ['body'] : []),
  ...(tuneHas() ? ['tune'] : []),
]; // tune: the internal settings helper exists (the server keys its tool-list cache on caps too, so the list refreshes without a version bump). sync: after the web changes settings it sends {type:'sync'} and the device syncs at once instead of waiting 30s
const SEEN = 4000; // the screen is alive if it polled within this window (ms)
const clamp = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v)));

const S = {
  ws: null,
  on: false,
  tries: 0,
  face: { s: 'idle', vol: null, bri: null, at: 0, app: false, dark: false },
  q: [],
  waiters: [],
  sent: '',
  info: null,
  timer: null,
  opt: {},
  wsHooks: null,
  syncAt: 0,
};
const wake = () => {
  for (const w of S.waiters.splice(0)) w();
};

/** The screen polls every 0.5s: ?s=idle|listening|speaking&vol=&bri=&app=1 (an app is open)&dark=1 (screen off or eyes asleep) -> { on, cmds } (if on=false the screen asks again after 5s) */
export function linkPoll(q) {
  const f = S.face,
    was = f.s;
  f.at = Date.now();
  const s = q.get('s');
  if (STATES.has(s)) f.s = s;
  for (const k of ['vol', 'bri']) {
    const v = q.get(k);
    f[k] = v == null || v === '' || v === 'null' ? null : clamp(v, 0, 100);
  }
  f.app = q.get('app') === '1';
  f.dark = q.get('dark') === '1';
  if (f.s !== was) sendState();
  wake();
  return { on: S.on, cmds: S.q.splice(0) };
}
const push = c => {
  if (S.q.length < 20) S.q.push(c);
};
export const linkInfo = () => ({ on: S.on, tries: S.tries, face: S.face.at > Date.now() - SEEN });

function send(o) {
  try {
    return !!S.ws?.open && S.ws.send(JSON.stringify(o));
  } catch {
    return false;
  }
}
function sendState() {
  if (S.sent !== S.face.s && send({ type: 'state', state: S.face.s })) S.sent = S.face.s;
}
const followWeb = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, 'follow.json'), 'utf8')).on !== false;
  } catch {
    return true;
  }
}; // same settings write path as the web (srv/sync.mjs)
const status = () => ({
  kind: 'pi',
  version: VERSION,
  state: S.face.s,
  volume: S.face.vol,
  brightness: S.face.bri,
  ...(hw().battery ? { battery: true } : {}),
  screen: !faceUp() ? 'off' : S.face.dark ? 'asleep' : 'on',
  ...(faceUp() && S.face.app && { app_open: true }),
  follow_web: followWeb(),
  ...settings(),
}); // asleep: the screen went off from inactivity or the eyes fell asleep (a web message or command wakes them)
const BOOT = crypto.randomBytes(6).toString('hex'); // new on every boot: if two robots with the same key (a copied SD card) alternate, the server sees A, B, A and tells the web it is on in two places
const hello = () => ({ type: 'hello', lumi: 1, kind: 'pi', ver: VERSION, caps: caps(), state: S.face.s, boot: BOOT });

// Wait until the screen reports a changed value (its next poll), then answer, confirming it matches the settings screen
const faceUp = () => S.face.at > Date.now() - SEEN;
async function applied(key, v) {
  const end = Date.now() + 2500;
  while (Date.now() < end) {
    if (S.face[key] === v) return true;
    await new Promise(r => {
      S.waiters.push(r);
      setTimeout(r, 300).unref();
    });
  }
  return S.face[key] === v;
}
const ok = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
// When the eyes cannot be changed (the screen drops the command): an open app or a speaking robot is reported as not shown. Sleeping eyes and a dark screen are woken by the screen and shown.
const eyesBusy = () =>
  !faceUp()
    ? 'screen is off'
    : S.face.app
      ? 'not shown: an app is open on the robot screen (the eyes come back when it is closed)'
      : S.face.s !== 'idle'
        ? `not shown: the robot is ${S.face.s} now`
        : '';
const TOOLS = {
  'self.face.show': async a => {
    const x = String(a?.expression || '');
    if (!EXPR.has(x)) return ok('unknown expression', true);
    const b = eyesBusy();
    if (b) return ok(b, true);
    push({ t: 'face', x });
    return ok('true');
  },
  'self.face.look': async a => {
    const b = eyesBusy();
    if (b) return ok(b, true);
    push({ t: 'look', x: clamp(a?.x ?? 0, -100, 100), y: clamp(a?.y ?? 0, -100, 100) });
    return ok('true');
  },
  'self.get_device_status': async () => ok(JSON.stringify(status())),
  'self.audio_speaker.set_volume': async a => {
    if (!(S.opt.speaker ? S.opt.speaker() : hw().speaker)) return ok('no speaker', true);
    const v = clamp(a?.volume, 0, 100);
    if (!Number.isFinite(v) || !faceUp()) return ok('screen is off', true);
    push({ t: 'vol', v });
    return ok((await applied('vol', v)) ? 'true' : 'not applied', !(S.face.vol === v));
  },
  'self.screen.set_brightness': async a => {
    const v = clamp(a?.brightness, 0, 100);
    if (!Number.isFinite(v) || !faceUp()) return ok('screen is off', true);
    push({ t: 'bri', v: Math.max(10, v) });
    return ok((await applied('bri', Math.max(10, v))) ? 'true' : 'not applied', !(S.face.bri === Math.max(10, v)));
  },
};

// ---- Settings: the safe subset of what the robot settings screen has. The screen applies a value with its own setter (face/apps.cpp setDo, same path as editing on the screen)
// and saves it (data/setup.json); this side re-reads it and answers 'true' only if it matches. Argument names = get_device_status keys: the server (devprog valueIn) reads the value before the change to build an undo, and re-reads it afterwards to confirm.
// Wi-Fi, settings lock, admin password, remote access, keys, update, reset, account and terms are deliberately absent (the server's danger() blocks them by name too). The weather location is left out: it is a name lookup, so equality cannot be checked.
const INT = (a, b) => ({ type: 'integer', minimum: a, maximum: b });
const BOOL = { type: 'boolean' },
  ONE = (...e) => ({ type: 'string', enum: e }),
  STR = n => ({ type: 'string', maxLength: n }),
  HHMM = { type: 'string', maxLength: 5, pattern: '^(off|([01]\\d|2[0-3]):[0-5]\\d)$' };
const COLOR = { type: 'string', maxLength: 7, pattern: '^(default|#[0-9a-fA-F]{6})$' };
const SETS = [
  // [tool, setup.json key, argument/state key, shape, description, default when unset (same as the screen, null = none)]
  [
    'self.screen.set_text_size',
    'font',
    'text_size',
    INT(0, 3),
    'Text size on the screen: 0 small, 1 normal, 2 large, 3 largest',
    1,
  ],
  [
    'self.screen.set_off_after',
    'off',
    'off_after',
    INT(0, 60),
    'Minutes untouched before the screen turns off, 0 = never (at bedtime it is 1 minute)',
    10,
  ],
  ['self.screen.set_reduce_motion', 'calm', 'reduce_motion', BOOL, 'Reduce motion on the screen', false],
  ['self.screen.set_clock_24h', 'h24', 'clock_24h', BOOL, 'Show the time in 24-hour form', false],
  [
    'self.screen.set_photo_frame',
    'frame',
    'photo_frame',
    BOOL,
    'Show photos like a photo frame when left alone (7am to 10pm)',
    true,
  ],
  ['self.screen.set_subtitles', 'sub', 'subtitles', BOOL, 'Also show what the robot says as text', true],
  [
    'self.screen.set_language',
    'lang',
    'language',
    ONE('ko', 'en'),
    'Language of the screen and voice: ko Korean, en English',
    'ko',
  ],
  [
    'self.audio_speaker.set_alarm_sound',
    'tone',
    'alarm_sound',
    ONE('beep', 'bell', 'soft'),
    'Alarm sound: beep, bell or soft',
    'beep',
  ],
  [
    'self.voice.set_speech',
    'speech',
    'speech',
    ONE('polite', 'casual'),
    'How the robot talks to you: polite (존댓말) or casual (반말)',
    'polite',
  ],
  [
    'self.voice.set_talk_first',
    'talk',
    'talk_first',
    ONE('need', 'often', 'rare'),
    'How often it speaks first: need = only when needed (schedule, important mail, results), often = greetings and suggestions too, rare = alarms and results only',
    'need',
  ],
  ['self.robot.set_name', 'bot', 'name', STR(40), "The robot's name", null],
  ['self.user.set_name', 'name', 'user_name', STR(60), 'What the robot calls you', null],
  [
    'self.night.set_sleep',
    'sleep',
    'sleep',
    HHMM,
    'Bedtime HH:MM (24-hour): the screen dims and it stays quiet until wake time. off = no bedtime',
    null,
  ],
  ['self.night.set_wake', 'wake', 'wake', HHMM, 'Wake-up time HH:MM (24-hour). off = no bedtime', null],
  [
    'self.screen.set_eye_color',
    'eye',
    'eye_color',
    COLOR,
    "Colour of the eyes as #rrggbb, or default (the robot's own grey). The same setting as the web app's and the Lumi devices' eyes",
    'default',
  ],
  [
    'self.voice.set_voice_lang',
    'dvoice',
    'dvoice',
    ONE('auto', 'en'),
    'Language of spoken answers: auto = the screen language, en = English (there is no Korean voice for now, so English can be heard). The same setting as the Lumi devices',
    'auto',
  ],
  [
    'self.weather.set_place',
    'loc',
    'weather_place',
    STR(40),
    'Where the weather is for: a city or district name. It is looked up, and the place found is kept (its name can differ a little)',
    null,
  ],
];
const PUSH = { loc: 'place' }; // where the screen's setDo word differs from the setup key (place name -> looked up as loc {name, lat, lon})
const cut8 = (t, n) => {
  const b = Buffer.from(t);
  if (b.length <= n) return t;
  while (n && (b[n] & 0xc0) === 0x80) n--;
  return b.subarray(0, n).toString();
}; // same as the screen (ui.h cut8): by bytes, never cutting inside a character
const setNow = (key, d) => {
  const j = setupJ(),
    v = key === 'loc' ? j.loc?.name : j[key];
  return v === undefined || v === null || v === '' ? d : v;
};
function settings() {
  const o = {};
  for (const [, key, arg, , , d] of SETS) o[arg] = setNow(key, d);
  return o;
}
/** One argument -> the value to send to the screen, or { error } (out-of-range or wrong shape is refused with a reason; like the server's checkArgs, it is not trimmed to fit) */
function setVal(sch, v) {
  if (sch.type === 'integer') {
    const n = typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? +v : v;
    return Number.isInteger(n) && n >= sch.minimum && n <= sch.maximum
      ? n
      : { error: `must be a whole number ${sch.minimum} to ${sch.maximum}` };
  }
  if (sch.type === 'boolean')
    return v === true || v === 'true'
      ? true
      : v === false || v === 'false'
        ? false
        : { error: 'must be true or false' };
  if (sch.enum) return sch.enum.includes(v) ? v : { error: 'must be one of ' + sch.enum.join(', ') };
  if (sch === COLOR) {
    const c = String(v ?? '')
      .trim()
      .toLowerCase();
    return c === 'default' || /^#[0-9a-f]{6}$/.test(c) ? c : { error: 'must be #rrggbb or default' };
  }
  if (sch === HHMM) {
    const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(v ?? ''));
    if (String(v).trim() === 'off') return 'off';
    if (!m || +m[1] > 23 || +m[2] > 59) return { error: 'must be HH:MM (24-hour) or off' };
    return m[1].padStart(2, '0') + ':' + m[2];
  }
  const t = cut8(
    String(v ?? '')
      .replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
    sch.maxLength
  );
  return t ? t : { error: 'must not be empty' };
}
async function saved(done, ms = 4000) {
  // until the screen saves (its next poll 0.5s + the save)
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (done()) return true;
    await new Promise(r => {
      S.waiters.push(r);
      setTimeout(r, 300).unref();
    });
  }
  return done();
}
for (const [name, key, arg, sch, , d] of SETS)
  TOOLS[name] = async a => {
    const v = setVal(sch, a?.[arg]);
    if (v?.error) return ok(arg + ' ' + v.error, true);
    const was = JSON.stringify(setupJ().loc ?? null),
      low = x =>
        String(x ?? '')
          .toLowerCase()
          .replace(/\s+/g, '');
    const done =
      v === 'off'
        ? () => setNow('sleep', null) === null && setNow('wake', null) === null
        : key === 'loc'
          ? () => JSON.stringify(setupJ().loc ?? null) !== was
          : () => setNow(key, d) === v; // off = both bedtime and wake time cleared; location = changed to the place found
    if (key === 'loc' ? !!low(v) && low(setNow('loc', '')).includes(low(v)) : done()) return ok('true'); // already that value (for a location, if the text is inside the found name, e.g. a short city name inside its full name; searching again finds the same place, so the file would not change and it would report 'not applied')
    if (!faceUp()) return ok('screen is off', true); // the screen program holds the settings (editing the file here would be overwritten by the screen)
    push({ t: 'set', k: PUSH[key] || key, v });
    if (key === 'loc')
      return (await saved(done, 12000))
        ? ok('true (found: ' + setNow('loc', v) + ')')
        : ok('not applied: that place was not found, or no internet', true); // name lookup (needs internet)
    return (await saved(done)) ? ok('true') : ok('not applied', true);
  };
// ---- Body scan and current state (srv/sense.mjs): bodies differ per robot (board, screen, sound, camera, sensors, wheels), so the AI looks first and does only what exists
TOOLS['self.robot.scan'] = async () => ok(JSON.stringify({ lumi: VERSION, ...scan({ robot: body }) }));
TOOLS['self.system.get_stats'] = async () => ok(JSON.stringify(await stats()));
// ---- Internal settings (root helper srv/tune.mjs): performance mode (CPU governor), board LED, screen rotation. After a change the helper is asked again to confirm the value, then 'true'
const TUNE_SAY = { none: 'this board cannot change that', bad: 'not applied' };
const tuneSet = async (cmd, v, key) => {
  let r;
  try {
    r = await tune(cmd + ' ' + v);
  } catch (e) {
    return ok('not applied: ' + e.message, true);
  }
  if (r !== 'ok') return ok(TUNE_SAY[r] || 'not applied', true);
  const g = await tuneGet();
  return g && String(g[key]) === v ? ok('true') : ok('not applied', true);
};
TOOLS['self.system.get_config'] = async () => {
  const g = await tuneGet();
  if (!g) return ok('the settings helper is not on this robot', true);
  return ok(
    JSON.stringify({
      power_mode: g.power,
      cpu_governor: g.gov,
      cpu_governors: g.govs,
      status_light: g.led,
      screen_rotation: g.rotate || 'normal',
      power_modes: POWER,
      screen_rotations: ROTATE,
    })
  );
};
TOOLS['self.system.set_power_mode'] = async a =>
  POWER.includes(a?.mode) ? tuneSet('power', a.mode, 'power') : ok('mode must be one of ' + POWER.join(', '), true);
TOOLS['self.system.set_status_light'] = async a =>
  typeof a?.on === 'boolean' ? tuneSet('led', a.on ? 'on' : 'off', 'led') : ok('on must be true or false', true);
TOOLS['self.system.set_screen_rotation'] = async a => {
  const v = String(a?.rotation ?? '');
  return ROTATE.includes(v) ? tuneSet('rotate', v, 'rotate') : ok('rotation must be one of ' + ROTATE.join(', '), true);
};
// ---- Body (wheels, joints, LED): listed only when a body exists. Rules (speed cap, stop within 5s, emergency stop) are enforced by robot.mjs. Motion is allowed only when that body's config (data/robot.json "ai": true) permits
const DIRS = { forward: [1, 0], back: [-1, 0], left: [0, 1], right: [0, -1] };
const bodyCmd = (c, need) => {
  const R = body();
  if (!R) return ok('this robot has no body (screen only)', true);
  if (need && !R.ai)
    return ok('this robot does not let AI move it ("ai": true in its data/robot.json turns it on)', true);
  const r = R.cmd(c, 'en');
  return r?.ok ? ok('true') : ok(String(r?.error || 'not done'), true);
};
TOOLS['self.body.stop'] = async () => bodyCmd({ t: 'stop' }, false);
TOOLS['self.body.move'] = async a => {
  const d = DIRS[a?.direction];
  if (!d) return ok('direction must be one of ' + Object.keys(DIRS).join(', '), true);
  const sec = +a?.seconds,
    sp = a?.speed == null ? 50 : +a.speed;
  if (!Number.isFinite(sec) || sec < 0.2 || sec > 5) return ok('seconds must be 0.2 to 5', true);
  if (!Number.isFinite(sp) || sp < 10 || sp > 100) return ok('speed must be 10 to 100', true);
  return bodyCmd({ t: 'drive', lin: (d[0] * sp) / 100, ang: (d[1] * sp) / 100, ms: Math.round(sec * 1000) }, true);
};
TOOLS['self.body.set_led'] = async a => bodyCmd({ t: 'led', color: String(a?.color || '') }, false);
TOOLS['self.body.move_joint'] = async a => {
  const p = +a?.position;
  if (!Number.isFinite(p) || p < -100 || p > 100) return ok('position must be -100 to 100', true);
  return bodyCmd({ t: 'servo', id: String(a?.joint || ''), pos: p / 100 }, true);
};
// Descriptions and argument shapes for tools/list (the web draws settings fields from them, the server validates arguments, and the model calls them)
const SCHEMA = {
  'self.face.show': [
    'Show an expression on the eyes',
    { expression: { type: 'string', enum: [...EXPR] } },
    ['expression'],
  ],
  'self.face.look': [
    'Look somewhere: x left -100 to right 100, y down -100 to up 100',
    { x: INT(-100, 100), y: INT(-100, 100) },
    [],
  ],
  'self.get_device_status': ['Volume, brightness, screen, state and every setting below, now', {}, []],
  'self.audio_speaker.set_volume': ['Set the speaker volume, 0 to 100', { volume: INT(0, 100) }, ['volume']],
  'self.screen.set_brightness': ['Set the screen brightness, 10 to 100', { brightness: INT(10, 100) }, ['brightness']],
};
for (const [name, , arg, sch, description] of SETS) SCHEMA[name] = [description, { [arg]: sch }, [arg]];
SCHEMA['self.robot.scan'] = [
  'What this robot is made of: board, CPU, memory, screen, sound, cameras, touch and buttons, USB, I2C, sensors, fan, battery, network kinds, and its body (wheels, joints, LED) if any. Different robots have different parts: scan before something that needs one',
  {},
  [],
];
SCHEMA['self.system.get_stats'] = [
  'How busy and hot it is now: CPU use (all and per core), clock, temperatures, throttling, power in watts if measurable, fan, memory, storage, Wi-Fi signal, and the busiest programs (CPU % of one core, like htop)',
  {},
  [],
];
SCHEMA['self.system.get_config'] = [
  'Internal settings now: power mode (CPU governor), the board status light, screen rotation, and what each can be',
  {},
  [],
];
SCHEMA['self.system.set_power_mode'] = [
  'Power mode: performance = CPU always at full speed (faster, warmer, more power), balanced = speeds up when busy (default), powersave = slowest and coolest. Stays after a restart',
  { mode: ONE(...POWER) },
  ['mode'],
];
SCHEMA['self.system.set_status_light'] = [
  'Turn the small green activity light on the board on or off (for a dark bedroom)',
  { on: BOOL },
  ['on'],
];
SCHEMA['self.system.set_screen_rotation'] = [
  'Rotate the screen for how it is mounted in this body: auto (from the panel shape), normal, 90, 180 or 270 degrees. The screen restarts (about 3 seconds). Ask the person first',
  { rotation: ONE(...ROTATE) },
  ['rotation'],
];
SCHEMA['self.body.stop'] = ['Stop the wheels now', {}, []];
SCHEMA['self.body.move'] = [
  'Drive the wheels for a few seconds, then stop by itself',
  { direction: ONE(...Object.keys(DIRS)), seconds: { type: 'number', minimum: 0.2, maximum: 5 }, speed: INT(10, 100) },
  ['direction', 'seconds'],
];
const BODY = {
  'self.body.stop': R => R.caps.drive,
  'self.body.move': R => R.caps.drive,
  'self.body.set_led': R => R.caps.led,
  'self.body.move_joint': R => (R.caps.servos || []).length > 0,
}; // only what that body has
const NEED_SPK = new Set(['self.audio_speaker.set_volume', 'self.audio_speaker.set_alarm_sound']);
function schemaOf(name) {
  const R = body();
  if (name === 'self.body.set_led')
    return [
      'Light the LED in a colour',
      { color: ONE('red', 'green', 'blue', 'white', 'yellow', 'purple', 'off') },
      ['color'],
    ];
  if (name === 'self.body.move_joint')
    return [
      'Move a joint: position -100 to 100 (0 = middle)',
      { joint: ONE(...(R?.caps.servos || []).map(String).slice(0, 12)), position: INT(-100, 100) },
      ['joint', 'position'],
    ];
  return SCHEMA[name] || ['', {}, []];
}
const TUNED = new Set([
  'self.system.get_config',
  'self.system.set_power_mode',
  'self.system.set_status_light',
  'self.system.set_screen_rotation',
]); // only on devices with the root helper
const has = name => {
  if (TUNED.has(name)) return tuneHas();
  if (NEED_SPK.has(name)) return !!spk();
  if (BODY[name]) {
    const R = body();
    try {
      return !!(R && BODY[name](R));
    } catch {
      return false;
    }
  }
  return true;
};
const listed = () =>
  Object.keys(TOOLS)
    .filter(has)
    .map(name => {
      const [description, properties, required] = schemaOf(name);
      return { name, description, inputSchema: { type: 'object', properties, ...(required.length && { required }) } };
    });
async function mcp(p) {
  const id = p?.id,
    res = r => send({ type: 'mcp', payload: { jsonrpc: '2.0', id, ...r } });
  if (id == null) return;
  if (p.method === 'initialize')
    return res({
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'lumi-pi', version: VERSION },
      },
    });
  if (p.method === 'tools/list') return res({ result: { tools: listed() } });
  if (p.method !== 'tools/call') return res({ error: { code: -32601, message: 'Unknown method: ' + p.method } });
  const t = has(p.params?.name) && TOOLS[p.params?.name];
  if (!t) return res({ error: { code: -32601, message: 'Unknown tool: ' + p.params?.name } });
  try {
    res({ result: await t(p.params.arguments || {}) });
  } catch (e) {
    res({ result: ok(String(e.message || e).slice(0, 200), true) });
  }
}
async function otaNow() {
  const j = await latest().catch(() => null);
  if (j && !j.bad && (j.newer || j.fix)) {
    console.log(`웹에서 업데이트 확인: ${VERSION} -> ${j.version}`);
    await install().catch(e => console.log('업데이트 실패:', e.message));
  }
}
function onMessage(text) {
  let m;
  try {
    m = JSON.parse(text);
  } catch {
    return;
  }
  if (m.type === 'mcp') return void mcp(m.payload).catch(() => {});
  if (m.type === 'talk') return void push({ t: 'talk' });
  if (m.type === 'say') {
    const x = String(m.text || '').slice(0, 300);
    if (x) push({ t: 'say', text: x, mood: EXPR.has(m.mood) ? m.mood : 'neutral' });
    return;
  }
  if (m.type === 'web') {
    if (!['typing', 'thinking', 'reply', 'idle'].includes(m.what)) return;
    push({ t: 'web', what: m.what, ...(EXPR.has(m.mood) && { mood: m.mood }) });
    return;
  }
  if (m.type === 'update') return void (S.opt.ota || otaNow)();
  if (m.type === 'follow' && typeof m.on === 'boolean')
    return void Promise.resolve()
      .then(() => S.opt.follow(m.on))
      .catch(() => {}); // same settings write as the web (srv/sync.mjs setFollow): when it turns back on, the {type:'sync'} that follows syncs at once
  if (m.type === 'sync' && Date.now() - S.syncAt > 2000) {
    S.syncAt = Date.now();
    return void Promise.resolve()
      .then(S.opt.sync)
      .catch(() => {});
  } // the web changed settings or lists: sync now instead of waiting 30s (at most once per 2s)
}

// ---- Get the channel credentials from the account
async function getThing(o) {
  const g = o.auth();
  if (!g) return null;
  const r = await fetch(o.base + '/api/dev/thing', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + g.token, 'content-type': 'application/json', ...(await o.osh()) },
    body: JSON.stringify({ id: o.rid(), name: o.name() }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error || !j.token || !/^wss?:\/\//.test(j.ctl || '')) {
    const e = new Error(j.error || 'thing ' + r.status);
    e.status = r.status;
    e.unavailable = j.error === 'unavailable';
    e.slow = ['no account', 'pro plan', 'bad robot', 'too many devices'].includes(j.error);
    throw e;
  }
  return j;
}
const delay = n => Math.min(60, 5 * 2 ** Math.min(n, 4)) * 1000; // 5 10 20 40 60 seconds

async function run(o) {
  let thing = null,
    bad = 0;
  while (!S.stop) {
    if (!o.auth() || o.terms()) {
      S.on = false;
      thing = null;
      await sleep(o.idle);
      continue;
    }
    try {
      thing ||= await getThing(o);
      const ws = new WS(thing.ctl, {
        Authorization: 'Bearer ' + thing.token,
        'Client-Id': thing.id,
        'Protocol-Version': '1',
      });
      S.ws = ws;
      const code = await new Promise(res => {
        let last = Date.now(),
          pinger;
        ws.on('open', () => {
          S.on = true;
          S.tries = 0;
          S.sent = '';
          send(hello());
          S.sent = S.face.s;
          last = Date.now();
          pinger = setInterval(() => {
            if (Date.now() - last > o.dead || !o.auth() || o.terms()) return ws.close();
            ws.ping();
          }, o.ping);
        });
        ws.on('message', t => {
          last = Date.now();
          onMessage(t);
        });
        ws.on('pong', () => {
          last = Date.now();
        });
        ws.on('error', () => {});
        ws.on('close', c => {
          clearInterval(pinger);
          res(c);
        });
        S.kill = () => ws.close();
      });
      S.on = false;
      S.ws = null;
      S.q.length = 0;
      if (code === 401 || code === 403) thing = null; // the token is dead (it is fetched fresh on every boot): get a new one
      if (S.stop) break;
      if (code === 4001) {
        await sleep((50e3 + Math.random() * 20e3) * o.scale);
        continue;
      } // another client took the slot with the same key: wait about a minute (otherwise the two disconnect each other every few seconds)
    } catch (e) {
      S.on = false;
      S.ws = null;
      if (e.status === 401 || e.status === 403 || e.unavailable) thing = null;
      if (e.slow) {
        S.tries++;
        await sleep(600e3 * o.scale);
        continue;
      } // the server will not accept this account or robot (plan, device count, etc.): ask again only every 10 minutes
    }
    await sleep(delay(S.tries++) * o.scale);
  }
}
const sleep = ms =>
  new Promise(r => {
    S.timer = setTimeout(r, ms);
    S.timer.unref?.();
    S.wake = r;
  });

/** Start. opt is for tests (the defaults are this robot's account, consent and address) */
export function startLink(opt = {}) {
  if (S.running) return;
  S.running = true;
  S.stop = false;
  let parts = null;
  import('./parts.mjs').then(
    m => {
      parts = m;
    },
    () => {}
  ); // the body (ROBOT) is opened when the server starts: read whatever is ready at call time
  const o = {
    base: PUBLIC,
    auth: () => glink,
    terms: () => needTerms(),
    osh: osHeader,
    rid: () => device().pub,
    name: () => String(setupJ().bot || '').slice(0, 30) || 'Lumi',
    idle: 5000,
    ping: 25000,
    dead: 70000,
    scale: 1,
    robot: () => parts?.ROBOT || null,
    sync: () => import('./sync.mjs').then(m => m.syncNow()),
    follow: on => import('./sync.mjs').then(m => m.setFollow(on)),
    ...opt,
  };
  S.opt = o;
  run(o);
}
export function stopLink() {
  S.stop = true;
  S.running = false;
  S.on = false;
  S.kill?.();
  S.wake?.();
  clearTimeout(S.timer);
}
export const linkReset = () => {
  Object.assign(S, {
    ws: null,
    on: false,
    tries: 0,
    face: { s: 'idle', vol: null, bri: null, at: 0, app: false, dark: false },
    q: [],
    waiters: [],
    sent: '',
    syncAt: 0,
  });
};
export const startLinkOnDevice = () => {
  if (HOME || process.env.LUMI_LINK === '1') startLink();
}; // on a device only (LUMI_LINK=1 in tests)
