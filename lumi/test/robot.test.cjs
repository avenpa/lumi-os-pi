// 로봇 하드웨어 층 시험: node robot.test.cjs  (가상 로봇 · 안전 규칙 · 시리얼(가짜 tty) · HTTP · 내 드라이버 · 말로 하는 움직임)
const assert = require('assert'), fs = require('fs'), http = require('http'), { spawn } = require('child_process');
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { createRobot, parseMove } = await import('../robot.mjs');

  // 1) 가상 로봇: 앞으로 가면 x 가 늘고, 명령이 안 이어지면 저절로 멈춘다
  let r = await createRobot({ driver: 'sim' });
  assert.deepStrictEqual(r.caps.servos, ['head']);
  const x0 = r.info().state.x; assert.ok(r.cmd({ t: 'drive', lin: 1, ang: 0, ms: 400 }).ok);
  await wait(300); const x1 = r.info().state.x; assert.ok(x1 > x0 + 0.02, `앞으로 가야 함 ${x0} -> ${x1}`);
  await wait(500); const v = r.info().state.v; assert.strictEqual(v, 0, '수명이 끝나면 멈춰야 함');
  // 속도 상한: lin 1 요청 = maxSpeed(0.5) 로 깎인다
  r.cmd({ t: 'drive', lin: 1, ang: 0, ms: 300 }); await wait(120); assert.ok(Math.abs(r.info().state.v - 0.25) < 0.01, '0.5*0.5 m/s: ' + r.info().state.v);
  // 벽에 부딪히면 bump, 더 못 간다
  const small = await createRobot({ driver: 'sim', w: 1 }); small.cmd({ t: 'drive', lin: 1, ang: 0, ms: 5000 }); await wait(2500);
  assert.ok(small.info().state.x <= 0.9 + 1e-6 && small.info().state.bump === 1, '벽 밖으로 못 나가고 bump: ' + JSON.stringify(small.info().state)); small.close();
  // 비상정지: reset 전엔 어떤 명령도 거절
  r.cmd({ t: 'estop' }); assert.strictEqual(r.info().estop, true);
  assert.strictEqual(r.cmd({ t: 'drive', lin: 1 }).ok, false); assert.strictEqual(r.cmd({ t: 'led', color: 'red' }).ok, false);
  assert.ok(r.cmd({ t: 'stop' }).ok); r.cmd({ t: 'reset' }); assert.ok(r.cmd({ t: 'led', color: 'blue' }).ok);
  assert.strictEqual(r.info().state.led, '0,80,255');
  // 잘못된 명령
  assert.strictEqual(r.cmd({ t: 'servo', id: 'arm', pos: 1 }).ok, false); assert.ok(r.cmd({ t: 'servo', id: 'head', pos: 9 }).ok); assert.strictEqual(r.info().state.servo_head, 1, 'pos 는 -1..1 로 깎임');
  assert.strictEqual(r.cmd({ t: 'fly' }).ok, false); assert.strictEqual(r.cmd({ t: 'led', rgb: 'x' }).ok, false);
  r.close(); console.log('ok sim · 안전 규칙');

  // 2) 시리얼: 가짜 tty(pty)를 열고 아두이노 역할을 한다 (hello 로 능력을 알리고, state 를 올리고, drive 를 받는다)
  const py = spawn('python3', ['-I', '-c', `
import os, pty, sys, json, time, select, tty
m, s = pty.openpty(); tty.setraw(m); print(os.ttyname(s), flush=True)
os.write(m, (json.dumps({"t":"hello","caps":{"drive":True,"led":False,"sensors":["distance_cm"]}})+"\\n").encode())
os.write(m, (json.dumps({"t":"state","distance_cm":42.5})+"\\n").encode())
buf = b""; end = time.time()+4
while time.time() < end:
    if select.select([m],[],[],0.1)[0]:
        try: buf += os.read(m, 1024)
        except OSError: break
        for l in buf.split(b"\\n")[:-1]:
            if b'"drive"' in l: print("GOT", l.decode(), flush=True)
        buf = buf.split(b"\\n")[-1]
`], { stdio: ['ignore', 'pipe', 'inherit'] });
  let out = ''; py.stdout.on('data', d => out += d); await wait(500);
  const dev = out.split('\n')[0]; assert.ok(dev.startsWith('/dev/pts/'), 'pty: ' + out);
  r = await createRobot({ driver: 'base', path: dev, timeout: 1500 }); await wait(700); assert.strictEqual(r.driver, 'base'); assert.strictEqual(r.info().state.connected, true);
  assert.strictEqual(r.info().state.distance_cm, 42.5); assert.strictEqual(r.caps.led, false); assert.strictEqual(r.cmd({ t: 'led', color: 'red' }).ok, false, 'hello 로 LED 없다고 했음');
  r.cmd({ t: 'drive', lin: 0.4, ang: 0, ms: 200 }); await wait(700);
  assert.ok(/GOT \{"t":"drive","lin":0\.2,"ang":0\}/.test(out), '시리얼로 drive 가 가야 함(0.4*0.5): ' + out);
  assert.ok(/GOT \{"t":"drive","lin":0,"ang":0\}/.test(out.split('0.2')[1] || ''), '수명 뒤 0,0 이 가야 함');
  // 몸에서 줄이 안 오면(포고 도킹이 빠짐) 연결 끊김으로 바뀌고, 그동안 drive 는 거절 · 정지는 허용
  await wait(1800); assert.strictEqual(r.info().state.connected, false, '줄이 끊기면 연결 끊김'); assert.strictEqual(r.cmd({ t: 'drive', lin: 1 }).ok, false); assert.ok(r.cmd({ t: 'stop' }).ok && r.cmd({ t: 'estop' }).ok);
  r.close(); py.kill(); console.log('ok serial · base · 도킹 끊김');

  // 3) HTTP 로봇(ESP32 역할)
  const got = []; const srv = http.createServer((q, s) => {
    if (q.url === '/state') return s.end(JSON.stringify({ battery: 77, caps: { drive: true, servos: ['pan'] } }));
    let b = ''; q.on('data', d => b += d); q.on('end', () => { got.push([q.url, q.headers.authorization, b]); s.end('{}'); });
  }).listen(0); const port = srv.address().port;
  r = await createRobot({ driver: 'http', url: `http://127.0.0.1:${port}`, token: 'k', every: 100 }); await wait(400);
  assert.strictEqual(r.info().state.battery, 77); assert.deepStrictEqual(r.caps.servos, ['pan']);
  assert.ok(r.cmd({ t: 'servo', id: 'pan', pos: -0.5 }).ok); await wait(200);
  assert.ok(got.some(([u, a, b]) => u === '/cmd' && a === 'Bearer k' && b === '{"t":"servo","id":"pan","pos":-0.5}'), JSON.stringify(got));
  r.close(); srv.close(); console.log('ok http');

  // 4) 내 드라이버(file): data/drivers/ 안만
  const dd = '/tmp/lumi-robot-test'; fs.rmSync(dd, { recursive: true, force: true }); fs.mkdirSync(dd + '/drivers', { recursive: true });
  fs.writeFileSync(dd + '/drivers/mine.mjs', 'export default () => { let e, n = 0; return { name: "mine", caps: { drive: true }, open(x) { e = x; e({ connected: true }); }, send(m) { e({ n: ++n, last: m.t }); } }; };');
  r = await createRobot({ driver: 'file', path: 'mine.mjs' }, { dataDir: dd }); r.cmd({ t: 'stop' }); assert.strictEqual(r.info().state.last, 'drive'); assert.strictEqual(r.driver, 'mine'); r.close();
  await assert.rejects(createRobot({ driver: 'file', path: '../robot.mjs' }, { dataDir: dd }), /drivers/);
  await assert.rejects(createRobot({ driver: 'warp' }), /모르는 드라이버/); assert.strictEqual(await createRobot(null), null);
  console.log('ok file');

  // 5) 말 -> 명령
  assert.deepStrictEqual(parseMove('앞 2'), { t: 'drive', lin: 1, ang: 0, ms: 2000 }); assert.deepStrictEqual(parseMove('뒤로'), { t: 'drive', lin: -1, ang: 0, ms: 1000 });
  assert.strictEqual(parseMove('왼쪽 9').ms, 3000, '3초 상한'); assert.strictEqual(parseMove('정지').t, 'stop'); assert.strictEqual(parseMove('돌기').ms, 1500); assert.strictEqual(parseMove('춤'), null);
  console.log('ok parseMove');

  // 6) 영어 twin: parseMove · 오류 글(lang) · 설정 오류. 한국어는 위와 그대로
  const D = (lin, ang, ms) => ({ t: 'drive', lin, ang, ms });
  assert.deepStrictEqual(parseMove('forward 3 seconds'), D(1, 0, 3000)); assert.deepStrictEqual(parseMove('Go forward'), D(1, 0, 1000)); assert.deepStrictEqual(parseMove('back 2s'), D(-1, 0, 2000));
  assert.deepStrictEqual(parseMove('backward'), D(-1, 0, 1000)); assert.deepStrictEqual(parseMove('left 1'), D(0, 1, 1000)); assert.deepStrictEqual(parseMove('turn right'), D(0, -1, 1000)); assert.deepStrictEqual(parseMove('turn left 2 seconds'), D(0, 1, 2000));
  assert.deepStrictEqual(parseMove('spin'), D(0, 1, 1500)); assert.strictEqual(parseMove('turn').ms, 1500); assert.strictEqual(parseMove('left 9').ms, 3000, 'cap 3s'); assert.strictEqual(parseMove('left 0').ms, 200, 'floor');
  for (const w of ['stop', 'halt', 'Freeze']) assert.deepStrictEqual(parseMove(w), { t: 'stop' });
  for (const w of ['dance', 'stopping', 'forwarding', 'leftover', 'goodbye']) assert.strictEqual(parseMove(w), null, w);
  const re = await createRobot({ driver: 'sim' }); re.cmd({ t: 'estop' });
  assert.match(re.cmd({ t: 'drive', lin: 1 }).error, /비상정지/); assert.match(re.cmd({ t: 'drive', lin: 1 }, 'ko').error, /비상정지/); assert.match(re.cmd({ t: 'drive', lin: 1 }, 'en').error, /^Emergency stop/);
  re.cmd({ t: 'reset' }); assert.match(re.cmd({ t: 'servo', id: 'x' }, 'en').error, /^No such joint: x/); assert.match(re.cmd({ t: 'led' }, 'en').error, /^This robot has no LED|Give rgb/);
  assert.match(re.cmd({ t: 'warp' }, 'en').error, /^Unknown command: warp/); assert.match(re.cmd({ t: 'warp' }).error, /모르는 명령/); assert.match(re.cmd({ t: 'warp' }, 'fr').error, /모르는 명령/, 'other lang = ko');
  re.close();
  await assert.rejects(createRobot({ driver: 'warp' }, { lang: 'en' }), /Unknown driver: warp/); await assert.rejects(createRobot({ driver: 'warp' }, { lang: 'ko' }), /모르는 드라이버/);
  await assert.rejects(createRobot({ driver: 'serial' }, { lang: 'en' }), /needs a path/); await assert.rejects(createRobot({ driver: 'http' }, { lang: 'en' }), /needs a url/);
  await assert.rejects(createRobot({ driver: 'file', path: '../robot.mjs' }, { dataDir: '/tmp/lumi-robot-test', lang: 'en' }), /only use files inside data\/drivers/);
  console.log('ok english'); console.log('ALL PASS'); process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
