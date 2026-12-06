// Base of the device server: paths and environment, per-request language, file read/write, small helpers. Other modules in srv/ rely on this one only.
// This file imports no other module of srv/ (it must be evaluated first so other modules can use values like DATA and L at their top level).
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { langOf, X, report } from '../ai.mjs';

// ---- Paths and environment
// ROOT = lumi/ (where server.mjs, VERSION and the web screen files are). DATA = user data (device: /var/lib/lumi/data). HOME = /opt/lumi of the device OS (absent on a dev or test server).
const PORT = +process.env.PORT || 8790,
  ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'),
  DATA = process.env.LUMI_DATA || path.join(ROOT, 'data');
const HOME = process.env.LUMI_HOME,
  DEVICE = !!HOME,
  VAR = path.dirname(DATA),
  VERSION = read(path.join(ROOT, 'VERSION')) || 'dev';
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`]; // The terminal is a real shell, so listen on 127.0.0.1 only and check Host too (DNS rebinding)
const LOGIN = process.env.LUMI_LOGIN || 'https://login.avenpa.com',
  PUBLIC = process.env.LUMI_URL || 'https://lumi.avenpa.com',
  GAPI = process.env.LUMI_GAPI; // GAPI: fake Google for tests
// Secrets are not passed to the shell (terminal, AI-typed commands, delegated jobs): only the server reads them via process.env (root helper LUMI_PASSWD, signing public key LUMI_PUBKEY, first-boot admin hash).
const shellEnv = { ...process.env };
for (const k of Object.keys(shellEnv))
  if (
    /^(?:WORKERS_AI_TOKEN|CF_ACCOUNT_ID|ADMIN_HASH|ADMIN_RESET|LUMI_PASSWD|LUMI_PUBKEY)$|(?:TOKEN|SECRET|PASSWORD|PASSWD|_HASH|_KEY)$/.test(
      k
    )
  )
    delete shellEnv[k];

// ---- Language (i18n): per request 'ko' (default) | 'en'. Precedence: lang sent by the request (body, ui, query, x-lang header) > setting (lang in data/setup.json) > 'ko'. Outside a request (self-directed thinking, delegated jobs) the setting is used.
// Pick text anywhere with L('한국어', 'English'); RX() is that language's regex bundle (ai.mjs X). Thrown errors are also made with L (they are thrown inside a request, so they use that request's language).
const reqLang = new AsyncLocalStorage(),
  pick = (...c) => c.find(x => x === 'en' || x === 'ko');
const lang = () => {
  const s = reqLang.getStore();
  return s ? (s.lang ??= langOf(s.req, setupJ().lang)) : langOf(setupJ().lang);
};
const L = (ko, en) => (lang() === 'en' ? en : ko),
  RX = () => X(lang());
const reqPick = (...c) => {
  const s = reqLang.getStore(),
    x = pick(...c);
  if (s && x) {
    s.req = x;
    s.lang = undefined;
  }
}; // The lang sent in the body wins over the header
const more = () => RX().MORE,
  rpt = (messages, [kq, ka, kk], [eq, ea, ek]) => report(messages, L(kq, eq), L(ka, ea), L(kk, ek), lang()); // rpt: answering with the result (report), per language
const KR = /[가-힣]/,
  loc = (m, en) => (lang() === 'en' && KR.test(m || '') ? en : m); // Error text that another server gave in Korean becomes English text in English

// ---- Errors: throwing oops(text, HTTP code) makes server.mjs answer with that code and text
const oops = (msg, code = 409) => Object.assign(new Error(msg), { code });
const NETERR =
  /^fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ENETUNREACH|EHOSTUNREACH|socket hang up|operation was aborted/i; // Errors node raises when the network drops

// ---- HTTP helpers
const body = (req, max) =>
  new Promise((ok, no) => {
    const a = [];
    let n = 0;
    req.on('data', d => {
      if ((n += d.length) > max) {
        no(oops(L('너무 길어요', 'Too long'), 413));
        req.destroy();
      } else a.push(d);
    });
    req.on('end', () => ok(Buffer.concat(a)));
    req.on('error', no);
  });
const jbody = async (req, max) => {
  const b = await body(req, max);
  try {
    return JSON.parse(b) ?? {};
  } catch {
    throw oops(L('요청 내용이 올바르지 않아요', 'The request is malformed'), 400);
  }
}; // Broken JSON is 400, not 500
const json = (res, code, o) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(o));
};

// ---- Files
function read(f) {
  try {
    return fs.readFileSync(f, 'utf8').trim();
  } catch {
    return null;
  }
}
// Small files read often (setup, memory, feel, chat.jsonl, thoughts) used to be read and parsed several times per message; now, if the file's (mtime, size, inode) is unchanged, the previous result is reused.
// Writers (rename, append) change the key, and when this server writes, put()/inval() clears it immediately. Treat returned values as read-only (copy before modifying).
const FC = new Map(),
  inval = f => FC.delete(f);
const fcached = (f, parse) => {
  let k;
  try {
    const st = fs.statSync(f);
    k = `${st.mtimeMs}:${st.size}:${st.ino}`;
  } catch {
    FC.delete(f);
    return parse(null);
  }
  const c = FC.get(f);
  if (c?.k === k) return c.v;
  let t = null;
  try {
    t = fs.readFileSync(f, 'utf8');
  } catch {}
  const v = parse(t);
  FC.set(f, { k, v });
  return v;
};
// Always write with put(): write fully to a side name (.tmp) then rename once. Even if it stops mid-write or the disk fills, no half-written old file remains.
const put = (f, data, mode) => {
  // mode: 0o600 = readable only by me (tokens, keys)
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const t = `${f}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(t, data, mode ? { mode } : undefined);
    fs.renameSync(t, f);
  } catch (e) {
    fs.rmSync(t, { force: true });
    throw e;
  } finally {
    inval(f);
  }
};
const jsonl = t =>
  String(t ?? '')
    .split('\n')
    .flatMap(l => {
      try {
        return l ? [JSON.parse(l)] : [];
      } catch {
        return [];
      }
    });
const jarr = t => {
  try {
    const l = JSON.parse(t);
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
};
const setupJ = () =>
  fcached(path.join(DATA, 'setup.json'), t => {
    try {
      return JSON.parse((t ?? '').trim() || '{}') || {};
    } catch {
      return {};
    }
  });

// ---- Other helpers
// sh: run one command (no shell). input = text for stdin (things like a password that must not be in the arguments)
const sh = (cmd, args, ms = 20000, input) =>
  new Promise((ok, no) => {
    const c = execFile(cmd, args, { timeout: ms }, (e, out, err) =>
      e
        ? no(
            oops(
              String(err || e.message)
                .trim()
                .replace(/^Error: /, ''),
              500
            )
          )
        : ok(out)
    );
    if (input !== undefined) c.stdin?.on('error', () => {}).end(input);
  });
const until = async (f, ms) => {
  for (const end = Date.now() + ms; !f() && Date.now() < end;) await new Promise(r => setTimeout(r, 100));
  return f();
};
const BOTN = () => setupJ().bot || L('로봇', 'Robot'); // The name it is called by is chosen by the user at first setup
// When someone last used it (touched on every POST): postpones automatic update and restart
let used = Date.now();
const touch = () => {
  used = Date.now();
};

export {
  PORT,
  ROOT,
  DATA,
  HOME,
  DEVICE,
  VAR,
  VERSION,
  HOSTS,
  LOGIN,
  PUBLIC,
  GAPI,
  shellEnv,
  reqLang,
  pick,
  lang,
  L,
  RX,
  reqPick,
  more,
  rpt,
  KR,
  loc,
  oops,
  NETERR,
  body,
  jbody,
  json,
  read,
  FC,
  inval,
  fcached,
  put,
  jsonl,
  jarr,
  setupJ,
  sh,
  until,
  BOTN,
  used,
  touch,
};
