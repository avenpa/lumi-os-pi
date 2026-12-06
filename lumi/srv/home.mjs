// Smart home: connects to Home Assistant to read and control lights, plugs, fans, air conditioners, curtains, humidifiers, vacuums and scenes. See docs/SMART-HOME.md
// - The URL and token are in data/home-secret.json (0600). The token never leaves that file (not in API replies, logs or AI prompts).
// - No AI is called. A request like "turn off the living room light" is matched against device and room names here (no quota used, and text from a web page or mail cannot trick an AI into operating devices).
// - Door locks (lock), alarms (alarm_control_panel), garage doors and gates are never listed: a stray sentence or a mis-tap must not open them.
import fs from 'node:fs';
import path from 'node:path';
import { put } from './core.mjs';

const DOMAINS = [
  'light',
  'switch',
  'input_boolean',
  'fan',
  'climate',
  'cover',
  'humidifier',
  'vacuum',
  'scene',
  'script',
];
const ORDER = ['light', 'switch', 'fan', 'climate', 'cover', 'humidifier', 'vacuum'];
const MAX = 80; // number of devices handled by the UI and speech (some homes have hundreds of config switches)
const AREAS = `{% set o = namespace(d={}) %}{% for s in states %}{% set a = area_name(s.entity_id) %}{% if a %}{% set o.d = dict(o.d, **{s.entity_id: a}) %}{% endif %}{% endfor %}{{ o.d | tojson }}`;
const T = (lang, ko, en) => (lang === 'en' ? en : ko);
const norm = s =>
  String(s ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[\s·,.!?~'"’“”()\-_/]/g, '');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// One Home Assistant state -> the shape the UI and speech use (null for unknown or excluded kinds)
export function toItem(s, areas = {}) {
  const id = String(s?.entity_id || ''),
    dom = id.split('.')[0],
    a = s?.attributes || {};
  if (!DOMAINS.includes(dom) || !/^[a-z_]+\.[a-z0-9_]+$/.test(id)) return null;
  if (dom === 'cover' && ['garage', 'door', 'gate'].includes(a.device_class)) return null;
  const kind = dom === 'input_boolean' ? 'switch' : dom === 'script' ? 'scene' : dom,
    st = String(s.state ?? '');
  const o = {
    id,
    name: String(a.friendly_name || id.split('.')[1].replace(/_/g, ' ')).slice(0, 60),
    kind,
    area: String(areas[id] || '').slice(0, 40),
    ok: st !== 'unavailable' && st !== 'unknown' && st !== '',
  };
  if (kind === 'scene') return o;
  const num = v => (Number.isFinite(+v) && v !== null && v !== '' ? +v : undefined);
  if (kind === 'light') {
    o.on = st === 'on';
    const m = a.supported_color_modes;
    o.dim = Array.isArray(m) ? m.some(x => x !== 'onoff') : a.brightness != null;
    if (o.dim && o.on && num(a.brightness) != null) o.bri = clamp(Math.round((a.brightness / 255) * 100), 1, 100);
  } else if (kind === 'climate') {
    o.on = o.ok && st !== 'off';
    o.mode = st;
    o.temp = num(a.temperature);
    o.cur = num(a.current_temperature);
    o.min = num(a.min_temp) ?? 16;
    o.max = num(a.max_temp) ?? 30;
    o.step = num(a.target_temp_step) || 1;
  } else if (kind === 'cover') {
    o.on = o.ok && st !== 'closed';
    o.pos = num(a.current_position);
    o.moving = st === 'opening' || st === 'closing';
  } else if (kind === 'vacuum') o.on = st === 'cleaning';
  else o.on = st === 'on';
  return o;
}

// An action -> a Home Assistant service call ({path, body}); null if it cannot be done
export function service(it, what, v) {
  const dom = it.id.split('.')[0],
    e = { entity_id: it.id },
    S = (s, x) => ({ path: `${dom}/${s}`, body: { ...e, ...x } });
  if (what === 'toggle') what = it.on ? 'off' : 'on';
  if (it.kind === 'scene') return what === 'run' || what === 'on' ? S('turn_on') : null;
  if (it.kind === 'cover')
    return what === 'open' || what === 'on'
      ? S('open_cover')
      : what === 'close' || what === 'off'
        ? S('close_cover')
        : what === 'stop'
          ? S('stop_cover')
          : what === 'pos' && Number.isFinite(+v)
            ? S('set_cover_position', { position: clamp(Math.round(+v), 0, 100) })
            : null;
  if (it.kind === 'vacuum')
    return what === 'on' || what === 'run'
      ? S('start')
      : what === 'off' || what === 'stop'
        ? S('return_to_base')
        : null;
  if (it.kind === 'light' && what === 'bri' && Number.isFinite(+v))
    return +v <= 0 ? S('turn_off') : S('turn_on', it.dim ? { brightness_pct: clamp(Math.round(+v), 1, 100) } : {});
  if (it.kind === 'climate' && what === 'temp' && Number.isFinite(+v))
    return S('set_temperature', { temperature: clamp(Math.round(+v * 2) / 2, it.min ?? 16, it.max ?? 30) });
  return what === 'on' ? S('turn_on') : what === 'off' ? S('turn_off') : null;
}

// ---- find the action in speech (no AI). null if no device matches -> normally falls through to conversation
const KIND = {
  light: [/조명|전등|형광등|무드등|라이트|램프|스탠드/, /\blights?\b|\blamps?\b/],
  climate: [
    /에어컨|에어콘|냉방|난방|보일러|히터|온도/,
    /\bac\b|a\/c|air ?con(?:ditioner|ditioning)?|\bheat(?:er|ing)?\b|thermostat|temperature/,
  ],
  cover: [/커튼|커텐|블라인드|버티컬|롤스크린|셔터/, /curtains?|blinds?|shades?|shutters?/],
  fan: [/선풍기|환풍기|서큘레이터/, /\bfans?\b/],
  switch: [/플러그|콘센트|스위치|멀티탭/, /\bplugs?\b|outlets?|\bswitch(?:es)?\b/],
  humidifier: [/가습기|제습기/, /(?:de)?humidifier/],
  vacuum: [/청소기/, /vacuum|roomba/],
};
const OWN_LIGHT =
  /초록\s*불|보드\s*(?:의\s*)?불|(?:네|너의|니|로봇|루미)\s*(?:몸\s*)?(?:에\s*있는\s*)?(?:작은\s*)?불(?:빛)?(?:을|이|도|좀)?\s|LED|status light|green light|board light|your (?:little )?light\b/i;
const BUL = /(?:^|\s)불(?:을|이|도|은|좀|만)?(?=\s|$|꺼|켜|끄)/; // the word 'light' as a word on its own (not 'blanket', 'bulgogi' or 'sing a song')
const KNAME = {
  light: ['불', 'lights'],
  switch: ['플러그', 'plugs'],
  fan: ['선풍기', 'fans'],
  climate: ['에어컨', 'climate'],
  cover: ['커튼', 'covers'],
  humidifier: ['가습기', 'humidifiers'],
  vacuum: ['청소기', 'vacuums'],
};
export function flagsOf(q, en) {
  const f = {};
  let m;
  if (en) {
    const s = q.toLowerCase();
    if ((m = /(\d{1,3})\s*(?:%|percent)/.exec(s))) f.pct = +m[1];
    if ((m = /(\d{2}(?:\.\d)?)\s*(?:°|degrees?\b)/.exec(s))) f.deg = +m[1];
    f.ask = /^\s*(?:is|are|what(?:'s| is))\b|\bstatus\b/.test(s);
    f.off = /\b(?:turn|switch|shut|power)\b[^.?!]{0,40}\boff\b|\blights? off\b/.test(s);
    f.on = !f.off && /\b(?:turn|switch|power|put)\b[^.?!]{0,40}\bon\b|\blights? on\b/.test(s);
    f.open = /\b(?:open|raise)\b/.test(s);
    f.close = /\b(?:close|lower)\b|\bshut\b(?![^.?!]{0,40}\boff\b)/.test(s);
    f.up = /\b(?:brighter|brighten|warmer|increase)\b|\bturn\b[^.?!]{0,30}\bup\b/.test(s);
    f.down = /\b(?:dim|dimmer|darker|cooler|decrease)\b|\bturn\b[^.?!]{0,30}\bdown\b/.test(s);
    f.stop = /\bstop\b|\bdock\b/.test(s);
    f.run = /\b(?:activate|run|start)\b/.test(s);
    f.all = /\b(?:all|every|everything)\b/.test(s);
    return f;
  }
  if ((m = /(\d{1,3})\s*(?:%|퍼센트|프로)/.exec(q))) f.pct = +m[1];
  if ((m = /(\d{2}(?:\.\d)?)\s*도(?!\s*[가-힣]*\s*(?:안|넘|이상|이하))/.exec(q))) f.deg = +m[1];
  f.ask = /켜져\s*있|꺼져\s*있|열려\s*있|닫혀\s*있|켜졌|꺼졌|상태|몇\s*도/.test(q);
  f.off = !f.ask && /꺼(?!내|져|지)|끄(?=고|자|세|면|라|ㄹ)|끌래|꺼라|소등/.test(q);
  f.on = !f.ask && !f.off && /켜(?!져|지)|킬래|틀어|틀고|점등/.test(q);
  f.open = /열어|열고|걷어/.test(q);
  f.close = /닫아|닫고|쳐\s*줘/.test(q);
  f.up = /올려|높여|밝게|세게/.test(q);
  f.down = /내려|낮춰|어둡게|줄여|약하게/.test(q);
  f.stop = /멈춰|정지|그만/.test(q);
  f.run = /실행|시작|돌려/.test(q);
  f.all = /(?:^|\s)(?:다|모두|전부|전체|싹)(?=\s|$)/.test(q);
  return f;
}
const FILL =
  /^(?:좀|좀만|지금|빨리|이제|얼른|다|모두|전부|전체|싹|해|해줘|줘|줄래|주세요|주라|봐|please|the|a|an|my|our|all|every|can|could|would|will|you|now|to|in|of|at|it|them|and|or|for|me|is|are|set|make|change|get|up|down|on|off|degrees?|percent|모드|장면|scene|mode|으로|로)$/;
function targetsOf(q, en, L, f, bot) {
  const nq = norm(q),
    all = [...L.items, ...L.scenes];
  let named = all.filter(e => {
    const n = norm(e.name);
    return n.length >= 2 && nq.includes(n);
  });
  named = named.filter(
    e => !named.some(o => o !== e && norm(o.name).length > norm(e.name).length && norm(o.name).includes(norm(e.name)))
  ); // if 'living room' and 'living room lamp' both match, keep only the longer one
  if (named.length) return { list: named.slice(0, 12), label: named.length === 1 ? named[0].name : '' };
  const s = en ? q.toLowerCase().replace(/\b(?:turn|switch|shut|power|put)\b/g, ' ') : q; // the 'switch' in English 'switch off' is not a device
  const kinds = Object.keys(KIND).filter(k => KIND[k][en ? 1 : 0].test(s));
  if (!en && BUL.test(q) && !kinds.includes('light')) kinds.push('light');
  const areas = [...new Set(L.items.map(e => e.area).filter(a => norm(a).length >= 2 && nq.includes(norm(a))))];
  if (!kinds.length && !areas.length) return null;
  let pool = L.items;
  if (areas.length) pool = pool.filter(e => areas.includes(e.area));
  if (kinds.length) pool = pool.filter(e => kinds.includes(e.kind));
  else if (f.on || f.off || f.up || f.down || f.pct != null) pool = pool.filter(e => e.kind === 'light');
  else return null; // 'turn off the living room' means the living room light
  const kn = kinds.length === 1 ? KNAME[kinds[0]][en ? 1 : 0] : kinds.length ? '' : KNAME.light[en ? 1 : 0],
    label = [areas.length === 1 ? areas[0] : '', kn].filter(Boolean).join(' ');
  if (!areas.length) {
    // the room was not recognized: if the leftover words are part of a device name, use only that device ('living room light' -> 'living room lamp'); if they match nothing, do not switch off unrelated lights
    const toks = (en ? s : q)
      .split(/[\s,.!?~]+/)
      .map(t => t.replace(/(?:을|를|이|가|은|는|도|만|에|의|좀)$/, ''))
      .filter(
        t =>
          t.length >= 2 &&
          !FILL.test(t.toLowerCase()) &&
          norm(t) !== norm(bot) &&
          !Object.values(KIND).some(r => r[en ? 1 : 0].test(t)) &&
          !/^불/.test(t) &&
          !/\d/.test(t) &&
          !/꺼|끄|켜|틀어|열어|닫아|올려|내려|높여|낮춰|밝게|어둡게|줄여|멈춰|정지|그만|실행|시작|돌려|있어|상태|해줘|할래|\bon\b|\boff\b|open|close|raise|lower|dim|bright|stop|start|run|activate|status|percent|degree/i.test(
            t
          )
      );
    const hit = toks.filter(t => pool.some(e => norm(e.name).includes(norm(t))));
    if (hit.length) pool = pool.filter(e => hit.every(t => norm(e.name).includes(norm(t))));
    else if (toks.length && !f.all) return toks.length <= 2 && pool.length ? { list: [], miss: toks.join(' ') } : null;
    if (hit.length)
      return {
        list: pool.slice(0, 12),
        label: pool.length === 1 ? pool[0].name : [hit.join(' '), kn].filter(Boolean).join(' '),
      };
  }
  return { list: pool.slice(0, 12), label: pool.length === 1 ? pool[0].name : label };
}
// The action ({do, v}) this utterance means for one device, or null
function planOf(it, f, q) {
  const k = it.kind;
  if (k === 'scene') return f.off || f.ask ? null : { do: 'run' };
  if (k === 'light')
    return f.pct != null
      ? { do: 'bri', v: f.pct }
      : f.off
        ? { do: 'off' }
        : f.up || f.down
          ? it.dim
            ? { do: 'bri', v: clamp((it.on ? (it.bri ?? 50) : 0) + (f.up ? 25 : -25), 5, 100) }
            : f.up
              ? { do: 'on' }
              : null
          : f.on
            ? { do: 'on' }
            : null;
  if (k === 'climate')
    return f.deg != null
      ? { do: 'temp', v: f.deg }
      : f.off
        ? { do: 'off' }
        : (f.up || f.down) && it.temp != null
          ? { do: 'temp', v: it.temp + (f.up ? 1 : -1) * (it.step || 1) }
          : f.on
            ? { do: 'on' }
            : null;
  if (k === 'cover')
    return f.pct != null
      ? { do: 'pos', v: f.pct }
      : f.stop
        ? { do: 'stop' }
        : f.close || f.down || f.off
          ? { do: 'close' }
          : f.open || f.up || f.on
            ? { do: 'open' }
            : null;
  if (k === 'vacuum') return f.off || f.stop ? { do: 'off' } : f.on || f.run ? { do: 'on' } : null;
  return f.off ? { do: 'off' } : f.on ? { do: 'on' } : null;
}
const stateText = (it, lang) => {
  const en = lang === 'en';
  if (!it.ok) return T(lang, `${it.name}에 닿지 않아요.`, `I can't reach ${it.name}.`);
  if (it.kind === 'climate')
    return (
      (it.on
        ? T(lang, `${it.name} 켜져 있어요.`, `${it.name} is on.`)
        : T(lang, `${it.name} 꺼져 있어요.`, `${it.name} is off.`)) +
      (it.cur != null ? T(lang, ` 지금 ${it.cur}도예요.`, ` It's ${it.cur}° now.`) : '') +
      (it.on && it.temp != null ? T(lang, ` ${it.temp}도로 맞춰져 있어요.`, ` Set to ${it.temp}°.`) : '')
    );
  if (it.kind === 'cover')
    return it.on
      ? T(lang, `${it.name} 열려 있어요.`, `${it.name} is open.`)
      : T(lang, `${it.name} 닫혀 있어요.`, `${it.name} is closed.`);
  if (it.kind === 'scene') return null;
  return it.on
    ? it.bri != null
      ? en
        ? `${it.name} is on at ${it.bri}%.`
        : `${it.name} 켜져 있어요. 밝기 ${it.bri}%예요.`
      : T(lang, `${it.name} 켜져 있어요.`, `${it.name} is on.`)
    : T(lang, `${it.name} 꺼져 있어요.`, `${it.name} is off.`);
};
const doneText = (label, n, p, lang) => {
  const en = lang === 'en',
    who = n > 1 ? (en ? `${n} ${label || 'devices'}` : `${label || '기기'} ${n}개`) : label;
  const ko = {
    on: '켰어요',
    off: '껐어요',
    open: '열었어요',
    close: '닫았어요',
    stop: '멈췄어요',
    run: '실행했어요',
    bri: `밝기 ${p.v}%로 맞췄어요`,
    temp: `${p.v}도로 맞췄어요`,
    pos: `${p.v}%로 맞췄어요`,
  }[p.do];
  const e2 = {
    on: `Turned on ${who}.`,
    off: `Turned off ${who}.`,
    open: `Opened ${who}.`,
    close: `Closed ${who}.`,
    stop: `Stopped ${who}.`,
    run: `Started ${who}.`,
    bri: `Set ${who} to ${p.v}%.`,
    temp: `Set ${who} to ${p.v}°.`,
    pos: `Set ${who} to ${p.v}%.`,
  }[p.do];
  return en ? e2 : `${who} ${ko}.`;
};

// Connection page opened from a phone (QR). Opens only from the token address on the same Wi-Fi (the upload listener in srv/share.mjs)
export const page = lang => {
  const en = lang === 'en',
    t = (ko, e) => (en ? e : ko);
  return `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${t('스마트홈 연결', 'Link smart home')}</title>
<style>body{font:17px system-ui,sans-serif;margin:24px auto;max-width:480px;padding:0 16px;line-height:1.5}label{display:block;margin:18px 0 6px;font-weight:600}input,textarea{box-sizing:border-box;width:100%;font:16px ui-monospace,monospace;padding:12px;border:1.5px solid #888;border-radius:12px}textarea{height:120px}button{margin-top:20px;width:100%;font:600 17px system-ui;padding:14px;border:0;border-radius:12px;background:#111;color:#fff}p{color:#555;font-size:15px}#m{font-weight:600;color:#111}</style>
<h2>${t('스마트홈 연결', 'Link smart home')}</h2><p>${t('Home Assistant 주소와 토큰을 넣으면 로봇이 불과 기기를 켜고 꺼요. Home Assistant는 집의 불, 플러그, 에어컨을 한데 모아 다루는 허브예요.', 'Enter your Home Assistant address and token so the robot can control your lights and devices. Home Assistant is a hub that brings your lights, plugs and air conditioner together.')}</p>
<label for=u>${t('주소', 'Address')}</label><input id=u value="http://homeassistant.local:8123" autocapitalize=off autocorrect=off spellcheck=false>
<label for=k>${t('장기 액세스 토큰', 'Long-lived access token')}</label><textarea id=k autocapitalize=off autocorrect=off spellcheck=false></textarea>
<p>${t('Home Assistant에서 내 프로필 › 보안 › 장기 액세스 토큰 › 토큰 만들기를 눌러 복사해요. 토큰은 로봇 안에만 저장돼요.', 'In Home Assistant, open your profile › Security › Long-lived access tokens › Create token and copy it. The token is stored only on the robot.')}</p>
<button id=b>${t('연결', 'Link')}</button><p id=m></p>
<script>const $=i=>document.getElementById(i);$('b').onclick=async()=>{$('m').textContent='${t('확인하는 중…', 'Checking…')}';$('b').disabled=true;let j={};try{const r=await fetch(location.pathname,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({url:$('u').value,token:$('k').value})});j=await r.json()}catch{j={error:'${t('로봇에 닿지 못했어요', 'Could not reach the robot')}'}}
$('b').disabled=false;$('m').textContent=j.ok?'${t('연결됐어요. 로봇 화면을 보세요.', 'Linked. Check the robot screen.')}':(j.error||'${t('연결하지 못했어요', 'Could not link')}');if(j.ok)$('k').value=''}</script>`;
};

export function createHome({ dataDir, fetchFn = (...a) => fetch(...a), timeout = 6000, now = () => Date.now() }) {
  const F = path.join(dataDir, 'home-secret.json');
  let cfg;
  const load = () => {
    if (cfg !== undefined) return cfg;
    try {
      const j = JSON.parse(fs.readFileSync(F, 'utf8'));
      cfg = j && typeof j.url === 'string' && typeof j.token === 'string' ? j : null;
    } catch {
      cfg = null;
    }
    return cfg;
  };
  let cache = null,
    cacheAt = 0,
    areas = {},
    areasAt = 0,
    busy = null;
  const call = async (c, p, body) => {
    // -> {code, j}. code 0 if unreachable
    try {
      const r = await fetchFn(c.url + '/api/' + p, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + c.token, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeout),
        redirect: 'error',
      });
      let j = null;
      const t = await r.text();
      try {
        j = JSON.parse(t);
      } catch {
        j = t;
      }
      return { code: r.status, j };
    } catch {
      return { code: 0, j: null };
    }
  };
  const why = (code, lang) =>
    code === 401 || code === 403
      ? T(lang, '토큰이 맞지 않아요', 'The token was not accepted')
      : code === 0
        ? T(lang, 'Home Assistant에 닿지 못했어요', 'Could not reach Home Assistant')
        : T(lang, 'Home Assistant가 답하지 않았어요', 'Home Assistant did not answer');
  const host = c => {
    try {
      return new URL(c.url).host;
    } catch {
      return '';
    }
  };
  const linked = () => !!load();
  async function link(url, token, lang) {
    let s = String(url ?? '').trim();
    if (s && !/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'http://' + s;
    let u;
    try {
      u = new URL(s);
    } catch {
      u = null;
    }
    if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || !u.hostname)
      return {
        ok: false,
        error: T(
          lang,
          '주소를 다시 확인해 주세요 (예: http://homeassistant.local:8123)',
          'Please check the address (e.g. http://homeassistant.local:8123)'
        ),
      };
    const tk = String(token ?? '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9._~+/=-]{20,4000}$/.test(tk))
      return { ok: false, error: T(lang, '토큰을 다시 확인해 주세요', 'Please check the token') };
    const c = { url: u.origin, token: tk },
      r = await call(c, '');
    if (r.code !== 200 || !r.j || typeof r.j !== 'object' || typeof r.j.message !== 'string')
      return { ok: false, error: why(r.code === 200 ? 500 : r.code, lang) }; // a different server answering 200 is rejected unless it is Home Assistant
    put(F, JSON.stringify(c), 0o600); // write a fresh .tmp (remove any leftover first, flag wx): writing into an existing file would not set its mode to 0600
    cfg = c;
    cache = null;
    areasAt = 0;
    return { ok: true, host: host(c) };
  }
  function unlink() {
    try {
      fs.rmSync(F, { force: true });
    } catch {}
    cfg = null;
    cache = null;
    areas = {};
    areasAt = 0;
  }
  async function fetchList(lang) {
    const c = load();
    if (!c) return { linked: false };
    if (now() - areasAt > 3e5) {
      const a = await call(c, 'template', { template: AREAS });
      let m = a.j;
      if (typeof m === 'string') {
        try {
          m = JSON.parse(m);
        } catch {
          m = null;
        }
      }
      if (a.code === 200 && m && typeof m === 'object' && !Array.isArray(m)) {
        areas = m;
        areasAt = now();
      } else if (a.code === 200 || a.code >= 400) areasAt = now() - 24e4;
    } // room names (optional). If unreadable, retry after 1 minute
    const r = await call(c, 'states');
    if (r.code !== 200 || !Array.isArray(r.j))
      return { linked: true, host: host(c), error: why(r.code, lang), items: [], scenes: [] };
    const all = r.j.map(s => toItem(s, areas)).filter(Boolean),
      cmp = (a, b) => a.localeCompare(b, lang === 'en' ? 'en' : 'ko');
    const items = all
      .filter(e => e.kind !== 'scene')
      .sort(
        (a, b) =>
          !a.area - !b.area ||
          cmp(a.area, b.area) ||
          ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
          cmp(a.name, b.name)
      )
      .slice(0, MAX);
    const scenes = all
      .filter(e => e.kind === 'scene' && e.ok)
      .sort((a, b) => cmp(a.name, b.name))
      .slice(0, 24)
      .map(({ id, name, kind, area, ok }) => ({ id, name, kind, area, ok }));
    return { linked: true, host: host(c), items, scenes };
  }
  async function list(fresh, lang) {
    // a repeat within 4s reuses the previous answer (the UI polls every 2-3s)
    if (!load()) return { linked: false };
    if (!fresh && cache && now() - cacheAt < 4000) return cache;
    if (fresh && now() - areasAt > 1e4) areasAt = 0; // fresh read includes room names too (when the panel opens, so room changes in Home Assistant show up immediately)
    busy ??= fetchList(lang)
      .then(r => {
        if (r.linked && !r.error) {
          cache = r;
          cacheAt = now();
        }
        return r;
      })
      .finally(() => {
        busy = null;
      });
    return busy;
  }
  async function act(id, what, v, lang) {
    const c = load();
    if (!c) return { ok: false, error: T(lang, '스마트홈이 연결돼 있지 않아요', 'Smart home is not linked') };
    const L = cache && now() - cacheAt < 6e4 ? cache : await list(true, lang);
    if (L.error) return { ok: false, error: L.error };
    if (id === 'all:light') {
      // the UI's [turn all lights off]: only lights that are on, and only off (plugs are untouched: a fridge may be plugged in)
      if (what !== 'off')
        return { ok: false, error: T(lang, '그 기기로는 할 수 없는 일이에요', 'That device cannot do this') };
      const on = (L.items || []).filter(e => e.kind === 'light' && e.ok !== false && e.on),
        rs = await Promise.all(on.map(e => act(e.id, 'off', undefined, lang))),
        bad = rs.find(r => !r.ok);
      return bad && !rs.some(r => r.ok) ? bad : { ok: true, n: rs.filter(r => r.ok).length };
    }
    const it = [...(L.items || []), ...(L.scenes || [])].find(e => e.id === id);
    if (!it) return { ok: false, error: T(lang, '그 기기를 못 찾았어요', 'I could not find that device') }; // only listed devices (locks cannot be called even with the id)
    const s = service(it, what, v);
    if (!s) return { ok: false, error: T(lang, '그 기기로는 할 수 없는 일이에요', 'That device cannot do this') };
    const r = await call(c, 'services/' + s.path, s.body);
    if (r.code !== 200 && r.code !== 201) return { ok: false, error: why(r.code, lang) };
    if (it.kind !== 'scene') {
      // put in an estimate so the UI changes at once (the real value arrives with the next list)
      const w = what === 'toggle' ? (it.on ? 'off' : 'on') : what;
      if (w === 'on' || w === 'open') it.on = true;
      else if (w === 'off' || w === 'close') {
        it.on = false;
        if (it.kind === 'light') delete it.bri;
      } else if (w === 'bri') {
        it.on = +v > 0;
        if (it.dim && +v > 0) it.bri = clamp(Math.round(+v), 1, 100);
      } else if (w === 'temp') {
        it.temp = s.body.temperature;
      } else if (w === 'pos') {
        it.pos = s.body.position;
        it.on = it.pos > 0;
      }
      cacheAt = now() - 2500;
    } // re-read soon
    return { ok: true, item: it };
  }
  // One utterance -> {text, emo, acts}, or null (not a smart-home request). bot: the robot's name (a call by that name is not read as a device name)
  async function say(q, lang, bot = '') {
    q = String(q ?? '').trim();
    if (bot)
      q = q
        .replace(
          new RegExp(
            '^(?:hey\\s+)?' + String(bot).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:아|야|이야)?[\\s,!.~]*',
            'i'
          ),
          ''
        )
        .trim(); // strip the call-by-name prefix (e.g. 'Name, ...')
    if (!q || q.length > 60 || OWN_LIGHT.test(q)) return null;
    const en = lang === 'en',
      f = flagsOf(q, en); // the robot board's green LED is not a house light: leave it to conversation (<set>led off</set>, srv/chat.mjs)
    const any =
      f.on ||
      f.off ||
      f.open ||
      f.close ||
      f.up ||
      f.down ||
      f.stop ||
      f.run ||
      f.ask ||
      f.pct != null ||
      f.deg != null;
    const s = en ? q.toLowerCase().replace(/\b(?:turn|switch|shut|power|put)\b/g, ' ') : q,
      kindSaid = Object.values(KIND).some(r => r[en ? 1 : 0].test(s)) || (!en && BUL.test(q));
    if (!load())
      return any && kindSaid && !f.ask
        ? {
            text: T(lang, '스마트홈을 먼저 연결해 주세요.', 'Please link your smart home first.'),
            emo: 'curious',
            acts: [{ type: 'open', arg: 'home' }],
          }
        : null;
    if (!kindSaid) {
      // an utterance with no device-type word is almost never about the smart home (e.g. 'play music'): do not wait on Home Assistant for each of those. Continue only if it matches a name in the list we already have
      if (!cache || now() - cacheAt > 6e4) list(true, lang).catch(() => {}); // refresh in the background for the next utterance
      if (!cache) return null;
      const nq = norm(q);
      if (
        ![...cache.items, ...cache.scenes].some(e => norm(e.name).length >= 2 && nq.includes(norm(e.name))) &&
        !(any && cache.items.some(e => norm(e.area).length >= 2 && nq.includes(norm(e.area))))
      )
        return null;
    }
    const L = cache && now() - cacheAt < 3e4 ? cache : await list(true, lang);
    if (!L.linked || L.error)
      return any && kindSaid
        ? {
            text: (L.error || T(lang, '스마트홈에 닿지 못했어요', 'Could not reach the smart home')) + '.',
            emo: 'sad',
            acts: [],
          }
        : null;
    const t = targetsOf(q, en, L, f, bot);
    if (!t) return null;
    if (t.miss)
      return any
        ? {
            text: T(lang, `"${t.miss}" 기기를 못 찾았어요.`, `I couldn't find a device called "${t.miss}".`),
            emo: 'curious',
            acts: [{ type: 'open', arg: 'home' }],
          }
        : null;
    if (f.ask) {
      const lines = t.list
        .filter(e => e.kind !== 'scene')
        .slice(0, 3)
        .map(e => stateText(e, lang))
        .filter(Boolean);
      return lines.length ? { text: lines.join(' '), emo: 'neutral', acts: [] } : null;
    }
    if (
      !any &&
      !(
        t.list.every(e => e.kind === 'scene') &&
        (/모드|장면|scene|mode/i.test(q) || t.list.some(e => norm(e.name) === norm(q)))
      )
    )
      return null; // a name without a verb goes to conversation (e.g. 'recommend a movie'). Scenes count only when called like 'movie mode'
    const plans = t.list.map(e => [e, planOf(e, f, q)]).filter(([e, p]) => p && e.ok);
    if (!plans.length)
      return t.list.some(e => !e.ok) && any
        ? {
            text: T(lang, `${t.label || t.list[0].name}에 닿지 않아요.`, `I can't reach ${t.label || t.list[0].name}.`),
            emo: 'sad',
            acts: [],
          }
        : null;
    const res = await Promise.all(plans.map(([e, p]) => act(e.id, p.do, p.v, lang))),
      ok = res.filter(r => r.ok).length;
    if (!ok)
      return { text: (res[0].error || T(lang, '하지 못했어요', 'That did not work')) + '.', emo: 'sad', acts: [] };
    const p0 = plans[0][1],
      same = plans.every(([, p]) => p.do === p0.do),
      label = plans.length === 1 ? plans[0][0].name : t.label;
    const pv = p0.do === 'temp' ? { ...p0, v: res.find(r => r.ok)?.item?.temp ?? p0.v } : p0;
    return {
      text: same ? doneText(label, ok, pv, lang) : T(lang, `${ok}개 했어요.`, `Done for ${ok} devices.`),
      emo: 'happy',
      acts: [],
    };
  }
  // Phone connection page: GET the page, POST {url, token}
  async function web(req, res, { body, json, lang }) {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(page(lang));
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      return res.end();
    }
    let j;
    try {
      j = JSON.parse(await body(req, 8192));
    } catch {
      return json(res, 400, { ok: false, error: T(lang, '다시 해 주세요', 'Please try again') });
    }
    const r = await link(j?.url, j?.token, lang);
    return json(res, r.ok ? 200 : 400, r);
  }
  return { linked, link, unlink, list, act, say, web };
}
