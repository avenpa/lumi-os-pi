// Smart-home tests (fake Home Assistant, no AI): node home.test.cjs
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  http = require('node:http'),
  os = require('node:os'),
  path = require('node:path');
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.test-token-0123456789.abcdefghij',
  D = fs.mkdtempSync(path.join(os.tmpdir(), 'lumi-home-'));
const S0 = () => [
  {
    entity_id: 'light.living',
    state: 'on',
    attributes: { friendly_name: '거실 조명', supported_color_modes: ['brightness'], brightness: 128 },
  },
  {
    entity_id: 'light.stand',
    state: 'off',
    attributes: { friendly_name: '거실 스탠드', supported_color_modes: ['onoff'] },
  },
  {
    entity_id: 'light.bed',
    state: 'on',
    attributes: { friendly_name: '침실 조명', supported_color_modes: ['color_temp'], brightness: 255 },
  },
  { entity_id: 'switch.plug', state: 'off', attributes: { friendly_name: '책상 플러그' } },
  {
    entity_id: 'climate.ac',
    state: 'cool',
    attributes: {
      friendly_name: '에어컨',
      temperature: 24,
      current_temperature: 26.5,
      min_temp: 18,
      max_temp: 30,
      target_temp_step: 1,
    },
  },
  {
    entity_id: 'cover.curtain',
    state: 'open',
    attributes: { friendly_name: '거실 커튼', current_position: 100, device_class: 'curtain' },
  },
  { entity_id: 'cover.garage', state: 'closed', attributes: { friendly_name: '차고문', device_class: 'garage' } },
  { entity_id: 'lock.front', state: 'locked', attributes: { friendly_name: '현관문' } },
  { entity_id: 'alarm_control_panel.home', state: 'armed_away', attributes: { friendly_name: '경보' } },
  { entity_id: 'fan.fan', state: 'unavailable', attributes: { friendly_name: '선풍기' } },
  { entity_id: 'scene.movie', state: '2026-01-01T00:00:00', attributes: { friendly_name: '영화' } },
  { entity_id: 'sensor.temp', state: '21', attributes: { friendly_name: '온도 센서' } },
];
const AREA = { 'light.living': '거실', 'light.stand': '거실', 'cover.curtain': '거실', 'light.bed': '침실' };
(async () => {
  const { createHome, toItem, service, flagsOf, page } = await import('../srv/home.mjs');
  let states = S0(),
    calls = [],
    withAreas = true,
    down = false;
  const ha = http.createServer((req, res) => {
    let b = '';
    req.on('data', d => (b += d));
    req.on('end', () => {
      if (down) return req.socket.destroy();
      if (req.headers.authorization !== 'Bearer ' + TOKEN) {
        res.writeHead(401);
        return res.end('401: Unauthorized');
      }
      const J = (c, o) => {
        res.writeHead(c, { 'content-type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (req.url === '/api/') return J(200, { message: 'API running.' });
      if (req.url === '/api/states') return J(200, states);
      if (req.url === '/api/template') {
        if (!withAreas) return J(400, { message: 'no' });
        res.writeHead(200, { 'content-type': 'text/plain' });
        return res.end(JSON.stringify(AREA));
      }
      const m = /^\/api\/services\/([a-z_]+)\/([a-z_]+)$/.exec(req.url);
      if (m && req.method === 'POST') {
        const j = JSON.parse(b || '{}');
        calls.push([m[1] + '/' + m[2], j]);
        const s = states.find(x => x.entity_id === j.entity_id);
        if (s) {
          if (m[2] === 'turn_on') {
            s.state = 'on';
            if (j.brightness_pct) s.attributes.brightness = Math.round(j.brightness_pct * 2.55);
          }
          if (m[2] === 'turn_off') s.state = 'off';
          if (m[2] === 'set_temperature') s.attributes.temperature = j.temperature;
          if (m[2] === 'close_cover') s.state = 'closed';
          if (m[2] === 'open_cover') s.state = 'open';
        }
        return J(200, []);
      }
      J(404, {});
    });
  });
  await new Promise(ok => ha.listen(0, '127.0.0.1', ok));
  const URL0 = 'http://127.0.0.1:' + ha.address().port;
  const other = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html>hi</html>');
  });
  await new Promise(ok => other.listen(0, '127.0.0.1', ok));
  let t = 1e9;
  const H = createHome({ dataDir: D, now: () => t, timeout: 1500 }),
    tick = ms => {
      t += ms;
    };

  // --- before connecting
  assert.equal(H.linked(), false);
  assert.deepEqual(await H.list(), { linked: false });
  assert.equal((await H.act('light.living', 'on')).ok, false);
  assert.equal(await H.say('오늘 날씨 어때', 'ko'), null);
  assert.equal(await H.say('음악 틀어 줘', 'ko'), null);
  let r = await H.say('거실 불 꺼 줘', 'ko');
  assert.match(r.text, /먼저 연결/);
  assert.deepEqual(r.acts, [{ type: 'open', arg: 'home' }]);
  assert.match((await H.say('turn off the lights', 'en')).text, /link your smart home/);

  // --- connect: address and token checks; other servers and wrong tokens are rejected
  for (const u of ['', 'ftp://x', 'http://user:pw@127.0.0.1:1', 'javascript:alert(1)'])
    assert.equal((await H.link(u, TOKEN, 'ko')).ok, false, u);
  assert.equal((await H.link(URL0, 'short', 'ko')).ok, false);
  assert.equal((await H.link(URL0, TOKEN + ' bad"quote', 'ko')).ok, false);
  r = await H.link(URL0, TOKEN.replace('test', 'wrong'), 'ko');
  assert.equal(r.ok, false);
  assert.match(r.error, /토큰/);
  r = await H.link('http://127.0.0.1:' + other.address().port, TOKEN, 'ko');
  assert.equal(r.ok, false, 'Home Assistant 가 아닌 서버');
  assert.equal(H.linked(), false);
  r = await H.link('http://127.0.0.1:9', TOKEN, 'en');
  assert.equal(r.ok, false);
  assert.match(r.error, /reach/);
  r = await H.link(URL0 + '/lovelace/0?x=1', '  ' + TOKEN + '\n', 'ko');
  assert.equal(r.ok, true);
  assert.equal(H.linked(), true);
  const F = path.join(D, 'home-secret.json');
  assert.equal(fs.statSync(F).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(fs.readFileSync(F, 'utf8')), { url: URL0, token: TOKEN });

  // --- list: kinds, rooms, exclusions; the token is never in the response
  let L = await H.list(true, 'ko');
  assert.equal(L.linked, true);
  assert.equal(JSON.stringify(L).includes(TOKEN), false);
  assert.equal(JSON.stringify(L).includes('eyJ'), false);
  const ids = L.items.map(e => e.id);
  assert.deepEqual(
    ids.slice().sort(),
    ['climate.ac', 'cover.curtain', 'fan.fan', 'light.bed', 'light.living', 'light.stand', 'switch.plug'],
    '차고문·문 잠금·경보·센서는 없다'
  );
  assert.deepEqual(
    ids.slice(0, 3),
    ['light.stand', 'light.living', 'cover.curtain'],
    '방(거실) -> 종류 -> 이름 순(스탠드 < 조명)'
  );
  assert.equal(ids.at(-1) !== 'light.bed', true);
  const by = id => L.items.find(e => e.id === id);
  assert.deepEqual(
    [by('light.living').on, by('light.living').dim, by('light.living').bri, by('light.living').area],
    [true, true, 50, '거실']
  );
  assert.equal(by('light.stand').dim, false);
  assert.deepEqual([by('climate.ac').on, by('climate.ac').temp, by('climate.ac').cur], [true, 24, 26.5]);
  assert.equal(by('fan.fan').ok, false);
  assert.equal(by('cover.curtain').on, true);
  assert.deepEqual(
    L.scenes.map(e => e.id),
    ['scene.movie']
  );
  assert.equal(toItem({ entity_id: 'lock.x', state: 'locked' }), null);
  assert.equal(toItem({ entity_id: 'light.x; rm', state: 'on' }), null);

  // --- control: only listed devices, only actions that fit the kind
  calls = [];
  r = await H.act('light.living', 'toggle', null, 'ko');
  assert.equal(r.ok, true);
  assert.deepEqual(calls.at(-1), ['light/turn_off', { entity_id: 'light.living' }]);
  assert.equal(r.item.on, false);
  r = await H.act('light.living', 'bri', 30);
  assert.deepEqual(calls.at(-1), ['light/turn_on', { entity_id: 'light.living', brightness_pct: 30 }]);
  assert.equal(r.item.bri, 30);
  await H.act('light.stand', 'bri', 30);
  assert.deepEqual(calls.at(-1), ['light/turn_on', { entity_id: 'light.stand' }], '밝기 조절이 안 되는 등은 켜기만');
  await H.act('climate.ac', 'temp', 99);
  assert.deepEqual(
    calls.at(-1),
    ['climate/set_temperature', { entity_id: 'climate.ac', temperature: 30 }],
    '범위 안으로'
  );
  await H.act('cover.curtain', 'close');
  assert.deepEqual(calls.at(-1), ['cover/close_cover', { entity_id: 'cover.curtain' }]);
  await H.act('scene.movie', 'run');
  assert.deepEqual(calls.at(-1), ['scene/turn_on', { entity_id: 'scene.movie' }]);
  const n = calls.length;
  for (const id of ['lock.front', 'cover.garage', 'alarm_control_panel.home', 'light.nope', '../../x'])
    assert.equal((await H.act(id, 'on')).ok, false, id);
  assert.equal((await H.act('light.living', 'unlock')).ok, false);
  assert.equal((await H.act('scene.movie', 'off')).ok, false);
  assert.equal(calls.length, n, '안 되는 일은 Home Assistant 를 안 부른다');
  calls = [];
  r = await H.act('all:light', 'off', null, 'ko');
  assert.equal(r.ok, true);
  assert.ok(r.n >= 1, '켜진 불이 있었다');
  assert.ok(
    calls.length === r.n && calls.every(c => c[0] === 'light/turn_off'),
    '[불 모두 끄기]는 켜진 불만 끈다(플러그·에어컨은 안 건드린다)'
  );
  assert.equal((await H.act('all:light', 'on')).ok, false, '모두 켜기는 없다');
  calls = [];
  r = await H.act('all:light', 'off');
  assert.deepEqual([r.ok, r.n, calls.length], [true, 0, 0]);
  assert.equal(service({ id: 'vacuum.r', kind: 'vacuum' }, 'on').path, 'vacuum/start');
  assert.equal(service({ id: 'input_boolean.x', kind: 'switch', on: true }, 'toggle').path, 'input_boolean/turn_off');

  // --- by voice (Korean)
  states = S0();
  tick(1e5);
  calls = [];
  const say = async (q, lang = 'ko') => {
    tick(5000);
    return H.say(q, lang, '콩이');
  };
  r = await say('거실 불 꺼 줘');
  assert.equal(r.text, '거실 불 2개 껐어요.');
  assert.deepEqual(calls.map(c => c[1].entity_id).sort(), ['light.living', 'light.stand']);
  assert.ok(calls.every(c => c[0] === 'light/turn_off'));
  calls = [];
  r = await say('콩이야, 거실 불 켜 줘');
  assert.equal(r.text, '거실 불 2개 켰어요.');
  await say('거실 불 꺼');
  calls = [];
  r = await say('침실 조명 켜줘');
  assert.equal(r.text, '침실 조명 켰어요.');
  assert.deepEqual(calls, [['light/turn_on', { entity_id: 'light.bed' }]]);
  calls = [];
  r = await say('거실 스탠드 켜 줄래?');
  assert.equal(r.text, '거실 스탠드 켰어요.');
  assert.equal(calls.length, 1);
  calls = [];
  r = await say('불 다 꺼');
  assert.equal(r.text, '불 3개 껐어요.');
  assert.equal(calls.length, 3);
  calls = [];
  r = await say('거실 조명 밝기 30퍼센트로 해 줘');
  assert.equal(r.text, '거실 조명 밝기 30%로 맞췄어요.');
  assert.deepEqual(calls, [['light/turn_on', { entity_id: 'light.living', brightness_pct: 30 }]]);
  calls = [];
  r = await say('에어컨 22도로 맞춰 줘');
  assert.equal(r.text, '에어컨 22도로 맞췄어요.');
  assert.deepEqual(calls, [['climate/set_temperature', { entity_id: 'climate.ac', temperature: 22 }]]);
  calls = [];
  r = await say('에어컨 온도 올려 줘');
  assert.equal(r.text, '에어컨 23도로 맞췄어요.');
  calls = [];
  r = await say('에어컨 꺼 줘');
  assert.equal(r.text, '에어컨 껐어요.');
  assert.equal(calls[0][0], 'climate/turn_off');
  calls = [];
  r = await say('커튼 닫아 줘');
  assert.equal(r.text, '거실 커튼 닫았어요.');
  assert.equal(calls[0][0], 'cover/close_cover');
  calls = [];
  r = await say('책상 플러그 켜');
  assert.equal(r.text, '책상 플러그 켰어요.');
  assert.equal(calls[0][0], 'switch/turn_on');
  calls = [];
  r = await say('영화 모드');
  assert.equal(r.text, '영화 실행했어요.');
  assert.deepEqual(calls, [['scene/turn_on', { entity_id: 'scene.movie' }]]);
  r = await say('거실 조명 켜져 있어?');
  assert.match(r.text, /^거실 조명 켜져 있어요/);
  r = await say('에어컨 상태 알려 줘');
  assert.match(r.text, /꺼져 있어요\. 지금 26\.5도/);
  calls = [];
  r = await say('선풍기 켜 줘');
  assert.match(r.text, /선풍기에 닿지 않아요/);
  assert.equal(calls.length, 0);
  calls = [];
  r = await say('안방 불 꺼 줘');
  assert.match(r.text, /"안방" 기기를 못 찾았어요/);
  assert.equal(calls.length, 0, '모르는 방이면 다른 불을 끄지 않는다');
  // not a smart-home request: handed back to chat (null), nothing is moved
  calls = [];
  for (const q of [
    '오늘 날씨 어때?',
    '음악 틀어 줘',
    '타이머 5분 켜 줘',
    '화면 밝게 해 줘',
    '소리 줄여',
    '알람 꺼',
    '노래 불러 줘',
    '불고기 만드는 법 알려 줘',
    '이불 빨래 타이머 맞춰 줘',
    '영화 추천해 줘',
    '거실에서 뭐 하면 좋을까',
    '에어컨 필터 청소는 어떻게 해?',
    '온도 센서가 뭐야',
    '현관문 열어 줘',
    '차고문 열어',
    '경보 꺼 줘',
    '메일 보내 줘 불 꺼 달라고 엄마한테 그리고 내일 회의 일정도 같이 정리해서 길게 써 줘 부탁해 정말 긴 말이야',
  ])
    assert.equal(await say(q), null, q);
  assert.equal(calls.length, 0);

  // --- by voice (English)
  states = S0();
  tick(1e5);
  calls = [];
  r = await say('turn off the lights', 'en');
  assert.equal(r.text, 'Turned off 3 lights.');
  assert.equal(calls.length, 3);
  calls = [];
  r = await say('Switch on 책상 플러그 please', 'en');
  assert.equal(r.text, 'Turned on 책상 플러그.');
  assert.equal(calls[0][0], 'switch/turn_on');
  calls = [];
  r = await say('set the thermostat to 21 degrees', 'en');
  assert.equal(r.text, 'Set 에어컨 to 21°.');
  calls = [];
  r = await say('close the curtains', 'en');
  assert.equal(r.text, 'Closed 거실 커튼.');
  for (const q of [
    "what's going on today?",
    'play some music',
    'put it on my calendar',
    'turn the volume down',
    'unlock the front door',
    'switch to English',
  ])
    assert.equal(await say(q, 'en'), null, q);
  assert.equal(flagsOf('turn off the lights', true).off, true);
  assert.equal(flagsOf('turn off the lights', true).on, false);
  assert.equal(flagsOf('불 켜져 있어?', false).on, false);

  // --- without room names (old Home Assistant), device names are used
  withAreas = false;
  const H2 = createHome({ dataDir: D, now: () => t, timeout: 1500 });
  states = S0();
  calls = [];
  L = await H2.list(true, 'ko');
  assert.equal(
    L.items.every(e => e.area === ''),
    true
  );
  r = await H2.say('거실 불 꺼 줘', 'ko');
  assert.equal(r.text, '거실 불 2개 껐어요.');
  assert.deepEqual(calls.map(c => c[1].entity_id).sort(), ['light.living', 'light.stand']);
  calls = [];
  t += 5000;
  r = await H2.say('안방 불 꺼 줘', 'ko');
  assert.match(r.text, /못 찾았어요/);
  assert.equal(calls.length, 0);
  calls = [];
  t += 5000;
  r = await H2.say('콩이야 불 켜 줘', 'ko', '콩이');
  assert.equal(r.text, '불 3개 켰어요.', '부르는 말은 기기 이름으로 안 본다');
  r = await H2.say('Hey Coco, turn off the lights', 'en', 'Coco');
  assert.equal(r.text, 'Turned off 3 lights.');

  // --- when Home Assistant is down: no long wait, and unrelated requests do not wait
  down = true;
  t += 1e6;
  let at = Date.now();
  assert.equal(await H2.say('음악 틀어 줘', 'ko'), null);
  assert.ok(Date.now() - at < 300, '상관없는 말은 바로 넘긴다');
  L = await H2.list(true, 'ko');
  assert.equal(L.linked, true);
  assert.match(L.error, /닿지 못했어요/);
  assert.deepEqual(L.items, []);
  r = await H2.say('거실 불 꺼 줘', 'ko');
  assert.match(r.text, /닿지 못했어요/);
  assert.equal((await H2.act('light.living', 'on', null, 'ko')).ok, false);
  down = false;

  // --- phone connection page
  assert.match(page('ko'), /스마트홈 연결/);
  assert.match(page('en'), /Link smart home/);
  assert.equal(page('ko').includes(TOKEN), false);
  const fake = (method, bodyText) => {
    const res = {
      code: 0,
      body: '',
      writeHead(c) {
        this.code = c;
      },
      end(b) {
        this.body = b || '';
      },
    };
    return [
      { method },
      res,
      {
        body: async () => bodyText,
        json: (rs, c, o) => {
          rs.code = c;
          rs.body = JSON.stringify(o);
        },
        lang: 'ko',
      },
    ];
  };
  let a = fake('GET');
  await H2.web(...a);
  assert.equal(a[1].code, 200);
  assert.match(a[1].body, /<!doctype html>/);
  a = fake('POST', 'not json');
  await H2.web(...a);
  assert.equal(a[1].code, 400);
  a = fake('POST', JSON.stringify({ url: URL0, token: 'x' }));
  await H2.web(...a);
  assert.equal(a[1].code, 400);
  H2.unlink();
  assert.equal(H2.linked(), false);
  assert.equal(fs.existsSync(F), false);
  a = fake('POST', JSON.stringify({ url: URL0, token: TOKEN }));
  await H2.web(...a);
  assert.equal(a[1].code, 200);
  assert.equal(H2.linked(), true);
  assert.equal(a[1].body.includes(TOKEN), false);
  H2.unlink();
  assert.deepEqual(await H2.list(), { linked: false });

  ha.close();
  other.close();
  fs.rmSync(D, { recursive: true, force: true });
  console.log('home ok');
})().catch(e => {
  console.error(e);
  process.exit(1);
});
