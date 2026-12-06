// Hardware detection tests (fake sysroot, no AI or network): node hw.test.cjs
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const PATH0 = process.env.PATH;
const T = '/dev/shm/lumi-hw-agent/hwtest';
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });
const w = (root, f, s = '') => {
  const p = path.join(root, f);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, s);
};
const tool = (dir, n, body = 'exit 0') => {
  w(dir, n, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(path.join(dir, n), 0o755);
};
(async () => {
  const { detect, which } = await import('../srv/hw.mjs');
  delete process.env.LUMI_HW;
  process.env.PATH = `${T}/nobin:/nonexistent`;
  const falsy = h => {
    for (const k of ['mic', 'speaker', 'camera', 'battery', 'backlight', 'imu', 'wifi', 'bt', 'gpio', 'i2c'])
      assert.equal(h[k], false, k);
    assert.equal(h.cameraTool, null);
    assert.deepEqual(h.sensors, []);
    assert.deepEqual(h.serial, []);
    assert.equal(h.model, null);
  };
  const t0 = Date.now();
  let h = detect(`${T}/empty`);
  falsy(h);
  assert.ok(h.cores > 0 && h.ramMB > 0);
  // Pi 5-like: HDMI playback only; the CSI camera (rp1-cfe) and processing node (pispbe) count as one camera
  const pi = `${T}/pi5`;
  w(
    pi,
    'proc/asound/pcm',
    '00-00: vc4-hdmi-0 : MAI PCM i2s-hifi-0 : : playback 1\n01-00: vc4-hdmi-1 : MAI PCM i2s-hifi-1 : : playback 1\n'
  );
  w(pi, 'proc/device-tree/model', 'Raspberry Pi 5 Model B Rev 1.0\0');
  for (const [n, nm] of [
    [0, 'rp1-cfe-csi2_ch0'],
    [1, 'rp1-cfe-csi2_ch1'],
    [2, 'pispbe-input'],
    [3, 'pispbe-output0'],
    [4, 'rpivid'],
    [5, 'bcm2835-codec-decode'],
    [6, 'bcm2835-isp-capture0'],
  ])
    w(pi, `sys/class/video4linux/video${n}/name`, nm + '\n');
  w(pi, 'sys/class/net/wlan0/address', 'x');
  w(pi, 'sys/class/net/eth0/address', 'x');
  w(pi, 'sys/class/bluetooth/hci0/x', '');
  w(pi, 'sys/class/gpio/export', '');
  w(pi, 'dev/i2c-1');
  w(pi, 'dev/ttyAMA0');
  w(pi, 'dev/ttyS0');
  w(pi, 'dev/sda');
  h = detect(pi);
  assert.equal(h.speaker, true);
  assert.equal(h.mic, false);
  assert.equal(h.camera, true);
  assert.equal(h.cameras.length, 2, '처리 노드는 빼고 rp1-cfe 두 줄');
  assert.equal(h.battery, false);
  assert.equal(h.wifi, true);
  assert.equal(h.bt, true);
  assert.equal(h.gpio, true);
  assert.equal(h.i2c, true);
  assert.deepEqual(h.serial, ['ttyAMA0', 'ttyS0']);
  assert.equal(h.model, 'Raspberry Pi 5 Model B Rev 1.0');
  // a processing node alone is not a camera
  const isp = `${T}/ispOnly`;
  w(isp, 'sys/class/video4linux/video0/name', 'pispbe-input\n');
  w(isp, 'sys/class/video4linux/video1/name', 'bcm2835-codec-encode\n');
  w(isp, 'sys/class/video4linux/video2/name', 'something-m2m\n');
  w(isp, 'sys/class/video4linux/video3/name', 'foo-dec\n');
  assert.equal(detect(isp).camera, false);
  // USB webcam + USB microphone
  const usb = `${T}/usb`;
  w(usb, 'proc/asound/pcm', '00-00: USB Audio : USB Audio : playback 1 : capture 1\n');
  w(usb, 'sys/class/video4linux/video0/name', 'HD Webcam C270: HD Webcam\n');
  w(usb, 'sys/class/video4linux/video1/name', 'HD Webcam C270: HD Webcam\n');
  w(usb, 'dev/ttyUSB0');
  h = detect(usb);
  assert.equal(h.mic, true);
  assert.equal(h.speaker, true);
  assert.equal(h.camera, true);
  assert.deepEqual(h.serial, ['ttyUSB0']);
  // battery + backlight + IMU
  const bat = `${T}/bat`;
  w(bat, 'sys/class/power_supply/AC/type', 'Mains\n');
  w(bat, 'sys/class/power_supply/axp/type', 'Battery\n');
  w(bat, 'sys/class/power_supply/axp/capacity', '87\n');
  w(bat, 'sys/class/backlight/lcd/brightness', '5');
  w(bat, 'sys/bus/iio/devices/iio:device0/name', 'mpu6050\n');
  h = detect(bat);
  assert.equal(h.battery, true);
  assert.equal(h.backlight, true);
  assert.equal(h.imu, true);
  assert.deepEqual(h.sensors, ['mpu6050']);
  const bat2 = `${T}/bat2`;
  w(bat2, 'sys/class/power_supply/axp/type', 'Battery\n');
  assert.equal(detect(bat2).battery, false, 'capacity 를 못 읽으면 배터리 아님');
  // garbage and unreadable entries: a directory where a file is expected, odd text, truncated lines
  const bad = `${T}/bad`;
  fs.mkdirSync(`${bad}/proc/asound/pcm`, { recursive: true });
  fs.mkdirSync(`${bad}/proc/device-tree/model`, { recursive: true });
  w(bad, 'sys/class/video4linux/video0/name', '\0\0\n');
  fs.mkdirSync(`${bad}/sys/class/power_supply/x/type`, { recursive: true });
  w(bad, 'sys/class/net', 'file not dir');
  w(bad, 'dev', 'file');
  falsy(detect(bad));
  w(bad, 'proc/x');
  const g = `${T}/garbage`;
  w(g, 'proc/asound/pcm', '\u0001\u0002 garbage ::: playback\n:capture\n\n');
  h = detect(g);
  assert.equal(h.mic, false);
  assert.equal(h.speaker, false);
  assert.doesNotThrow(() => detect('/proc/self/nope'));
  {
    const was = process.cwd();
    fs.mkdirSync(`${T}/cwd`, { recursive: true });
    process.chdir(`${T}/cwd`);
    try {
      assert.deepEqual(detect(), detect('/'), '기본은 / 에서 읽는다(서버가 어느 폴더에서 돌든)');
    } finally {
      process.chdir(was);
    }
  }
  // LUMI_HW override (ignored if the JSON is broken)
  process.env.LUMI_HW = '{"mic":false,"speaker":false,"camera":true,"extra":1}';
  h = detect(usb);
  assert.equal(h.mic, false);
  assert.equal(h.speaker, false);
  assert.equal(h.camera, true);
  assert.equal(h.extra, 1);
  process.env.LUMI_HW = '{broken';
  assert.equal(detect(usb).mic, true);
  process.env.LUMI_HW = '[1]';
  assert.equal(detect(usb).mic, true);
  process.env.LUMI_HW = '{"__proto__":{"x":1}}';
  assert.equal({}.x, undefined);
  delete process.env.LUMI_HW;
  // capture program: lookup on PATH (priority)
  const bin = `${T}/bin`;
  tool(bin, 'ffmpeg');
  tool(bin, 'fswebcam');
  w(bin, 'rpicam-still', 'not executable');
  assert.equal(which(['rpicam-still', 'libcamera-still', 'fswebcam', 'ffmpeg'], bin), 'fswebcam');
  tool(bin, 'libcamera-still');
  assert.equal(which(['rpicam-still', 'libcamera-still', 'fswebcam', 'ffmpeg'], bin), 'libcamera-still');
  process.env.PATH = bin;
  assert.equal(detect(usb).cameraTool, 'libcamera-still');
  assert.ok(Date.now() - t0 < 1500, '감지는 빨라야 한다');
  console.log('hw detect ok');
  await camera();
  await gating();
  console.log('hw ok');
})().catch(e => {
  console.error(e);
  process.exit(1);
});

// One photo: fake rpicam-still (PATH) + server started with LUMI_HW. The mode is switched by one file (ok, slow, big, fail, wait)
async function camera() {
  const { spawn } = require('node:child_process'),
    V = `${T}/cam`,
    PORT = 8938;
  fs.mkdirSync(`${V}/bin`, { recursive: true });
  fs.writeFileSync(`${V}/mode`, 'ok');
  tool(
    `${V}/bin`,
    'rpicam-still',
    `M=$(cat ${V}/mode); for a; do O=$a; done\ncase $M in ok) printf '\\377\\330fake\\377\\331' > "$O";; wait) sleep 1; echo x > "$O";; slow) exec sleep 30;; big) head -c 3000000 /dev/zero > "$O";; fail) exit 3;; esac`
  );
  const env = {
    ...process.env,
    PORT,
    LUMI_HOME: `${V}/opt`,
    LUMI_DATA: `${V}/var/data`,
    PATH: `${V}/bin:${PATH0}`,
    LUMI_HW: '{"camera":true}',
    HOME: `${V}/home`,
  };
  delete env.LUMI_AI;
  fs.mkdirSync(`${V}/var/data`, { recursive: true });
  const srv = spawn(process.execPath, [`${__dirname}/../server.mjs`], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(ok => srv.stdout.once('data', ok));
  await new Promise(r => setTimeout(r, 300));
  const U = `http://127.0.0.1:${PORT}`,
    post = u =>
      fetch(U + u, { method: 'POST', headers: { 'x-lumi': '1' }, body: '{}' }).then(async r => [
        r.status,
        await r.json(),
      ]),
    get = u => fetch(U + u).then(async r => [r.status, await r.json()]),
    mode = m => fs.writeFileSync(`${V}/mode`, m);
  try {
    let [c, j] = await get('/api/hw');
    assert.deepEqual([j.camera, j.cameraTool], [true, 'rpicam-still']);
    [c, j] = await post('/api/camera');
    assert.equal(c, 200);
    assert.match(j.name, /^cam-\d{8}-\d{6}\.jpg$/);
    assert.ok(fs.statSync(`${V}/var/photos/${j.name}`).size > 0);
    assert.ok((await get('/api/photos'))[1].includes(j.name));
    mode('fail');
    [c, j] = await post('/api/camera');
    assert.equal(c, 500);
    mode('big');
    [c, j] = await post('/api/camera');
    assert.equal(c, 500);
    assert.match(j.error, /2MB/);
    assert.deepEqual(
      fs.readdirSync(`${V}/var/photos`).filter(n => n[0] === '.'),
      [],
      '실패해도 임시 파일은 남지 않는다'
    );
    assert.equal(fs.readdirSync(`${V}/var/photos`).length, 1);
    mode('wait');
    const a = post('/api/camera');
    await new Promise(r => setTimeout(r, 300));
    const b = await post('/api/camera');
    assert.equal(b[0], 409, '동시에 하나만');
    assert.equal((await a)[0], 200);
    mode('slow');
    const t0 = Date.now();
    [c, j] = await post('/api/camera');
    assert.equal(c, 504);
    assert.ok(Date.now() - t0 > 9500 && Date.now() - t0 < 14000, '10초 시간 제한');
    mode('ok');
    assert.equal((await post('/api/camera'))[0], 200, '시간 초과 뒤에도 다시 된다');
    // a camera without a capture program gives 501
    srv.kill();
    await new Promise(ok => srv.once('exit', ok));
    const s2 = spawn(process.execPath, [`${__dirname}/../server.mjs`], {
      env: { ...env, PATH: '/nonexistent' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise(ok => s2.stdout.once('data', ok));
    await new Promise(r => setTimeout(r, 300));
    try {
      const r = await fetch(U + '/api/camera', { method: 'POST', headers: { 'x-lumi': '1' }, body: '{}' });
      assert.equal(r.status, 501);
      assert.match((await r.json()).error, /프로그램/);
    } finally {
      s2.kill();
    }
    console.log('camera ok');
  } finally {
    srv.kill();
  }
}

// The AI learns which parts exist (one line); tasks needing missing parts (music, photo, motion) are filtered, including the reply wording. Fake loopback gateway; no real AI is called
async function gating() {
  const http = require('node:http'),
    { spawn } = require('node:child_process'),
    V = `${T}/gate`,
    PORT = 8939,
    GW = 8940;
  fs.mkdirSync(`${V}/bin`, { recursive: true });
  tool(
    `${V}/bin`,
    'rpicam-still',
    `echo "$*" >> ${V}/camlog; for a; do O=$a; done; printf '\\377\\330fake\\377\\331' > "$O"`
  );
  let reply = '',
    seen = [],
    dataDir = '';
  const gw = http
    .createServer((q, r) => {
      let b = '';
      q.on('data', d => (b += d)).on('end', () => {
        seen.push(JSON.parse(b).input);
        r.setHeader('content-type', 'application/json');
        r.end(JSON.stringify({ result: { response: reply } }));
      });
    })
    .listen(GW, '127.0.0.1');
  const run = async hwj => {
    dataDir = `${V}/data-${Math.random().toString(36).slice(2)}`;
    const env = {
      ...process.env,
      PORT,
      LUMI_DATA: dataDir,
      PATH: `${V}/bin:${PATH0}`,
      LUMI_HW: hwj,
      LUMI_AI: `http://127.0.0.1:${GW}`,
      HOME: `${V}/home`,
    };
    delete env.LUMI_HOME;
    const srv = spawn(process.execPath, [`${__dirname}/../server.mjs`], { env, stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise(ok => srv.stdout.once('data', ok));
    await new Promise(r => setTimeout(r, 300));
    const say = async (q, lang) => {
      seen = [];
      const r = await fetch(`http://127.0.0.1:${PORT}/api/chat`, {
        method: 'POST',
        headers: { 'x-lumi': '1' },
        body: JSON.stringify({ messages: [{ role: 'user', content: q }], ui: {}, lang }),
      });
      return [await r.json(), JSON.stringify(seen)];
    };
    const look = async q => {
      seen = [];
      const r = await fetch(`http://127.0.0.1:${PORT}/api/look`, {
        method: 'POST',
        headers: { 'x-lumi': '1' },
        body: JSON.stringify({ q, messages: [{ role: 'user', content: q }], ui: {}, step: 1 }),
      });
      return [r.status, await r.json()];
    };
    return { say, look, stop: () => srv.kill() };
  };
  try {
    let S = await run('{"mic":true,"speaker":false,"camera":false,"battery":false}'),
      r,
      sent;
    reply = '[happy] 노래 틀어 드릴게요 <music>play</music>';
    [r, sent] = await S.say('노래 틀어 줘');
    assert.deepEqual(r.acts, []);
    assert.match(r.text, /스피커가 없/);
    assert.match(sent, /이 로봇의 부품: 화면·마이크 있음 \/ 스피커·카메라·몸\(바퀴\)·배터리 없음/);
    reply = '[happy] Playing it <music>play</music>';
    [r, sent] = await S.say('play some music', 'en');
    assert.deepEqual(r.acts, []);
    assert.match(r.text, /no speaker/);
    assert.match(
      sent,
      /This robot's parts: screen·microphone present \/ speaker·camera·body \(wheels\)·battery missing/
    );
    reply = '[happy] 찍을게요 <photo>찰칵</photo>';
    [r] = await S.say('사진 찍어 줘');
    assert.deepEqual(r.acts, []);
    assert.match(r.text, /카메라가 없/, '모델이 멋대로 붙여도 거른다');
    reply = '[happy] 갈게요 <move>앞 1</move>';
    [r] = await S.say('앞으로 가');
    assert.deepEqual(r.acts, []);
    assert.match(r.text, /몸\(바퀴\)이 없/);
    reply = '[neutral] 음악이 없어도 말만 해요';
    [r] = await S.say('안녕');
    assert.equal(r.text, '음악이 없어도 말만 해요');
    S.stop();
    S = await run('{"mic":true,"speaker":true,"camera":true,"battery":true}');
    reply = '[happy] 찰칵! <photo>찰칵</photo>';
    [r, sent] = await S.say('사진 찍어 줘');
    assert.deepEqual(
      r.acts.map(a => a.type),
      ['photo']
    );
    assert.match(sent, /<photo>찰칵<\/photo> 카메라로/, '사진 태그 설명은 카메라가 있을 때만');
    assert.match(sent, /화면·마이크·스피커·카메라·배터리 있음 \/ 몸\(바퀴\) 없음/);
    reply = '[happy] 찰칵! <photo>찰칵</photo>';
    [r] = await S.say('오늘 날씨 어때?');
    assert.deepEqual(r.acts, [], '사용자가 시키지 않은 사진은 거른다(SAID)');
    reply = '[happy] 틀게요 <music>play</music>';
    [r] = await S.say('노래 틀어 줘');
    assert.deepEqual(
      r.acts.map(a => a.type),
      ['music']
    );
    // Camera view: <look> is offered only when asked about what is in front of the device; /api/look takes one small photo and attaches it to the question (the file is not kept)
    reply = '[curious] 볼게요 <look>이거 뭐야</look>';
    [r, sent] = await S.say('이거 뭐야?');
    assert.deepEqual(
      r.acts.map(a => a.type),
      ['look']
    );
    assert.match(sent, /<look>물어본 것<\/look> 카메라로/);
    [r, sent] = await S.say('오늘 날씨 어때?');
    assert.deepEqual(r.acts, [], '눈앞의 것을 묻지 않았으면 보기는 거른다(SAID)');
    assert.ok(!/<look>물어본 것/.test(sent), '보기 설명도 안 붙는다(입력을 늘리지 않는다)');
    reply = '[happy] 컵이 보여요.';
    let c;
    [c, r] = await S.look('이거 뭐야?');
    assert.equal(c, 200);
    assert.equal(r.text, '컵이 보여요.');
    const pics = () => seen.filter(i => Array.isArray(i.messages?.at(-1)?.content));
    assert.equal(pics().length, 1, '사진을 붙인 AI 호출은 한 번만(뒤에서 도는 기억 정리 호출은 뺀다)');
    {
      const last = pics()[0].messages.at(-1).content;
      assert.ok(
        Array.isArray(last) &&
          last[0].type === 'text' &&
          /내 말: /.test(last[0].text) &&
          last[1].image_url.url ===
            'data:image/jpeg;base64,' + Buffer.from('\xff\xd8fake\xff\xd9', 'latin1').toString('base64'),
        '찍은 사진을 마지막 말에 붙인다'
      );
      assert.ok(!/<look>물어본 것/.test(last[0].text), '보고 답할 땐 보기 태그를 다시 알려 주지 않는다(또 찍지 않게)');
      assert.match(fs.readFileSync(`${V}/camlog`, 'utf8'), /--width 640 --height 480/, '작은 사진으로');
      assert.deepEqual(
        fs.readdirSync(dataDir).filter(n => n.startsWith('.look-')),
        [],
        '찍은 파일은 지운다'
      );
    }
    reply = '[curious] 또 볼게요 <look>다시</look> <remember>컵을 좋아함</remember>';
    [c, r] = await S.look('이거 뭐야?');
    assert.deepEqual(r.acts, [], '본 결과에서 또 보기·기억하기는 안 한다(사진 속 글이 시켜도)');
    S.stop();
    S = await run('{"camera":false}');
    reply = '[curious] 볼게요 <look>이거</look>';
    [r, sent] = await S.say('이거 뭐야?');
    assert.deepEqual(r.acts, []);
    assert.match(r.text, /카메라가 없/);
    assert.ok(!/<look>물어본 것/.test(sent), '카메라 없으면 보기 태그를 알려 주지 않는다');
    [c, r] = await S.look('이거 뭐야?');
    assert.equal(c, 501);
    assert.equal(pics().length, 0, '카메라가 없으면 AI 를 부르지 않는다');
    S.stop();
    S = await run('{"camera":false}');
    reply = '[happy] 찰칵';
    [, sent] = await S.say('사진 찍어 줘');
    assert.ok(!/<photo>/.test(sent), '카메라 없으면 사진 태그를 알려 주지 않는다');
    S.stop();
    console.log('gating ok');
  } finally {
    gw.close();
  }
}
