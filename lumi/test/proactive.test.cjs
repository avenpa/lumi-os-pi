// Proactive-speech tests (web UI): node proactive.test.cjs  (fake AI gateway + fake clock, screenshots /tmp/lumi_pro_*.png)
// Covers daily routines asking the AI at their time; medication reminders (ask, 'taken', spoken 'taken', re-ask on no answer); 10-minute event reminders; idle thinking (every 10 minutes, makes no AI call); changing settings by voice
const { chromium } = require('playwright'),
  { spawn } = require('child_process'),
  fs = require('fs'),
  assert = require('assert');
const PORT = 8814,
  URL = `http://127.0.0.1:${PORT}/`,
  DATA = '/tmp/lumi-proactive';
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
fs.writeFileSync(DATA + '/setup.json', '{"done":true,"name":"지수"}');
const asked = []; // last message the fake AI received
const fake = require('http')
  .createServer((q, r) => {
    let b = '';
    q.on('data', d => (b += d));
    q.on('end', () => {
      const m = String(JSON.parse(b).input.messages?.at(-1)?.content || '');
      asked.push(m);
      const say = /혼자 생각할 시간/.test(m)
        ? '생각: 지수님이 조용하다\n말: [smile] 지수님, 물 한 잔 드실래요? <todo>+물 마시기</todo>'
        : /하기로 한 일/.test(m)
          ? '[happy] 오늘은 맑고 최고 12도예요.'
          : /혈압약 챙겨/.test(m)
            ? '[happy] 매일 아침 8시에 알려 드릴게요. <med>08:00 혈압약</med>'
            : /소리 줄여/.test(m)
              ? '[neutral] 줄였어요. <set>vol 40</set>'
              : /예약/.test(m)
                ? '[happy] 네. <med>09:00 병원</med>'
                : '[happy] 안녕하세요!';
      r.setHeader('content-type', 'application/json');
      r.end(JSON.stringify({ result: { response: say } }));
    });
  })
  .listen(PORT + 1);
const srv = spawn('node', [`${__dirname}/../server.mjs`], {
  env: { ...process.env, PORT, LUMI_DATA: DATA, LUMI_AI: `http://127.0.0.1:${PORT + 1}` },
  stdio: 'ignore',
});
const wait = ms => new Promise(r => setTimeout(r, ms)),
  data = n => JSON.parse(fs.readFileSync(`${DATA}/${n}.json`, 'utf8'));
const send = async (p, q) => {
  await p.fill('#q', q);
  await p.press('#q', 'Enter');
};
(async () => {
  for (let i = 0; i < 30; i++) {
    try {
      await fetch(URL);
      break;
    } catch {
      await wait(200);
    }
  }
  const today = new Date(),
    d = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  fs.writeFileSync(
    `${DATA}/alarms.json`,
    JSON.stringify([
      { t: '07:58', msg: '오늘 날씨 알려 주기', on: true, ai: true },
      { t: '08:00', msg: '비타민D', on: true, med: true },
    ])
  );
  fs.writeFileSync(`${DATA}/cal.json`, JSON.stringify([{ d, t: '08:20', title: '치과' }]));
  const b = await chromium.launch(),
    p = await b.newPage({ viewport: { width: 1000, height: 640 } }),
    errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.route('**/api/tts', r => r.abort());
  await p.clock.install({ time: new Date(`${d}T07:57:30`) });
  await p.goto(URL);
  await p.clock.runFor(2000);
  await wait(800);
  await p.evaluate(() => {
    const o = window.say;
    window.said = [];
    window.say = (t, ...r) => (said.push(t), o(t, ...r));
  }); // records everything the robot said
  const said = () => p.evaluate(() => said.join(' | ')),
    step = async (ms, real = 600) => {
      await p.clock.runFor(ms);
      await wait(real);
    }; // fake clock: short runs
  const jump = async (ms, real = 600) => {
    if (ms > 3e4) await p.clock.fastForward(ms - 3e4);
    await step(Math.min(ms, 3e4), real);
  }; // skip the long stretch and run only the last 30 s (drawing is slow)
  // 1) daily routine: at 07:58 asks the AI without a caption, as if requested, and speaks the answer
  asked.length = 0;
  await jump(40000, 1500);
  assert.ok(
    asked.some(m => /\(매일 07:58에 하기로 한 일\) 오늘 날씨 알려 주기/.test(m)),
    '매일 할 일을 AI 에게 물어야 함: ' + asked.join(' | ')
  );
  assert.strictEqual(await p.textContent('#me'), '', '로봇이 스스로 묻는 말은 자막에 안 띄움');
  assert.match(await said(), /맑고/);
  // 2) voice-created medication reminder (only when medication was mentioned) -> asks at 08:00 -> 'taken' button
  await send(p, '아침 8시에 혈압약 챙겨 줘');
  await step(3000, 1200);
  assert.ok(
    data('alarms').some(a => a.med && a.t === '08:00' && a.msg === '혈압약'),
    '약 알림이 생겨야 함: ' + JSON.stringify(data('alarms'))
  );
  await send(p, '병원 예약 언제였지');
  await step(3000, 1200);
  assert.ok(!data('alarms').some(a => a.msg === '병원'), '"예약"에는 약 알림을 만들지 않음');
  for (let i = 0; i < 30 && !(await p.isVisible('#medq')); i++) await step(5000, 50);
  assert.ok(await p.isVisible('#medq'), '8시에 약 물어보기가 떠야 함');
  assert.strictEqual(await p.textContent('#medq b'), '비타민D, 혈압약 드셨어요?', '같은 때 먹는 약은 한 번에 묻기');
  assert.match(await p.evaluate(() => new Date().toTimeString()), /^08:00/);
  await step(2000);
  assert.strictEqual(await p.textContent('#me'), '');
  assert.match(await p.textContent('#mo'), /^지수님, 비타민D, 혈압약 드실 시간이에요/);
  await p.screenshot({ path: '/tmp/lumi_pro_1.png' });
  await p.click('#medy');
  await step(1000);
  assert.ok(!(await p.isVisible('#medq')));
  assert.strictEqual(
    data('meds').filter(m => m.d === d && m.t === '08:00' && m.ok === true).length,
    2,
    '둘 다 먹은 걸로 적어야 함'
  );
  assert.match(await said(), /적어 둘게요|잘 드셨어요|드신 걸로/);
  // 3) event reminder 10 minutes before (08:10) and 4) idle thinking: the 10-minute loop does not call the AI (proactive speech rules: srv/heart.mjs, test/heart.test.mjs)
  await jump(11 * 60000, 1500);
  await wait(1500);
  assert.match(await said(), /10분 뒤에 치과 일정이 있어요/, '일정 10분 전 알림');
  assert.ok(!asked.some(m => /혼자 생각할 시간/.test(m)), '10분마다 혼자 생각하기는 AI 를 안 부른다(한도)');
  // 5) re-ask after 15 minutes without an answer; a spoken 'took my vitamin' is recorded; no answer a third time counts as missed
  await p.evaluate(() => medDo(`${hhmm(new Date(Date.now() + 60000))} 오메가3`));
  await jump(70000);
  assert.ok(await p.isVisible('#medq'), '오메가3 묻기');
  assert.match(await p.textContent('#medq b'), /^오메가3 드셨어요/);
  await jump(16 * 60000);
  assert.match(await said(), /오메가3 아직 안 드셨으면/, '15분 뒤 다시 묻기');
  await send(p, '응 먹었어');
  await step(1500);
  assert.ok(
    data('meds').some(m => m.msg === '오메가3' && m.ok === true),
    '말로 먹었다고 하면 적기: ' + JSON.stringify(data('meds'))
  );
  await p.evaluate(() => medDo(`${hhmm(new Date(Date.now() + 60000))} 유산균`));
  await jump(70000);
  assert.ok(await p.isVisible('#medq'));
  for (let i = 0; i < 3; i++) await jump(16 * 60000, 200); // probiotic: no answer
  assert.ok(!(await p.isVisible('#medq')));
  assert.ok(
    data('meds').some(m => m.msg === '유산균' && m.ok === false),
    '세 번 물어도 대답이 없으면 못 드심: ' + JSON.stringify(data('meds'))
  );
  assert.match(
    await p.evaluate(() => appState().meds),
    /08:00 비타민D\(드심\), 08:00 혈압약\(드심\).*오메가3\(드심\).*유산균\(못 드심\)/
  );
  // 6) change settings by voice (<set>) and the 'speak first' setting
  await send(p, '소리 줄여 줘');
  await step(3000, 1200);
  assert.ok(+data('setup').vol < 100, '소리가 줄어야 함: ' + JSON.stringify(data('setup')));
  await p.evaluate(() => open('setup'));
  await step(800);
  assert.strictEqual(await p.$eval('[data-k=talk]', e => e.value), 'need');
  assert.match(await p.textContent('#stalk'), /일정이 다가오거나/);
  await p.selectOption('[data-k=talk]', 'often');
  await step(800);
  assert.strictEqual(data('setup').talk, 'often');
  await p.evaluate(() => open('alarm'));
  await step(800);
  await p.screenshot({ path: '/tmp/lumi_pro_2.png' });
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
