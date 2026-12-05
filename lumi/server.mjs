// Lumi 기기 서버(의존성 없음): 화면(lumi-face·웹 화면)이 부르는 API + 정적 파일. 기능은 srv/ 에 나눠 있고, 이 파일은 길 표(ROUTES)와 켜기만 한다.
// 실행: node server.mjs  -> http://127.0.0.1:8790 (데이터 LUMI_DATA, 기본 lumi/data). 구조와 규칙은 docs/GUIDE.md
// 지키는 것: 127.0.0.1 에만 열고 Host 검사(DNS 리바인딩) · POST 는 x-lumi: 1 헤더(다른 사이트의 몰래 요청) · 만들기 스크립트(AI 가 쓴 것)는 /api 를 못 부른다(agent.mjs fromMake)
import http from 'node:http';
import fs from 'node:fs';
import { api } from './ai.mjs';
import { parseMove } from './robot.mjs';
import { calmErr } from './srv/agent.mjs';
import { HOSTS, HOME, PORT, DATA, VERSION, L, lang, json, body, jbody, reqLang, reqPick, pick, NETERR, touch } from './srv/core.mjs';
import { run, aiUsage } from './srv/gateway.mjs';
import { A, startJobs } from './srv/jobs.mjs';
import { ROBOT, HW, HA, initRobot } from './srv/parts.mjs';
import { web } from './srv/safeget.mjs';
import { reader } from './srv/webread.mjs';
import { shoot } from './srv/camera.mjs';
import { sys } from './srv/system.mjs';
import { net, wifiJoin, backlight, briSet, adminSet, adminClear, adminCheck, adminInfo, dev, devInfo, factory } from './srv/device.mjs';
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

// ---- 길 표: [방법, 길, 처리(c)]. 방법 'GET' = POST 가 아닌 것 전부, 'POST', '*' = 둘 다. 길 = 글(그대로 같음) 또는 정규식(c.m = 맞은 묶음)
// 처리는 돌려준 값을 200 JSON 으로 답한다. 다른 코드는 oops(글, 코드) 를 던지거나 reply(코드, 값). 직접 답했으면(스트림) DONE.
const DONE = Symbol('done');
class Reply { constructor(code, o) { this.code = code; this.o = o; } }
const reply = (code, o) => new Reply(code, o);
const DEVICE_ONLY = new Set(['/api/net', '/api/update', '/api/dev', '/api/factory', '/api/share']); // 기기 OS(LUMI_HOME)에서만. 읽기는 200(브라우저 콘솔 오류 없이 안내만)
const ROUTES = [
  // 웹 읽기
  ['*', '/api/web', async c => { await web(c.res, c.u.searchParams.get('u')); return DONE; }], // 화면 안 브라우저: 받은 페이지를 샌드박스로
  ['*', '/api/page', c => reader(c.u.searchParams.get('u'))],
  // 기기·부품
  ['GET', '/api/bri', () => ({ ok: !!backlight() })],
  ['POST', '/api/bri', async c => briSet((await body(c.req, 200)).toString())],
  ['*', '/api/sys', () => sys()],
  ['GET', '/api/ai', c => aiUsage(c.u.searchParams.get('fresh') === '1')], // 설정 › AI: 이번 달 사용량·요금제(무료 한도)
  ['*', '/api/hw', () => ({ ...HW(), ...(ROBOT ? { robot: { driver: ROBOT.info().driver, caps: ROBOT.info().caps, ai: ROBOT.info().ai } } : {}) })], // 붙은 부품(15초 캐시)
  ['POST', '/api/camera', c => { reqPick(c.u.searchParams.get('lang')); return shoot(); }], // 사진 한 장 -> {name}
  ['*', '/api/robot', () => ROBOT ? { enabled: true, ...ROBOT.info() } : { enabled: false }],
  ['*', '/api/robot/events', c => { // 몸 상태 스트림(SSE): 센서 값이 바뀔 때마다(최대 10번/초)
    if (!ROBOT) return reply(404, { error: L('로봇 몸이 연결돼 있지 않아요', 'No robot body is connected') });
    c.res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }); let at = 0;
    const push = st => { if (Date.now() - at < 100) return; at = Date.now(); c.res.write(`data: ${JSON.stringify({ ...st, estop: ROBOT.estop })}\n\n`); };
    const off = ROBOT.on(push); push(ROBOT.info().state); c.req.on('close', off); return DONE;
  }],
  ['POST', '/api/robot/cmd', async c => { // {t:'drive',lin,ang,ms} · {t:'servo',id,pos} · {t:'led',color|rgb} · {t:'stop'|'estop'|'reset'} · {t:'move',arg:'앞 2'}
    if (!ROBOT) return reply(404, { error: L('로봇 몸이 연결돼 있지 않아요', 'No robot body is connected') });
    const j = await c.jbody(1024); reqPick(j.lang); const r = ROBOT.cmd(j.t === 'move' ? parseMove(j.arg) || {} : j, lang()); return reply(r.ok ? 200 : 409, r);
  }],
  ['GET', '/api/home', c => { reqPick(c.u.searchParams.get('lang')); return HA.list(c.u.searchParams.get('fresh') === '1', lang()); }], // 스마트홈 목록(?fresh=1 새로 읽기). 토큰은 답에 없다(home.mjs)
  ['POST', '/api/home', async c => { // {id, do, v} 움직이기 · {unlink:true} 연결 끊기
    const j = await c.jbody(1024); reqPick(j.lang); if (j.unlink) { HA.unlink(); return { linked: false }; }
    const r = await HA.act(String(j.id || ''), String(j.do || ''), j.v, lang()); return reply(r.ok ? 200 : 409, r);
  }],
  // 기기 OS: Wi‑Fi·업데이트·개발자·공장 초기화·폰에서 올리기·관리자 비밀번호
  ['GET', '/api/net', () => net()],
  ['POST', '/api/net', async c => wifiJoin(await c.jbody(1024))],
  ['GET', '/api/update', async () => ({ version: VERSION, latest: await latest().then(j => ({ version: j.version, bad: j.bad, newer: j.newer, fix: j.fix }), e => ({ error: e.message })) })],
  ['POST', '/api/update', () => install()],
  ['GET', '/api/dev', () => devInfo()],
  ['POST', '/api/dev', async c => dev(await c.jbody(8192))],
  ['POST', '/api/factory', () => factory()],
  ['GET', '/api/share', () => share ? { on: true, url: share.url, until: share.until, got: share.got } : { on: false, got: [] }], // 상태(face 가 "3개 받음")
  ['POST', '/api/share', async c => { if (!(await c.jbody(256)).on) { shareOff(); return { on: false }; } const s = shareOn(); return { url: s.url, until: s.until }; }], // {on:true} -> {url, until} · {on:false} 끄기
  ['GET', /^\/api\/admin(?:\/clear)?$/, () => adminInfo()], // {set}
  // 내부 설정(설정 › 기능: 성능 모드·보드 불빛, 화면 돌리기): root 도우미(srv/tune.mjs). 도우미가 없는 기기는 501 -> 화면은 그 줄을 안 그린다
  ['GET', '/api/tune', async () => !tuneHas() ? reply(501, { error: L('이 기기엔 없어요', 'Not on this device') }) : (await tuneGet()) || reply(503, { error: L('지금은 읽지 못했어요', 'Could not read it right now') })],
  ['POST', '/api/tune', async c => { const j = await c.jbody(1024), k = String(j.k || ''), v = String(j.v ?? '');
    if (!({ power: POWER, led: ['on', 'off'], rotate: ROTATE })[k]?.includes(v)) return reply(400, { error: L('바꿀 수 없는 값이에요', 'That value is not allowed') });
    if (!tuneHas()) return reply(501, { error: L('이 기기엔 없어요', 'Not on this device') });
    const r = await tune(k + ' ' + v).catch(() => ''); return r === 'ok' ? (await tuneGet()) || {} : reply(r === 'none' ? 501 : 503, { error: L('바꾸지 못했어요', 'Could not change it') }); }],
  ['POST', '/api/admin', async c => adminSet((await c.jbody(1024)).pw)], // 처음 정하기: 화면을 누르고 있어야(도우미가 확인) · 이미 있으면 409
  ['POST', '/api/admin/clear', async c => adminClear((await c.jbody(1024)).pw)], // 공장 초기화 전에: 지금 비밀번호를 확인하고 지우기
  ['POST', '/api/admin/check', async c => adminCheck((await c.jbody(1024)).pw)], // 설정 잠금: 맞는지만
  // 파일·앱 데이터
  ['*', /^\/api\/(?:music|photos)$/, c => mediaList(c.u.pathname)],
  ['GET', '/api/data/stamp', () => dataStamp()], // 화면이 5초마다: 맞추기로 바뀐 목록(폰·웹에서 넣은 알람·타이머·일정·약)을 다시 읽게
  ['GET', APPDATA, c => dataGet(c.m[1])],
  // 울림(알람·약·타이머·일정): 할 말, 울린 뒤 짧은 대답(먹었어·10분만·알았어, AI 없이). 대답은 계정에 알린다(맞추기)
  ['GET', '/api/link/poll', c => linkPoll(c.u.searchParams)], // 한몸(srv/link.mjs): 화면이 0.5초마다 제 상태를 알리고 웹에서 온 명령(눈·말·듣기·소리·밝기)을 받아 간다
  ['POST', '/api/ring', async c => { const j = await c.jbody(4096); reqPick(j.lang); return ringSay(j); }],
  ['POST', '/api/ring/answer', async c => { const j = await c.jbody(4096); reqPick(j.lang); let todo = null; const r = ringAnswer(j, f => { todo = f; }); if (!r.pass) syncNow().then(() => { todo?.(); return todo && syncNow(); }).catch(() => {}); return r; }],
  ['POST', APPDATA, async c => { const r = dataPut(c.m[1], await body(c.req, 65536)); syncSoon(); return r; }], // 계정(웹·폰)에 곧바로
  // 터미널
  ['GET', '/api/term', c => { termOpen(c.req, c.res, c.q('cols'), c.q('rows')); return DONE; }],
  ['POST', '/api/term', async c => { termWrite(await body(c.req, 65536)); return {}; }],
  ['*', '/api/term/size', c => { if (term) termSize(c.q('cols'), c.q('rows')); return {}; }],
  // 구글
  // 이용약관·개인정보처리방침 동의(legal.mjs): 화면이 동의 판을 띄울지 · 동의 {agree: 화면에 보인 버전}
  ['GET', '/api/terms', () => termsStatus()],
  ['POST', '/api/terms', async c => { const r = termsAgree(String((await c.jbody(1024)).agree || '')); return reply(r.code, r.o); }],
  ['GET', '/api/google', () => gstatus()],
  ['POST', '/api/google', async c => ({ email: (await glinkWith(String((await c.jbody(8192)).token || ''))).email })], // 연결 {token}: 로그인 서버가 # 뒤로 넘겨준 봉인 토큰
  ['POST', '/api/google/off', () => gunlink()], // POST 만: GET 이면 다른 사이트의 <img> 하나로 x-lumi 검사 없이 연결이 끊긴다
  ['*', '/api/g/save', async c => savePhotos(String((await c.jbody(4096)).id || ''))],
  ['*', GPATH, async c => { const post = c.req.method === 'POST'; return gproxy(c.m[1], c.u.search, post ? String(c.req.headers['x-m'] || 'POST') : 'GET', post ? (await body(c.req, 65536)).toString() : ''); }],
  ['*', '/api/mailsend', async c => { const j = await c.jbody(4096); reqPick(j.lang); const r = await mailSend(String(j.id || '')); logAdd('assistant', r.text); return r; }],
  // 말·생각·기억
  ...Object.keys(TALKS).map(p => ['*', p, async c => talkApi(p, await c.jbody(32e3))]),
  ['*', '/api/tasks', async c => { // 맡긴 일(화면이 10초마다): POST {add:{kind,goal}} · {stop} · {seen}
    if (c.req.method === 'POST') { const j = await c.jbody(4096); reqPick(j.lang); if (j.add && needTerms()) return termsNo(); if (j.add) A.add(j.add.kind, String(j.add.goal || ''), '', lang()); else if (j.stop) A.stop(j.stop === true ? '' : String(j.stop), lang()); else A.seen(j.seen === true ? '' : String(j.seen || '')); }
    return A.list();
  }],
  ['POST', '/api/pc', async c => { const j = await c.jbody(4096); reqPick(j.lang); return pcJob(j.q); }], // 컴퓨터 일: ai.avenpa.com 의 Lumi 에게
  ['*', '/api/think', async c => { const j = await c.jbody(32e3); reqPick(j.lang, j.ui?.lang); return think(j.ui, j.still, j.why, j.talk); }],
  ['*', '/api/hist', () => hist(12)],
  ['*', '/api/history', c => { const b = +c.u.searchParams.get('before') || Infinity; return logAll().filter(m => m.at < b).slice(-50); }], // 대화 판: 지난 대화(50개씩, 위로 올리면 더)
  ['*', '/api/thoughts', () => thoughts().slice(-50).reverse()], // 생각 일기(새것부터)
  ['*', '/api/memory', async c => { // 기억 목록(GET) · 지우기(POST {del: id} | {clear: true} = 대화 기록·생각 일기·기분까지)
    if (c.req.method === 'POST') { const j = await c.jbody(4096); memSave(j.clear ? [] : memList().filter(m => m.id !== j.del)); if (j.clear) for (const f of [LOGF(), THF(), FEELF()]) fs.rmSync(f, { force: true }); }
    return memList();
  }],
  // 목소리: 부품이 없으면 AI 를 부르지 않는다(사용량 아낌). 화면은 200 이 아니면 소리 없이 자막 시간만 쓴다
  ['POST', '/api/tts', async c => HW().speaker ? needTerms() ? termsNo() : api('/api/tts', await body(c.req, 3e6), run, { lang: lang() }) : reply(409, { error: L('이 로봇에는 스피커가 없어요', 'This robot has no speaker'), nospeaker: true })],
  ['POST', '/api/stt', async c => HW().mic ? needTerms() ? termsNo() : api('/api/stt', await body(c.req, 3e6), run, { lang: lang() }) : reply(409, { error: L('이 로봇에는 마이크가 없어요', 'This robot has no microphone'), nomic: true })],
];
// 동의 전엔 막는 길: 말·명령·검색·기억에 넣기(TALKS), 컴퓨터 일·생각·목소리·메일 보내기(맡긴 일 추가는 /api/tasks 안에서), 길 표에 없는 AI 길(ai.mjs api). 알람·타이머·설정·Wi‑Fi·음악 같은 기기 일은 그대로
const TERMS_GATED = new Set([...Object.keys(TALKS), '/api/pc', '/api/think', '/api/mailsend']); // 목소리(tts·stt)는 부품이 있을 때 그 길 안에서(없으면 "스피커가 없어요"가 먼저)
const termsNo = () => reply(403, { error: termsMsg(), terms: true });
const termsGated = (p, m, r) => TERMS_GATED.has(p) || (!r && m === 'POST' && p.startsWith('/api/')); // 맡긴 일은 추가만 막는다(아래 /api/tasks: 하던 일 멈추기·본 표시는 된다)
const EXACT = new Map(), PATTERNS = [];
for (const r of ROUTES) if (typeof r[1] === 'string') { if (!EXACT.has(r[1])) EXACT.set(r[1], []); EXACT.get(r[1]).push(r); } else PATTERNS.push(r);
const methodOk = (want, m) => want === '*' || (want === 'POST') === (m === 'POST');
function find(p, m) {
  for (const r of EXACT.get(p) || []) if (methodOk(r[0], m)) return [r, null];
  for (const r of PATTERNS) { const x = methodOk(r[0], m) && r[1].exec(p); if (x) return [r, x]; }
  return [null, null];
}

// ---- 요청 한 건
async function handle(req, res) {
  if (!HOSTS.includes(req.headers.host)) { res.writeHead(403); return res.end('host'); }
  if (req.method === 'POST' && req.headers['x-lumi'] !== '1') { res.writeHead(403); return res.end('x-lumi'); }
  let u; try { u = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); } // "//" 같은 주소에 서버가 통째로 죽지 않게
  // 만들기 스크립트는 기기 API 를 못 부른다(터미널·관리자·업데이트·구글…). 라우터가 보는 건 파싱한 경로라 그걸로 검사한다("/./api/…"·"/%2e/api/…"·"/x/../api/…" 가 원본 문자열 검사를 빠져나갔다). 파싱 결과와 원본이 다르면(정규화가 일어난 주소) 만들기 쪽엔 아예 거절
  if ((u.pathname.startsWith('/api/') || req.url.startsWith('/api/') || req.url !== u.pathname + u.search) && A.fromMake(req)) { res.writeHead(403); return res.end('make'); }
  if (req.method === 'POST') touch(); // 누가 쓰는 중(말·저장·터미널): 자동 업데이트·다시 켜기를 미룬다
  const p = u.pathname;
  try {
    if (DEVICE_ONLY.has(p) && !HOME) return json(res, req.method === 'POST' ? 501 : 200, { error: L('로봇 기기에서만 돼요', 'This only works on the robot device') });
    const [r, m] = find(p, req.method);
    if (termsGated(p, req.method, r) && needTerms()) return json(res, 403, { error: termsMsg(), terms: true }); // 이용약관·개인정보처리방침 동의 전(legal.mjs)
    if (!r) {
      if (req.method === 'POST' && p.startsWith('/api/')) return json(res, 200, await api(p, await body(req, 3e6), run, { lang: lang() })); // 나머지 AI 길(ai.mjs api)
      return serveStatic(req, res, p);
    }
    const c = { req, res, u, m, q: k => String(Math.max(2, Math.min(500, parseInt(u.searchParams.get(k)) || 24))), jbody: max => jbody(req, max) };
    const out = await r[2](c);
    if (out === DONE) return;
    if (out instanceof Reply) return json(res, out.code, out.o);
    json(res, 200, out);
  } catch (e) { // 루미가 "fetch failed" 같은 영어 오류를 그대로 읽지 않게
    if (res.headersSent) return res.destroy();
    if (e?.terms) return json(res, 403, { error: e.message, terms: true }); // 동의 전에 AI 를 부르려 한 길(gateway.mjs run1)
    const net = NETERR.test(String(e?.message || e)) || /Timeout|Abort/.test(e?.name);
    const c = net ? null : calmErr(e, lang()); if (c?.raw) console.error('api 오류', p, c.raw.slice(0, 200)); // 영어·JS 원문("upstream error"·"Cannot read properties of null")은 얼굴이 그대로 읽으니 차분한 말로 바꾸고 원문은 로그에만
    json(res, Number.isInteger(e?.code) && e.code >= 400 && e.code < 600 ? e.code : 500, { error: net ? L('인터넷이나 AI 서버에 닿지 못했어요. 연결을 확인하고 잠시 뒤에 다시 해 주세요.', 'I could not reach the internet or the AI server. Please check the connection and try again in a moment.') : c.text });
  }
}

// ---- 켜기
// 처리 못 한 오류가 서버(화면·터미널·AI 를 모두 맡은 하나뿐인 프로세스)를 죽이지 않게. 처리 안 된 약속 오류(unhandledRejection)는 기록만 하고 계속 돈다.
// 처리 안 된 예외(uncaughtException)는 기록한 뒤 끝낸다(exit 1): 어디까지 망가졌는지 모르는 상태로 도는 것보다 systemd 가 1초 뒤 깨끗이 다시 띄우는 게 낫다(Restart=always). 끊긴 연결·닫힌 스트림 같은 흔한 입출력 오류(EPIPE 등)만 기록하고 계속 돈다
process.on('unhandledRejection', e => console.error('unhandledRejection:', e?.stack || e));
process.on('uncaughtException', e => { console.error('uncaughtException:', e?.stack || e); if (!/^(?:EPIPE|ECONNRESET|ECONNABORTED|EBADF|ERR_STREAM_\w+|ERR_HTTP_\w+)$/.test(e?.code)) setTimeout(() => process.exit(1), 100); });
fs.mkdirSync(DATA, { recursive: true });
for (const n of fs.readdirSync(DATA)) if (/\.\d+\.tmp$/.test(n)) fs.rmSync(`${DATA}/${n}`, { force: true }); // put() 이 쓰다 꺼져 남긴 반쪽 임시 파일
await initRobot(); // 몸(선택): data/robot.json 또는 LUMI_ROBOT. 없으면 화면·AI 만 있는 기기(docs/ROBOT-SDK.md)
startJobs(); startSync(); startLinkOnDevice(); startUpdates(); startNight(); startLegal();
const server = http.createServer((req, res) => { // 요청 한 건의 언어: 쿼리 ?lang= · x-lang 헤더(화면이 늘 보냄) · x-lumi-lang. 본문의 lang 은 reqPick 이 위에 덮는다
  let ql; try { ql = new URL(req.url, 'http://x').searchParams.get('lang'); } catch {}
  reqLang.run({ req: pick(ql, req.headers['x-lang'], req.headers['x-lumi-lang']) }, () => handle(req, res));
});
server.listen(PORT, '127.0.0.1', () => console.log(`robot http://127.0.0.1:${PORT}`));
