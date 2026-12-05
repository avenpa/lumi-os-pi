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

// ---- 한몸(one body): 로봇이 ESP32 Lumi 와 같은 제어 줄(ctl)에 붙는다. 웹(ai.avenpa.com)이 로봇 눈·소리·밝기를 바로 다루고, 웹에서 대화하는 동안 로봇 눈이 반응한다.
// 계정에 연결돼 있고(구글·동의, 맞추기와 같은 조건) 켜진 동안만: lumi.avenpa.com /api/dev/thing 에서 {id, token, ctl} 을 받아 줄을 열고(헤더 Authorization·Client-Id·Protocol-Version),
// hello {kind:"pi"} 로 알린다. 끊기면 5~60초 물러서며 다시, 401 이면 토큰을 새로 받는다. 연결을 풀면(glink 없음) 닫고 쉰다.
// 화면 프로그램(lumi-face)은 서버가 먼저 말을 걸 길이 없어서 0.5초마다 GET /api/link/poll 로 묻는다: 올 때 제 상태(s·vol·bri)를 같이 알려 주고, 쌓인 명령을 받아 간다.
// 명령: {t:'face',x} {t:'look',x,y} {t:'vol',v} {t:'bri',v} {t:'set',k,v}(설정 하나) {t:'talk'} {t:'say',text,mood} {t:'web',what,mood,text}. 이 서버가 하는 것: update(OTA 확인)·sync(계정과 지금 맞추기)·get_device_status·몸 훑기·상태·몸(바퀴) 움직임·mcp 대답
const EXPR = new Set('neutral boot happy sad angry surprised sleepy sleep curious dizzy bored scared wink bliss listen think smile love excited laugh shy worried proud annoyed confused relieved cry determined yawn lookL lookR'.split(' '));
const STATES = new Set(['idle', 'listening', 'speaking']);
const spk = () => S.opt.speaker ? S.opt.speaker() : hw().speaker; // 스피커가 없는 로봇엔 소리 도구를 싣지 않는다(몸마다 다른 도구 목록)
const body = () => { try { return S.opt.robot?.() || null; } catch { return null; } }; // 바퀴·관절·LED 몸(srv/parts.mjs ROBOT, data/robot.json). 없으면 화면만 있는 로봇
const caps = () => ['web', 'say', 'update', 'sync', 'brightness', ...(spk() ? ['volume'] : []), ...(body() ? ['body'] : []), ...(tuneHas() ? ['tune'] : [])]; // tune: 내부 설정 도우미가 있음(서버가 도구 목록 캐시를 caps 로도 가르면 버전 안 바꿔도 새 목록) // sync: 웹이 설정을 바꾼 뒤 {type:'sync'} 를 보내면 30초를 안 기다리고 바로 맞춘다
const SEEN = 4000; // 화면이 이 안에 물었으면 살아 있다
const clamp = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v)));

const S = { ws: null, on: false, tries: 0, face: { s: 'idle', vol: null, bri: null, at: 0, app: false, dark: false }, q: [], waiters: [], sent: '', info: null, timer: null, opt: {}, wsHooks: null, syncAt: 0 };
const wake = () => { for (const w of S.waiters.splice(0)) w(); };

/** 화면이 0.5초마다: ?s=idle|listening|speaking&vol=&bri=&app=1(앱이 열림)&dark=1(화면 꺼짐·잠든 눈) -> { on, cmds } (on=false 면 화면은 5초 뒤에 다시 묻는다) */
export function linkPoll(q) {
  const f = S.face, was = f.s; f.at = Date.now();
  const s = q.get('s'); if (STATES.has(s)) f.s = s;
  for (const k of ['vol', 'bri']) { const v = q.get(k); f[k] = v == null || v === '' || v === 'null' ? null : clamp(v, 0, 100); }
  f.app = q.get('app') === '1'; f.dark = q.get('dark') === '1';
  if (f.s !== was) sendState();
  wake();
  return { on: S.on, cmds: S.q.splice(0) };
}
const push = c => { if (S.q.length < 20) S.q.push(c); };
export const linkInfo = () => ({ on: S.on, tries: S.tries, face: S.face.at > Date.now() - SEEN });

function send(o) { try { return !!S.ws?.open && S.ws.send(JSON.stringify(o)); } catch { return false; } }
function sendState() { if (S.sent !== S.face.s && send({ type: 'state', state: S.face.s })) S.sent = S.face.s; }
const followWeb = () => { try { return JSON.parse(fs.readFileSync(path.join(DATA, 'follow.json'), 'utf8')).on !== false; } catch { return true; } }; // 웹과 같은 설정 쓰기(srv/sync.mjs)
const status = () => ({ kind: 'pi', version: VERSION, state: S.face.s, volume: S.face.vol, brightness: S.face.bri, ...(hw().battery ? { battery: true } : {}), screen: !faceUp() ? 'off' : S.face.dark ? 'asleep' : 'on', ...(faceUp() && S.face.app && { app_open: true }), follow_web: followWeb(), ...settings() }); // asleep: 안 만져서 화면이 꺼졌거나 눈이 잠듦(웹 메시지·명령이 깨운다)
const BOOT = crypto.randomBytes(6).toString('hex'); // 켤 때마다 새로: 같은 열쇠의 로봇 두 대(복사한 SD 카드)가 번갈아 붙으면 서버가 A·B·A 로 알아보고 웹에 "두 곳에서 켜짐"
const hello = () => ({ type: 'hello', lumi: 1, kind: 'pi', ver: VERSION, caps: caps(), state: S.face.s, boot: BOOT });

// 화면이 값을 바꿔 알려 줄 때까지(다음 물음) 기다린다: 설정 화면과 같은 값이 됐다는 걸 확인하고 대답
const faceUp = () => S.face.at > Date.now() - SEEN;
async function applied(key, v) {
  const end = Date.now() + 2500;
  while (Date.now() < end) { if (S.face[key] === v) return true; await new Promise(r => { S.waiters.push(r); setTimeout(r, 300).unref(); }); }
  return S.face[key] === v;
}
const ok = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });
// 눈을 바꿀 수 없을 때(화면이 그 명령을 버린다): 전엔 앱이 열려 있거나 말하는 중이어도 'true' 라고 했다. 잠든 눈·꺼진 화면은 화면이 깨워서 보여 준다
const eyesBusy = () => !faceUp() ? 'screen is off' : S.face.app ? 'not shown: an app is open on the robot screen (the eyes come back when it is closed)' : S.face.s !== 'idle' ? `not shown: the robot is ${S.face.s} now` : '';
const TOOLS = {
  'self.face.show': async a => { const x = String(a?.expression || ''); if (!EXPR.has(x)) return ok('unknown expression', true); const b = eyesBusy(); if (b) return ok(b, true); push({ t: 'face', x }); return ok('true'); },
  'self.face.look': async a => { const b = eyesBusy(); if (b) return ok(b, true); push({ t: 'look', x: clamp(a?.x ?? 0, -100, 100), y: clamp(a?.y ?? 0, -100, 100) }); return ok('true'); },
  'self.get_device_status': async () => ok(JSON.stringify(status())),
  'self.audio_speaker.set_volume': async a => { if (!(S.opt.speaker ? S.opt.speaker() : hw().speaker)) return ok('no speaker', true); const v = clamp(a?.volume, 0, 100); if (!Number.isFinite(v) || !faceUp()) return ok('screen is off', true); push({ t: 'vol', v }); return ok(await applied('vol', v) ? 'true' : 'not applied', !(S.face.vol === v)); },
  'self.screen.set_brightness': async a => { const v = clamp(a?.brightness, 0, 100); if (!Number.isFinite(v) || !faceUp()) return ok('screen is off', true); push({ t: 'bri', v: Math.max(10, v) }); return ok(await applied('bri', Math.max(10, v)) ? 'true' : 'not applied', !(S.face.bri === Math.max(10, v))); },
};

// ---- 설정: 로봇 설정 화면에 있는 것 가운데 안전한 것. 화면이 제 설정 함수(face/apps.cpp setDo, 화면에서 고칠 때와 같은 길)로
// 바꾸고 저장하면(data/setup.json) 여기서 그 값을 다시 읽어 맞을 때만 'true'. 인자 이름 = get_device_status 의 키: 서버(devprog valueIn)가 바꾸기 전 값을 읽어 되돌리기를 만들고, 끝나면 읽어 확인한다.
// 와이파이·설정 잠금·관리자 비밀번호·원격 접속·키·업데이트·초기화·계정·약관은 일부러 없다(서버 danger() 도 이름으로 막는다). 날씨 지역은 이름을 찾아 바꾸는 것이라 같은지 대 볼 수 없어 뺐다
const INT = (a, b) => ({ type: 'integer', minimum: a, maximum: b });
const BOOL = { type: 'boolean' }, ONE = (...e) => ({ type: 'string', enum: e }), STR = n => ({ type: 'string', maxLength: n }), HHMM = { type: 'string', maxLength: 5, pattern: '^(off|([01]\\d|2[0-3]):[0-5]\\d)$' };
const COLOR = { type: 'string', maxLength: 7, pattern: '^(default|#[0-9a-fA-F]{6})$' };
const SETS = [ // [도구, setup.json 키, 인자·상태 키, 모양, 설명, 정하지 않았을 때(화면과 같은 기본값, null = 없음)]
  ['self.screen.set_text_size', 'font', 'text_size', INT(0, 3), 'Text size on the screen: 0 small, 1 normal, 2 large, 3 largest', 1],
  ['self.screen.set_off_after', 'off', 'off_after', INT(0, 60), 'Minutes untouched before the screen turns off, 0 = never (at bedtime it is 1 minute)', 10],
  ['self.screen.set_reduce_motion', 'calm', 'reduce_motion', BOOL, 'Reduce motion on the screen', false],
  ['self.screen.set_clock_24h', 'h24', 'clock_24h', BOOL, 'Show the time in 24-hour form', false],
  ['self.screen.set_photo_frame', 'frame', 'photo_frame', BOOL, 'Show photos like a photo frame when left alone (7am to 10pm)', true],
  ['self.screen.set_subtitles', 'sub', 'subtitles', BOOL, 'Also show what the robot says as text', true],
  ['self.screen.set_language', 'lang', 'language', ONE('ko', 'en'), 'Language of the screen and voice: ko Korean, en English', 'ko'],
  ['self.audio_speaker.set_alarm_sound', 'tone', 'alarm_sound', ONE('beep', 'bell', 'soft'), 'Alarm sound: beep, bell or soft', 'beep'],
  ['self.voice.set_speech', 'speech', 'speech', ONE('polite', 'casual'), 'How the robot talks to you: polite (존댓말) or casual (반말)', 'polite'],
  ['self.voice.set_talk_first', 'talk', 'talk_first', ONE('need', 'often', 'rare'), 'How often it speaks first: need = only when needed (schedule, important mail, results), often = greetings and suggestions too, rare = alarms and results only', 'need'],
  ['self.robot.set_name', 'bot', 'name', STR(40), "The robot's name", null],
  ['self.user.set_name', 'name', 'user_name', STR(60), 'What the robot calls you', null],
  ['self.night.set_sleep', 'sleep', 'sleep', HHMM, 'Bedtime HH:MM (24-hour): the screen dims and it stays quiet until wake time. off = no bedtime', null],
  ['self.night.set_wake', 'wake', 'wake', HHMM, 'Wake-up time HH:MM (24-hour). off = no bedtime', null],
  ['self.screen.set_eye_color', 'eye', 'eye_color', COLOR, "Colour of the eyes as #rrggbb, or default (the robot's own grey). The same setting as the web app's and the Lumi devices' eyes", 'default'],
  ['self.voice.set_voice_lang', 'dvoice', 'dvoice', ONE('auto', 'en'), 'Language of spoken answers: auto = the screen language, en = English (there is no Korean voice for now, so English can be heard). The same setting as the Lumi devices', 'auto'],
  ['self.weather.set_place', 'loc', 'weather_place', STR(40), 'Where the weather is for: a city or district name. It is looked up, and the place found is kept (its name can differ a little)', null],
];
const PUSH = { loc: 'place' }; // 화면 setDo 의 낱말이 setup 키와 다른 것(place 이름 -> 찾아서 loc {name, lat, lon})
const cut8 = (t, n) => { const b = Buffer.from(t); if (b.length <= n) return t; while (n && (b[n] & 0xC0) === 0x80) n--; return b.subarray(0, n).toString(); }; // 화면(ui.h cut8)과 같이: 바이트로, 글자 가운데는 안 끊는다
const setNow = (key, d) => { const j = setupJ(), v = key === 'loc' ? j.loc?.name : j[key]; return v === undefined || v === null || v === '' ? d : v; };
function settings() { const o = {}; for (const [, key, arg, , , d] of SETS) o[arg] = setNow(key, d); return o; }
/** 인자 하나 -> 화면에 보낼 값 | { error } (범위·모양 밖은 거절하고 까닭을 말한다: 서버 checkArgs 와 같이 잘라 넣지 않는다) */
function setVal(sch, v) {
  if (sch.type === 'integer') { const n = typeof v === 'string' && /^\s*-?\d+\s*$/.test(v) ? +v : v; return Number.isInteger(n) && n >= sch.minimum && n <= sch.maximum ? n : { error: `must be a whole number ${sch.minimum} to ${sch.maximum}` }; }
  if (sch.type === 'boolean') return v === true || v === 'true' ? true : v === false || v === 'false' ? false : { error: 'must be true or false' };
  if (sch.enum) return sch.enum.includes(v) ? v : { error: 'must be one of ' + sch.enum.join(', ') };
  if (sch === COLOR) { const c = String(v ?? '').trim().toLowerCase(); return c === 'default' || /^#[0-9a-f]{6}$/.test(c) ? c : { error: 'must be #rrggbb or default' }; }
  if (sch === HHMM) { const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(v ?? '')); if (String(v).trim() === 'off') return 'off'; if (!m || +m[1] > 23 || +m[2] > 59) return { error: 'must be HH:MM (24-hour) or off' }; return m[1].padStart(2, '0') + ':' + m[2]; }
  const t = cut8(String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim(), sch.maxLength); return t ? t : { error: 'must not be empty' };
}
async function saved(done, ms = 4000) { // 화면이 저장할 때까지(다음 물음 0.5초 + 저장)
  const end = Date.now() + ms;
  while (Date.now() < end) { if (done()) return true; await new Promise(r => { S.waiters.push(r); setTimeout(r, 300).unref(); }); }
  return done();
}
for (const [name, key, arg, sch, , d] of SETS) TOOLS[name] = async a => {
  const v = setVal(sch, a?.[arg]); if (v?.error) return ok(arg + ' ' + v.error, true);
  const was = JSON.stringify(setupJ().loc ?? null), low = x => String(x ?? '').toLowerCase().replace(/\s+/g, '');
  const done = v === 'off' ? () => setNow('sleep', null) === null && setNow('wake', null) === null : key === 'loc' ? () => JSON.stringify(setupJ().loc ?? null) !== was : () => setNow(key, d) === v; // off = 잘 시간·깰 시간 둘 다 없음 · 지역 = 찾은 곳으로 바뀜
  if (key === 'loc' ? !!low(v) && low(setNow('loc', '')).includes(low(v)) : done()) return ok('true'); // 이미 그 값(지역은 찾은 이름에 든 말이면: "부산" -> 부산광역시. 다시 찾으면 같은 곳이라 파일이 안 바뀌어 'not applied' 였다)
  if (!faceUp()) return ok('screen is off', true); // 설정은 화면 프로그램이 들고 있다(여기서 파일을 고치면 화면이 덮어쓴다)
  push({ t: 'set', k: PUSH[key] || key, v });
  if (key === 'loc') return (await saved(done, 12000)) ? ok('true (found: ' + setNow('loc', v) + ')') : ok('not applied: that place was not found, or no internet', true); // 이름 찾기(인터넷)
  return (await saved(done)) ? ok('true') : ok('not applied', true);
};
// ---- 몸 훑기·지금 상태(srv/sense.mjs): 로봇마다 몸이 달라서(보드·화면·소리·카메라·센서·바퀴) AI 가 먼저 훑어 보고 할 수 있는 것만 한다
TOOLS['self.robot.scan'] = async () => ok(JSON.stringify({ lumi: VERSION, ...scan({ robot: body }) }));
TOOLS['self.system.get_stats'] = async () => ok(JSON.stringify(await stats()));
// ---- 내부 설정(root 도우미 srv/tune.mjs): 성능 모드(CPU 거버너)·보드 불빛·화면 돌리기. 바꾼 뒤 도우미에게 다시 물어 정말 그 값인지 보고 'true'
const TUNE_SAY = { none: 'this board cannot change that', bad: 'not applied' };
const tuneSet = async (cmd, v, key) => { let r; try { r = await tune(cmd + ' ' + v); } catch (e) { return ok('not applied: ' + e.message, true); }
  if (r !== 'ok') return ok(TUNE_SAY[r] || 'not applied', true); const g = await tuneGet(); return g && String(g[key]) === v ? ok('true') : ok('not applied', true); };
TOOLS['self.system.get_config'] = async () => { const g = await tuneGet(); if (!g) return ok('the settings helper is not on this robot', true);
  return ok(JSON.stringify({ power_mode: g.power, cpu_governor: g.gov, cpu_governors: g.govs, status_light: g.led, screen_rotation: g.rotate || 'normal', power_modes: POWER, screen_rotations: ROTATE })); };
TOOLS['self.system.set_power_mode'] = async a => POWER.includes(a?.mode) ? tuneSet('power', a.mode, 'power') : ok('mode must be one of ' + POWER.join(', '), true);
TOOLS['self.system.set_status_light'] = async a => typeof a?.on === 'boolean' ? tuneSet('led', a.on ? 'on' : 'off', 'led') : ok('on must be true or false', true);
TOOLS['self.system.set_screen_rotation'] = async a => { const v = String(a?.rotation ?? ''); return ROTATE.includes(v) ? tuneSet('rotate', v, 'rotate') : ok('rotation must be one of ' + ROTATE.join(', '), true); };
// ---- 몸(바퀴·관절·LED): 몸이 있을 때만 목록에 싣는다. 규칙(속도 상한·5초 안에 멈춤·비상정지)은 robot.mjs 가 지킨다. 움직임은 그 몸의 설정(data/robot.json "ai": true)이 허락할 때만
const DIRS = { forward: [1, 0], back: [-1, 0], left: [0, 1], right: [0, -1] };
const bodyCmd = (c, need) => { const R = body(); if (!R) return ok('this robot has no body (screen only)', true); if (need && !R.ai) return ok('this robot does not let AI move it ("ai": true in its data/robot.json turns it on)', true); const r = R.cmd(c, 'en'); return r?.ok ? ok('true') : ok(String(r?.error || 'not done'), true); };
TOOLS['self.body.stop'] = async () => bodyCmd({ t: 'stop' }, false);
TOOLS['self.body.move'] = async a => { const d = DIRS[a?.direction]; if (!d) return ok('direction must be one of ' + Object.keys(DIRS).join(', '), true); const sec = +a?.seconds, sp = a?.speed == null ? 50 : +a.speed;
  if (!Number.isFinite(sec) || sec < 0.2 || sec > 5) return ok('seconds must be 0.2 to 5', true); if (!Number.isFinite(sp) || sp < 10 || sp > 100) return ok('speed must be 10 to 100', true);
  return bodyCmd({ t: 'drive', lin: d[0] * sp / 100, ang: d[1] * sp / 100, ms: Math.round(sec * 1000) }, true); };
TOOLS['self.body.set_led'] = async a => bodyCmd({ t: 'led', color: String(a?.color || '') }, false);
TOOLS['self.body.move_joint'] = async a => { const p = +a?.position; if (!Number.isFinite(p) || p < -100 || p > 100) return ok('position must be -100 to 100', true); return bodyCmd({ t: 'servo', id: String(a?.joint || ''), pos: p / 100 }, true); };
// tools/list 에 실을 설명과 인자 모양(웹이 이걸로 설정 칸을 그리고, 서버가 인자를 검사하고, 모델이 부른다)
const SCHEMA = {
  'self.face.show': ['Show an expression on the eyes', { expression: { type: 'string', enum: [...EXPR] } }, ['expression']],
  'self.face.look': ['Look somewhere: x left -100 to right 100, y down -100 to up 100', { x: INT(-100, 100), y: INT(-100, 100) }, []],
  'self.get_device_status': ['Volume, brightness, screen, state and every setting below, now', {}, []],
  'self.audio_speaker.set_volume': ['Set the speaker volume, 0 to 100', { volume: INT(0, 100) }, ['volume']],
  'self.screen.set_brightness': ['Set the screen brightness, 10 to 100', { brightness: INT(10, 100) }, ['brightness']],
};
for (const [name, , arg, sch, description] of SETS) SCHEMA[name] = [description, { [arg]: sch }, [arg]];
SCHEMA['self.robot.scan'] = ['What this robot is made of: board, CPU, memory, screen, sound, cameras, touch and buttons, USB, I2C, sensors, fan, battery, network kinds, and its body (wheels, joints, LED) if any. Different robots have different parts: scan before something that needs one', {}, []];
SCHEMA['self.system.get_stats'] = ['How busy and hot it is now: CPU use (all and per core), clock, temperatures, throttling, power in watts if measurable, fan, memory, storage, Wi-Fi signal, and the busiest programs (CPU % of one core, like htop)', {}, []];
SCHEMA['self.system.get_config'] = ['Internal settings now: power mode (CPU governor), the board status light, screen rotation, and what each can be', {}, []];
SCHEMA['self.system.set_power_mode'] = ['Power mode: performance = CPU always at full speed (faster, warmer, more power), balanced = speeds up when busy (default), powersave = slowest and coolest. Stays after a restart', { mode: ONE(...POWER) }, ['mode']];
SCHEMA['self.system.set_status_light'] = ['Turn the small green activity light on the board on or off (for a dark bedroom)', { on: BOOL }, ['on']];
SCHEMA['self.system.set_screen_rotation'] = ['Rotate the screen for how it is mounted in this body: auto (from the panel shape), normal, 90, 180 or 270 degrees. The screen restarts (about 3 seconds). Ask the person first', { rotation: ONE(...ROTATE) }, ['rotation']];
SCHEMA['self.body.stop'] = ['Stop the wheels now', {}, []];
SCHEMA['self.body.move'] = ['Drive the wheels for a few seconds, then stop by itself', { direction: ONE(...Object.keys(DIRS)), seconds: { type: 'number', minimum: 0.2, maximum: 5 }, speed: INT(10, 100) }, ['direction', 'seconds']];
const BODY = { 'self.body.stop': R => R.caps.drive, 'self.body.move': R => R.caps.drive, 'self.body.set_led': R => R.caps.led, 'self.body.move_joint': R => (R.caps.servos || []).length > 0 }; // 그 몸에 있는 것만
const NEED_SPK = new Set(['self.audio_speaker.set_volume', 'self.audio_speaker.set_alarm_sound']);
function schemaOf(name) {
  const R = body();
  if (name === 'self.body.set_led') return ['Light the LED in a colour', { color: ONE('red', 'green', 'blue', 'white', 'yellow', 'purple', 'off') }, ['color']];
  if (name === 'self.body.move_joint') return ['Move a joint: position -100 to 100 (0 = middle)', { joint: ONE(...(R?.caps.servos || []).map(String).slice(0, 12)), position: INT(-100, 100) }, ['joint', 'position']];
  return SCHEMA[name] || ['', {}, []];
}
const TUNED = new Set(['self.system.get_config', 'self.system.set_power_mode', 'self.system.set_status_light', 'self.system.set_screen_rotation']); // root 도우미가 있는 기기만
const has = name => { if (TUNED.has(name)) return tuneHas(); if (NEED_SPK.has(name)) return !!spk(); if (BODY[name]) { const R = body(); try { return !!(R && BODY[name](R)); } catch { return false; } } return true; };
const listed = () => Object.keys(TOOLS).filter(has).map(name => { const [description, properties, required] = schemaOf(name); return { name, description, inputSchema: { type: 'object', properties, ...(required.length && { required }) } }; });
async function mcp(p) {
  const id = p?.id, res = r => send({ type: 'mcp', payload: { jsonrpc: '2.0', id, ...r } });
  if (id == null) return;
  if (p.method === 'initialize') return res({ result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'lumi-pi', version: VERSION } } });
  if (p.method === 'tools/list') return res({ result: { tools: listed() } });
  if (p.method !== 'tools/call') return res({ error: { code: -32601, message: 'Unknown method: ' + p.method } });
  const t = has(p.params?.name) && TOOLS[p.params?.name]; if (!t) return res({ error: { code: -32601, message: 'Unknown tool: ' + p.params?.name } });
  try { res({ result: await t(p.params.arguments || {}) }); } catch (e) { res({ result: ok(String(e.message || e).slice(0, 200), true) }); }
}
async function otaNow() { const j = await latest().catch(() => null); if (j && !j.bad && (j.newer || j.fix)) { console.log(`웹에서 업데이트 확인: ${VERSION} -> ${j.version}`); await install().catch(e => console.log('업데이트 실패:', e.message)); } }
function onMessage(text) {
  let m; try { m = JSON.parse(text); } catch { return; }
  if (m.type === 'mcp') return void mcp(m.payload).catch(() => {});
  if (m.type === 'talk') return void push({ t: 'talk' });
  if (m.type === 'say') { const x = String(m.text || '').slice(0, 300); if (x) push({ t: 'say', text: x, mood: EXPR.has(m.mood) ? m.mood : 'neutral' }); return; }
  if (m.type === 'web') { if (!['typing', 'thinking', 'reply', 'idle'].includes(m.what)) return; push({ t: 'web', what: m.what, ...(EXPR.has(m.mood) && { mood: m.mood }) }); return; }
  if (m.type === 'update') return void (S.opt.ota || otaNow)();
  if (m.type === 'follow' && typeof m.on === 'boolean') return void Promise.resolve().then(() => S.opt.follow(m.on)).catch(() => {}); // 웹과 같은 설정 쓰기(srv/sync.mjs setFollow): 다시 켜질 땐 뒤따르는 {type:'sync'} 가 바로 맞춘다
  if (m.type === 'sync' && Date.now() - S.syncAt > 2000) { S.syncAt = Date.now(); return void Promise.resolve().then(S.opt.sync).catch(() => {}); } // 웹이 설정·목록을 바꿨다: 30초를 안 기다리고 지금 맞춘다(2초에 한 번까지)
}

// ---- 계정에서 줄 열쇠 받기
async function getThing(o) {
  const g = o.auth(); if (!g) return null;
  const r = await fetch(o.base + '/api/dev/thing', { method: 'POST', headers: { authorization: 'Bearer ' + g.token, 'content-type': 'application/json', ...(await o.osh()) }, body: JSON.stringify({ id: o.rid(), name: o.name() }), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error || !j.token || !/^wss?:\/\//.test(j.ctl || '')) { const e = new Error(j.error || 'thing ' + r.status); e.status = r.status; e.unavailable = j.error === 'unavailable'; e.slow = ['no account', 'pro plan', 'bad robot', 'too many devices'].includes(j.error); throw e; }
  return j;
}
const delay = n => Math.min(60, 5 * 2 ** Math.min(n, 4)) * 1000; // 5 10 20 40 60

async function run(o) {
  let thing = null, bad = 0;
  while (!S.stop) {
    if (!o.auth() || o.terms()) { S.on = false; thing = null; await sleep(o.idle); continue; }
    try {
      thing ||= await getThing(o);
      const ws = new WS(thing.ctl, { Authorization: 'Bearer ' + thing.token, 'Client-Id': thing.id, 'Protocol-Version': '1' }); S.ws = ws;
      const code = await new Promise(res => {
        let last = Date.now(), pinger;
        ws.on('open', () => { S.on = true; S.tries = 0; S.sent = ''; send(hello()); S.sent = S.face.s; last = Date.now(); pinger = setInterval(() => { if (Date.now() - last > o.dead || !o.auth() || o.terms()) return ws.close(); ws.ping(); }, o.ping); });
        ws.on('message', t => { last = Date.now(); onMessage(t); }); ws.on('pong', () => { last = Date.now(); });
        ws.on('error', () => {}); ws.on('close', c => { clearInterval(pinger); res(c); });
        S.kill = () => ws.close();
      });
      S.on = false; S.ws = null; S.q.length = 0;
      if (code === 401 || code === 403) thing = null; // 열쇠가 죽었다(부팅마다 새로 받는 것): 다시 받는다
      if (S.stop) break;
      if (code === 4001) { await sleep((50e3 + Math.random() * 20e3) * o.scale); continue; } // 다른 곳에서 같은 열쇠로 붙어 자리를 내줌: 1분 쉰다(안 그러면 둘이 몇 초마다 서로 끊는다)
    } catch (e) {
      S.on = false; S.ws = null; if (e.status === 401 || e.status === 403 || e.unavailable) thing = null;
      if (e.slow) { S.tries++; await sleep(600e3 * o.scale); continue; } // 서버가 이 계정·로봇은 안 받는다(요금제·기기 수 등): 10분에 한 번만 다시 물어본다
    }
    await sleep(delay(S.tries++) * o.scale);
  }
}
const sleep = ms => new Promise(r => { S.timer = setTimeout(r, ms); S.timer.unref?.(); S.wake = r; });

/** 켜기. opt 는 시험용(기본은 이 로봇의 계정·동의·주소) */
export function startLink(opt = {}) {
  if (S.running) return; S.running = true; S.stop = false;
  let parts = null; import('./parts.mjs').then(m => { parts = m; }, () => {}); // 몸(ROBOT)은 서버가 켤 때 연다: 그때 그때 읽는다
  const o = { base: PUBLIC, auth: () => glink, terms: () => needTerms(), osh: osHeader, rid: () => device().pub, name: () => String(setupJ().bot || '').slice(0, 30) || 'Lumi', idle: 5000, ping: 25000, dead: 70000, scale: 1,
    robot: () => parts?.ROBOT || null, sync: () => import('./sync.mjs').then(m => m.syncNow()), follow: on => import('./sync.mjs').then(m => m.setFollow(on)), ...opt };
  S.opt = o; run(o);
}
export function stopLink() { S.stop = true; S.running = false; S.on = false; S.kill?.(); S.wake?.(); clearTimeout(S.timer); }
export const linkReset = () => { Object.assign(S, { ws: null, on: false, tries: 0, face: { s: 'idle', vol: null, bri: null, at: 0, app: false, dark: false }, q: [], waiters: [], sent: '', syncAt: 0 }); };
export const startLinkOnDevice = () => { if (HOME || process.env.LUMI_LINK === '1') startLink(); }; // 기기에서만(시험은 LUMI_LINK=1)
