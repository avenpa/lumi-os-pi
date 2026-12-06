import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DATA, HOME, read, LOGIN, L, PUBLIC, GAPI, oops, put } from './core.mjs';
import { osHeader, licFail, licMsg, LIC, licSave, device } from './license.mjs';
import { needTerms } from './legal.mjs';

// Google (Calendar, Tasks, Gmail read, Photos picker): sign-in is done by the login server, and the device keeps only a sealed refresh token (data/google.json) that only that server can open.
// When an access token is needed it is fetched from the login server (the Google client secret lives only there). The UI calls /api/g/<Google API path>; tokens never leave the device.
const GFILE = path.join(DATA, 'google.json'),
  GAPIS = {
    calendar: 'Google Calendar API',
    tasks: 'Google Tasks API',
    gmail: 'Gmail API',
    photos: 'Google Photos Picker API',
    drive: 'Google Drive API',
    docs: 'Google Docs API',
  };
let glink = (() => {
    try {
      return JSON.parse(read(GFILE) || 'null');
    } catch {
      return null;
    }
  })(),
  gtok = null,
  gtokP =
    null; /* a corrupt file means 'not connected': throwing here would crash startup, and the watchdog would mark a good version as bad and fall back to the factory one. glink: {token, email}, gtok: {at, exp, email}, gtokP: in-flight fetch (concurrent requests share one) */
const gerr = (msg, code, dead) => Object.assign(new Error(msg), { code, dead });
async function tokenFor(token) {
  // sealed token -> access token (the login server gets it from Google)
  const r = await fetch(LOGIN + '/api/google/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(await osHeader()) },
    body: JSON.stringify({ token }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 403 && (j.code === 'license' || j.error === 'license')) {
    licFail();
    throw gerr(licMsg(), 403);
  } // a license problem, not a lost Google connection: keep the link
  if (r.status === 400 || r.status === 401)
    throw gerr(
      L(
        '구글 연결이 풀렸어요. 설정에서 다시 연결해 주세요',
        'Your Google connection was lost. Please reconnect it in Settings'
      ),
      409,
      true
    ); // the user revoked access, or it expired (apps in testing mode expire after 7 days)
  if (!r.ok || !j.access_token)
    throw gerr(
      L('구글에 연결하지 못했어요. 잠시 뒤에 다시 해 주세요', 'I could not reach Google. Please try again in a moment'),
      502
    );
  return { at: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, email: j.email, scope: j.scope || '' };
}
async function gtoken(fresh) {
  const l = glink;
  if (!l)
    throw gerr(
      L('구글이 연결돼 있지 않아요. 설정에서 연결해 주세요', 'Google is not connected. Connect it in Settings'),
      409
    );
  if (!fresh && gtok && gtok.exp > Date.now() + 6e4) return gtok.at;
  if (gtokP?.l !== l) (gtokP = tokenFor(l.token).finally(() => (gtokP = null))).l = l;
  const t = await gtokP;
  if (glink === l) gtok = t;
  return t.at;
}
function gset(l) {
  // save the link (l) or disconnect (null). Holds a token, so owner-only (600); the old file survives a crash mid-write
  glink = l;
  gtok = null;
  if (!l) return fs.rmSync(GFILE, { force: true });
  put(GFILE, JSON.stringify(l), 0o600);
}
const tok = fresh => {
  const l = glink;
  return gtoken(fresh).catch(e => {
    if (e.dead && glink === l) gset(null);
    throw e;
  });
}; // disconnect only if the dead token is still the current link
async function glinkWith(token) {
  const t = await tokenFor(token);
  gset({ token, email: t.email });
  gtok = t;
  LINK.at = 0;
  return t;
} // a bad token gives 409 and the previous link stays
// Device Google link (QR): the screen shows link (PUBLIC/?google=<code>) as a QR, the phone signs in there, and the relay (PUBLIC) briefly holds the sealed token under that code.
// The device polls every 2s only while the screen is up (2 min after the last GET /api/google). LUMI_LINK: where to ask when it differs from PUBLIC (PUBLIC sits behind Access login, so servers cannot call it). code = first 16 bytes of sha256(verifier), so someone who sees the QR knows only the code and cannot steal the token (the relay checks x-lumi-verifier).
const LINK = { code: '', ver: '', at: 0, seen: 0, t: null };
function linkCode() {
  // every 10 minutes, and renewed once connected
  if (Date.now() - LINK.at > 6e5) {
    LINK.ver = crypto.randomBytes(32).toString('base64url');
    LINK.code = crypto.createHash('sha256').update(LINK.ver).digest().subarray(0, 16).toString('base64url');
    LINK.at = Date.now();
  }
  return LINK.code;
}
function linkPoll() {
  LINK.seen = Date.now();
  if (LINK.t) return;
  const tick = async () => {
    if ((glink && !LIC.need) || Date.now() - LINK.seen > 12e4) return (LINK.t = null);
    try {
      const r = await fetch(`${process.env.LUMI_LINK || PUBLIC}/api/link/${LINK.code}`, {
        headers: { 'x-lumi-verifier': LINK.ver },
        signal: AbortSignal.timeout(10000),
      });
      if (r.status === 200) {
        const j = await r.json();
        licSave(j.instance, j.ent);
        await glinkWith(String(j.token || ''));
      } // the phone entered the key: the robot only receives instance and ent (none means the relay does not check licenses yet)
    } catch {} // an expired token or an offline relay is ignored; keep waiting
    LINK.t = setTimeout(tick, 2000);
  };
  LINK.t = setTimeout(tick, 0);
}
async function g(p, { method = 'GET', body, raw } = {}) {
  // one Google API call (p: a path like 'calendar/v3/...'). If the token just expired (401), refresh once and retry. raw: return text as is (document export)
  const url = GAPI
    ? `${GAPI}/${p}`
    : p.startsWith('photos/')
      ? 'https://photospicker.googleapis.com/' + p.slice(7)
      : p.startsWith('docs/')
        ? 'https://docs.googleapis.com/' + p.slice(5)
        : 'https://www.googleapis.com/' + p;
  for (let i = 0; ; i++) {
    const r = await fetch(url, {
      method,
      body,
      headers: {
        authorization: 'Bearer ' + (await tok(i > 0)),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      signal: AbortSignal.timeout(20000),
    });
    if (r.status === 401 && !i) continue;
    if (raw && r.ok) return r.text();
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (r.ok) return j;
    const e = j.error || {},
      why = [e.status, ...(e.details || []).map(d => d.reason), ...(e.errors || []).map(d => d.reason), e.message].join(
        ' '
      );
    throw gerr(
      /SERVICE_DISABLED|accessNotConfigured/.test(why)
        ? L(
            `구글 콘솔에서 ${GAPIS[p.split('/')[0]]}를 켜 주세요`,
            `Turn on ${GAPIS[p.split('/')[0]]} in the Google console`
          )
        : /SCOPE_INSUFFICIENT|insufficientPermissions|insufficient authentication scopes/i.test(why)
          ? L(
              '이 기능 권한이 없는 구글 연결이에요. 설정에서 구글을 다시 연결해 주세요',
              'This Google connection does not have permission for that feature. Please reconnect Google in Settings'
            )
          : L(
              `구글이 거절했어요(${r.status}${e.message ? ': ' + String(e.message).slice(0, 80) : ''})`,
              `Google refused (${r.status}${e.message ? ': ' + String(e.message).slice(0, 80) : ''})`
            ),
      r.status
    );
  }
}

// GET /api/google: connection state. link is given only while the device is not connected (the web version still uses the old flow). dk, fp: the server binds this device key when the phone enters one. Even when connected, the link is shown again if a license is needed.
function gstatus() {
  const o = { email: glink?.email || null, url: PUBLIC, login: LOGIN };
  if (HOME && (!glink || LIC.need) && needTerms())
    o.needTerms = true; // no QR address until the user agrees to the current terms and privacy policy and confirms being 14 or older (children under 14 need guardian consent, which is not collected). Re-asked when the terms change (legal.mjs)
  else if (HOME && (!glink || LIC.need)) {
    const d = device();
    o.link = `${PUBLIC}/?google=${linkCode()}&dk=${d.pub}&fp=${d.fp}`;
    linkPoll();
  }
  return o;
}
// Disconnect: also revoke on Google's side (revoking the access token revokes the refresh token too)
async function gunlink() {
  const t = await gtoken().catch(() => null);
  if (t)
    await fetch((GAPI || 'https://oauth2.googleapis.com') + '/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'token=' + t,
      signal: AbortSignal.timeout(10000),
    }).catch(() => {});
  gset(null);
  return {};
}
// Route the UI uses to call the Google API: /api/g/<path>. Reads are GET, changes are POST (+ x-m: PATCH/DELETE), so they go through the x-lumi check.
// Paths with encoded separators (%2f, %5c, %2e, %25, %3f, control characters) or .. and // are refused: they could sneak past the path allowlist and the drive-delete block via ..%2f. Other %XX is fine (the holiday calendar id contains # = %23). The decoded path is checked against the block list too.
// Sending mail and settings cannot go through here (sending is done by the server after the user confirms a preview). Drive and mail only get trash, never permanent delete (DELETE, batchDelete). Sharing (Drive permissions, calendar sharing) cannot be changed here.
const GPATH = /^\/api\/g\/((?:calendar\/v3|tasks\/v1|gmail\/v1\/users\/me|photos\/v1|drive\/v3)\/[\w@.%\/-]*)$/;
const GBLOCK =
  /^gmail\/v1\/users\/me\/(?:(?:messages|drafts)\/send\/?$|messages\/batchDelete\/?$|settings(?:\/|$)|(?:.*\/)?(?:forwardingAddresses|filters|delegates)(?:\/|$))/i;
function gallowed(p, method) {
  const dec = (() => {
    try {
      return decodeURIComponent(p);
    } catch {
      return null;
    }
  })();
  if (dec === null || /%(?:2f|5c|2e|25|3f|[01][\da-f]|7f)|\.\.|\/\//i.test(p) || GBLOCK.test(p) || GBLOCK.test(dec))
    return false;
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method) || (method === 'DELETE' && /^(?:drive|gmail)\//.test(p)))
    return false;
  return method === 'GET' || !/^(?:drive\/v3\/.*\/permissions|calendar\/v3\/calendars\/[^/]+\/acl)(?:\/|$)/i.test(dec);
}
async function gproxy(p, search, method, b) {
  if (!gallowed(p, method)) throw oops('', 400);
  return g(p + search, { method, body: b || undefined });
}

export { glink, g, tok, gerr, gtok, glinkWith, gstatus, gunlink, GPATH, gallowed, gproxy };
