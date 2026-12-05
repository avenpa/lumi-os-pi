import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DATA, HOME, read, LOGIN, L, PUBLIC, GAPI, oops, put } from './core.mjs';
import { osHeader, licFail, licMsg, LIC, licSave, device } from './license.mjs';
import { needTerms } from './legal.mjs';

// ---- 구글(캘린더·Tasks·Gmail 읽기·포토 고르기): 로그인은 login.avenpa.com 이 하고, 기기는 그곳만 풀 수 있게 봉인된 refresh token 만 data/google.json 에 둔다.
// access token 이 필요하면 로그인 서버에서 받는다(구글 비밀키는 로그인 서버에만). 화면은 /api/g/<구글 API 경로> 로 부르고, 토큰은 기기 밖으로 안 나간다.
const GFILE = path.join(DATA, 'google.json'), GAPIS = { calendar: 'Google Calendar API', tasks: 'Google Tasks API', gmail: 'Gmail API', photos: 'Google Photos Picker API', drive: 'Google Drive API', docs: 'Google Docs API' };
let glink = (() => { try { return JSON.parse(read(GFILE) || 'null'); } catch { return null; } })(), gtok = null, gtokP = null; /* 깨진 파일이면 연결 안 된 것으로 시작한다: 여기서 던지면 서버가 켜지다 죽고, 감시가 멀쩡한 버전을 불량으로 적고 공장 버전으로 돌린다 */ // glink: {token, email}, gtok: {at, exp, email}, gtokP: 받는 중(동시에 온 요청은 한 번만 받는다)
const gerr = (msg, code, dead) => Object.assign(new Error(msg), { code, dead });
async function tokenFor(token) { // 봉인 토큰 -> access token(로그인 서버가 구글에서 받아 준다)
  const r = await fetch(LOGIN + '/api/google/token', { method: 'POST', headers: { 'content-type': 'application/json', ...await osHeader() }, body: JSON.stringify({ token }), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 403 && (j.code === 'license' || j.error === 'license')) { licFail(); throw gerr(licMsg(), 403); } // 구글 연결이 풀린 게 아니라 라이선스 문제: 연결은 그대로 둔다
  if (r.status === 400 || r.status === 401) throw gerr(L('구글 연결이 풀렸어요. 설정에서 다시 연결해 주세요', 'Your Google connection was lost. Please reconnect it in Settings'), 409, true); // 사용자가 권한을 지웠거나 만료(테스트 상태 앱은 7일)
  if (!r.ok || !j.access_token) throw gerr(L('구글에 연결하지 못했어요. 잠시 뒤에 다시 해 주세요', 'I could not reach Google. Please try again in a moment'), 502);
  return { at: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000, email: j.email, scope: j.scope || '' };
}
async function gtoken(fresh) {
  const l = glink; if (!l) throw gerr(L('구글이 연결돼 있지 않아요. 설정에서 연결해 주세요', 'Google is not connected. Connect it in Settings'), 409);
  if (!fresh && gtok && gtok.exp > Date.now() + 6e4) return gtok.at;
  if (gtokP?.l !== l) (gtokP = tokenFor(l.token).finally(() => gtokP = null)).l = l;
  const t = await gtokP; if (glink === l) gtok = t;
  return t.at;
}
function gset(l) { // 연결 저장(l) / 끊기(null). 토큰이라 나만 읽게(600), 쓰다 꺼져도 옛 파일은 남게
  glink = l; gtok = null;
  if (!l) return fs.rmSync(GFILE, { force: true });
  put(GFILE, JSON.stringify(l), 0o600);
}
const tok = fresh => { const l = glink; return gtoken(fresh).catch(e => { if (e.dead && glink === l) gset(null); throw e; }); }; // 죽은 게 지금 연결일 때만 끊는다
async function glinkWith(token) { const t = await tokenFor(token); gset({ token, email: t.email }); gtok = t; LINK.at = 0; return t; } // 잘못된 토큰이면 409, 예전 연결은 그대로
// 기기 구글 연결(QR): 판이 link(PUBLIC/?google=<code>)를 QR 로 띄우면 폰이 거기서 로그인하고, 중계(PUBLIC)가 봉인 토큰을 code 자리에 잠깐 둔다.
// 기기는 판이 떠 있는 동안(마지막 GET /api/google 뒤 2분)만 2초마다 받아 간다(LUMI_LINK: 물어볼 곳이 PUBLIC 과 다를 때. PUBLIC 은 Access 로그인 뒤라 서버끼리는 못 부른다). code = sha256(verifier) 앞 16바이트: QR 을 본 사람은 code 만 알아 토큰을 못 가로챈다(중계가 x-lumi-verifier 확인)
const LINK = { code: '', ver: '', at: 0, seen: 0, t: null };
function linkCode() { // 10분마다·연결되면 새로
  if (Date.now() - LINK.at > 6e5) { LINK.ver = crypto.randomBytes(32).toString('base64url'); LINK.code = crypto.createHash('sha256').update(LINK.ver).digest().subarray(0, 16).toString('base64url'); LINK.at = Date.now(); }
  return LINK.code;
}
function linkPoll() {
  LINK.seen = Date.now(); if (LINK.t) return;
  const tick = async () => {
    if ((glink && !LIC.need) || Date.now() - LINK.seen > 12e4) return LINK.t = null;
    try {
      const r = await fetch(`${process.env.LUMI_LINK || PUBLIC}/api/link/${LINK.code}`, { headers: { 'x-lumi-verifier': LINK.ver }, signal: AbortSignal.timeout(10000) });
      if (r.status === 200) { const j = await r.json(); licSave(j.instance, j.ent); await glinkWith(String(j.token || '')); } // 키는 폰이 넣었다: 로봇은 instance·ent 만 받는다(없으면 중계가 아직 라이선스를 안 묻는 것)
    } catch {} // 풀린 토큰·중계 꺼짐은 조용히 넘기고 계속 기다린다
    LINK.t = setTimeout(tick, 2000);
  };
  LINK.t = setTimeout(tick, 0);
}
async function g(p, { method = 'GET', body, raw } = {}) { // 구글 API 한 번(p: 'calendar/v3/...' 같은 경로). 토큰이 막 끝났으면(401) 새로 받아 한 번 더. raw: 글 그대로(문서 내보내기)
  const url = GAPI ? `${GAPI}/${p}` : p.startsWith('photos/') ? 'https://photospicker.googleapis.com/' + p.slice(7) : p.startsWith('docs/') ? 'https://docs.googleapis.com/' + p.slice(5) : 'https://www.googleapis.com/' + p;
  for (let i = 0; ; i++) {
    const r = await fetch(url, { method, body, headers: { authorization: 'Bearer ' + await tok(i > 0), ...(body ? { 'content-type': 'application/json' } : {}) }, signal: AbortSignal.timeout(20000) });
    if (r.status === 401 && !i) continue;
    if (raw && r.ok) return r.text();
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (r.ok) return j;
    const e = j.error || {}, why = [e.status, ...(e.details || []).map(d => d.reason), ...(e.errors || []).map(d => d.reason), e.message].join(' ');
    throw gerr(/SERVICE_DISABLED|accessNotConfigured/.test(why) ? L(`구글 콘솔에서 ${GAPIS[p.split('/')[0]]}를 켜 주세요`, `Turn on ${GAPIS[p.split('/')[0]]} in the Google console`)
      : /SCOPE_INSUFFICIENT|insufficientPermissions|insufficient authentication scopes/i.test(why) ? L('이 기능 권한이 없는 구글 연결이에요. 설정에서 구글을 다시 연결해 주세요', 'This Google connection does not have permission for that feature. Please reconnect Google in Settings')
      : L(`구글이 거절했어요(${r.status}${e.message ? ': ' + String(e.message).slice(0, 80) : ''})`, `Google refused (${r.status}${e.message ? ': ' + String(e.message).slice(0, 80) : ''})`), r.status);
  }
}

// GET /api/google: 연결 상태. link 는 기기에서 연결 안 됐을 때만(웹 버전은 예전 방식). dk·fp: 폰이 키를 넣을 때 서버가 이 기기 키를 묶는다. 구글은 이미 연결됐어도 라이선스가 필요하면 다시 띄운다
function gstatus() {
  const o = { email: glink?.email || null, url: PUBLIC, login: LOGIN };
  if (HOME && (!glink || LIC.need) && needTerms()) o.needTerms = true; // 처음 설정·설정 화면이 "만 14세 이상이며 이용약관·개인정보처리방침에 동의"를 받기 전엔 QR 주소를 안 준다(개인정보보호법 22조의2: 14세 미만은 보호자 동의가 필요한데 받지 않는다). 지금 버전에 동의했는지로 본다(legal.mjs: 약관이 바뀌면 다시)
  else if (HOME && (!glink || LIC.need)) { const d = device(); o.link = `${PUBLIC}/?google=${linkCode()}&dk=${d.pub}&fp=${d.fp}`; linkPoll(); }
  return o;
}
// 끊기: 구글 쪽 권한도 지운다(access token 을 지우면 refresh token 도 같이 지워진다)
async function gunlink() {
  const t = await gtoken().catch(() => null);
  if (t) await fetch((GAPI || 'https://oauth2.googleapis.com') + '/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'token=' + t, signal: AbortSignal.timeout(10000) }).catch(() => {});
  gset(null); return {};
}
// 화면이 구글 API 를 대신 부르는 길 /api/g/<경로>. 읽기는 GET, 바꾸기는 POST(+ x-m: PATCH·DELETE) 라 x-lumi 검사를 거친다
// 경로를 바꾸는 인코딩(%2f / · %5c \ · %2e . · %25 % · %3f ? · 제어 문자)과 .. · // 는 거절: 인코딩된 ..%2f 로 경로 허용목록·드라이브 삭제 금지를 피하는 길. 그 밖의 %XX 는 된다(공휴일 캘린더 id 의 # = %23 — 전부 막았더니 캘린더가 통째로 안 떴다). 푼 글로도 막는 목록을 본다
// 메일 보내기·설정은 이 길로 못 부른다(보내기는 서버가 미리보기를 확인받고 직접). 드라이브·메일은 영구 삭제(DELETE·batchDelete) 없이 휴지통만. 남과 나누기(드라이브 권한·캘린더 공유)는 이 길로 못 바꾼다
const GPATH = /^\/api\/g\/((?:calendar\/v3|tasks\/v1|gmail\/v1\/users\/me|photos\/v1|drive\/v3)\/[\w@.%\/-]*)$/;
const GBLOCK = /^gmail\/v1\/users\/me\/(?:(?:messages|drafts)\/send\/?$|messages\/batchDelete\/?$|settings(?:\/|$)|(?:.*\/)?(?:forwardingAddresses|filters|delegates)(?:\/|$))/i;
function gallowed(p, method) {
  const dec = (() => { try { return decodeURIComponent(p); } catch { return null; } })();
  if (dec === null || /%(?:2f|5c|2e|25|3f|[01][\da-f]|7f)|\.\.|\/\//i.test(p) || GBLOCK.test(p) || GBLOCK.test(dec)) return false;
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(method) || (method === 'DELETE' && /^(?:drive|gmail)\//.test(p))) return false;
  return method === 'GET' || !/^(?:drive\/v3\/.*\/permissions|calendar\/v3\/calendars\/[^/]+\/acl)(?:\/|$)/i.test(dec);
}
async function gproxy(p, search, method, b) {
  if (!gallowed(p, method)) throw oops('', 400);
  return g(p + search, { method, body: b || undefined });
}

export { glink, g, tok, gerr, gtok, glinkWith, gstatus, gunlink, GPATH, gallowed, gproxy };
