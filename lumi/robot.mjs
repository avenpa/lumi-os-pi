// Robot hardware layer (HAL): a thin interface that lets Lumi software drive any robot body with the same commands. No dependencies.
//   Lumi knows only these commands: drive (forward/back lin | rotation ang, -1..1) | servo (joint id, -1..1) | led (r,g,b) | stop | estop/reset
//   The body (driver) reports sensor values as state (distance_cm, battery, bump ...). Four drivers: sim (virtual robot) | serial (JSON lines) | http | file (your own driver)
//   Safety is enforced here (same rules for any driver, AI or screen): speed cap (maxSpeed) | command lifetime (ttl, it stops if not renewed) | emergency stop (estop, rejects all commands until reset)
// Details: docs/ROBOT-SDK.md
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const LIMITS = { maxSpeed: 0.5, ttl: 500, maxMs: 5000 };
const T = (lang, ko, en) => (lang === 'en' ? en : ko); // Only 'en' gets English text, everything else is Korean
const num = (x, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(+x) ? +x : 0));
const COLORS = {
  red: [255, 0, 0],
  green: [0, 200, 0],
  blue: [0, 80, 255],
  white: [255, 255, 255],
  yellow: [255, 200, 0],
  purple: [160, 0, 255],
  off: [0, 0, 0],
};

// ---- Virtual robot: a two-wheeled robot roaming a 4 x 3 m room. Lets you test and demo everything without motors.
function sim(o = {}) {
  const W = o.w || 4,
    H = o.h || 3,
    S = { x: W / 2, y: H / 2, th: 0, v: 0, w: 0, battery: 100, bump: 0 };
  let cmd = { lin: 0, ang: 0 },
    t = null,
    emit;
  const ray = () => {
    // Distance to the front wall (cm)
    const dx = Math.cos(S.th),
      dy = Math.sin(S.th),
      d = [];
    if (dx > 1e-6) d.push((W - S.x) / dx);
    else if (dx < -1e-6) d.push(-S.x / dx);
    if (dy > 1e-6) d.push((H - S.y) / dy);
    else if (dy < -1e-6) d.push(-S.y / dy);
    return Math.round(Math.min(...d, 400) * 100);
  };
  const step = dt => {
    S.v = cmd.lin * 0.5;
    S.w = cmd.ang * 2;
    S.th = (S.th + S.w * dt) % (2 * Math.PI);
    const nx = S.x + Math.cos(S.th) * S.v * dt,
      ny = S.y + Math.sin(S.th) * S.v * dt;
    S.bump = nx < 0.1 || nx > W - 0.1 || ny < 0.1 || ny > H - 0.1 ? 1 : 0;
    if (!S.bump) {
      S.x = nx;
      S.y = ny;
    }
    S.battery = Math.max(0, S.battery - (Math.abs(S.v) + Math.abs(S.w) * 0.1) * dt * 0.05);
    emit({
      x: +S.x.toFixed(3),
      y: +S.y.toFixed(3),
      th: +S.th.toFixed(3),
      v: +S.v.toFixed(2),
      w: +S.w.toFixed(2),
      distance_cm: ray(),
      battery: +S.battery.toFixed(1),
      bump: S.bump,
    });
  };
  return {
    name: 'sim',
    caps: { drive: true, led: true, servos: ['head'], sensors: ['distance_cm', 'battery', 'bump', 'x', 'y', 'th'] },
    open(e) {
      emit = e;
      emit({ connected: true, room_w: W, room_h: H });
      step(0);
      t = setInterval(() => step(0.05), 50);
      t.unref?.();
    },
    send(m) {
      if (m.t === 'drive') cmd = { lin: m.lin, ang: m.ang };
      else if (m.t === 'led') emit({ led: m.rgb.join(',') });
      else if (m.t === 'servo') emit({ ['servo_' + m.id]: m.pos });
    },
    close() {
      clearInterval(t);
    },
  };
}

// ---- Serial: Arduino, ESP32 or motor boards. One JSON per line (\n). Lumi -> body {"t":"drive","lin":0.2,"ang":0} / body -> Lumi {"t":"state","distance_cm":23} | {"t":"hello","caps":{...}}
function serial(o = {}, lang) {
  if (!o.path)
    throw new Error(
      T(
        lang,
        'serial 드라이버는 path 가 필요해요 (예: /dev/ttyUSB0)',
        'The serial driver needs a path (e.g. /dev/ttyUSB0)'
      )
    );
  let rs,
    ws,
    buf = '',
    emit,
    off = false,
    caps = { drive: true },
    seen = 0,
    hb = null;
  const timeout = o.timeout || 3000; // If no line arrives from the body for this long, treat it as disconnected (pogo dock came loose or body power is off)
  const connect = () => {
    if (off) return;
    execFile('stty', ['-F', o.path, String(o.baud || 115200), 'raw', '-echo'], () => {
      // Failure is fine on a fake device (pipe)
      if (off) return;
      rs = fs.createReadStream(o.path, { encoding: 'utf8' });
      ws = fs.createWriteStream(o.path, { flags: 'r+' });
      seen = Date.now();
      emit({ connected: true });
      const lost = () => {
        emit({ connected: false });
        rs?.destroy();
        ws?.destroy();
        rs = ws = null;
        setTimeout(connect, 3000).unref?.();
      };
      rs.on('data', d => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          line(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
        if (buf.length > 8192) buf = '';
      });
      rs.on('error', lost);
      ws.on('error', () => {});
      rs.on('close', () => !off && rs && lost());
    });
  };
  const line = s => {
    let j;
    try {
      j = JSON.parse(s);
    } catch {
      return;
    }
    seen = Date.now();
    emit({ connected: true });
    if (j.t === 'hello' && j.caps && typeof j.caps === 'object') {
      caps = j.caps;
      emit({ hello: 1 });
    } else if (j.t === 'state') {
      const { t, ...rest } = j;
      emit(rest);
    }
  };
  return {
    name: 'serial',
    get caps() {
      return caps;
    },
    open(e) {
      emit = e;
      connect();
      hb = setInterval(
        () => seen && Date.now() - seen > timeout && emit({ connected: false }),
        Math.min(500, timeout / 2)
      );
      hb.unref?.();
    },
    send(m) {
      ws?.write(JSON.stringify(m) + '\n');
    },
    close() {
      off = true;
      clearInterval(hb);
      rs?.destroy();
      ws?.destroy();
    },
  };
}

// ---- HTTP: Wi-Fi robots (ESP32 web server, ROS bridge etc.). The body receives POST {url}/cmd and GET {url}/state returns JSON.
function http(o = {}, lang) {
  if (!/^https?:\/\//.test(o.url || ''))
    throw new Error(
      T(
        lang,
        'http 드라이버는 url 이 필요해요 (예: http://192.168.0.50)',
        'The http driver needs a url (e.g. http://192.168.0.50)'
      )
    );
  const base = o.url.replace(/\/$/, ''),
    H = { 'content-type': 'application/json', ...(o.token ? { authorization: 'Bearer ' + o.token } : {}) };
  let t,
    emit,
    caps = { drive: true };
  const poll = async () => {
    try {
      const r = await fetch(base + '/state', { headers: H, signal: AbortSignal.timeout(2000) });
      if (!r.ok) throw 0;
      const j = await r.json();
      if (j.caps && typeof j.caps === 'object') {
        caps = j.caps;
        delete j.caps;
      }
      emit({ ...j, connected: true });
    } catch {
      emit({ connected: false });
    }
  };
  return {
    name: 'http',
    get caps() {
      return caps;
    },
    open(e) {
      emit = e;
      poll();
      t = setInterval(poll, o.every || 500);
      t.unref?.();
    },
    send(m) {
      fetch(base + '/cmd', {
        method: 'POST',
        headers: H,
        body: JSON.stringify(m),
        signal: AbortSignal.timeout(2000),
      }).catch(() => emit({ connected: false }));
    },
    close() {
      clearInterval(t);
    },
  };
}

// ---- Your own driver: the default export of data/drivers/<name>.mjs is (options) => driver. Files outside the folder are not allowed.
async function file(o, dir, lang) {
  const root = path.resolve(dir || '.', 'drivers'),
    p = path.resolve(root, String(o.path || ''));
  if (!o.path || !p.startsWith(root + path.sep) || !fs.existsSync(p))
    throw new Error(
      T(
        lang,
        'file 드라이버는 data/drivers/ 안의 파일만 쓸 수 있어요',
        'The file driver can only use files inside data/drivers/'
      )
    );
  const d = (await import(p + '?v=' + fs.statSync(p).mtimeMs)).default(o);
  if (typeof d?.send !== 'function' || typeof d?.open !== 'function')
    throw new Error(
      T(
        lang,
        '드라이버는 { caps, open(emit), send(msg), close() } 이어야 해요',
        'A driver must be { caps, open(emit), send(msg), close() }'
      )
    );
  return { name: d.name || 'file', close() {}, ...d };
}

const DRIVERS = {
  sim,
  serial,
  http,
  base: (o, lang) =>
    Object.defineProperty(
      serial({ path: fs.existsSync('/dev/ttyAMA0') ? '/dev/ttyAMA0' : '/dev/ttyS2', ...o }, lang),
      'name',
      { value: 'base' }
    ),
}; // base = body module that docks to the pogo pins under the head (UART: Pi = ttyAMA0, Radxa Zero 3W = ttyS2) (docs/BASE-MODULE.md). Removing the head is detected as a disconnect.

// ---- Robot: driver + safety rules + state subscription
export async function createRobot(cfg, { dataDir, log = () => {}, lang } = {}) {
  // lang: with 'en' config error text is English (default Korean)
  if (!cfg || !cfg.driver) return null;
  const maxSpeed = num(cfg.maxSpeed ?? LIMITS.maxSpeed, 0.05, 1),
    ttl = num(cfg.ttl ?? LIMITS.ttl, 100, LIMITS.maxMs);
  const drv = cfg.driver === 'file' ? await file(cfg, dataDir, lang) : DRIVERS[cfg.driver]?.(cfg, lang);
  if (!drv)
    throw new Error(
      T(lang, '모르는 드라이버예요: ', 'Unknown driver: ') + cfg.driver + ' (sim · serial · http · file)'
    );
  const state = { connected: false },
    subs = new Set();
  let estop = false,
    wd = null;
  const emit = patch => {
    Object.assign(state, patch);
    for (const f of subs)
      try {
        f(state);
      } catch {}
  };
  const send = m => {
    try {
      drv.send(m);
    } catch (e) {
      log('robot send', e.message);
    }
  };
  const halt = () => {
    clearTimeout(wd);
    wd = null;
    send({ t: 'drive', lin: 0, ang: 0 });
  };
  await drv.open(emit);
  const R = {
    get driver() {
      return drv.name;
    },
    get caps() {
      return drv.caps || { drive: true };
    },
    get estop() {
      return estop;
    },
    ai: !!cfg.ai, // ai: may the AI move the body (default off)
    info: () => ({ driver: drv.name, caps: R.caps, maxSpeed, ttl, estop, ai: R.ai, state: { ...state } }),
    on: f => (subs.add(f), () => subs.delete(f)),
    // Returns {ok:true} | {ok:false, error}. All rules are enforced here (speed cap, command lifetime, emergency stop).
    cmd(c, lang) {
      // lang: with 'en' error text is English
      const t = String(c?.t || '');
      if (t === 'estop') {
        estop = true;
        halt();
        emit({});
        return { ok: true, estop };
      }
      if (t === 'reset') {
        estop = false;
        emit({});
        return { ok: true, estop };
      }
      if (t === 'stop') {
        halt();
        return { ok: true };
      }
      if (estop)
        return {
          ok: false,
          error: T(
            lang,
            '비상정지 중이에요. reset 을 보내야 움직여요',
            'Emergency stop is on. Send reset before moving.'
          ),
        };
      if (state.connected === false)
        return {
          ok: false,
          error: T(
            lang,
            '몸이 연결돼 있지 않아요(도킹·전원 확인)',
            'The body is not connected (check the dock and power).'
          ),
        }; // Do not queue commands when there is no body
      if (t === 'drive') {
        if (!R.caps.drive) return { ok: false, error: T(lang, '이 로봇은 바퀴가 없어요', 'This robot has no wheels.') };
        const ms = num(c.ms ?? ttl, 50, LIMITS.maxMs);
        send({
          t: 'drive',
          lin: +(num(c.lin, -1, 1) * maxSpeed).toFixed(3),
          ang: +(num(c.ang, -1, 1) * maxSpeed).toFixed(3),
        });
        clearTimeout(wd);
        wd = setTimeout(halt, ms);
        wd.unref?.();
        return { ok: true, ms };
      }
      if (t === 'servo') {
        const id = String(c.id || '');
        if (!(R.caps.servos || []).includes(id))
          return { ok: false, error: T(lang, '그런 관절이 없어요: ', 'No such joint: ') + id };
        send({ t: 'servo', id, pos: num(c.pos, -1, 1) });
        return { ok: true };
      }
      if (t === 'led') {
        if (!R.caps.led) return { ok: false, error: T(lang, '이 로봇은 LED 가 없어요', 'This robot has no LED.') };
        const rgb = Array.isArray(c.rgb) ? c.rgb.slice(0, 3).map(x => Math.round(num(x, 0, 255))) : COLORS[c.color];
        if (!rgb || rgb.length !== 3)
          return {
            ok: false,
            error: T(
              lang,
              'rgb [0-255 x3] 나 color(' + Object.keys(COLORS).join('·') + ') 를 주세요',
              'Give rgb [0-255 x3] or a color (' + Object.keys(COLORS).join(', ') + ').'
            ),
          };
        send({ t: 'led', rgb });
        return { ok: true };
      }
      return { ok: false, error: T(lang, '모르는 명령이에요: ', 'Unknown command: ') + t };
    },
    close() {
      halt();
      drv.close?.();
      subs.clear();
    },
  };
  return R;
}

// Spoken movement (AI <move>, screen buttons) -> command. "앞 2", "뒤", "왼 1", "오른 1", "정지", "돌기". English: "forward 3", "back 2s", "left 1", "turn right", "spin", "stop".
export function parseMove(arg) {
  const a = String(arg || '').trim(),
    m = /^(앞|전진|뒤|후진|왼|좌|오른|우|돌|정지|멈)\S*\s*(\d+(?:\.\d+)?)?/.exec(a);
  if (!m) return parseMoveEn(a);
  const sec = num(m[2] ?? 1, 0.2, 3),
    ms = Math.round(sec * 1000),
    k = m[1];
  if (/^(정지|멈)/.test(k)) return { t: 'stop' };
  if (/^(앞|전진)/.test(k)) return { t: 'drive', lin: 1, ang: 0, ms };
  if (/^(뒤|후진)/.test(k)) return { t: 'drive', lin: -1, ang: 0, ms };
  if (/^(왼|좌)/.test(k)) return { t: 'drive', lin: 0, ang: 1, ms };
  if (/^(오른|우)/.test(k)) return { t: 'drive', lin: 0, ang: -1, ms };
  return { t: 'drive', lin: 0, ang: 1, ms: Math.max(ms, 1500) };
}
// English movement: the first word is a direction or stop (go/move/drive/walk may precede it), then seconds ("3", "3s", "for 3 seconds"). The whole word must match (not "stopping").
function parseMoveEn(a) {
  const m =
    /^(?:(?:go|move|drive|walk|please)\s+)*(forwards?|ahead|backwards?|back|reverse|left|right|turn|spin|rotate|stop|halt|freeze)\b(?:\s+(left|right|around))?(?:\s+for)?\s*(\d+(?:\.\d+)?)?\s*(?:s|secs?|seconds?)?\b/i.exec(
      a
    );
  if (!m) return null;
  const k = m[1].toLowerCase(),
    dir = (m[2] || '').toLowerCase(),
    sec = num(m[3] ?? 1, 0.2, 3),
    ms = Math.round(sec * 1000);
  if (/^(stop|halt|freeze)$/.test(k)) return { t: 'stop' };
  if (/^(forwards?|ahead)$/.test(k)) return { t: 'drive', lin: 1, ang: 0, ms };
  if (/^(back|backwards?|reverse)$/.test(k)) return { t: 'drive', lin: -1, ang: 0, ms };
  if (k === 'left' || (/^(turn|spin|rotate)$/.test(k) && dir === 'left')) return { t: 'drive', lin: 0, ang: 1, ms };
  if (k === 'right' || (/^(turn|spin|rotate)$/.test(k) && dir === 'right')) return { t: 'drive', lin: 0, ang: -1, ms };
  return { t: 'drive', lin: 0, ang: 1, ms: Math.max(ms, 1500) }; // turn/spin/rotate (around)
}
