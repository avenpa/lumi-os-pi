// Terms of service and privacy policy consent tests: node test/terms.test.mjs. No AI; the network is only a fake www inside this test
//  1. Before Google connection (QR): the user confirms being 14 or older and agreeing to the terms and privacy policy. Until the current version is accepted, the device server (gstatus) gives no QR address (link) and returns needTerms
//  2. When the terms change, consent is asked again before use: version comparison, old consent (no version) is asked again,
//     a newer version fetched from www is asked again, consent is recorded only for the version shown, and consent survives the UI rewriting the whole old setup
//  3. Device server: before consent, speech, voice and AI paths return 403 {terms:true}; after consent they open. The screen (face and web UI) code has the consent page
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'),
  T = fs.mkdtempSync(path.join(os.tmpdir(), 'lumi-terms-'));
process.env.LUMI_HOME = `${T}/opt`;
process.env.LUMI_DATA = `${T}/var/data`;
process.env.HOME = `${T}/home`;
delete process.env.LUMI_GAPI;
fs.mkdirSync(process.env.LUMI_DATA, { recursive: true });
fs.mkdirSync(process.env.LUMI_HOME, { recursive: true });
// fake www (/legal/version.json): for the fetch test
let wwwV = '2026-11-21';
const www = http.createServer((q, r) => {
  r.setHeader('content-type', 'application/json');
  r.end(JSON.stringify(q.url === '/legal/version.json' ? { version: wwwV } : {}));
});
await new Promise(ok => www.listen(0, '127.0.0.1', ok));
process.env.LUMI_LEGAL_URL = `http://127.0.0.1:${www.address().port}/legal/version.json`;
let n = 0;
const ok = (c, m) => {
  assert.ok(c, m);
  n++;
};
const imp = f => import(pathToFileURL(path.join(ROOT, f)).href);
const G = await imp('srv/google.mjs'),
  C = await imp('srv/core.mjs'),
  Lg = await imp('srv/legal.mjs'),
  F = await imp('srv/files.mjs');
const SETUP = path.join(C.DATA, 'setup.json'),
  LEGALF = path.join(C.DATA, 'legal.json'),
  V = Lg.LEGAL_VERSION;
const setSetup = o => {
  fs.writeFileSync(SETUP, JSON.stringify(o));
  C.inval(SETUP);
};

// ---- version comparison
ok(
  Lg.cmpV('2026-11-21', '2026-11-21') === 0 &&
    Lg.cmpV('2026-11-21', '2026-11-21.2') < 0 &&
    Lg.cmpV('2026-11-21.10', '2026-11-21.9') > 0,
  '같은 날 .N: 없으면 1, 숫자로 비교'
);
ok(Lg.cmpV('2026-12-01', '2026-11-21.3') > 0 && Lg.cmpV('2027-01-01', '2026-12-31') > 0, '날짜가 먼저');
ok(
  Lg.cmpV('', V) < 0 && Lg.cmpV('2026-1-1', V) < 0 && !Lg.validV('2026-11-21.0x') && !Lg.validV(true),
  '형식이 틀린 값은 가장 오래된 것'
);

// ---- 1. consent before Google QR + 2. version
let o = G.gstatus();
ok(o.needTerms === true && o.link === undefined && Lg.needTerms(), '동의 전: QR 주소 없음, needTerms');
setSetup({ terms: true, termsAt: 1 });
ok(Lg.needTerms() && G.gstatus().needTerms === true, '옛 동의(49c34bb, 버전 없음)는 다시 묻는다: 업데이트 뒤 한 번');
let st = Lg.termsStatus();
ok(
  st.need &&
    st.version === V &&
    !st.first &&
    st.agreed === null &&
    /^\d{4}년 \d{1,2}월 \d{1,2}일$/.test(st.date) &&
    st.terms === 'https://www.avenpa.com/terms/' &&
    st.privacy === 'https://www.avenpa.com/privacy/account/',
  '상태: 바뀜(처음 아님)·시행일·주소: ' + JSON.stringify(st)
);
setSetup({});
ok(Lg.termsStatus().first === true, '한 번도 동의 안 함 = 처음');
let r = Lg.termsAgree('2026-01-01');
ok(r.code === 409 && r.o.need === true, '보인 버전이 지금 것이 아니면 남기지 않는다(409)');
ok(Lg.termsAgree('').code === 409 && Lg.needTerms(), '빈 버전도');
r = Lg.termsAgree(V, 1_790_000_000_000);
ok(
  r.code === 200 && r.o.need === false && r.o.termsV === V && r.o.termsAt === 1_790_000_000,
  '지금 버전에 동의: termsV·termsAt(초)'
);
let s = JSON.parse(fs.readFileSync(SETUP, 'utf8'));
ok(
  s.terms === true && s.termsV === V && s.termsAt === 1_790_000_000 && !Lg.needTerms(),
  'setup.json 에 남음, 더 안 묻는다'
);
o = G.gstatus();
ok(!o.needTerms && /^https?:\/\/.+\/\?google=/.test(o.link || ''), '동의 뒤: QR 주소가 나감: ' + JSON.stringify(o));
// consent survives even if the screen (face, web) rewrites the whole setup it read before consent (files.mjs dataPut -> keepTerms)
F.dataPut('setup', JSON.stringify({ done: true, name: '지수', terms: false }));
s = JSON.parse(fs.readFileSync(SETUP, 'utf8'));
ok(
  s.name === '지수' && s.termsV === V && s.terms === true && !Lg.needTerms(),
  '옛 사본이 동의를 지우지 않는다: ' + JSON.stringify(s)
);
F.dataPut('setup', JSON.stringify({ done: true, termsV: '2025-01-01' }));
ok(JSON.parse(fs.readFileSync(SETUP, 'utf8')).termsV === V, '옛 버전으로 되돌리지도 않는다');
// if a new version is fetched from www, ask again
ok((await Lg.legalCheck()) === V && !Lg.needTerms(), '받아 온 버전이 같으면 그대로');
wwwV = '2026-12-01';
ok(
  (await Lg.legalCheck()) === '2026-12-01' && Lg.legalNow() === '2026-12-01' && Lg.needTerms(),
  '받아 온 버전이 새것이면 다시 묻는다(업데이트 없이)'
);
ok(G.gstatus().needTerms === true, '구글 QR 도 다시 막힌다');
wwwV = 'not-a-version';
ok((await Lg.legalCheck()) === null && Lg.legalNow() === '2026-12-01', '형식이 틀린 글은 무시(받아 둔 것 그대로)');
ok(
  Lg.termsAgree(V).code === 409 && Lg.termsAgree('2026-12-01').code === 200 && !Lg.needTerms(),
  '새 버전에 동의해야 풀린다'
);
fs.writeFileSync(LEGALF, JSON.stringify({ version: '2026-12-01.2' }));
C.inval(LEGALF);
ok(Lg.needTerms(), '같은 날 두 번째 바뀜(.2)도 다시');
fs.writeFileSync(LEGALF, JSON.stringify({ version: '2026-01-01' }));
C.inval(LEGALF);
ok(Lg.legalNow() === V && !Lg.needTerms(), '받아 둔 것이 기기에 든 것보다 옛것이면 기기 것(이미 더 새 것에 동의함)');

// ---- 3. device server: before consent, speech, voice and AI return 403
const PORT = 8795,
  U = `http://127.0.0.1:${PORT}`,
  D2 = `${T}/data2`;
fs.mkdirSync(D2, { recursive: true });
fs.writeFileSync(`${D2}/setup.json`, JSON.stringify({ done: true, terms: true, termsAt: 1 })); // an old device that arrived via an update
const srv = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
  env: {
    ...process.env,
    PORT: String(PORT),
    LUMI_DATA: D2,
    LUMI_LEGAL_URL: '',
    LUMI_HW: '{"mic":true,"speaker":true}',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
try {
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(U + '/api/terms');
      break;
    } catch {
      await new Promise(w => setTimeout(w, 100));
    }
  }
  const post = (p, b, raw) =>
    fetch(U + p, {
      method: 'POST',
      headers: { 'x-lumi': '1', 'content-type': 'application/json', 'x-lang': 'ko' },
      body: raw ?? JSON.stringify(b || {}),
    }).then(async x => [x.status, await x.json().catch(() => ({}))]);
  let [c, j] = await fetch(U + '/api/terms', { headers: { 'x-lang': 'ko' } }).then(async x => [
    x.status,
    await x.json(),
  ]);
  ok(
    c === 200 && j.need === true && j.version === V && j.first === false,
    '서버 GET /api/terms: 동의 필요: ' + JSON.stringify(j)
  );
  for (const [p, b] of [
    ['/api/chat', { messages: [{ role: 'user', content: '안녕' }], ui: {} }],
    ['/api/memo', { q: '우유' }],
    ['/api/think', { ui: {} }],
    ['/api/pc', { q: 'x' }],
    ['/api/tasks', { add: { kind: 'web', goal: 'x' } }],
    ['/api/look', { q: 'x' }],
  ]) {
    [c, j] = await post(p, b);
    ok(c === 403 && j.terms === true && /동의/.test(j.error), `동의 전 ${p}: 403 terms: ${c} ${JSON.stringify(j)}`);
  }
  [c, j] = await post('/api/tasks', { stop: true });
  ok(c === 200, '하던 일 멈추기는 동의 전에도: ' + c);
  [c, j] = await post('/api/tts', null, 'hi');
  ok(c === 403 && j.terms === true, '동의 전 목소리(tts)도: ' + c);
  [c] = await fetch(U + '/api/data/alarms').then(x => [x.status]);
  ok(c === 200 || c === 404, '기기 일(알람·설정 읽기)은 그대로: ' + c);
  [c] = await post('/api/data/setup', { done: true, lang: 'ko' });
  ok(c === 200, '설정 저장(말·Wi‑Fi)은 동의 전에도');
  [c, j] = await post('/api/terms', { agree: '2020-01-01' });
  ok(c === 409 && j.need === true, '다른 버전 동의는 409');
  [c, j] = await post('/api/terms', { agree: V });
  ok(c === 200 && j.need === false && j.termsV === V, '동의: ' + JSON.stringify(j));
  [c, j] = await post('/api/chat', { messages: [{ role: 'user', content: '안녕' }], ui: {} });
  ok(!(c === 403 && j.terms), '동의 뒤엔 말이 막히지 않는다(AI 는 이 시험에 없어 다른 오류일 수 있음): ' + c);
  ok(JSON.parse(fs.readFileSync(`${D2}/setup.json`, 'utf8')).lang === 'ko', '동의가 앞서 저장한 설정을 지우지 않는다');
} finally {
  srv.kill();
  www.close();
}

// ---- screen code (checked as text only. For pictures: lumi-face --shot --scene terms via face/build.sh)
const ui = fs.readFileSync(path.join(ROOT, 'face/apps-setup.inc'), 'utf8'),
  uic = fs.readFileSync(path.join(ROOT, 'face/ui.cpp'), 'utf8'),
  web = fs.readFileSync(path.join(ROOT, 'apps.js'), 'utf8'),
  html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
ok(
  /만 14세 이상이며 이용약관·개인정보처리방침에 동의해요/.test(ui) &&
    /I am 14 or older and agree to the Terms and Privacy Policy/.test(ui),
  '동의 글 ko·en'
);
ok(
  /만 14세 이상이며 바뀐 이용약관·개인정보처리방침에 동의해요/.test(ui) &&
    /이용약관·개인정보처리방침이 바뀌었어요/.test(ui),
  '바뀐 뒤의 글'
);
ok(/avenpa\.com\/terms/.test(ui) && /avenpa\.com\/privacy\/account/.test(ui), '약관·개인정보 주소');
ok(
  /needTerms\) showQr = false/.test(ui) && /termsAgree\(\*up/.test(ui.slice(ui.indexOf('termsBlock'))),
  '구글 QR 앞: 동의 전엔 QR 안 그림 · 누르면 서버에 동의(POST /api/terms)'
);
ok(
  /"\/api\/terms"/.test(ui) && /termsGate\(u, c\)/.test(uic) && /!termsGateBusy\(u\)/.test(uic),
  '동의 판: 서버 상태를 보고 화면 맨 위에 그린다(눈 둘레만 다시 그리는 길은 안 씀)'
);
ok(/u\.card != "ring"/.test(ui.slice(ui.indexOf('bool termsGateOn'))), '알람이 울리면(끄기) 동의 판이 비킨다');
ok(
  /fetch\('\/api\/terms'/.test(web) && /id=tg /.test(html) && /agree: TS\?\.version/.test(web),
  '웹 화면(폰·PC)에도 같은 동의 판'
);
console.log(`terms ok (${n})`);
fs.rmSync(T, { recursive: true, force: true });
process.exit(0);
