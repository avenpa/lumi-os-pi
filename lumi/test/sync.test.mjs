// Single-Lumi tests: the device server (server.mjs) <-> the real site Worker code (the lumi-site repo; D1 via node:sqlite) syncing, and computer tasks (<pc>).
// Only the login server (sealed token -> email) and the web Lumi's PC binding are fake. node sync.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
const SITE = new URL(`file://${process.env.LUMI_SITE}/`), // lumi-site repo (set LUMI_SITE if it is in another folder)
  { default: worker } = await import(new URL('worker/index.js', SITE));
const PERSONA = fs.readFileSync(new URL('worker/lumi/web.mjs', SITE), 'utf8').includes('_persona'); // run only if the site syncs _persona
const SITE_RING = fs.readFileSync(new URL('worker/index.js', SITE), 'utf8').includes('PC?.ring'); // run only if the site passes the robot's ring reply along
const PORT = 8873,
  FAKE = 8874,
  DATA = '/dev/shm/lumi-sync-test/data',
  TOKEN = 'sealed-ok-0123456789abcdef',
  EMAIL = 'me@x.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const raw = new DatabaseSync(':memory:');
for (const f of fs.readdirSync(new URL('migrations/', SITE)).sort())
  raw.exec(fs.readFileSync(new URL('migrations/' + f, SITE), 'utf8'));
const stmt = (sql, a = []) => ({
  bind: (...b) => stmt(sql, b),
  first: async () => raw.prepare(sql).get(...a) ?? null,
  run: async () => raw.prepare(sql).run(...a),
  all: async () => ({ results: raw.prepare(sql).all(...a) }),
});
const kv = new Map(),
  pcCalls = [],
  ringCalls = [];
const env = {
  DB: { prepare: sql => stmt(sql) },
  LINKS: { get: async k => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v) },
  APP_ALLOW: EMAIL,
  LOGIN_URL: `http://127.0.0.1:${FAKE}`,
  PC: {
    task: async (...a) => (pcCalls.push(a), { ok: true, id: 't1' }),
    ring: async (...a) => (ringCalls.push(a), { ok: true, n: a[1].length }),
    wait: async () => {
      raw
        .prepare(
          "INSERT INTO msgs (email, at, role, content, src) VALUES (?, ?, 'assistant', '메모장을 열었어요. <note>메모장 씀</note>', 'pc')"
        )
        .run(EMAIL, Date.now());
      return { status: 'done', text: '메모장을 열었어요.' };
    },
  },
};
const site = http
  .createServer(async (req, res) => {
    const b = await new Promise(ok => {
      const a = [];
      req.on('data', d => a.push(d));
      req.on('end', () => ok(Buffer.concat(a)));
    });
    if (req.url === '/api/google/token') {
      const ok = JSON.parse(b).token === TOKEN;
      res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(ok ? { access_token: 'x', email: EMAIL } : { error: 'revoked' }));
    }
    const r = await worker.fetch(
      new Request(`https://lumi.avenpa.com${req.url}`, {
        method: req.method,
        headers: req.headers,
        body: req.method === 'POST' ? b : undefined,
      }),
      env
    );
    if (process.env.DEBUG) console.error('site', req.url, r.status);
    res.writeHead(r.status, { 'content-type': 'application/json' });
    res.end(Buffer.from(await r.arrayBuffer()));
  })
  .listen(FAKE);

fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(DATA + '/google.json', JSON.stringify({ token: TOKEN, email: EMAIL }));
fs.writeFileSync(
  DATA + '/chat.jsonl',
  JSON.stringify({ at: Date.now() - 5000, role: 'user', content: '로봇에게 한 말' }) +
    '\n' +
    JSON.stringify({ at: Date.now() - 4000, role: 'assistant', content: '네, 들었어요.' }) +
    '\n'
);
fs.writeFileSync(DATA + '/todo.json', JSON.stringify([{ t: '로봇 할 일' }]));
fs.writeFileSync(DATA + '/memory.json', JSON.stringify([{ id: 'a1', t: '오이를 싫어함', at: 1 }]));
fs.writeFileSync(
  DATA + '/_persona.json',
  JSON.stringify({ by: 'robot', at: Date.now() - 3000, uid: 'e:x', p: { msgs: 5, first: 1 } })
); // this user's Lumi (srv/heart.mjs)
const srv = spawn('node', [new URL('../server.mjs', import.meta.url).pathname], {
  env: {
    ...process.env,
    PORT,
    LUMI_DATA: DATA,
    LUMI_URL: `http://127.0.0.1:${FAKE}`,
    LUMI_LOGIN: `http://127.0.0.1:${FAKE}`,
    LUMI_SYNC: '1',
  },
  stdio: ['ignore', 'ignore', 'inherit'],
});
const done = code => {
  srv.kill();
  site.close();
  process.exit(code);
};
const api = (p, body) =>
  fetch(
    `http://127.0.0.1:${PORT}${p}`,
    body
      ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-lumi': '1' }, body: JSON.stringify(body) }
      : {}
  ).then(r => r.json());

try {
  await sleep(6500); // first sync 5 s after startup
  const rows = () =>
    raw
      .prepare('SELECT role, content, src FROM msgs WHERE email = ? ORDER BY id')
      .all(EMAIL)
      .map(r => [r.role, r.content, r.src]);
  assert.deepEqual(
    rows(),
    [
      ['user', '로봇에게 한 말', 'dev'],
      ['assistant', '네, 들었어요.', 'dev'],
    ],
    '로봇 대화가 계정으로'
  );
  const data = n => raw.prepare('SELECT json, at FROM data WHERE email = ? AND name = ?').get(EMAIL, n);
  assert.deepEqual(JSON.parse(data('todo').json), [{ t: '로봇 할 일' }]);
  assert.deepEqual(
    JSON.parse(data('_mem').json),
    [{ t: '오이를 싫어함', at: 1, k: 'l' }],
    '기억도(아이디 없이, 로봇이 적은 건 장기)'
  );
  assert.deepEqual(
    JSON.parse(fs.readFileSync(DATA + '/memory.json', 'utf8')),
    [{ id: 'a1', t: '오이를 싫어함', at: 1, k: 'l' }],
    '합친 목록이 로봇에도(아이디는 그대로)'
  );
  if (PERSONA)
    assert.equal(
      JSON.parse(data('_persona').json).p.msgs,
      5,
      '로봇의 루미 상태가 계정으로(ai.avenpa.com 이 더 새로우면 받아 쓴다)'
    );

  // speech from the web + a setting changed on the web (name) -> robot computer task request (sync -> hand over -> sync)
  const later = Date.now() + 1000;
  raw
    .prepare(
      "INSERT INTO msgs (email, at, role, content, src) VALUES (?, ?, 'user', '웹에서 한 말', ''), (?, ?, 'see', 'Computer screen: #1', 'pc')"
    )
    .run(EMAIL, Date.now(), EMAIL, Date.now());
  raw
    .prepare("INSERT INTO data (email, name, json, at) VALUES (?, 'setup', ?, ?)")
    .run(EMAIL, JSON.stringify({ bot: '콩이' }), later);
  const r = await api('/api/pc', { q: '메모장 열기' });
  assert.deepEqual(r, { text: '메모장을 열었어요.', emo: 'happy' });
  assert.deepEqual(pcCalls, [[EMAIL, '메모장 열기', 'dev']]);
  await sleep(800);
  const log = fs
    .readFileSync(DATA + '/chat.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l));
  assert.deepEqual(
    log.filter(m => m.from).map(m => [m.role, m.content, m.from]),
    [
      ['user', '웹에서 한 말', 'web'],
      ['assistant', '메모장을 열었어요.', 'pc'],
    ],
    '다른 데서 한 말이 로봇 대화에(기기 보고는 빼고, 태그는 지우고)'
  );
  assert.equal(JSON.parse(fs.readFileSync(DATA + '/setup.json', 'utf8')).bot, '콩이', '웹에서 바꾼 이름이 로봇에');
  if (PERSONA) {
    raw
      .prepare("UPDATE data SET json = ?, at = ? WHERE email = ? AND name = '_persona'")
      .run(JSON.stringify({ by: 'web', at: later, uid: 'u7', p: { msgs: 9, first: 1 } }), later, EMAIL);
    await api('/api/pc', { q: '메모장 열기' });
    await sleep(800);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(DATA + '/_persona.json', 'utf8')),
      { by: 'web', at: later, uid: 'u7', p: { msgs: 9, first: 1 } },
      '웹(계정 id 와 함께)이 더 새로우면 로봇이 받는다'
    );
  }
  assert.equal(Math.round(fs.statSync(DATA + '/setup.json').mtimeMs), later, '받은 파일은 서버 때로(다시 안 보낸다)');
  const before = raw.prepare('SELECT COUNT(*) AS n FROM msgs').get().n;
  await api('/api/pc', { q: '' }).catch(() => {});
  assert.equal(
    raw.prepare("SELECT COUNT(*) AS n FROM msgs WHERE src = 'dev'").get().n,
    2,
    '받은 말은 다시 안 올라간다'
  );
  assert.ok(raw.prepare('SELECT COUNT(*) AS n FROM msgs').get().n >= before);
  // a reply from the robot to a ring (srv/ring.mjs): the medication log goes to the account via sync; the phone notification and a conversation line go to ai.avenpa.com (PC.ring); what was sent is not sent again
  const RING = SITE_RING && {
    key: 'a' + new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) + '08:00혈압약',
    kind: 'med',
    msg: '혈압약',
    t: '08:00',
    at: Date.now(),
  };
  if (RING) {
    const w = await api('/api/ring', { ring: RING });
    assert.match(w.say, /^혈압약 (챙겨 )?드실 시간이에요\. 드시면 ‘먹었어’라고 말해 주세요\.$/);
    assert.equal(w.mood, 'smile');
    assert.deepEqual(
      await api('/api/ring/answer', { ring: RING, heard: '어디야?' }),
      { pass: true },
      '짧은 대답이 아니면 AI 에게'
    );
    const a = await api('/api/ring/answer', { ring: RING, heard: '응 먹었어' });
    assert.equal(a.act, 'took');
    assert.match(a.say, /적어 뒀어요\.$/);
    for (let i = 0; i < 40 && !ringCalls.length; i++) await sleep(100);
    assert.deepEqual(
      JSON.parse(data('meds').json).map(m => [m.t, m.msg, m.ok]),
      [['08:00', '혈압약', true]],
      '약 기록이 계정에(웹 "먹었어요"와 같은 꼴)'
    );
    assert.deepEqual(
      ringCalls.map(([e, l]) => [e, l.map(x => [x.act, x.ring.key, x.name])]),
      [[EMAIL, [['took', RING.key, '콩이']]]],
      '대답이 ai.avenpa.com 에(로봇 이름과 함께)'
    );
    await api('/api/pc', { q: '메모장 열기' });
    await sleep(500);
    assert.equal(ringCalls.length, 1, '한 번만');
    assert.equal(
      (await api('/api/ring/answer', { ring: { ...RING, kind: 'alarm' }, act: 'took' })).pass,
      true,
      '알람엔 먹었어가 없다'
    );
    const s1 = await api('/api/data/stamp');
    assert.ok(s1.meds > 0 && 'timers' in s1, '화면이 다시 읽을지 보는 때');
    console.log('sync.test: 울림 대답 ok');
  }
  // same settings writes as the web (follow, as written by setFollow in srv/sync.mjs): when off, settings are neither sent nor received; when turned on again it only receives the account's (even if this device's are newer)
  const local = () => JSON.parse(fs.readFileSync(DATA + '/setup.json', 'utf8')).bot;
  fs.writeFileSync(DATA + '/follow.json', JSON.stringify({ on: false, at: Date.now() }));
  const t1 = Date.now() - 20000;
  raw
    .prepare("UPDATE data SET json = ?, at = ? WHERE email = ? AND name = 'setup'")
    .run(JSON.stringify({ bot: '웹이름' }), t1, EMAIL);
  fs.writeFileSync(DATA + '/setup.json', JSON.stringify({ bot: '로봇이름' }));
  await api('/api/pc', { q: '메모장 열기' });
  await sleep(800);
  assert.equal(local(), '로봇이름', '따라가기를 끄면 계정 설정을 안 받는다');
  assert.equal(JSON.parse(data('setup').json).bot, '웹이름', '이 기기 설정을 안 보낸다');
  assert.ok(JSON.parse(data('todo').json).length >= 1, '다른 것(할 일)은 그대로 맞춘다');
  // this device's value (just written) is newer than the account's (t1, 20 s ago)
  fs.writeFileSync(DATA + '/follow.json', JSON.stringify({ on: true, at: Date.now(), take: true }));
  await api('/api/pc', { q: '메모장 열기' });
  await sleep(800);
  assert.equal(local(), '웹이름', '다시 켜면 계정 설정을 받는다');
  assert.equal(JSON.parse(data('setup').json).bot, '웹이름', '계정을 덮지 않는다');
  assert.deepEqual(
    Object.keys(JSON.parse(fs.readFileSync(DATA + '/follow.json', 'utf8'))).sort(),
    ['at', 'on'],
    '한 번 받으면 take 는 지운다'
  );
  fs.writeFileSync(DATA + '/setup.json', JSON.stringify({ bot: '다시로봇' }));
  await api('/api/pc', { q: '메모장 열기' });
  await sleep(800);
  assert.equal(JSON.parse(data('setup').json).bot, '다시로봇', '그 뒤로는 전처럼 나중에 바뀐 쪽이 이긴다');
  // on receive, only shared settings: font size and screen-off stay as on this device; bedtime missing from the account is deleted (it was turned off on the web)
  fs.writeFileSync(
    DATA + '/setup.json',
    JSON.stringify({ done: true, bot: '다시로봇', font: 'big', off: 10, sleep: '23:00', wake: '07:00' })
  );
  fs.utimesSync(DATA + '/setup.json', new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  raw
    .prepare("UPDATE data SET json = ?, at = ? WHERE email = ? AND name = 'setup'")
    .run(JSON.stringify({ bot: '웹콩이', font: 'small', eye: '#3b82f6' }), Date.now() - 1000, EMAIL);
  await api('/api/pc', { q: '메모장 열기' });
  await sleep(800);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(DATA + '/setup.json', 'utf8')),
    { done: true, bot: '웹콩이', font: 'big', off: 10, eye: '#3b82f6' },
    '같이 쓰는 것만 계정 것으로(이름·눈 색, 잘 시간 끔), 글자·화면 끄기는 기기 것'
  );
  // restart from scratch on the account: with empty memory and _reset, the robot also clears conversation history and memory
  const reset = Date.now();
  raw
    .prepare(
      "INSERT INTO data (email, name, json, at) VALUES (?, '_reset', ?, ?), (?, '_mem', '[]', ?) ON CONFLICT(email, name) DO UPDATE SET json = excluded.json, at = excluded.at"
    )
    .run(EMAIL, JSON.stringify({ at: reset }), reset, EMAIL, reset);
  if (PERSONA)
    raw
      .prepare("UPDATE data SET json = ?, at = ? WHERE email = ? AND name = '_persona'")
      .run(JSON.stringify({ by: 'web', at: reset, p: null }), reset, EMAIL); // ai.avenpa.com store.js forget: also an empty Lumi state
  await api('/api/pc', { q: '메모장 열기' });
  await sleep(800);
  assert.deepEqual(JSON.parse(fs.readFileSync(DATA + '/memory.json', 'utf8')), [], '기억이 비었다');
  assert.ok(
    !fs.existsSync(DATA + '/chat.jsonl') || !fs.readFileSync(DATA + '/chat.jsonl', 'utf8').includes('로봇에게 한 말'),
    '대화 기록도'
  );
  assert.ok(
    !fs.existsSync(DATA + '/_persona.json') || JSON.parse(fs.readFileSync(DATA + '/_persona.json', 'utf8')).p === null,
    '루미 상태도 처음부터'
  );
  console.log('sync.test: ok');
  done(0);
} catch (e) {
  console.error(e);
  done(1);
}
