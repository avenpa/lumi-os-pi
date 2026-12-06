// Device link (srv/link.mjs): a fake site (/api/dev/thing) and a fake control channel (WebSocket server) cover hello, tool calls, receiving commands, reconnecting, a new key after 401, and stopping when unlinked. node test/link.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
process.env.LUMI_DATA = '/dev/shm/lumi-link-test/data';
fs.mkdirSync(process.env.LUMI_DATA, { recursive: true });
const { startLink, stopLink, linkPoll, linkReset } = await import('../srv/link.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 3000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const v = await f();
    if (v) return v;
    await sleep(10);
  }
  throw new Error('timeout: ' + f);
};

// ---- fake channel server (frames come from the server side, so no masking)
const frame = (op, p = Buffer.alloc(0)) => {
  const n = p.length;
  return Buffer.concat([n < 126 ? Buffer.from([128 | op, n]) : Buffer.from([128 | op, 126, n >> 8, n & 255]), p]);
};
const conns = [];
let tokens = new Set(['t1']),
  thingCalls = [],
  nextToken = 't1',
  refuse = false;
const wss = http.createServer();
wss.on('upgrade', (req, sock) => {
  const auth = req.headers.authorization,
    good = tokens.has((auth || '').replace('Bearer ', ''));
  if (!good || refuse) {
    sock.end('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n');
    conns.push({ rejected: auth });
    return;
  }
  sock.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      crypto
        .createHash('sha1')
        .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64') +
      '\r\n\r\n'
  );
  const c = {
    headers: req.headers,
    got: [],
    sock,
    send: o => sock.write(frame(1, Buffer.from(JSON.stringify(o)))),
    pings: 0,
  };
  conns.push(c);
  let buf = Buffer.alloc(0);
  sock.on('data', d => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 6) return;
      const op = buf[0] & 15;
      let n = buf[1] & 127,
        o = 2;
      if (n === 126) {
        n = buf.readUInt16BE(2);
        o = 4;
      }
      if (buf.length < o + 4 + n) return;
      const m = buf.subarray(o, o + 4),
        p = Buffer.from(buf.subarray(o + 4, o + 4 + n));
      for (let i = 0; i < n; i++) p[i] ^= m[i & 3];
      buf = buf.subarray(o + 4 + n);
      if (op === 1) c.got.push(JSON.parse(p.toString()));
      else if (op === 9) {
        c.pings++;
        sock.write(frame(10, p));
      } else if (op === 8) {
        sock.end(frame(8, p.subarray(0, 2)));
      }
    }
  });
  sock.on('error', () => {});
});
await new Promise(r => wss.listen(0, '127.0.0.1', r));
const WP = wss.address().port;
const site = http.createServer(async (req, res) => {
  const b = await new Promise(ok => {
    const a = [];
    req.on('data', d => a.push(d));
    req.on('end', () => ok(Buffer.concat(a)));
  });
  thingCalls.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(b || '{}') });
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: true, id: 'thing-uuid-1', token: nextToken, ctl: `ws://127.0.0.1:${WP}/xiaozhi/ctl/` }));
});
await new Promise(r => site.listen(0, '127.0.0.1', r));
let linked = { token: 'sealed-0123456789abcdefghij' },
  otaCalls = 0,
  spkOn = true,
  bodyR = null,
  syncs = 0;
startLink({
  base: `http://127.0.0.1:${site.address().port}`,
  auth: () => linked,
  terms: () => false,
  osh: async () => ({}),
  rid: () => 'ROBOTKEY0123456789',
  name: () => '콩이',
  speaker: () => spkOn,
  robot: () => bodyR,
  sync: () => {
    syncs++;
  },
  idle: 50,
  ping: 100,
  dead: 5000,
  scale: 0.002,
  ota: async () => {
    otaCalls++;
  },
});
const poll = q => linkPoll(new URLSearchParams(q));
const rpc = (c, name, args = {}, id = 7) => {
  c.send({ type: 'mcp', payload: { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } } });
  return until(() => c.got.find(m => m.type === 'mcp' && m.payload.id === id)).then(m => m.payload);
};
let ok = 0;
const t = async (n, f) => {
  await f();
  ok++;
  console.log('ok', n);
};
try {
  await t('열쇠 받기·hello(kind pi, caps, ver, 헤더 셋)', async () => {
    const c = await until(() => conns.find(x => x.got));
    await until(() => c.got.length);
    assert.equal(thingCalls[0].url, '/api/dev/thing');
    assert.equal(thingCalls[0].auth, 'Bearer ' + linked.token);
    assert.deepEqual(thingCalls[0].body, { id: 'ROBOTKEY0123456789', name: '콩이' });
    assert.equal(c.headers.authorization, 'Bearer t1');
    assert.equal(c.headers['client-id'], 'thing-uuid-1');
    assert.equal(c.headers['protocol-version'], '1');
    const h = c.got[0];
    assert.equal(h.type, 'hello');
    assert.equal(h.lumi, 1);
    assert.equal(h.kind, 'pi');
    assert.deepEqual(h.caps, ['web', 'say', 'update', 'sync', 'brightness', 'volume']);
    assert.equal(h.state, 'idle');
    assert.match(h.ver, /^\d+\.\d+\.\d+|dev$/);
  });
  const c = conns.find(x => x.got);
  await t('화면 상태가 바뀌면 state 를 보내고, 묻는 쪽은 on=true', async () => {
    assert.equal(poll('s=listening&vol=40&bri=80').on, true);
    await until(() => c.got.some(m => m.type === 'state' && m.state === 'listening'));
    poll('s=speaking&vol=40&bri=80');
    await until(() => c.got.some(m => m.state === 'speaking'));
    poll('s=idle&vol=40&bri=80');
    await until(() => c.got.filter(m => m.type === 'state').length === 3);
  });
  await t('도구 호출: get_device_status / face.show / face.look / 모르는 것', async () => {
    const st = await rpc(c, 'self.get_device_status');
    assert.equal(st.jsonrpc, '2.0');
    assert.equal(st.result.isError, false);
    const j = JSON.parse(st.result.content[0].text);
    assert.equal(j.volume, 40);
    assert.equal(j.brightness, 80);
    assert.equal(j.state, 'idle');
    assert.equal(j.kind, 'pi');
    assert.equal((await rpc(c, 'self.face.show', { expression: 'happy' }, 8)).result.isError, false);
    assert.deepEqual(poll('s=idle').cmds, [{ t: 'face', x: 'happy' }]);
    assert.equal((await rpc(c, 'self.face.show', { expression: 'nope' }, 9)).result.isError, true);
    await rpc(c, 'self.face.look', { x: 500, y: -20 }, 10);
    assert.deepEqual(poll('s=idle').cmds, [{ t: 'look', x: 100, y: -20 }]);
    assert.equal((await rpc(c, 'self.nothing', {}, 11)).error.code, -32601);
    c.send({ type: 'mcp', payload: { jsonrpc: '2.0', id: 99, method: 'tools/list', params: {} } });
    const tl = await until(() => c.got.find(m => m.type === 'mcp' && m.payload?.id === 99));
    const vol = tl.payload.result.tools.find(x => x.name === 'self.audio_speaker.set_volume');
    assert.deepEqual(vol.inputSchema, {
      type: 'object',
      properties: { volume: { type: 'integer', minimum: 0, maximum: 100 } },
      required: ['volume'],
    });
    assert.ok(vol.description);
    assert.ok(
      tl.payload.result.tools
        .find(x => x.name === 'self.face.show')
        .inputSchema.properties.expression.enum.includes('wink'),
      'tools/list: 웹·모델이 쓸 인자 모양'
    );
  });
  await t('소리·밝기: 화면이 값을 알려 주면 그때 대답(설정 화면과 같은 값)', async () => {
    const p = rpc(c, 'self.audio_speaker.set_volume', { volume: 55 }, 12);
    await sleep(50);
    assert.deepEqual(poll('s=idle&vol=40&bri=80').cmds, [{ t: 'vol', v: 55 }]);
    poll('s=idle&vol=55&bri=80');
    const r = await p;
    assert.equal(r.result.isError, false);
    assert.equal(r.result.content[0].text, 'true');
    const p2 = rpc(c, 'self.screen.set_brightness', { brightness: 30 }, 13);
    await sleep(50);
    poll('s=idle&vol=55&bri=80');
    poll('s=idle&vol=55&bri=30');
    assert.equal((await p2).result.isError, false);
    const p3 = rpc(c, 'self.screen.set_brightness', { brightness: 0 }, 14);
    await sleep(50);
    assert.deepEqual(
      poll('s=idle&vol=55&bri=30').cmds,
      [{ t: 'bri', v: 10 }],
      '밝기는 10 밑으로 안 내린다(화면 설정과 같음)'
    );
    poll('s=idle&vol=55&bri=10');
    await p3;
  });
  await t('talk · say · web · update 가 화면으로/OTA 로', async () => {
    c.send({ type: 'talk' });
    c.send({ type: 'say', text: '안녕하세요', mood: 'happy' });
    c.send({ type: 'say', text: '', mood: 'happy' });
    c.send({ type: 'web', what: 'typing' });
    c.send({ type: 'web', what: 'reply', mood: 'smile', text: '글은 버린다' });
    c.send({ type: 'web', what: 'bogus' });
    c.send({ type: 'web', what: 'idle' });
    c.send({ type: 'update' });
    await until(() => otaCalls === 1);
    const cmds = poll('s=idle').cmds;
    assert.deepEqual(cmds, [
      { t: 'talk' },
      { t: 'say', text: '안녕하세요', mood: 'happy' },
      { t: 'web', what: 'typing' },
      { t: 'web', what: 'reply', mood: 'smile' },
      { t: 'web', what: 'idle' },
    ]);
  });
  await t(
    '설정(말로 모든 설정): tools/list 에 모양, 화면이 저장한 값을 읽고서 대답, 틀린 값은 거절, status 에 보임, 잘 시간 끄기',
    async () => {
      const SET = process.env.LUMI_DATA + '/setup.json',
        put = o => {
          fs.writeFileSync(SET + '.tmp', JSON.stringify(o));
          fs.renameSync(SET + '.tmp', SET);
        },
        got = () => JSON.parse(fs.readFileSync(SET, 'utf8'));
      put({ font: 1, bot: '콩이' });
      c.send({ type: 'mcp', payload: { jsonrpc: '2.0', id: 30, method: 'tools/list', params: {} } });
      const ts = (await until(() => c.got.find(m => m.type === 'mcp' && m.payload?.id === 30))).payload.result.tools;
      assert.deepEqual(ts.find(x => x.name === 'self.screen.set_text_size').inputSchema, {
        type: 'object',
        properties: { text_size: { type: 'integer', minimum: 0, maximum: 3 } },
        required: ['text_size'],
      });
      assert.ok(
        ts.length <= 40 &&
          ts.every(
            x => /^self\.[\w.]{1,60}$/.test(x.name) && x.description && JSON.stringify(x.inputSchema).length < 2048
          ),
        '서버 한도 안(40개·이름·2KB)'
      );
      assert.ok(
        !ts.some(x =>
          /wifi|network|reset|reboot|firmware|\bota\b|_ota|factory|token|[._]lock|password|update/i.test(x.name)
        ),
        '위험한 설정은 없다'
      );
      const face = setInterval(() => {
        for (const m of poll('s=idle&vol=55&bri=10').cmds)
          if (m.t === 'set') {
            const o = got();
            if (m.v === 'off') {
              delete o.sleep;
              delete o.wake;
            } else o[m.k] = m.v;
            put(o);
          }
      }, 100); // fake screen: stores the received settings (apps.cpp setDo)
      try {
        const say = async (name, args, id) => (await rpc(c, name, args, id)).result;
        assert.equal((await say('self.screen.set_text_size', { text_size: 3 }, 31)).content[0].text, 'true');
        assert.equal(got().font, 3);
        assert.equal(
          (await say('self.screen.set_text_size', { text_size: 9 }, 32)).isError,
          true,
          '범위 밖은 잘라 넣지 않고 거절'
        );
        assert.equal(got().font, 3);
        assert.equal(
          (await say('self.voice.set_talk_first', { talk_first: 'sometimes' }, 33)).isError,
          true,
          '모르는 값은 거절'
        );
        assert.equal((await say('self.screen.set_subtitles', { subtitles: 'false' }, 34)).isError, false);
        assert.equal(got().sub, false);
        assert.equal((await say('self.night.set_sleep', { sleep: '7:05' }, 35)).isError, false);
        assert.equal(got().sleep, '07:05', 'HH:MM 로 맞춰 보냄');
        assert.equal((await say('self.night.set_wake', { wake: '25:00' }, 36)).isError, true);
        assert.equal((await say('self.robot.set_name', { name: '  루미\n짱 ' }, 37)).isError, false);
        assert.equal(got().bot, '루미 짱', '줄바꿈·앞뒤 빈칸 정리');
        assert.equal((await say('self.screen.set_language', { language: 'en' }, 38)).isError, false);
        assert.equal(got().lang, 'en');
        const st = JSON.parse((await say('self.get_device_status', {}, 39)).content[0].text);
        assert.deepEqual(
          {
            t: st.text_size,
            s: st.subtitles,
            sl: st.sleep,
            n: st.name,
            tf: st.talk_first,
            u: st.user_name,
            l: st.language,
            v: st.volume,
          },
          { t: 3, s: false, sl: '07:05', n: '루미 짱', tf: 'need', u: null, l: 'en', v: 55 },
          '정하지 않은 것은 화면 기본값, 이름 없음은 null'
        );
        assert.equal((await say('self.night.set_wake', { wake: 'off' }, 40)).isError, false);
        assert.equal(got().sleep, undefined, '잘 시간 끄기 = 둘 다 지움');
        assert.equal(
          (await say('self.screen.set_text_size', { text_size: 3 }, 41)).content[0].text,
          'true',
          '이미 그 값이면 바로'
        );
      } finally {
        clearInterval(face);
      }
    }
  );
  await t('몸 훑기·지금 상태·눈 색·날씨 지역·몸(바퀴)·몸마다 다른 목록·눈을 못 바꿀 땐 바르게·sync', async () => {
    const SET = process.env.LUMI_DATA + '/setup.json',
      put = o => {
        fs.writeFileSync(SET + '.tmp', JSON.stringify(o));
        fs.renameSync(SET + '.tmp', SET);
      },
      got = () => JSON.parse(fs.readFileSync(SET, 'utf8'));
    let q = 's=idle&vol=55&bri=10';
    const face = setInterval(() => {
      for (const m of poll(q).cmds)
        if (m.t === 'set') {
          const o = got();
          if (m.k === 'eye' && m.v === 'default') delete o.eye;
          else if (m.k === 'place') o.loc = { name: m.v + '광역시', lat: 35.18, lon: 129.08 };
          else o[m.k] = m.v;
          put(o);
        }
    }, 100); // fake screen (apps.cpp setDo: place is looked up and stored as loc)
    const say = async (name, args, id) => (await rpc(c, name, args, id)).result,
      list = async id => {
        c.send({ type: 'mcp', payload: { jsonrpc: '2.0', id, method: 'tools/list', params: {} } });
        return (await until(() => c.got.find(m => m.type === 'mcp' && m.payload?.id === id))).payload.result.tools;
      };
    try {
      const sc = JSON.parse((await say('self.robot.scan', {}, 50)).content[0].text);
      assert.ok(sc.cpu.cores > 0 && sc.ram_mb > 0 && sc.parts && sc.body === null && sc.lumi, '훑기: 보드·부품·몸');
      assert.ok(!/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(JSON.stringify(sc)), '훑기에 IP 없음');
      const sy = JSON.parse((await say('self.system.get_stats', {}, 51)).content[0].text);
      assert.ok(
        sy.memory.total_mb > 0 &&
          Array.isArray(sy.cpu.cores_pct) &&
          Array.isArray(sy.top) &&
          typeof sy.power_note === 'string',
        '지금 상태: CPU·메모리·많이 쓰는 프로그램·전력(못 재면 그렇다고)'
      );
      assert.equal((await say('self.screen.set_eye_color', { eye_color: '#3B82F6' }, 52)).isError, false);
      assert.equal(got().eye, '#3b82f6');
      assert.equal(
        (await say('self.screen.set_eye_color', { eye_color: 'blue' }, 53)).isError,
        true,
        '#rrggbb 가 아니면 거절'
      );
      assert.equal(JSON.parse((await say('self.get_device_status', {}, 54)).content[0].text).eye_color, '#3b82f6');
      assert.equal((await say('self.screen.set_eye_color', { eye_color: 'default' }, 55)).isError, false);
      assert.equal(got().eye, undefined);
      assert.equal(
        JSON.parse((await say('self.get_device_status', {}, 56)).content[0].text).eye_color,
        'default',
        '기본도 값으로(되돌리기를 만들 수 있게)'
      );
      assert.equal((await say('self.voice.set_voice_lang', { dvoice: 'en' }, 75)).isError, false);
      assert.equal(got().dvoice, 'en');
      assert.equal(
        JSON.parse((await say('self.get_device_status', {}, 76)).content[0].text).dvoice,
        'en',
        '말 답 영어(웹·ESP 와 같은 setup.dvoice)'
      );
      const pl = await say('self.weather.set_place', { weather_place: '부산' }, 57);
      assert.equal(pl.isError, false);
      assert.equal(pl.content[0].text, 'true (found: 부산광역시)');
      assert.equal(got().loc.name, '부산광역시');
      assert.equal(
        JSON.parse((await say('self.get_device_status', {}, 58)).content[0].text).weather_place,
        '부산광역시'
      );
      assert.equal(
        (await say('self.weather.set_place', { weather_place: '부산 광역시' }, 59)).content[0].text,
        'true',
        '같은 곳이면 바로'
      );
      assert.equal(
        (await say('self.weather.set_place', { weather_place: '부산' }, 74)).content[0].text,
        'true',
        '찾은 이름에 든 말이어도 바로'
      );
      let ts = await list(60);
      assert.ok(!ts.some(x => x.name.startsWith('self.body.')), '몸이 없으면 몸 도구 없음');
      assert.ok(ts.some(x => x.name === 'self.robot.scan') && ts.some(x => x.name === 'self.system.get_stats'));
      spkOn = false;
      ts = await list(61);
      assert.ok(!ts.some(x => x.name.startsWith('self.audio_speaker.')), '스피커가 없으면 소리 도구 없음');
      assert.equal((await rpc(c, 'self.audio_speaker.set_volume', { volume: 5 }, 62)).error.code, -32601);
      spkOn = true;
      const sent = [];
      bodyR = {
        caps: { drive: true, led: true, servos: ['head'] },
        ai: false,
        info: () => ({
          driver: 'sim',
          caps: bodyR.caps,
          maxSpeed: 0.5,
          estop: false,
          ai: bodyR.ai,
          state: { connected: true },
        }),
        cmd: c2 => {
          sent.push(c2);
          return { ok: true };
        },
      };
      ts = await list(63);
      assert.deepEqual(
        ts
          .filter(x => x.name.startsWith('self.body.'))
          .map(x => x.name)
          .sort(),
        ['self.body.move', 'self.body.move_joint', 'self.body.set_led', 'self.body.stop']
      );
      assert.deepEqual(ts.find(x => x.name === 'self.body.move_joint').inputSchema.properties.joint.enum, ['head']);
      assert.equal(
        (await say('self.body.move', { direction: 'forward', seconds: 1.5 }, 64)).isError,
        true,
        '몸 설정이 AI 움직임을 안 허락하면 거절'
      );
      assert.equal(sent.length, 0);
      bodyR.ai = true;
      assert.equal((await say('self.body.move', { direction: 'forward', seconds: 1.5 }, 65)).isError, false);
      assert.deepEqual(sent.at(-1), { t: 'drive', lin: 0.5, ang: 0, ms: 1500 });
      assert.equal(
        (await say('self.body.move', { direction: 'left', seconds: 9 }, 66)).isError,
        true,
        '5초 넘게는 안 됨'
      );
      assert.equal((await say('self.body.move', { direction: 'up', seconds: 1 }, 67)).isError, true);
      assert.equal((await say('self.body.stop', {}, 68)).isError, false);
      assert.deepEqual(sent.at(-1), { t: 'stop' });
      assert.equal(JSON.parse((await say('self.robot.scan', {}, 69)).content[0].text).body.driver, 'sim');
      bodyR = null;
      c.send({ type: 'mcp', payload: { jsonrpc: '2.0', id: 70, method: 'tools/list', params: {} } });
      q = 's=idle&vol=55&bri=10&app=1';
      await sleep(250);
      const fs1 = await say('self.face.show', { expression: 'happy' }, 71);
      assert.equal(fs1.isError, true);
      assert.match(fs1.content[0].text, /app is open/, '앱이 열려 있으면 그렇다고(전엔 true)');
      q = 's=idle&vol=55&bri=10&dark=1';
      await sleep(250);
      assert.equal(JSON.parse((await say('self.get_device_status', {}, 72)).content[0].text).screen, 'asleep');
      assert.equal(
        (await say('self.face.show', { expression: 'happy' }, 73)).isError,
        false,
        '잠든 화면은 화면이 깨워서 보여 준다'
      );
      c.send({ type: 'follow', on: false });
      await until(() => {
        try {
          return JSON.parse(fs.readFileSync(process.env.LUMI_DATA + '/follow.json', 'utf8')).on === false;
        } catch {
          return false;
        }
      });
      assert.equal(
        JSON.parse((await say('self.get_device_status', {}, 77)).content[0].text).follow_web,
        false,
        '웹과 같은 설정 쓰기: 끔'
      );
      c.send({ type: 'follow', on: true });
      await until(() => JSON.parse(fs.readFileSync(process.env.LUMI_DATA + '/follow.json', 'utf8')).take === true);
      assert.equal(
        JSON.parse((await say('self.get_device_status', {}, 78)).content[0].text).follow_web,
        true,
        '다시 켜면 다음 맞추기는 받기만(take)'
      );
      const n0 = syncs;
      c.send({ type: 'sync' });
      c.send({ type: 'sync' });
      await until(() => syncs > n0);
      await sleep(100);
      assert.equal(syncs, n0 + 1, 'sync: 바로 맞추기(2초에 한 번까지)');
    } finally {
      clearInterval(face);
    }
  });
  await t(
    '내부 설정(성능 모드·보드 불빛·화면 돌리기): 도우미가 있을 때만 목록에, 진짜 도우미(가짜 sysfs)로 바꾸고 다시 읽어 확인',
    async () => {
      const { spawn } = await import('node:child_process'),
        net = await import('node:net'),
        os = await import('node:os'),
        path = await import('node:path');
      const say = async (name, args, id) => (await rpc(c, name, args, id)).result,
        list = async id => {
          c.send({ type: 'mcp', payload: { jsonrpc: '2.0', id, method: 'tools/list', params: {} } });
          return (await until(() => c.got.find(m => m.type === 'mcp' && m.payload.id === id))).payload.result.tools;
        };
      const R = fs.mkdtempSync(path.join(os.tmpdir(), 'ltune-')),
        w = (f, x) => {
          fs.mkdirSync(path.dirname(R + f), { recursive: true });
          fs.writeFileSync(R + f, x);
        },
        r = f => fs.readFileSync(R + f, 'utf8').trim();
      w(
        '/sys/devices/system/cpu/cpufreq/policy0/scaling_available_governors',
        'ondemand powersave performance schedutil\n'
      );
      w('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor', 'ondemand\n');
      w('/sys/class/leds/ACT/trigger', 'none [mmc0] default-on\n');
      w('/sys/class/leds/ACT/brightness', '0\n');
      w('/etc/lumi.conf', 'ROTATE=auto\nSCALE=auto\n');
      process.env.LUMI_TUNE = path.join(R, 'tune.sock');
      assert.ok(
        !(await list(80)).some(x => x.name.startsWith('self.system.set_')),
        '도우미가 없으면(PC·옛 이미지) 내부 설정 도구 없음'
      );
      const HELPER = new URL('../os/files/usr/lib/lumi/tune', import.meta.url).pathname; // one helper per connection, like systemd Accept=yes
      const srv = net.createServer(sock => {
        const h = spawn('bash', [HELPER], {
          env: { PATH: process.env.PATH, LUMI_TUNE_ROOT: R },
          stdio: ['pipe', 'pipe', 'ignore'],
        });
        sock.pipe(h.stdin);
        h.stdout.pipe(sock);
        sock.on('error', () => {});
      });
      await new Promise(ok => srv.listen(process.env.LUMI_TUNE, ok));
      try {
        const ts = await list(81);
        for (const n of [
          'self.system.get_config',
          'self.system.set_power_mode',
          'self.system.set_status_light',
          'self.system.set_screen_rotation',
        ])
          assert.ok(
            ts.some(x => x.name === n),
            n
          );
        assert.deepEqual(ts.find(x => x.name === 'self.system.set_power_mode').inputSchema.properties.mode.enum, [
          'performance',
          'balanced',
          'powersave',
        ]);
        let g = JSON.parse((await say('self.system.get_config', {}, 82)).content[0].text);
        assert.deepEqual(
          [g.power_mode, g.cpu_governor, g.status_light, g.screen_rotation],
          ['balanced', 'ondemand', 'on', 'auto']
        );
        assert.equal((await say('self.system.set_power_mode', { mode: 'performance' }, 83)).content[0].text, 'true');
        assert.equal(
          r('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor'),
          'performance',
          '성능 모드 = CPU 거버너 performance'
        );
        assert.equal((await say('self.system.set_power_mode', { mode: 'turbo' }, 84)).isError, true);
        assert.equal((await say('self.system.set_status_light', { on: false }, 85)).content[0].text, 'true');
        assert.equal(r('/sys/class/leds/ACT/trigger'), 'none');
        assert.equal((await say('self.system.set_screen_rotation', { rotation: '180' }, 86)).content[0].text, 'true');
        assert.match(r('/etc/lumi.conf'), /^ROTATE=180$/m);
        assert.equal((await say('self.system.set_screen_rotation', { rotation: 45 }, 87)).isError, true);
        g = JSON.parse((await say('self.system.get_config', {}, 88)).content[0].text);
        assert.deepEqual([g.power_mode, g.status_light, g.screen_rotation], ['performance', 'off', '180']);
        fs.rmSync(R + '/sys/devices/system/cpu/cpufreq', { recursive: true });
        const nb = await say('self.system.set_power_mode', { mode: 'balanced' }, 89);
        assert.equal(nb.isError, true);
        assert.match(nb.content[0].text, /cannot/, '못 바꾸는 보드면 그렇다고');
      } finally {
        srv.close();
        delete process.env.LUMI_TUNE;
        fs.rmSync(R, { recursive: true, force: true });
      }
    }
  );
  await t('keep-alive ping 을 보낸다', async () => {
    await until(() => c.pings >= 1);
  });
  await t('끊기면 다시 붙는다', async () => {
    const n = conns.length;
    c.sock.destroy();
    await until(() => conns.length > n && conns.at(-1).got?.length);
    assert.equal(conns.at(-1).got[0].type, 'hello');
  });
  await t(
    '같은 열쇠로 다른 곳이 붙어 4001(replaced)로 닫히면 1분 쉬고 붙는다(둘이 서로 끊지 않게), hello 에 켤 때마다 새 boot',
    async () => {
      const live = conns.at(-1),
        boot = live.got[0].boot;
      assert.match(boot, /^[0-9a-f]{12}$/);
      const n = conns.length,
        p = Buffer.alloc(2);
      p.writeUInt16BE(4001);
      live.sock.write(frame(8, p));
      await sleep(70);
      assert.equal(conns.length, n, '보통(10ms)보다 오래 쉰다');
      await until(() => conns.length > n && conns.at(-1).got?.length, 2000);
      assert.equal(conns.at(-1).got[0].boot, boot, '같은 프로그램이면 boot 그대로');
    }
  );
  await t('401 이면 새 열쇠를 받아 붙는다', async () => {
    const n = conns.length,
      calls = thingCalls.length;
    tokens = new Set(['t2']);
    nextToken = 't2';
    conns.at(-1).sock.destroy();
    await until(() => conns.slice(n).some(x => x.got?.length));
    const rej = conns.slice(n).filter(x => x.rejected);
    assert.ok(rej.length >= 1, '옛 열쇠는 거절당했고');
    assert.ok(thingCalls.length > calls, '새 열쇠를 받아');
    assert.equal(conns.at(-1).headers.authorization, 'Bearer t2');
  });
  await t('연결이 풀리면 줄을 닫고 쉰다', async () => {
    const live = conns.at(-1);
    linked = null;
    await until(() => live.sock.destroyed || live.sock.writableEnded, 2000);
    const n = conns.length,
      calls = thingCalls.length;
    await sleep(400);
    assert.equal(conns.length, n);
    assert.equal(thingCalls.length, calls);
    assert.equal(poll('s=idle').on, false);
    linked = { token: 'sealed-0123456789abcdefghij' };
    await until(() => conns.length > n && conns.at(-1).got?.length, 3000);
  });
  console.log(`통과 ${ok}`);
  stopLink();
  wss.close();
  site.close();
  setTimeout(() => process.exit(0), 100);
} catch (e) {
  console.error('실패', e);
  process.exit(1);
}
