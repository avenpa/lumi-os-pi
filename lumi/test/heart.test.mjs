// Tests for this user's Lumi (srv/heart.mjs + srv/persona.mjs, same rules as web Lumi): no real AI. node test/heart.test.mjs  (fixed ports 8806, 8807: run via run.sh)
// 1. shared chat part (ai.mjs chat): persona fields go in the system text, mood in <context>, the hidden <feel> line is stripped into felt; casual-speech setting
// 2. heart.mjs directly (fake clock): receiving speech, mood, speaking first (when due, once a day, never while waiting for an answer), nightly cleanup (skipped if the web did it), dropping repeated sentences
// 3. device server: the same system text carries over (cache), the hidden line never reaches the screen, 'speak casually' -> <set>speech casual</set>, the 10-minute idle thinking makes no AI call
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)),
  PORT = 8806,
  FAKE = 8807,
  sleep = ms => new Promise(r => setTimeout(r, ms));
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'lumi-heart-')),
  D = path.join(T, 'data');
fs.mkdirSync(D, { recursive: true });
process.env.LUMI_DATA = D;
const AI = await import('../ai.mjs'),
  P = await import('../srv/persona.mjs');
let n = 0;
const ok = () => n++;

// ---- 1. chat(): persona fields, mood, hidden line
{
  let got = null;
  const run = async (m, input) => {
    got = input;
    return { response: '<feel>excited 2: 합격 소식</feel>\n[happy] 와, 축하해! 진짜 잘됐다.' };
  };
  const r = await AI.chat(run, [{ role: 'user', content: '나 합격했어!' }], '', {
    persona: 'Outwardly you are BLOCK',
    feel: 'You and them now: FEEL',
    speech: 'casual',
    lang: 'ko',
  });
  const sys = got.messages[0].content,
    last = got.messages.at(-1).content;
  (assert.match(sys, /반말로 말해/),
    assert.match(sys, /<너와 이 사용자[^>]*>\n[^\n]*close friend[\s\S]*Outwardly you are BLOCK\n<\/너와 이 사용자>/),
    assert.doesNotMatch(sys, /<feel>사용자 기분<\/feel>/),
    ok());
  (assert.ok(
    !sys.includes('FEEL') && last.includes('You and them now: FEEL'),
    '기분은 마지막 말의 <참고> 에(시스템 글은 하루 내내 같게)'
  ),
    ok());
  (assert.equal(r.emo, 'happy'),
    assert.equal(r.text, '와, 축하해! 진짜 잘됐다.'),
    assert.match(r.felt, /^<feel>excited 2/),
    assert.ok(!r.acts.some(a => a.type === 'feel')),
    ok());
  const old = await AI.chat(
    async (m, input) => ((got = input), { response: '[sad] 힘드셨겠어요. <feel>야근으로 피곤함</feel>' }),
    [{ role: 'user', content: '야근했어' }],
    '',
    { lang: 'ko' }
  ); // without persona (web Lumi screen): as before
  (assert.match(got.messages[0].content, /해요체로 말해/),
    assert.ok(old.acts.some(a => a.type === 'feel') && !old.felt),
    ok());
  const ms = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i }));
  await AI.chat(
    async (m, input) => ((got = input), { response: '[happy] 네' }),
    [...ms, { role: 'user', content: 'q' }],
    '',
    { lang: 'ko' }
  );
  (assert.equal(got.messages.length, 1 + 17, '대화는 18개까지(화면이 6개씩 덜어 낸다)'), ok());
}

// ---- 2. heart.mjs (fake clock: a Monday, 10:00 KST)
const KST = 9 * 36e5,
  at = s => Date.parse(s + '+09:00');
let NOW = at('2026-11-23T10:00:00');
const realNow = Date.now;
Date.now = () => NOW;
const H = await import('../srv/heart.mjs'),
  PF = path.join(D, '_persona.json'),
  LOG = path.join(D, 'chat.jsonl');
const log = l => fs.writeFileSync(LOG, l.map(m => JSON.stringify(m) + '\n').join(''));
const rec = () => JSON.parse(fs.readFileSync(PF, 'utf8'));
{
  log([{ at: NOW, role: 'user', content: '오늘 면접 붙었어!!' }]);
  const h = H.heartIn('오늘 면접 붙었어!!', '');
  const o = rec();
  (assert.equal(o.by, 'robot'),
    assert.match(o.uid, /^h:/),
    assert.equal(o.p.msgs, 1),
    assert.ok(o.p.first),
    assert.match(h.tid, /^r/),
    ok()); // before an account is linked: an id made from this device's name
  (assert.match(H.heartSys(), /^Outwardly you are/), ok());
  H.heartOut('<feel>excited 3: 면접 붙음</feel>', '오늘 면접 붙었어!!', h.tid);
  (assert.equal(rec().p.mood.k, 'excited'), assert.equal(H.heartFace(), P.MOODS.excited.face), ok());
  // when state written by the web arrives (account id): same temperament under that id
  const web = { by: 'web', at: NOW, uid: 'u-123', p: rec().p };
  fs.writeFileSync(PF, JSON.stringify(web));
  (assert.equal(
    H.heartSys().split('\n')[0],
    P.blockOf(web.p, 'u-123', { speech: 'polite', lang: 'ko' }).split('\n')[0]
  ),
    ok());
  NOW += 6e4;
  H.heartIn('고마워', '');
  (assert.equal(rec().uid, 'u-123'), assert.equal(rec().by, 'robot'), ok());
}
{
  // drop repeated sentences, repeats of growing phrases, and the 'on your side' phrase
  log([{ at: NOW - 6e4, role: 'assistant', content: '오늘은 푹 쉬어요. 내일 또 얘기해요.' }]);
  (assert.equal(H.heartTidy('그쪽은 뭐 하고 있었어요? 오늘은 푹 쉬어요.', '심심해'), '뭐 하고 있었어요?'), ok());
}
{
  // speaking first: only when due; after several quiet days says it missed the user; not while waiting for an answer
  const p = { ...rec().p, first: at('2026-11-01T10:00:00'), last: at('2026-11-18T20:00:00'), mood: null };
  fs.writeFileSync(PF, JSON.stringify({ by: 'web', at: NOW, uid: 'u-123', p }));
  log([{ at: at('2026-11-18T20:00:00'), role: 'user', content: '잘 자' }]);
  fs.rmSync(path.join(D, 'look.json'), { force: true });
  (assert.equal(H.heartFirst(), null, '처음엔 볼 때만 정한다'), ok());
  (assert.equal(H.heartFirst(), null, '볼 때(10:00 뒤 13:00) 전'), ok());
  NOW = at('2026-11-23T13:05:00');
  const f = H.heartFirst();
  (assert.equal(f?.k, 'miss', JSON.stringify(f)), assert.ok(f.text.length > 4), ok());
  (assert.equal(rec().p.nudged.n, 1), ok());
  fs.appendFileSync(LOG, JSON.stringify({ at: NOW, role: 'assistant', content: f.text, nudge: 1 }) + '\n');
  NOW = at('2026-11-23T19:35:00');
  (assert.equal(H.heartFirst(), null, '대답을 기다리는 동안엔 또 안 함'), ok());
}
{
  // night: if the web did not do it, rules only here (once); skipped if the web did
  NOW = at('2026-11-24T03:30:00');
  const p0 = rec().p;
  fs.writeFileSync(
    PF,
    JSON.stringify({ by: 'robot', at: NOW, uid: 'u-123', p: { ...p0, folded: 0, rfold: 0, drift: { len: 1.2 } } })
  );
  (assert.equal(H.webNight(), false),
    assert.equal(H.heartNight(), true),
    assert.equal(rec().p.rfold, NOW),
    assert.equal(rec().p.folded, NOW),
    ok());
  (assert.equal(H.heartNight(), false, '한 밤에 한 번'), ok());
  NOW += 864e5;
  fs.writeFileSync(PF, JSON.stringify({ by: 'web', at: NOW, uid: 'u-123', p: { ...rec().p, folded: NOW - 36e5 } }));
  (assert.equal(H.webNight(), true), assert.equal(H.heartNight(), false, '웹이 밤 정리를 했으면 건너뜀'), ok());
}
Date.now = realNow;

// ---- 3. device server (fake gateway)
fs.rmSync(D, { recursive: true, force: true });
fs.mkdirSync(D, { recursive: true });
fs.writeFileSync(path.join(D, 'setup.json'), JSON.stringify({ done: true, name: '지수', bot: '콩이' }));
const seen = [];
const fake = http
  .createServer((q, r) => {
    let b = '';
    q.on('data', d => (b += d));
    q.on('end', () => {
      const j = JSON.parse(b),
        m = j.input.messages;
      seen.push(m);
      const last = String(m.at(-1)?.content || ''),
        say = /반말해/.test(last)
          ? '<feel>glad 1: 편하게 말하자고 함</feel>\n[happy] 응, 이제 편하게 말할게!'
          : /면접/.test(last)
            ? '<feel>excited 2: 면접 붙음</feel>\n[excited] 와 축하해요! 진짜 잘됐어요.'
            : '[happy] 네, 좋아요.';
      r.setHeader('content-type', 'application/json');
      r.end(JSON.stringify({ result: { response: say } }));
    });
  })
  .listen(FAKE);
const srv = spawn('node', [path.join(here, '../server.mjs')], {
  env: {
    ...process.env,
    PORT: String(PORT),
    LUMI_DATA: D,
    LUMI_AI: `http://127.0.0.1:${FAKE}`,
    LUMI_HOME: '',
    LUMI_SYNC: '',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const api = (p, b) =>
  fetch(`http://127.0.0.1:${PORT}${p}`, {
    method: 'POST',
    headers: { 'x-lumi': '1', 'content-type': 'application/json' },
    body: JSON.stringify(b),
  }).then(r => r.json());
try {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/api/sys`);
      break;
    } catch {
      await sleep(100);
    }
  }
  const hist = [{ role: 'user', content: '안녕 콩이야' }];
  let r = await api('/api/chat', { messages: hist, ui: {} });
  hist.push({ role: 'assistant', content: r.text }, { role: 'user', content: '나 오늘 면접 붙었어!!' });
  r = await api('/api/chat', { messages: hist, ui: {} });
  (assert.equal(r.text, '와 축하해요! 진짜 잘됐어요.'),
    assert.ok(!/feel/.test(JSON.stringify(r))),
    assert.equal(r.mood, P.MOODS.excited.face),
    ok());
  (assert.equal(seen[0][0].content, seen[1][0].content, '두 말의 시스템 글이 같다(캐시)'),
    assert.match(seen[1][0].content, /Outwardly you are/),
    ok());
  (assert.match(seen[1].at(-1).content, /You and them now|<참고/), ok());
  hist.push({ role: 'assistant', content: r.text }, { role: 'user', content: '이제 반말해' });
  r = await api('/api/chat', { messages: hist, ui: {} });
  (assert.ok(
    r.acts.some(a => a.type === 'set' && a.arg === 'speech casual'),
    JSON.stringify(r.acts)
  ),
    assert.match(seen.at(-1)[0].content, /반말로 말해/),
    ok());
  const k = seen.length;
  r = await api('/api/think', { ui: {}, still: 30, why: '', talk: 'need' });
  (assert.equal(seen.length, k, '10분마다 생각하기는 AI 를 안 부른다'), assert.ok('mood' in r), ok());
  r = await api('/api/think', { ui: {}, still: 30, why: '대화가 끝남', talk: 'need' });
  (assert.equal(seen.length, k, '대화가 끝나도 AI 를 안 부른다'), ok());
  const per = JSON.parse(fs.readFileSync(path.join(D, '_persona.json'), 'utf8'));
  (assert.equal(per.p.msgs, 3), assert.equal(per.by, 'robot'), ok());
} finally {
  srv.kill();
  fake.close();
  fs.rmSync(T, { recursive: true, force: true });
}
console.log(`heart ok (${n})`);
