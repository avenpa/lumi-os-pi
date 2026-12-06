// Lumi device server (no dependencies): the API called by the screen (lumi-face and the web screen) plus static files. Features live in srv/; this file only holds the route table (ROUTES) and startup.
// Run: node server.mjs -> http://127.0.0.1:8790 (data in LUMI_DATA, default lumi/data). Structure and rules: docs/GUIDE.md
// Guards: listens on 127.0.0.1 only, with a Host check (DNS rebinding); POST needs the x-lumi: 1 header (blocks hidden requests from other sites); make-scripts (written by the AI) cannot call /api (agent.mjs fromMake).
import http from 'node:http';
import fs from 'node:fs';
import { api } from './ai.mjs';
import { parseMove } from './robot.mjs';
import { calmErr } from './srv/agent.mjs';
import {
  HOSTS,
  HOME,
  PORT,
  DATA,
  VERSION,
  L,
  lang,
  json,
  body,
  jbody,
  reqLang,
  reqPick,
  pick,
  NETERR,
  touch,
} from './srv/core.mjs';
import { run, aiUsage } from './srv/gateway.mjs';
import { A, startJobs } from './srv/jobs.mjs';
import { ROBOT, HW, HA, initRobot } from './srv/parts.mjs';
import { web } from './srv/safeget.mjs';
import { reader } from './srv/webread.mjs';
import { shoot } from './srv/camera.mjs';
import { sys } from './srv/system.mjs';
import {
  net,
  wifiJoin,
  backlight,
  briSet,
  adminSet,
  adminClear,
  adminCheck,
  adminInfo,
  dev,
  devInfo,
  factory,
} from './srv/device.mjs';
import { install, latest, startUpdates } from './srv/update.mjs';
import { share, shareOff, shareOn } from './srv/share.mjs';
import { APPDATA, dataGet, dataPut, dataStamp, mediaList, serveStatic } from './srv/files.mjs';
import { term, termSize, termOpen, termWrite } from './srv/term.mjs';
import { glinkWith, gstatus, gunlink, GPATH, gproxy } from './srv/google.mjs';
import { savePhotos, mailSend } from './srv/gapps.mjs';
import { logAdd, hist, memSave, memList, LOGF, FEELF, logAll } from './srv/memory.mjs';
import { TALKS, talkApi } from './srv/chat.mjs';
import { pcJob, startSync, syncNow, syncSoon } from './srv/sync.mjs';
import { tune, tuneGet, tuneHas, POWER, ROTATE } from './srv/tune.mjs';
import { ringSay, ringAnswer } from './srv/ring.mjs';
import { linkPoll, startLinkOnDevice } from './srv/link.mjs';
import { needTerms, termsMsg, termsStatus, termsAgree, startLegal } from './srv/legal.mjs';
import { THF, think, thoughts, startNight } from './srv/think.mjs';

// ---- Route table: [method, path, handler (c)]. Method 'GET' = everything that is not POST, 'POST', '*' = both. Path = string (exact match) or regex (c.m = the match groups).
// A handler's return value is sent as a 200 JSON. For other codes, throw oops(text, code) or reply(code, value). If it already answered (stream), return DONE.
const DONE = Symbol('done');
class Reply {
  constructor(code, o) {
    this.code = code;
    this.o = o;
  }
}
const reply = (code, o) => new Reply(code, o);
const DEVICE_ONLY = new Set(['/api/net', '/api/update', '/api/dev', '/api/factory', '/api/share']); // Only on the device OS (LUMI_HOME). Reads return 200 (guidance only, no browser console error).
const ROUTES = [
  // Web reading
  [
    '*',
    '/api/web',
    async c => {
      await web(c.res, c.u.searchParams.get('u'));
      return DONE;
    },
  ], // In-screen browser: the fetched page goes into a sandbox
  ['*', '/api/page', c => reader(c.u.searchParams.get('u'))],
  // Device and parts
  ['GET', '/api/bri', () => ({ ok: !!backlight() })],
  ['POST', '/api/bri', async c => briSet((await body(c.req, 200)).toString())],
  ['*', '/api/sys', () => sys()],
  ['GET', '/api/ai', c => aiUsage(c.u.searchParams.get('fresh') === '1')], // Settings > AI: this month's usage and plan (free limit)
  [
    '*',
    '/api/hw',
    () => ({
      ...HW(),
      ...(ROBOT ? { robot: { driver: ROBOT.info().driver, caps: ROBOT.info().caps, ai: ROBOT.info().ai } } : {}),
    }),
  ], // Attached parts (15 s cache)
  [
    'POST',
    '/api/camera',
    c => {
      reqPick(c.u.searchParams.get('lang'));
      return shoot();
    },
  ], // One photo -> {name}
  ['*', '/api/robot', () => (ROBOT ? { enabled: true, ...ROBOT.info() } : { enabled: false })],
  [
    '*',
    '/api/robot/events',
    c => {
      // Body state stream (SSE): whenever a sensor value changes (up to 10 per second)
      if (!ROBOT) return reply(404, { error: L('로봇 몸이 연결돼 있지 않아요', 'No robot body is connected') });
      c.res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      let at = 0;
      const push = st => {
        if (Date.now() - at < 100) return;
        at = Date.now();
        c.res.write(`data: ${JSON.stringify({ ...st, estop: ROBOT.estop })}\n\n`);
      };
      const off = ROBOT.on(push);
      push(ROBOT.info().state);
      c.req.on('close', off);
      return DONE;
    },
  ],
  [
    'POST',
    '/api/robot/cmd',
    async c => {
      // {t:'drive',lin,ang,ms} | {t:'servo',id,pos} | {t:'led',color|rgb} | {t:'stop'|'estop'|'reset'} | {t:'move',arg:'앞 2'}
      if (!ROBOT) return reply(404, { error: L('로봇 몸이 연결돼 있지 않아요', 'No robot body is connected') });
      const j = await c.jbody(1024);
      reqPick(j.lang);
      const r = ROBOT.cmd(j.t === 'move' ? parseMove(j.arg) || {} : j, lang());
      return reply(r.ok ? 200 : 409, r);
    },
  ],
  [
    'GET',
    '/api/home',
    c => {
      reqPick(c.u.searchParams.get('lang'));
      return HA.list(c.u.searchParams.get('fresh') === '1', lang());
    },
  ], // Smart-home list (?fresh=1 re-reads). The token is not in the reply (home.mjs).
  [
    'POST',
    '/api/home',
    async c => {
      // {id, do, v} to act | {unlink:true} to disconnect
      const j = await c.jbody(1024);
      reqPick(j.lang);
      if (j.unlink) {
        HA.unlink();
        return { linked: false };
      }
      const r = await HA.act(String(j.id || ''), String(j.do || ''), j.v, lang());
      return reply(r.ok ? 200 : 409, r);
    },
  ],
  // Device OS: Wi-Fi, updates, developer mode, factory reset, upload from phone, admin password
  ['GET', '/api/net', () => net()],
  ['POST', '/api/net', async c => wifiJoin(await c.jbody(1024))],
  [
    'GET',
    '/api/update',
    async () => ({
      version: VERSION,
      latest: await latest().then(
        j => ({ version: j.version, bad: j.bad, newer: j.newer, fix: j.fix }),
        e => ({ error: e.message })
      ),
    }),
  ],
  ['POST', '/api/update', () => install()],
  ['GET', '/api/dev', () => devInfo()],
  ['POST', '/api/dev', async c => dev(await c.jbody(8192))],
  ['POST', '/api/factory', () => factory()],
  [
    'GET',
    '/api/share',
    () => (share ? { on: true, url: share.url, until: share.until, got: share.got } : { on: false, got: [] }),
  ], // Status (the face shows "3 received")
  [
    'POST',
    '/api/share',
    async c => {
      if (!(await c.jbody(256)).on) {
        shareOff();
        return { on: false };
      }
      const s = shareOn();
      return { url: s.url, until: s.until };
    },
  ], // {on:true} -> {url, until} | {on:false} turns it off
  ['GET', /^\/api\/admin(?:\/clear)?$/, () => adminInfo()], // {set}
  // Internal settings (Settings > Features: performance mode, board light, screen rotation): via the root helper (srv/tune.mjs). Devices without the helper return 501, and the screen does not draw that row.
  [
    'GET',
    '/api/tune',
    async () =>
      !tuneHas()
        ? reply(501, { error: L('이 기기엔 없어요', 'Not on this device') })
        : (await tuneGet()) || reply(503, { error: L('지금은 읽지 못했어요', 'Could not read it right now') }),
  ],
  [
    'POST',
    '/api/tune',
    async c => {
      const j = await c.jbody(1024),
        k = String(j.k || ''),
        v = String(j.v ?? '');
      if (!{ power: POWER, led: ['on', 'off'], rotate: ROTATE }[k]?.includes(v))
        return reply(400, { error: L('바꿀 수 없는 값이에요', 'That value is not allowed') });
      if (!tuneHas()) return reply(501, { error: L('이 기기엔 없어요', 'Not on this device') });
      const r = await tune(k + ' ' + v).catch(() => '');
      return r === 'ok'
        ? (await tuneGet()) || {}
        : reply(r === 'none' ? 501 : 503, { error: L('바꾸지 못했어요', 'Could not change it') });
    },
  ],
  ['POST', '/api/admin', async c => adminSet((await c.jbody(1024)).pw)], // First-time setup: the screen must be held pressed (the helper checks) | 409 if one already exists
  ['POST', '/api/admin/clear', async c => adminClear((await c.jbody(1024)).pw)], // Before factory reset: verify the current password, then clear it
  ['POST', '/api/admin/check', async c => adminCheck((await c.jbody(1024)).pw)], // Settings lock: only checks whether it matches
  // Files and app data
  ['*', /^\/api\/(?:music|photos)$/, c => mediaList(c.u.pathname)],
  ['GET', '/api/data/stamp', () => dataStamp()], // The screen polls every 5 s so it re-reads lists changed by sync (alarms, timers, events and medicines added from phone or web)
  ['GET', APPDATA, c => dataGet(c.m[1])],
  // Ringing (alarm, medicine, timer, event): what to say, and a short reply after it rings (took it, 10 more minutes, got it; no AI). The reply is reported to the account (sync).
  ['GET', '/api/link/poll', c => linkPoll(c.u.searchParams)], // One body (srv/link.mjs): the screen reports its state every 0.5 s and picks up commands from the web (eyes, speech, listening, sound, brightness)
  [
    'POST',
    '/api/ring',
    async c => {
      const j = await c.jbody(4096);
      reqPick(j.lang);
      return ringSay(j);
    },
  ],
  [
    'POST',
    '/api/ring/answer',
    async c => {
      const j = await c.jbody(4096);
      reqPick(j.lang);
      let todo = null;
      const r = ringAnswer(j, f => {
        todo = f;
      });
      if (!r.pass)
        syncNow()
          .then(() => {
            todo?.();
            return todo && syncNow();
          })
          .catch(() => {});
      return r;
    },
  ],
  [
    'POST',
    APPDATA,
    async c => {
      const r = dataPut(c.m[1], await body(c.req, 65536));
      syncSoon();
      return r;
    },
  ], // Straight to the account (web, phone)
  // Terminal
  [
    'GET',
    '/api/term',
    c => {
      termOpen(c.req, c.res, c.q('cols'), c.q('rows'));
      return DONE;
    },
  ],
  [
    'POST',
    '/api/term',
    async c => {
      termWrite(await body(c.req, 65536));
      return {};
    },
  ],
  [
    '*',
    '/api/term/size',
    c => {
      if (term) termSize(c.q('cols'), c.q('rows'));
      return {};
    },
  ],
  // Google
  // Terms of use and privacy policy consent (legal.mjs): whether the screen should show the consent panel | consent {agree: the version shown on screen}
  ['GET', '/api/terms', () => termsStatus()],
  [
    'POST',
    '/api/terms',
    async c => {
      const r = termsAgree(String((await c.jbody(1024)).agree || ''));
      return reply(r.code, r.o);
    },
  ],
  ['GET', '/api/google', () => gstatus()],
  ['POST', '/api/google', async c => ({ email: (await glinkWith(String((await c.jbody(8192)).token || ''))).email })], // Connect {token}: sealed token handed over after # by the login server
  ['POST', '/api/google/off', () => gunlink()], // POST only: with GET, one <img> on another site could disconnect it without the x-lumi check
  ['*', '/api/g/save', async c => savePhotos(String((await c.jbody(4096)).id || ''))],
  [
    '*',
    GPATH,
    async c => {
      const post = c.req.method === 'POST';
      return gproxy(
        c.m[1],
        c.u.search,
        post ? String(c.req.headers['x-m'] || 'POST') : 'GET',
        post ? (await body(c.req, 65536)).toString() : ''
      );
    },
  ],
  [
    '*',
    '/api/mailsend',
    async c => {
      const j = await c.jbody(4096);
      reqPick(j.lang);
      const r = await mailSend(String(j.id || ''));
      logAdd('assistant', r.text);
      return r;
    },
  ],
  // Speech, thinking, memory
  ...Object.keys(TALKS).map(p => ['*', p, async c => talkApi(p, await c.jbody(32e3))]),
  [
    '*',
    '/api/tasks',
    async c => {
      // Delegated jobs (the screen polls every 10 s): POST {add:{kind,goal}} | {stop} | {seen}
      if (c.req.method === 'POST') {
        const j = await c.jbody(4096);
        reqPick(j.lang);
        if (j.add && needTerms()) return termsNo();
        if (j.add) A.add(j.add.kind, String(j.add.goal || ''), '', lang());
        else if (j.stop) A.stop(j.stop === true ? '' : String(j.stop), lang());
        else A.seen(j.seen === true ? '' : String(j.seen || ''));
      }
      return A.list();
    },
  ],
  [
    'POST',
    '/api/pc',
    async c => {
      const j = await c.jbody(4096);
      reqPick(j.lang);
      return pcJob(j.q);
    },
  ], // Computer jobs: go to the Lumi on ai.avenpa.com
  [
    '*',
    '/api/think',
    async c => {
      const j = await c.jbody(32e3);
      reqPick(j.lang, j.ui?.lang);
      return think(j.ui, j.still, j.why, j.talk);
    },
  ],
  ['*', '/api/hist', () => hist(12)],
  [
    '*',
    '/api/history',
    c => {
      const b = +c.u.searchParams.get('before') || Infinity;
      return logAll()
        .filter(m => m.at < b)
        .slice(-50);
    },
  ], // Conversation panel: past conversation (50 at a time, more when scrolling up)
  ['*', '/api/thoughts', () => thoughts().slice(-50).reverse()], // Thought diary (newest first)
  [
    '*',
    '/api/memory',
    async c => {
      // Memory list (GET) | delete (POST {del: id} | {clear: true} = also chat history, thought diary and mood)
      if (c.req.method === 'POST') {
        const j = await c.jbody(4096);
        memSave(j.clear ? [] : memList().filter(m => m.id !== j.del));
        if (j.clear) for (const f of [LOGF(), THF(), FEELF()]) fs.rmSync(f, { force: true });
      }
      return memList();
    },
  ],
  // Voice: without the part, the AI is not called (saves usage). If it is not 200, the screen uses only the caption time and no sound.
  [
    'POST',
    '/api/tts',
    async c =>
      HW().speaker
        ? needTerms()
          ? termsNo()
          : api('/api/tts', await body(c.req, 3e6), run, { lang: lang() })
        : reply(409, { error: L('이 로봇에는 스피커가 없어요', 'This robot has no speaker'), nospeaker: true }),
  ],
  [
    'POST',
    '/api/stt',
    async c =>
      HW().mic
        ? needTerms()
          ? termsNo()
          : api('/api/stt', await body(c.req, 3e6), run, { lang: lang() })
        : reply(409, { error: L('이 로봇에는 마이크가 없어요', 'This robot has no microphone'), nomic: true }),
  ],
];
// Routes blocked before consent: speech, commands, search, saving to memory (TALKS); computer jobs, thinking, voice, sending mail (adding a delegated job is checked inside /api/tasks); AI routes not in the table (ai.mjs api). Device tasks such as alarms, timers, settings, Wi-Fi and music stay open.
const TERMS_GATED = new Set([...Object.keys(TALKS), '/api/pc', '/api/think', '/api/mailsend']); // Voice (tts, stt) is checked inside its route when the part exists (otherwise "no speaker" comes first)
const termsNo = () => reply(403, { error: termsMsg(), terms: true });
const termsGated = (p, m, r) => TERMS_GATED.has(p) || (!r && m === 'POST' && p.startsWith('/api/')); // Delegated jobs block only adding (below, /api/tasks: stopping and marking seen still work)
const EXACT = new Map(),
  PATTERNS = [];
for (const r of ROUTES)
  if (typeof r[1] === 'string') {
    if (!EXACT.has(r[1])) EXACT.set(r[1], []);
    EXACT.get(r[1]).push(r);
  } else PATTERNS.push(r);
const methodOk = (want, m) => want === '*' || (want === 'POST') === (m === 'POST');
function find(p, m) {
  for (const r of EXACT.get(p) || []) if (methodOk(r[0], m)) return [r, null];
  for (const r of PATTERNS) {
    const x = methodOk(r[0], m) && r[1].exec(p);
    if (x) return [r, x];
  }
  return [null, null];
}

// ---- One request
async function handle(req, res) {
  if (!HOSTS.includes(req.headers.host)) {
    res.writeHead(403);
    return res.end('host');
  }
  if (req.method === 'POST' && req.headers['x-lumi'] !== '1') {
    res.writeHead(403);
    return res.end('x-lumi');
  }
  let u;
  try {
    u = new URL(req.url, 'http://x');
  } catch {
    res.writeHead(400);
    return res.end();
  } // So an address like "//" does not kill the whole server
  // Make-scripts cannot call the device API (terminal, admin, update, Google...). The router looks at the parsed path, so check that: "/./api/...", "/%2e/api/..." and "/x/../api/..." used to slip past a raw-string check. If the parsed result differs from the original (a normalized address), reject it outright for make-scripts.
  if (
    (u.pathname.startsWith('/api/') || req.url.startsWith('/api/') || req.url !== u.pathname + u.search) &&
    A.fromMake(req)
  ) {
    res.writeHead(403);
    return res.end('make');
  }
  if (req.method === 'POST') touch(); // Someone is using it (speech, saving, terminal): postpone automatic update and restart
  const p = u.pathname;
  try {
    if (DEVICE_ONLY.has(p) && !HOME)
      return json(res, req.method === 'POST' ? 501 : 200, {
        error: L('로봇 기기에서만 돼요', 'This only works on the robot device'),
      });
    const [r, m] = find(p, req.method);
    if (termsGated(p, req.method, r) && needTerms()) return json(res, 403, { error: termsMsg(), terms: true }); // Before consent to the terms and privacy policy (legal.mjs)
    if (!r) {
      if (req.method === 'POST' && p.startsWith('/api/'))
        return json(res, 200, await api(p, await body(req, 3e6), run, { lang: lang() })); // Remaining AI routes (ai.mjs api)
      return serveStatic(req, res, p);
    }
    const c = {
      req,
      res,
      u,
      m,
      q: k => String(Math.max(2, Math.min(500, parseInt(u.searchParams.get(k)) || 24))),
      jbody: max => jbody(req, max),
    };
    const out = await r[2](c);
    if (out === DONE) return;
    if (out instanceof Reply) return json(res, out.code, out.o);
    json(res, 200, out);
  } catch (e) {
    // So Lumi does not read English errors like "fetch failed" aloud
    if (res.headersSent) return res.destroy();
    if (e?.terms) return json(res, 403, { error: e.message, terms: true }); // A route that tried to call the AI before consent (gateway.mjs run1)
    const net = NETERR.test(String(e?.message || e)) || /Timeout|Abort/.test(e?.name);
    const c = net ? null : calmErr(e, lang());
    if (c?.raw) console.error('api 오류', p, c.raw.slice(0, 200)); // English and JS originals ("upstream error", "Cannot read properties of null") would be read out as is by the face, so turn them into calm wording and keep the original in the log only
    json(res, Number.isInteger(e?.code) && e.code >= 400 && e.code < 600 ? e.code : 500, {
      error: net
        ? L(
            '인터넷이나 AI 서버에 닿지 못했어요. 연결을 확인하고 잠시 뒤에 다시 해 주세요.',
            'I could not reach the internet or the AI server. Please check the connection and try again in a moment.'
          )
        : c.text,
    });
  }
}

// ---- Startup
// An unhandled error must not kill the server (the only process handling screen, terminal and AI). Unhandled promise rejections (unhandledRejection) are only logged and the server keeps running.
// Uncaught exceptions (uncaughtException) are logged and then the process exits (exit 1): restarting cleanly one second later via systemd (Restart=always) beats running in an unknown broken state. Only common I/O errors such as a dropped connection or closed stream (EPIPE etc.) are logged and ignored.
process.on('unhandledRejection', e => console.error('unhandledRejection:', e?.stack || e));
process.on('uncaughtException', e => {
  console.error('uncaughtException:', e?.stack || e);
  if (!/^(?:EPIPE|ECONNRESET|ECONNABORTED|EBADF|ERR_STREAM_\w+|ERR_HTTP_\w+)$/.test(e?.code))
    setTimeout(() => process.exit(1), 100);
});
fs.mkdirSync(DATA, { recursive: true });
for (const n of fs.readdirSync(DATA)) if (/\.\d+\.tmp$/.test(n)) fs.rmSync(`${DATA}/${n}`, { force: true }); // Half-written temp file left when put() was interrupted
await initRobot(); // Body (optional): data/robot.json or LUMI_ROBOT. Without it the device has only the screen and the AI (docs/ROBOT-SDK.md).
startJobs();
startSync();
startLinkOnDevice();
startUpdates();
startNight();
startLegal();
const server = http.createServer((req, res) => {
  // Language of one request: query ?lang= | x-lang header (always sent by the screen) | x-lumi-lang. The lang in the body overrides these via reqPick.
  let ql;
  try {
    ql = new URL(req.url, 'http://x').searchParams.get('lang');
  } catch {}
  reqLang.run({ req: pick(ql, req.headers['x-lang'], req.headers['x-lumi-lang']) }, () => handle(req, res));
});
server.listen(PORT, '127.0.0.1', () => console.log(`robot http://127.0.0.1:${PORT}`));
