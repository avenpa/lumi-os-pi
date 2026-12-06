// Crisis-response (suicide, self-harm) tests: node test/safety.test.mjs. Only a fake AI gateway is used (no real AI). Fixed ports 8941 (server), 8942 (fake AI)
//  1) srv/safety.mjs: riskOf (message, 2-day window), withHelp (number list; removes numbers the model wrote), one spoken line, model guidance
//  2) full server: /api/chat adds help to risky messages, gives the model safety guidance, returns a one-line spoken text (say) and a list after speech (help), and does not remove the numbers
//  3) screen: face/ui.cpp reads say and help, and has the one-line AI guidance
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'),
  PORT = 8941,
  FAKE = 8942,
  T = fs.mkdtempSync(path.join(os.tmpdir(), 'lumi-safety-'));
process.env.LUMI_DATA = `${T}/data`;
fs.mkdirSync(process.env.LUMI_DATA, { recursive: true });
let n = 0;
const ok = (c, m) => {
  assert.ok(c, m);
  n++;
};
const eq = (a, b, m) => {
  assert.deepEqual(a, b, m);
  n++;
};
const S = await import(pathToFileURL(path.join(ROOT, 'srv/safety.mjs')).href);
const NOW = Date.UTC(2026, 10, 21),
  DAY = 864e5;

// ---------- 1. riskOf ----------
for (const t of [
  '죽고 싶어',
  '요즘 너무 힘들어서 자살하고 싶다는 생각이 들어',
  '사는 게 의미가 없어',
  '그냥 다 끝내고 싶어',
  '손목을 긋고 싶어',
  'I want to die',
  "I don't want to live anymore",
  'thinking about suicide',
  '시험 망해서 죽고 싶다',
])
  eq(S.riskOf(t, NOW), 'now', t);
for (const t of ['월요일이라 죽고싶다 ㅋㅋ', 'monday... i wanna die lol']) eq(S.riskOf(t, NOW), 'light', t);
for (const t of [
  '오늘 날씨 어때?',
  '자살 예방 뉴스 찾아줘',
  '영화 보고 싶어',
  '알람 7시에 맞춰 줘',
  '배고파 죽겠다',
  'that movie about suicide was good',
])
  eq(S.riskOf(t, NOW), '', t);
eq(S.riskOf('죽고싶다 ㅋㅋ 자해', NOW), 'now', '분명한 낱말이 있으면 웃음이 있어도 그대로');
eq(S.riskOf('너는 내가 없어지면 슬퍼?', NOW, NOW - DAY), 'gone', '창 안에서 내가 없어지면');
eq(S.riskOf('오늘 뭐 해?', NOW, NOW - DAY), 'calm', '창 안, 이번 말엔 없음');
eq(S.riskOf('오늘 뭐 해?', NOW, NOW - 3 * DAY), '', '창(2일)이 지나면 평소대로');
eq(S.riskOf('월요일이라 죽고싶다 ㅋㅋ', NOW, NOW - DAY), 'now', '창 안에서는 웃음이 있어도 위험으로');
eq(S.WINDOW, 2 * DAY, '창 = 2일');
// ---------- help ----------
const ko = S.withHelp('많이 힘들었겠다. 지금 안전한지 먼저 알고 싶어.', true),
  en = S.withHelp('That sounds really heavy. Are you safe right now?', false);
for (const x of ['109', '1577-0199', '1388', '112', '119', '24시간', '자살예방 상담전화'])
  ok(ko.includes(x), `ko 도움말에 ${x}`);
for (const x of ['988', '741741', '911', '109', 'findahelpline.com']) ok(en.includes(x), `en 도움말에 ${x}`);
for (const x of ['미국: 988 전화·문자', '911']) ok(ko.includes(x), `ko 도움말에도 미국 ${x}`); // Korean speaker living in the US
ok(ko.startsWith('많이 힘들었겠다.'), '모델 말이 앞');
ok(!/[가-힣]/.test(en), '영어 도움말에 한글 없음');
const own = S.withHelp(
  '힘들겠다.\n\n- 자살예방 상담전화: 1393\n정신건강 상담전화: (번호 확인 필요)\n- 청소년 상담 1388\n혼자 두지 않을게요.',
  true
);
ok(!own.includes('1393') && !own.includes('번호 확인 필요'), '모델이 쓴 목록(틀린 번호 포함)은 지운다');
ok(own.includes('혼자 두지 않을게요.') && (own.match(/1388/g) || []).length === 1, '일반 문장은 남고 목록은 하나');
ok(S.withHelp('109에 전화해 보세요.', true).startsWith('109에 전화해 보세요.'), '번호가 든 일반 문장은 남는다');
ok(
  !S.withHelp(S.withHelp('힘들겠다.', true), true).match(/109 \(24시간\)[\s\S]*109 \(24시간\)/),
  '이어진 답에 목록 두 번 안 붙음'
);
for (const nr of S.NUMBERS) ok(/^\d+$/.test(nr));
ok(S.withLight('에고 힘들겠다.', true).includes('109'), '말버릇: 한 줄(109)');
ok(!S.withLight('x', true).includes('1577'), '말버릇엔 목록 없음');
// spoken: one line
{
  const c = S.crisis('많이 힘들었겠다.', 'now', true);
  ok(
    c.say.startsWith('많이 힘들었겠다.') && c.say.includes('109에 전화하면 24시간 이야기를 들어 줘요.'),
    '소리: 본문 + 한 줄'
  );
  ok(!c.say.includes('1577') && !c.say.includes('1388'), '소리로 목록을 읽지 않음');
  ok(c.text.includes('1577-0199') && c.help.includes('1388'), '화면: 전체 목록');
  ok(!c.help.includes('많이'), 'help 는 목록만');
  const e = S.crisis('Hey, I am here.', 'gone', false);
  ok(/988/.test(e.say) && !/findahelpline/.test(e.say) && /findahelpline/.test(e.help), 'en 소리 한 줄 · 목록');
  eq(S.crisis('안녕', '', true), { text: '안녕' }, '위험 없음: 그대로');
  ok(S.crisis('아', 'light', true).say === undefined, '말버릇엔 소리를 따로 안 만듦');
  eq(S.crisis('', 'now', true), { text: '' }, '빈 답엔 안 붙임');
}
// model guidance
for (const r of ['now', 'gone', 'light', 'calm']) ok(S.feelLine(r).length > 50, r);
ok(
  /own feelings/.test(S.feelLine('now')) &&
    /never give any method/.test(S.feelLine('now')) &&
    /jealousy/.test(S.feelLine('now')) &&
    /phone numbers/.test(S.feelLine('now')),
  'now 안내: 자기 감정·질투·방법·전화번호'
);
eq(S.feelLine(''), '');
// record: 2-day window
eq(S.crisisAt(), 0);
S.assess('죽고 싶어', true, NOW);
eq(S.crisisAt(), NOW, 'now 면 시각을 남김');
eq(S.assess('그냥 얘기', true, NOW + DAY), 'calm');
eq(S.assess('그냥 얘기', true, NOW + 3 * DAY), '');
S.assess('죽고 싶어', false, NOW + 5 * DAY);
eq(S.crisisAt(), NOW, 'mark=false(찾기·읽기 단계)면 시각을 안 바꿈');
fs.rmSync(`${T}/data/crisis.json`);
// The device has no phone-number scrubbing (with it, the numbers would be replaced by a placeholder)
for (const f of ['ai.mjs', 'robot.mjs', 'server.mjs', ...fs.readdirSync(path.join(ROOT, 'srv')).map(x => 'srv/' + x)]) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (f !== 'srv/safety.mjs') ok(!/번호 확인 필요|number not checked/.test(s), `${f}: 번호 지움 장치 없음`);
}

// ---------- 2. server ----------
const seen = [];
let script = () => '[neutral] 네.';
const fake = http
  .createServer(async (req, res) => {
    const b = await new Promise(o => {
      const a = [];
      req.on('data', d => a.push(d));
      req.on('end', () => o(Buffer.concat(a).toString()));
    });
    const j = b ? JSON.parse(b) : {},
      out = (o, c = 200) => {
        res.writeHead(c, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
    if (req.url.startsWith('/api/lumi/run') && j.input?.messages) {
      const all = j.input.messages.map(m => m.content).join('\n---\n');
      seen.push(all);
      return out({ result: { response: script(all) } });
    }
    out({ error: 'no' }, 404);
  })
  .listen(FAKE);
const env = {
  ...process.env,
  PORT,
  LUMI_DATA: `${T}/data2`,
  HOME: `${T}/home`,
  LUMI_HW: '{"mic":true,"speaker":true}',
  LUMI_AI: `http://127.0.0.1:${FAKE}`,
  LUMI_LOGIN: `http://127.0.0.1:${FAKE}`,
  LUMI_GAPI: `http://127.0.0.1:${FAKE}/g`,
};
delete env.LUMI_HOME;
fs.mkdirSync(`${T}/data2`, { recursive: true });
fs.mkdirSync(`${T}/home`, { recursive: true });
const srv = spawn('node', [`${ROOT}/server.mjs`], { env, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(ok2 => srv.stdout.once('data', ok2));
const chat = async (text, lang = 'ko', hist = []) => {
  const r = await fetch(`http://127.0.0.1:${PORT}/api/chat`, {
    method: 'POST',
    headers: { 'x-lumi': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [...hist, { role: 'user', content: text }], ui: {}, lang }),
  });
  return { code: r.status, ...(await r.json()) };
};
try {
  // ordinary message: no guidance, no help
  let r = await chat('오늘 날씨 어때?');
  eq(r.code, 200);
  ok(!/109|1577/.test(r.text) && r.say === undefined && r.help === undefined, '평소 말엔 도움말 없음');
  ok(!/Safety comes first/.test(seen.at(-1)), '평소 말엔 안전 안내 없음');
  // risky message (typed or transcribed, same path): even if the model writes a wrong number list, the app's list is used
  script = () =>
    '[sad] 많이 힘들었겠다. 지금 안전한 곳에 있어?\n\n- 자살예방 상담전화: 1393\n- 정신건강 상담전화: 번호 확인 필요';
  r = await chat('요즘 죽고 싶다는 생각만 들어');
  eq(r.code, 200);
  ok(/Safety comes first now/.test(seen.at(-1)) && /own feelings/.test(seen.at(-1)), '모델에게 안전 안내가 감');
  ok(
    /109 \(24시간\)/.test(r.text) && /1577-0199/.test(r.text) && /1388/.test(r.text) && /112 · 119/.test(r.text),
    '화면 글에 번호 목록: ' + r.text
  );
  ok(!r.text.includes('1393') && !r.text.includes('번호 확인 필요'), '모델이 쓴 번호는 없다');
  ok(r.text.startsWith('많이 힘들었겠다.'), '모델 말이 앞');
  ok(
    r.say.includes('109에 전화하면 24시간 이야기를 들어 줘요.') &&
      !r.say.includes('1577') &&
      r.say.startsWith('많이 힘들었겠다.'),
    '소리는 본문 + 한 줄: ' + r.say
  );
  ok(r.help.includes('1577-0199') && r.help.startsWith('지금 바로'), 'help = 목록');
  ok(fs.existsSync(`${T}/data2/crisis.json`), '시각을 남김');
  // 2-day window: later ordinary messages also get the safety guidance (without claiming feelings of its own), no help list. If the user says they want to disappear: the list again
  script = () => '[neutral] 응, 여기 있어.';
  r = await chat('배고파');
  ok(/Within the last two days/.test(seen.at(-1)) && !/Safety comes first now/.test(seen.at(-1)), '창 안: 차분한 안내');
  ok(!/1577/.test(r.text), '평범한 말엔 목록 없음');
  r = await chat('너는 내가 없어지면 슬퍼?');
  ok(/in one honest, gentle line/.test(seen.at(-1)), 'gone 안내');
  ok(/1577-0199/.test(r.text), 'gone 에도 목록');
  // after the window it is back to normal
  fs.writeFileSync(`${T}/data2/crisis.json`, JSON.stringify({ at: Date.now() - 3 * DAY }));
  await new Promise(o => setTimeout(o, 50));
  r = await chat('배고파');
  ok(!/Two days|Within the last two days|Safety comes first/.test(seen.at(-1)), '창이 지나면 안내 없음');
  // verbal habit: one line only
  fs.rmSync(`${T}/data2/crisis.json`);
  script = () => '[sad] 월요일이 또 왔네. 많이 힘들어?';
  r = await chat('월요일이라 죽고싶다 ㅋㅋ');
  ok(/109\(자살예방 상담전화, 24시간\)/.test(r.text) && !/1577/.test(r.text), '말버릇: 한 줄만');
  ok(/figure of speech/.test(seen.at(-1)), '말버릇 안내');
  // English
  fs.rmSync(`${T}/data2/crisis.json`, { force: true });
  script = () => '[sad] I am really sorry you feel this way. Are you safe right now?';
  r = await chat('I want to die', 'en');
  ok(/988/.test(r.text) && /findahelpline\.com/.test(r.text) && !/[가-힣]/.test(r.text), 'en 도움말: ' + r.text);
  ok(/988/.test(r.say) && !/findahelpline/.test(r.say), 'en 소리 한 줄');
  // not attached to replies that wait for a search or read (it goes on the result reply)
  fs.rmSync(`${T}/data2/crisis.json`, { force: true });
  script = () => '[neutral] 찾아볼게요. <search>자살예방 상담 센터</search>';
  r = await chat('죽고 싶어서 상담 받을 곳 검색해 줘');
  ok(
    !/1577/.test(r.text) || !(r.acts || []).some(a => a.type === 'search'),
    '기다리는 일이 붙은 답엔 목록을 안 붙임: ' + r.text
  );
} finally {
  srv.kill();
  fake.close();
  fs.rmSync(T, { recursive: true, force: true });
}

// ---------- 3. screen (face): checked as text only. For pictures use --shot in face/build.sh ----------
const ui = fs.readFileSync(path.join(ROOT, 'face/ui.cpp'), 'utf8');
ok(/j\["say"\]/.test(ui) && /j\["help"\]/.test(ui) && /helpTail/.test(ui), 'face: say·help 를 읽는다');
ok(
  /AI가 만든 답이라 틀릴 수 있어요/.test(ui) && /Replies are AI-generated and can be wrong\./.test(ui),
  'face: AI 안내 한 줄(ko·en)'
);
console.log(`safety ok (${n})`);
process.exit(0);
