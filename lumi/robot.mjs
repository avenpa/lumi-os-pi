// 로봇 하드웨어 층(HAL): 루미 소프트웨어가 어떤 로봇 몸이든 같은 말로 움직이게 하는 얇은 규격. 의존성 없음.
//   루미는 아래 명령만 안다: drive(앞뒤 lin · 회전 ang, -1..1) · servo(관절 id, -1..1) · led(r,g,b) · stop · estop/reset
//   몸(드라이버)은 센서 값을 state 로 올린다(distance_cm, battery, bump …). 드라이버 4종: sim(가상 로봇) · serial(JSON 줄) · http · file(내가 쓴 드라이버)
//   안전은 여기서 지킨다(드라이버·AI·화면 누구든 같은 규칙): 속도 상한(maxSpeed) · 명령 수명(ttl, 안 이어 주면 멈춤) · 비상정지(estop, reset 전까지 모든 명령 거절)
// 자세한 설명: docs/ROBOT-SDK.md
import fs from 'node:fs'; import path from 'node:path'; import { execFile } from 'node:child_process';

export const LIMITS = { maxSpeed: 0.5, ttl: 500, maxMs: 5000 };
const T = (lang, ko, en) => lang === 'en' ? en : ko; // 영어(lang 'en')만 영어 글, 나머지는 한국어
const num = (x, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(+x) ? +x : 0));
const COLORS = { red: [255, 0, 0], green: [0, 200, 0], blue: [0, 80, 255], white: [255, 255, 255], yellow: [255, 200, 0], purple: [160, 0, 255], off: [0, 0, 0] };

// ---- 가상 로봇: 4 x 3 m 방 안을 도는 두 바퀴 로봇. 모터가 없어도 모든 것을 시험·시연한다
function sim(o = {}) {
  const W = o.w || 4, H = o.h || 3, S = { x: W / 2, y: H / 2, th: 0, v: 0, w: 0, battery: 100, bump: 0 };
  let cmd = { lin: 0, ang: 0 }, t = null, emit;
  const ray = () => { // 앞쪽 벽까지 거리(cm)
    const dx = Math.cos(S.th), dy = Math.sin(S.th), d = [];
    if (dx > 1e-6) d.push((W - S.x) / dx); else if (dx < -1e-6) d.push(-S.x / dx);
    if (dy > 1e-6) d.push((H - S.y) / dy); else if (dy < -1e-6) d.push(-S.y / dy);
    return Math.round(Math.min(...d, 400) * 100);
  };
  const step = dt => {
    S.v = cmd.lin * 0.5; S.w = cmd.ang * 2; S.th = (S.th + S.w * dt) % (2 * Math.PI);
    const nx = S.x + Math.cos(S.th) * S.v * dt, ny = S.y + Math.sin(S.th) * S.v * dt;
    S.bump = nx < 0.1 || nx > W - 0.1 || ny < 0.1 || ny > H - 0.1 ? 1 : 0;
    if (!S.bump) { S.x = nx; S.y = ny; }
    S.battery = Math.max(0, S.battery - (Math.abs(S.v) + Math.abs(S.w) * 0.1) * dt * 0.05);
    emit({ x: +S.x.toFixed(3), y: +S.y.toFixed(3), th: +S.th.toFixed(3), v: +S.v.toFixed(2), w: +S.w.toFixed(2), distance_cm: ray(), battery: +S.battery.toFixed(1), bump: S.bump });
  };
  return {
    name: 'sim', caps: { drive: true, led: true, servos: ['head'], sensors: ['distance_cm', 'battery', 'bump', 'x', 'y', 'th'] },
    open(e) { emit = e; emit({ connected: true, room_w: W, room_h: H }); step(0); t = setInterval(() => step(0.05), 50); t.unref?.(); },
    send(m) { if (m.t === 'drive') cmd = { lin: m.lin, ang: m.ang }; else if (m.t === 'led') emit({ led: m.rgb.join(',') }); else if (m.t === 'servo') emit({ ['servo_' + m.id]: m.pos }); },
    close() { clearInterval(t); },
  };
}

// ---- 시리얼: 아두이노·ESP32·모터 보드. 한 줄에 JSON 하나(\n). 루미 -> 몸 {"t":"drive","lin":0.2,"ang":0} / 몸 -> 루미 {"t":"state","distance_cm":23} · {"t":"hello","caps":{...}}
function serial(o = {}, lang) {
  if (!o.path) throw new Error(T(lang, 'serial 드라이버는 path 가 필요해요 (예: /dev/ttyUSB0)', 'The serial driver needs a path (e.g. /dev/ttyUSB0)'));
  let rs, ws, buf = '', emit, off = false, caps = { drive: true }, seen = 0, hb = null;
  const timeout = o.timeout || 3000; // 몸에서 이 시간 동안 아무 줄도 안 오면 연결 끊김(포고 도킹이 빠졌거나 몸 전원이 꺼짐)
  const connect = () => {
    if (off) return;
    execFile('stty', ['-F', o.path, String(o.baud || 115200), 'raw', '-echo'], () => { // 가짜 장치(파이프)에선 실패해도 괜찮다
      if (off) return;
      rs = fs.createReadStream(o.path, { encoding: 'utf8' }); ws = fs.createWriteStream(o.path, { flags: 'r+' }); seen = Date.now(); emit({ connected: true });
      const lost = () => { emit({ connected: false }); rs?.destroy(); ws?.destroy(); rs = ws = null; setTimeout(connect, 3000).unref?.(); };
      rs.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } if (buf.length > 8192) buf = ''; });
      rs.on('error', lost); ws.on('error', () => {}); rs.on('close', () => !off && rs && lost());
    });
  };
  const line = s => {
    let j; try { j = JSON.parse(s); } catch { return; }
    seen = Date.now(); emit({ connected: true });
    if (j.t === 'hello' && j.caps && typeof j.caps === 'object') { caps = j.caps; emit({ hello: 1 }); }
    else if (j.t === 'state') { const { t, ...rest } = j; emit(rest); }
  };
  return {
    name: 'serial', get caps() { return caps; },
    open(e) { emit = e; connect(); hb = setInterval(() => seen && Date.now() - seen > timeout && emit({ connected: false }), Math.min(500, timeout / 2)); hb.unref?.(); },
    send(m) { ws?.write(JSON.stringify(m) + '\n'); },
    close() { off = true; clearInterval(hb); rs?.destroy(); ws?.destroy(); },
  };
}

// ---- HTTP: Wi‑Fi 로봇(ESP32 웹서버, ROS 다리 등). 몸이 POST {url}/cmd 를 받고 GET {url}/state 가 JSON 을 돌려준다
function http(o = {}, lang) {
  if (!/^https?:\/\//.test(o.url || '')) throw new Error(T(lang, 'http 드라이버는 url 이 필요해요 (예: http://192.168.0.50)', 'The http driver needs a url (e.g. http://192.168.0.50)'));
  const base = o.url.replace(/\/$/, ''), H = { 'content-type': 'application/json', ...(o.token ? { authorization: 'Bearer ' + o.token } : {}) };
  let t, emit, caps = { drive: true };
  const poll = async () => {
    try { const r = await fetch(base + '/state', { headers: H, signal: AbortSignal.timeout(2000) }); if (!r.ok) throw 0; const j = await r.json(); if (j.caps && typeof j.caps === 'object') { caps = j.caps; delete j.caps; } emit({ ...j, connected: true }); }
    catch { emit({ connected: false }); }
  };
  return {
    name: 'http', get caps() { return caps; },
    open(e) { emit = e; poll(); t = setInterval(poll, o.every || 500); t.unref?.(); },
    send(m) { fetch(base + '/cmd', { method: 'POST', headers: H, body: JSON.stringify(m), signal: AbortSignal.timeout(2000) }).catch(() => emit({ connected: false })); },
    close() { clearInterval(t); },
  };
}

// ---- 내가 쓴 드라이버: data/drivers/<이름>.mjs 의 default export 가 (옵션) => 드라이버. 폴더 밖 파일은 못 쓴다
async function file(o, dir, lang) {
  const root = path.resolve(dir || '.', 'drivers'), p = path.resolve(root, String(o.path || ''));
  if (!o.path || !p.startsWith(root + path.sep) || !fs.existsSync(p)) throw new Error(T(lang, 'file 드라이버는 data/drivers/ 안의 파일만 쓸 수 있어요', 'The file driver can only use files inside data/drivers/'));
  const d = (await import(p + '?v=' + fs.statSync(p).mtimeMs)).default(o);
  if (typeof d?.send !== 'function' || typeof d?.open !== 'function') throw new Error(T(lang, '드라이버는 { caps, open(emit), send(msg), close() } 이어야 해요', 'A driver must be { caps, open(emit), send(msg), close() }'));
  return { name: d.name || 'file', close() {}, ...d };
}

const DRIVERS = { sim, serial, http, base: (o, lang) => Object.defineProperty(serial({ path: fs.existsSync('/dev/ttyAMA0') ? '/dev/ttyAMA0' : '/dev/ttyS2', ...o }, lang), 'name', { value: 'base' }) }; // base = 머리 밑 포고 핀(UART: Pi = ttyAMA0, Radxa Zero 3W = ttyS2)에 도킹하는 몸통 모듈(docs/BASE-MODULE.md). 머리를 떼면 연결 끊김으로 알아챈다

// ---- 로봇: 드라이버 + 안전 규칙 + 상태 구독
export async function createRobot(cfg, { dataDir, log = () => {}, lang } = {}) { // lang: 'en' 이면 설정 오류 글이 영어(기본 한국어)
  if (!cfg || !cfg.driver) return null;
  const maxSpeed = num(cfg.maxSpeed ?? LIMITS.maxSpeed, 0.05, 1), ttl = num(cfg.ttl ?? LIMITS.ttl, 100, LIMITS.maxMs);
  const drv = cfg.driver === 'file' ? await file(cfg, dataDir, lang) : DRIVERS[cfg.driver]?.(cfg, lang);
  if (!drv) throw new Error(T(lang, '모르는 드라이버예요: ', 'Unknown driver: ') + cfg.driver + ' (sim · serial · http · file)');
  const state = { connected: false }, subs = new Set(); let estop = false, wd = null;
  const emit = patch => { Object.assign(state, patch); for (const f of subs) try { f(state); } catch {} };
  const send = m => { try { drv.send(m); } catch (e) { log('robot send', e.message); } };
  const halt = () => { clearTimeout(wd); wd = null; send({ t: 'drive', lin: 0, ang: 0 }); };
  await drv.open(emit);
  const R = {
    get driver() { return drv.name; }, get caps() { return drv.caps || { drive: true }; }, get estop() { return estop; }, ai: !!cfg.ai, // ai: AI 가 몸을 움직여도 되나(기본 꺼짐)
    info: () => ({ driver: drv.name, caps: R.caps, maxSpeed, ttl, estop, ai: R.ai, state: { ...state } }),
    on: f => (subs.add(f), () => subs.delete(f)),
    // 반환: {ok:true} | {ok:false, error}. 규칙은 전부 여기서 (속도 상한 · 명령 수명 · 비상정지)
    cmd(c, lang) { // lang: 'en' 이면 오류 글이 영어
      const t = String(c?.t || '');
      if (t === 'estop') { estop = true; halt(); emit({}); return { ok: true, estop }; }
      if (t === 'reset') { estop = false; emit({}); return { ok: true, estop }; }
      if (t === 'stop') { halt(); return { ok: true }; }
      if (estop) return { ok: false, error: T(lang, '비상정지 중이에요. reset 을 보내야 움직여요', 'Emergency stop is on. Send reset before moving.') };
      if (state.connected === false) return { ok: false, error: T(lang, '몸이 연결돼 있지 않아요(도킹·전원 확인)', 'The body is not connected (check the dock and power).') }; // 몸이 없는데 명령을 쌓지 않는다
      if (t === 'drive') {
        if (!R.caps.drive) return { ok: false, error: T(lang, '이 로봇은 바퀴가 없어요', 'This robot has no wheels.') };
        const ms = num(c.ms ?? ttl, 50, LIMITS.maxMs);
        send({ t: 'drive', lin: +(num(c.lin, -1, 1) * maxSpeed).toFixed(3), ang: +(num(c.ang, -1, 1) * maxSpeed).toFixed(3) });
        clearTimeout(wd); wd = setTimeout(halt, ms); wd.unref?.(); return { ok: true, ms };
      }
      if (t === 'servo') {
        const id = String(c.id || ''); if (!(R.caps.servos || []).includes(id)) return { ok: false, error: T(lang, '그런 관절이 없어요: ', 'No such joint: ') + id };
        send({ t: 'servo', id, pos: num(c.pos, -1, 1) }); return { ok: true };
      }
      if (t === 'led') {
        if (!R.caps.led) return { ok: false, error: T(lang, '이 로봇은 LED 가 없어요', 'This robot has no LED.') };
        const rgb = Array.isArray(c.rgb) ? c.rgb.slice(0, 3).map(x => Math.round(num(x, 0, 255))) : COLORS[c.color];
        if (!rgb || rgb.length !== 3) return { ok: false, error: T(lang, 'rgb [0-255 x3] 나 color(' + Object.keys(COLORS).join('·') + ') 를 주세요', 'Give rgb [0-255 x3] or a color (' + Object.keys(COLORS).join(', ') + ').') };
        send({ t: 'led', rgb }); return { ok: true };
      }
      return { ok: false, error: T(lang, '모르는 명령이에요: ', 'Unknown command: ') + t };
    },
    close() { halt(); drv.close?.(); subs.clear(); },
  };
  return R;
}

// 말로 하는 움직임(AI <move>, 화면 버튼) -> 명령. "앞 2" "뒤" "왼 1" "오른 1" "정지" "돌기". 영어: "forward 3" "back 2s" "left 1" "turn right" "spin" "stop"
export function parseMove(arg) {
  const a = String(arg || '').trim(), m = /^(앞|전진|뒤|후진|왼|좌|오른|우|돌|정지|멈)\S*\s*(\d+(?:\.\d+)?)?/.exec(a);
  if (!m) return parseMoveEn(a);
  const sec = num(m[2] ?? 1, 0.2, 3), ms = Math.round(sec * 1000), k = m[1];
  if (/^(정지|멈)/.test(k)) return { t: 'stop' };
  if (/^(앞|전진)/.test(k)) return { t: 'drive', lin: 1, ang: 0, ms };
  if (/^(뒤|후진)/.test(k)) return { t: 'drive', lin: -1, ang: 0, ms };
  if (/^(왼|좌)/.test(k)) return { t: 'drive', lin: 0, ang: 1, ms };
  if (/^(오른|우)/.test(k)) return { t: 'drive', lin: 0, ang: -1, ms };
  return { t: 'drive', lin: 0, ang: 1, ms: Math.max(ms, 1500) };
}
// 영어 움직임: 첫 낱말이 방향·멈춤(앞에 go/move/drive/walk 가 와도 됨), 뒤에 초("3", "3s", "for 3 seconds"). 낱말 전체가 맞아야 한다("stopping" 같은 말은 아님)
function parseMoveEn(a) {
  const m = /^(?:(?:go|move|drive|walk|please)\s+)*(forwards?|ahead|backwards?|back|reverse|left|right|turn|spin|rotate|stop|halt|freeze)\b(?:\s+(left|right|around))?(?:\s+for)?\s*(\d+(?:\.\d+)?)?\s*(?:s|secs?|seconds?)?\b/i.exec(a);
  if (!m) return null;
  const k = m[1].toLowerCase(), dir = (m[2] || '').toLowerCase(), sec = num(m[3] ?? 1, 0.2, 3), ms = Math.round(sec * 1000);
  if (/^(stop|halt|freeze)$/.test(k)) return { t: 'stop' };
  if (/^(forwards?|ahead)$/.test(k)) return { t: 'drive', lin: 1, ang: 0, ms };
  if (/^(back|backwards?|reverse)$/.test(k)) return { t: 'drive', lin: -1, ang: 0, ms };
  if (k === 'left' || (/^(turn|spin|rotate)$/.test(k) && dir === 'left')) return { t: 'drive', lin: 0, ang: 1, ms };
  if (k === 'right' || (/^(turn|spin|rotate)$/.test(k) && dir === 'right')) return { t: 'drive', lin: 0, ang: -1, ms };
  return { t: 'drive', lin: 0, ang: 1, ms: Math.max(ms, 1500) }; // turn/spin/rotate (around)
}
