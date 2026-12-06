// Korean/English checks (server side): node test/i18n.test.mjs. No AI or network is called (fake run, fake fetch)
//  1) English-mode prompts and fixed text contain no Hangul (ai.mjs, srv/agent.mjs, web.mjs, and the L(<ko>, <en>) pairs in server.mjs and srv/*.mjs)
//  2) a few English rules (regexes) behave on the safe side (send mail, cancel, Drive delete)
//  3) English requests in web.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const HAN = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/;
// Places where Hangul is allowed in English mode (deliberately): none now. If one appears, add [file, reason] here
const EXCEPTIONS = [];
let n = 0;
const ok = name => {
  n++;
  if (process.env.V) console.log('ok', name);
};
const noHan = (name, text) => {
  assert.ok(
    !HAN.test(String(text)),
    `[${name}] 영어 글에 한글: ${String(text).match(new RegExp('.{0,30}' + HAN.source + '.{0,30}'))?.[0]}`
  );
  ok(name);
};

const imp = f => import(pathToFileURL(f).href);
const [A, AG, W] = await Promise.all([
  imp(path.join(ROOT, 'ai.mjs')),
  imp(path.join(ROOT, 'srv/agent.mjs')),
  imp(path.join(ROOT, 'web.mjs')),
]);

// ---------- 1. English: no Hangul ----------
for (const bot of ['', 'Lumi']) noHan('SYSTEM en ' + (bot || '(no name)'), A.SYSTEM(bot, 'en'));
A.DOCS_EN.forEach(([r, t], i) => {
  noHan('DOCS_EN[' + i + ']', t);
  assert.ok(r instanceof RegExp);
  assert.ok(!HAN.test(r.source), 'DOCS_EN 정규식에 한글 ' + i);
});
assert.equal(A.DOCS_EN.length, A.DOCS.length, 'DOCS 와 DOCS_EN 개수'); // the 14 tag description groups have the same count
for (const [k, v] of Object.entries({ ROBOT_DOC_EN: A.ROBOT_DOC_EN, CMD_EN: A.CMD_EN, MORE_EN: A.MORE_EN }))
  noHan(k, v);
for (const [k, v] of Object.entries(A.X('en')))
  if (v instanceof RegExp) noHan('X(en).' + k + ' source', v.source);
  else if (k === 'SAID')
    for (const [kk, rr] of Object.entries(v)) if (rr instanceof RegExp) noHan('SAID_EN.' + kk, rr.source);
assert.deepEqual(Object.keys(A.X('en')).sort(), Object.keys(A.X('ko')).sort(), 'X(ko) 와 X(en) 이름이 같아야');
assert.deepEqual(Object.keys(A.SAID_EN).sort(), Object.keys(A.SAID).sort(), 'SAID 와 SAID_EN 이름이 같아야');
noHan('SENT_EN', A.SENT_EN.map(([r]) => r.source).join(''));
assert.equal(A.SENT_EN.length, A.SENT.length);
assert.deepEqual(
  A.SENT_EN.map(x => x[1]),
  A.SENT.map(x => x[1]),
  'SENT_EN 이 같은 감정 순서'
);
// everything chat() builds: system, user, memory, <context>, tag descriptions, robot
const stub = () => {
  const calls = [];
  return {
    calls,
    run: async (model, input) => (
      calls.push({ model, input: JSON.parse(JSON.stringify(input)) }),
      { response: calls.length > 99 ? '' : '[happy] Okay! I set it. Sure, thanks.' }
    ),
  };
};
{
  const s = stub(),
    q =
      'remind me at 2:30 and set the volume, call me Sam, mail the quote from drive, open the weather, what can you do, forget it, move forward';
  await A.chat(s.run, [{ role: 'user', content: q }], 'Current state:\n- Open panel: todo', {
    mem: '- Hates cucumbers',
    bot: 'Lumi',
    lang: 'en',
    robot: true,
    docs: true,
  });
  const c = s.calls[0].input.messages;
  noHan('chat en system', c[0].content);
  noHan('chat en user', c.at(-1).content);
  assert.match(c.at(-1).content, /^<context — not something I said/);
  assert.match(c.at(-1).content, /Current time \(Seoul\): /);
  assert.match(c.at(-1).content, /<move>forward 2<\/move>/);
  assert.match(c[0].content, /<memory — /);
  const r = await A.chat(s.run, [{ role: 'user', content: 'hi' }], '', { lang: 'en' });
  assert.equal(r.text, 'Okay! I set it. Sure, thanks.');
  noHan('chat en reply passthrough', r.text);
  // English answers skip the polite-register fix (haeyo); per-sentence expressions use English words
  const s2 = {
    run: async () => ({
      response: '[neutral] Hello there. Congratulations, that is awesome. I am sorry about the rain.',
    }),
  };
  const r2 = await A.chat(s2.run, [{ role: 'user', content: 'hi' }], '', { lang: 'en' });
  assert.deepEqual(
    r2.emos?.map(x => x[1]),
    ['excited', 'sad']
  );
  await A.command(s.run, 'how much disk is left', 'earlier text', 'en');
  const cm = s.calls.at(-1).input.messages;
  noHan('command en', cm[0].content + cm[1].content);
  noHan('report en', JSON.stringify(A.report([], 'q', 'Let me check.', 'Answer from the result.', 'en')));
  const out = await A.tts(s.run, 'hi', 'en').catch(() => null);
  assert.equal(s.calls.at(-1).input.lang, 'en');
  await A.tts(s.run, 'hi').catch(() => 0);
  assert.equal(s.calls.at(-1).input.lang, 'ko');
  await A.tts(s.run, 'hi', 'ko').catch(() => 0);
  assert.equal(s.calls.at(-1).input.lang, 'ko');
  assert.equal(s.calls.at(-1).model, 'lumi/voice', '목소리는 게이트웨이가 고른다(lumi/voice)');
  await A.stt(s.run, new Uint8Array(4), 'en');
  assert.equal(s.calls.at(-1).input.language, 'en');
  await A.stt(s.run, new Uint8Array(4));
  assert.equal(s.calls.at(-1).input.language, 'ko');
  await A.stt(s.run, new Uint8Array(4), 'fr');
  assert.equal(s.calls.at(-1).input.language, 'ko');
  await A.api('/api/stt', new Uint8Array(4), s.run, { lang: 'en' });
  assert.equal(s.calls.at(-1).input.language, 'en');
  await A.api('/api/tts', new TextEncoder().encode(JSON.stringify({ text: 'x', lang: 'en' })), s.run).catch(() => 0);
  assert.equal(s.calls.at(-1).input.lang, 'en');
  await A.api(
    '/api/chat',
    new TextEncoder().encode(JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], lang: 'en' })),
    s.run
  );
  assert.match(s.calls.at(-1).input.messages[0].content, /Speak plain, warm, spoken English/);
  assert.equal(
    A.htmlText('<p>Skip to main content Hello there this is an English paragraph</p>', 200, 'en').includes('Skip to'),
    false
  );
  ok('htmlText en');
}

// agent.mjs prompts
for (const k of ['task', 'make', 'check']) noHan('agent PROMPTS.en.' + k, AG.PROMPTS.en[k]);
{
  const o = { goal: 'trip', ask: 'plan a trip', now: AG.kst('en'), mem: 'x', notes: ['a'], raw: 'r' };
  noHan('agent report en', AG.PROMPTS.en.report.sys + AG.PROMPTS.en.report.user(o));
}

// L(<ko>, <en>) pairs in server and web sources: the English side must have no Hangul (skipped if the name is in EXCEPTIONS)
function args(s, i) {
  // arguments of the call whose s[i] is '(' (split on top-level commas, skipping quotes, templates and parentheses)
  const out = [];
  let d = 0,
    st = [],
    cur = i + 1;
  for (let j = i + 1; j < s.length; j++) {
    const ch = s[j],
      top = st.at(-1);
    if (top === "'" || top === '"') {
      if (ch === '\\') j++;
      else if (ch === top) st.pop();
      continue;
    }
    if (top === '`') {
      if (ch === '\\') j++;
      else if (ch === '`') st.pop();
      else if (ch === '$' && s[j + 1] === '{') {
        st.push('{');
        j++;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      st.push(ch);
      continue;
    }
    if ('([{'.includes(ch)) {
      st.push(ch);
      continue;
    }
    if (')]}'.includes(ch)) {
      if (!st.length) {
        out.push(s.slice(cur, j));
        return out;
      }
      st.pop();
      continue;
    }
    if (ch === ',' && !st.length) {
      out.push(s.slice(cur, j));
      cur = j + 1;
    }
  }
  return out;
}
{
  const code = [
    'server.mjs',
    ...fs
      .readdirSync(path.join(ROOT, 'srv'))
      .filter(f => f.endsWith('.mjs'))
      .map(f => 'srv/' + f),
  ]
    .map(f => fs.readFileSync(path.join(ROOT, f), 'utf8'))
    .join('\n');
  let pairs = 0,
    bad = [];
  for (const m of code.matchAll(/(?<![\w$.])L\(/g)) {
    const a = args(code, m.index + 1);
    if (a.length !== 2) {
      bad.push('L( 인자 ' + a.length + ': ' + code.slice(m.index, m.index + 60));
      continue;
    }
    pairs++;
    if (HAN.test(a[1])) bad.push(a[1].trim().slice(0, 80));
  }
  assert.deepEqual(
    bad.filter(b => !EXCEPTIONS.some(e => b.includes(e[0]))),
    [],
    'server L() 영어 쪽에 한글/인자 오류'
  );
  assert.ok(pairs > 100, 'L() 쌍 ' + pairs);
  ok('server L() ' + pairs + ' 쌍');
  for (const name of ['THINK_EN', 'LEARN_EN', 'SHARE_PAGE_EN']) {
    const m = new RegExp('const ' + name + ' = `([\\s\\S]*?)`;').exec(code);
    assert.ok(m, name);
    noHan('server ' + name, m[1]);
  }
  const w = fs.readFileSync(path.join(ROOT, 'web.mjs'), 'utf8');
  noHan('web.mjs PCERR_EN', /const PCERR_EN = \{[\s\S]*?\};/.exec(w)[0]);
  for (const f of ['srv/agent.mjs', 'robot.mjs']) {
    const t = fs.readFileSync(path.join(ROOT, f), 'utf8');
    let bad2 = [];
    for (const m of t.matchAll(/(?<![\w$.])T\((?:l|lang|t\.lang|[a-z]+),/g)) {
      const a = args(t, m.index + 1);
      if (a.length === 3 && HAN.test(a[2])) bad2.push(a[2].trim().slice(0, 60));
    }
    assert.deepEqual(bad2, [], f + ' T() 영어 쪽에 한글');
    ok(f + ' T() 영어 쪽');
  }
}

// ---------- 2. English safety rules ----------
{
  const x = A.X('en'),
    k = A.X('ko'),
    yes = x.sendYes(''),
    kyes = k.sendYes('');
  for (const t of [
    'yes send it',
    'Yes.',
    'send it',
    'yeah',
    'ok send it now please',
    'go ahead',
    'Go ahead and send it',
    'yes, send the mail',
    'sure',
    'okay',
  ])
    assert.ok(yes.test(t), '보내야: ' + t);
  for (const t of [
    "don't send it",
    'no',
    'yes but wait',
    'send it to Bob instead',
    'yes and also remind me',
    'will you send it?',
    'do not send',
    'please',
    'sure what time is it',
    'ok but change the subject',
    'cancel',
    'send the other mail first',
    'yes send it tomorrow',
  ])
    assert.ok(!yes.test(t), '보내면 안 됨: ' + t);
  for (const t of ['응', '보내', '응 보내', '그렇게 보내 줘']) assert.ok(kyes.test(t));
  for (const t of ['응 근데 잠깐만 다른 메일부터 보내 줘', '네이버 검색해 줘']) assert.ok(!kyes.test(t));
  const named = x.sendYes(x.wake('Lumi'));
  assert.ok(named.test('hey Lumi, yes send it'));
  assert.ok(named.test('Lumi send it'));
  assert.ok(!named.test('hey Lumi, send it to Bob instead'));
  for (const t of ['cancel', 'never mind', "don't send it", 'do not send it', 'no', 'stop', 'forget it'])
    assert.ok(x.cancel.test(t) && t.length < 25, '취소해야: ' + t);
  for (const t of ['no problem, send it', 'yes', 'send it', 'what is the weather'])
    assert.ok(!x.cancel.test(t), '취소하면 안 됨: ' + t);
  assert.ok(
    x.erase.test('Delete the quote from Drive') &&
      x.erase.test('please trash that file') &&
      x.erase.test('remove it from my drive')
  );
  for (const t of ['find the quote in Drive', 'open the minutes', 'read me the quote', 'save that'])
    assert.ok(!x.erase.test(t), '지우기 아님: ' + t);
  assert.equal(x.SAID.drive('find the quote', '-quote'), false);
  assert.equal(x.SAID.drive('delete the quote', '-quote'), true);
  assert.equal(x.SAID.drive('find the quote', 'quote'), true);
  assert.equal(k.SAID.drive('견적 찾아 줘', '-견적'), false);
  assert.equal(k.SAID.drive('견적 지워 줘', '-견적'), true);
  assert.equal(x.callMe('Call me Sam.'), 'Sam');
  assert.equal(x.callMe('please call me Sam'), 'Sam');
  assert.equal(x.callMe('Call me later'), null);
  assert.equal(x.callMe('call me when it is done'), null);
  assert.equal(x.callMe('call me a taxi'), null);
  assert.equal(k.callMe('나를 인재라고 불러 줘'), '인재');
  assert.equal(k.callMe('안녕'), null);
  assert.ok(
    x.forget.test('forget that I hate cucumbers') &&
      x.closeScreen.test('close the screen') &&
      x.closeScreen.test('please close this') &&
      !x.closeScreen.test('close the door') &&
      x.whatCan.test('What can you do?')
  );
  assert.ok(
    x.term('').exec('In the terminal, show me the files')?.[1] === 'show me the files' &&
      !x.term('').test('what is a terminal')
  );
  assert.ok(
    x.longTask.test('Make me a plan for a Jeju trip') &&
      x.longTask.test('compare three vacuums and sort it out') &&
      !x.longTask.test('what time is it') &&
      !x.longTask.test('plan to go to bed early')
  );
  assert.ok(x.PROMISE.test("I'll look that up.") && x.PROMISE.test('Let me check.') && !x.PROMISE.test('It is sunny.'));
  assert.ok(x.DOSAY.test("I've set a timer for you.") && !x.DOSAY.test('It is sunny today.'));
  assert.ok(
    x.routineMark.test('(task set for Every day at 8:00) tell me the weather') &&
      x.routineMark.test('(Weekday 07:30 routine) news') &&
      !x.routineMark.test('set a routine for me')
  );
  assert.ok(
    x.prep.test('Prep for tomorrow: check weather') &&
      x.prep.test('New mail already announced: Sam') &&
      x.newMail.test('New mail arrived') &&
      !x.prep.test('Conversation ended')
  );
  assert.ok(
    x.up.test('turn it up') && x.down.test('turn it down') && x.down.test('make it darker') && x.up.test('brighter')
  );
  assert.ok(x.daily.test('every day at 7') && !x.daily.test('tomorrow at 7'));
  assert.ok(
    x.offer.test('Shall I remind you at 8?') &&
      x.agree.test('yes please') &&
      !x.agree.test('no thanks') &&
      !x.offer.test('It is raining.')
  );
  assert.ok(
    x.SENT &&
      A.SENT_EN.some(([r, e]) => e === 'excited' && r.test('That is awesome')) &&
      A.SENT_EN.some(([r, e]) => e === 'sad' && r.test('I am sorry'))
  );
  ok('english rules');
}

// ---------- 3. web.mjs: English requests ----------
{
  const mkdb = () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec(W.SCHEMA);
    const stmt = (sql, a = []) => ({
      bind: (...b) => stmt(sql, b),
      first: async () => raw.prepare(sql).get(...a) ?? null,
      run: async () => raw.prepare(sql).run(...a),
      all: async () => ({ results: raw.prepare(sql).all(...a) }),
    });
    return { db: { prepare: sql => stmt(sql) }, raw };
  };
  const calls = [],
    reply = r => async (model, input) => (calls.push(input), { response: typeof r === 'function' ? r(input) : r });
  const call = async (mod, env, run, p, o = {}, method = 'POST') => {
    const r = await mod.webApi(
      new Request('https://x.test' + p, {
        method,
        headers: { 'content-type': 'application/json', ...(o.headers || {}) },
        body: method === 'POST' ? (o.raw ?? JSON.stringify(o.body ?? {})) : undefined,
      }),
      env,
      'me@x.com',
      run
    );
    return r && { status: r.status, j: await r.json().catch(() => null) };
  };
  // English
  const { db, raw } = mkdb(),
    env = { DB: db };
  calls.length = 0;
  let r = await call(W, env, reply('[happy] Sure! <timer>14:30 Time to go!</timer>'), '/api/chat', {
    body: { messages: [{ role: 'user', content: 'remind me at 2:30' }], ui: { lang: 'en', weather: 'now 8° clear' } },
  });
  assert.equal(r.status, 200);
  assert.equal(r.j.act.type, 'timer');
  noHan('web en reply', r.j.text);
  noHan('web en prompt', calls[0].messages[0].content + calls[0].messages.at(-1).content);
  assert.match(calls[0].messages.at(-1).content, /This is the web screen/);
  assert.match(calls[0].messages.at(-1).content, /Current state:/);
  r = await call(W, env, reply('[sad] Let me do that. <run>df -h</run>'), '/api/chat', {
    body: { messages: [{ role: 'user', content: 'check the disk space' }], lang: 'en' },
  });
  assert.equal(
    r.j.text,
    'That only works on the robot device. Here I can help with chat, to-dos, events, reminders and search.'
  );
  r = await call(W, env, reply('x'), '/api/chat', { body: { messages: [], lang: 'en' } });
  assert.equal(r.status, 400);
  assert.equal(r.j.error, 'No question');
  r = await call(W, env, reply('x'), '/api/chat', { body: { messages: [] } });
  assert.equal(r.j.error, '질문이 없어요');
  await call(W, env, reply(''), '/api/data/setup', { body: { lang: 'en' } });
  calls.length = 0;
  r = await call(W, env, reply('[neutral] Okay.'), '/api/chat', {
    body: { messages: [{ role: 'user', content: 'hi' }], ui: {} },
  });
  assert.match(calls[0].messages[0].content, /Speak plain, warm, spoken English/, 'setup.lang=en 이 기본');
  calls.length = 0;
  await call(W, env, reply('[neutral] 네.'), '/api/chat', {
    body: { messages: [{ role: 'user', content: '안녕' }], lang: 'ko' },
  });
  assert.match(calls[0].messages[0].content, /해요체로 말해/, '요청 lang=ko 가 설정을 이김');
  // yes to a suggestion made by the robot
  await call(W, env, reply(''), '/api/data/setup', { body: {} });
  raw
    .prepare(
      "INSERT INTO msgs (email, at, role, content) VALUES ('me@x.com', ?, 'assistant', 'Shall I remind you at 8 to bring an umbrella?')"
    )
    .run(Date.now() + 1);
  r = await call(
    W,
    env,
    reply(input =>
      /said yes to your suggestion/.test(input.messages.at(-1).content)
        ? '[happy] Done. <timer>08:00 Umbrella time!</timer>'
        : '[neutral] Okay.'
    ),
    '/api/chat',
    { body: { messages: [{ role: 'user', content: 'yes' }], lang: 'en' } }
  );
  assert.equal(r.j.act?.type, 'timer', JSON.stringify(r.j));
  // stt/tts language
  const sttIn = [];
  const runA = async (model, input) => (
    sttIn.push(model === 'lumi/voice' ? { lang: 'voice-' + input.lang } : input),
    input.audio ? { text: 'hi' } : { audio: 'AAAA' }
  );
  await call(W, env, runA, '/api/stt', { raw: new Uint8Array(8), headers: { 'x-lang': 'en' } });
  await call(W, env, runA, '/api/stt?lang=en', { raw: new Uint8Array(8) });
  await call(W, env, runA, '/api/stt', { raw: new Uint8Array(8) });
  await call(W, env, runA, '/api/tts', { body: { text: 'hi', lang: 'en' } });
  await call(W, env, runA, '/api/tts', { body: { text: 'hi' } });
  assert.deepEqual(
    sttIn.map(i => i.language ?? i.lang),
    ['en', 'en', 'ko', 'voice-en', 'voice-ko'],
    '목소리는 게이트웨이 lumi/voice(언어만 보낸다)'
  );
  // search (English uses the DuckDuckGo text version): fake fetch
  const realFetch = globalThis.fetch,
    urls = [];
  globalThis.fetch = async (u, o) => (
    urls.push([String(u), o?.headers?.['accept-language']]),
    new Response(
      '<html><body><p>Raspberry Pi 5 costs about $60 for the 4GB model according to the official site.</p></body></html>'
    )
  );
  try {
    calls.length = 0;
    r = await call(W, env, reply('[happy] It costs about 60 dollars.'), '/api/search', {
      body: { q: 'raspberry pi 5 price', lang: 'en' },
    });
    assert.match(urls[0][0], /^https:\/\/html\.duckduckgo\.com\/html\/\?q=raspberry/);
    assert.equal(urls[0][1], 'en-US,en;q=0.9');
    noHan('web search en prompt', calls[0].messages.at(-1).content);
    assert.match(calls[0].messages.at(-1).content, /on DuckDuckGo/);
    r = await call(W, env, reply('[happy] 60달러쯤이에요.'), '/api/search', { body: { q: '라즈베리 파이 가격' } });
    assert.match(urls[1][0], /^https:\/\/m\.search\.naver\.com\//);
    assert.equal(urls[1][1], 'ko');
  } finally {
    globalThis.fetch = realFetch;
  }
  // computer task (<pc>) errors are in English too
  r = await call(W, { DB: db, PC: { task: async () => ({ error: 'no computer' }) } }, reply(''), '/api/pc', {
    body: { q: 'open notepad', lang: 'en' },
  });
  assert.equal(r.j.text, 'No computer is connected right now. Please turn on Bot Link on your computer.');
  ok('web.mjs en');
}

console.log(`i18n.test: ${n} checks ok (영어 한글 예외 ${EXCEPTIONS.length}개)`);
