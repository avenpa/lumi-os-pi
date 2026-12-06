// Robot UI tests: node robot-ui.test.cjs  (starts a virtual robot server; drives forward, emergency stop and spoken motion from the UI; screenshots /tmp/lumi_robot_*.png)
const { chromium } = require('playwright'),
  { spawn } = require('child_process'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8812,
  URL = `http://127.0.0.1:${PORT}/`,
  DATA = '/tmp/lumi-robot-ui';
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(DATA + '/setup.json', '{"done":true}');
// fake AI (gateway format): appends a <move> tag depending on the last message
const fake = require('http')
  .createServer((q, r) => {
    let b = '';
    q.on('data', d => (b += d));
    q.on('end', () => {
      const m = String(JSON.parse(b).input.messages?.at(-1)?.content || ''),
        say = /앞으로/.test(m)
          ? '[happy] 앞으로 갈게요! <move>앞 1</move>'
          : /날씨/.test(m)
            ? '[happy] 맑아요. <move>앞 1</move>'
            : /멈춰/.test(m)
              ? '[neutral] 멈출게요. <move>정지</move>'
              : '[happy] 안녕하세요!';
      r.setHeader('content-type', 'application/json');
      r.end(JSON.stringify({ result: { response: say } }));
    });
  })
  .listen(PORT + 1);
const srv = spawn('node', [`${__dirname}/../server.mjs`], {
  env: {
    ...process.env,
    PORT,
    LUMI_DATA: DATA,
    LUMI_ROBOT: '{"driver":"sim","ai":true}',
    LUMI_HW: '{"mic":true,"speaker":true}',
    LUMI_AI: `http://127.0.0.1:${PORT + 1}`,
  },
  stdio: 'ignore',
});
const wait = ms => new Promise(r => setTimeout(r, ms)),
  api = async p => (await fetch(`http://127.0.0.1:${PORT}${p}`)).json();
(async () => {
  for (let i = 0; i < 30; i++) {
    try {
      await fetch(URL);
      break;
    } catch {
      await wait(200);
    }
  }
  const b = await chromium.launch(),
    p = await b.newPage({ viewport: { width: 1000, height: 640 } }),
    errs = [];
  p.on('response', r => r.status() >= 400 && !/api\/tts/.test(r.url()) && errs.push(r.status() + ' ' + r.url()));
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
  await p.goto(URL);
  await wait(1500);
  assert.ok(
    (await p.isVisible('#grid [data-card=robot]')) === false,
    '앱 목록이 닫혀 있어도 버튼은 존재(숨김 아님 확인은 열고 나서)'
  );
  await p.fill('#q', '로봇 몸 열어');
  await p.press('#q', 'Enter');
  await wait(2500);
  assert.strictEqual(await p.evaluate(() => document.querySelector('.card.on')?.id), 'robot');
  const x0 = (await api('/api/robot')).state.x;
  const pad = await p.locator('#rpad [data-m="1,0"]').boundingBox();
  await p.mouse.move(pad.x + 20, pad.y + 20);
  await p.mouse.down();
  await wait(1200);
  await p.screenshot({ path: '/tmp/lumi_robot_1.png' });
  await p.mouse.up();
  await wait(900);
  const s1 = (await api('/api/robot')).state;
  assert.ok(s1.x > x0 + 0.1, `앞으로 가야 함 ${x0} -> ${s1.x}`);
  assert.strictEqual(s1.v, 0, '손을 떼면 멈춤');
  await p.click('#restop');
  await wait(600);
  assert.strictEqual((await api('/api/robot')).estop, true);
  assert.match(await p.textContent('#restop'), /해제/);
  await p.evaluate(() => I18N.set('en'));
  await wait(500);
  assert.match(await p.textContent('#restop'), /Release emergency stop/, '영어 모드 비상정지 글');
  assert.match(await p.textContent('#robot header b'), /Robot/);
  await p.evaluate(() => I18N.set('ko'));
  await wait(500);
  assert.match(await p.textContent('#restop'), /해제/, '한국어로 되돌아옴'); // text is correct after switching to English and back
  await p.click('#restop');
  await wait(600);
  assert.strictEqual((await api('/api/robot')).estop, false);
  // by voice: when the AI adds <move> the server moves the body; for utterances that did not ask to move, the tag is ignored
  await p.screenshot({ path: '/tmp/lumi_robot_2.png' });
  await p.click('#robot .x');
  await wait(600);
  const x2 = (await api('/api/robot')).state.x;
  await p.fill('#q', '앞으로 가 줘');
  await p.press('#q', 'Enter');
  await wait(1800);
  const x3 = (await api('/api/robot')).state.x;
  assert.ok(x3 > x2 + 0.05, `말로 앞으로 가야 함 ${x2} -> ${x3}`);
  const r = await fetch(`http://127.0.0.1:${PORT}/api/chat`, {
    method: 'POST',
    headers: { 'x-lumi': '1', 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: '오늘 날씨 어때' }] }),
  }).then(r => r.json());
  assert.ok(
    !r.acts?.some(a => /^move/.test(a.type)),
    '움직이라고 안 한 말에는 AI 가 태그를 붙여도 안 움직여야 함: ' + JSON.stringify(r.acts)
  );
  await wait(800);
  assert.ok(Math.abs((await api('/api/robot')).state.x - x3) < 0.3, '날씨 질문에 몸이 움직이면 안 됨');
  assert.deepStrictEqual(errs, [], errs.join('\n'));
  await b.close();
  console.log('ALL PASS');
  srv.kill();
  fake.close();
  process.exit(0);
})().catch(e => {
  console.error('FAIL', e);
  srv.kill();
  process.exit(1);
});
