// Web UI English/Korean behavior tests (fake server, no AI): node test/web-i18n.test.cjs
// Covers first language choice, language picker in first-run setup, changing it in settings, language kept after reset, opening apps by voice (English, Korean), medication replies, alarm wording, time format, error text, and lang sent with requests
const { chromium } = require('playwright'),
  fs = require('fs'),
  path = require('path');
const ROOT = path.join(__dirname, '..'),
  J = o => ({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
const TYPES = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  woff2: 'font/woff2',
  json: 'application/json',
  svg: 'image/svg+xml',
};
let fails = 0;
const ok = (c, m) => {
  if (!c) {
    fails++;
    console.log('FAIL', m);
  } else console.log('ok  ', m);
};
async function open(browser, { locale = 'ko-KR', setup = null, cookie, key } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 640 }, locale, timezoneId: 'Asia/Seoul' }),
    page = await ctx.newPage(),
    st = { setup, posts: [], saved: [] };
  if (cookie) await ctx.addCookies([{ name: 'lang', value: cookie, url: 'http://127.0.0.1/' }]);
  if (key)
    await page.addInitScript(k => {
      try {
        localStorage.setItem('lumi-lang', k);
      } catch {}
    }, key);
  await page.route('**/*', async r => {
    const u = new URL(r.request().url()),
      p = u.pathname,
      m = r.request().method();
    if (u.hostname !== '127.0.0.1')
      return /open-meteo/.test(u.hostname)
        ? r.fulfill(
            J({
              current: { temperature_2m: 20, weather_code: 0, relative_humidity_2m: 50 },
              daily: { temperature_2m_max: [25], temperature_2m_min: [15] },
            })
          )
        : r.abort();
    if (m === 'POST') {
      st.posts.push({ p: p + u.search, body: r.request().postData(), h: r.request().headers() });
    }
    if (p === '/api/data/setup') {
      if (m === 'POST') {
        st.setup = JSON.parse(r.request().postData());
        st.saved.push(st.setup);
        return r.fulfill(J({}));
      }
      return st.setup ? r.fulfill(J(st.setup)) : r.fulfill({ status: 404, body: '' });
    }
    if (p.startsWith('/api/data/')) return m === 'POST' ? r.fulfill(J({})) : r.fulfill({ status: 404, body: '' });
    if (p === '/api/sys') return r.fulfill(J({ uptime: 1, load: 0, cpus: 1 }));
    if (p === '/api/chat') return r.fulfill(J({ text: 'hi', emo: 'neutral' }));
    if (p === '/api/robot') return r.fulfill(J({ enabled: false }));
    if (p.startsWith('/api/')) return r.fulfill(J(['/api/music', '/api/photos', '/api/history'].includes(p) ? [] : {}));
    const f = path.join(ROOT, p === '/' ? 'index.html' : decodeURIComponent(p));
    if (fs.existsSync(f) && fs.statSync(f).isFile())
      return r.fulfill({
        status: 200,
        contentType: TYPES[f.split('.').pop()] || 'application/octet-stream',
        body: fs.readFileSync(f),
      });
    return r.fulfill({ status: 404, body: '' });
  });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://127.0.0.1/');
  await page.waitForTimeout(1300);
  return { page, st, errs, ctx };
}
(async () => {
  const b = await chromium.launch();
  // 1) first language: no key + English browser -> en, Korean browser -> ko; cookie and key take priority over the browser language
  for (const [name, o, want] of [
    ['브라우저 en', { locale: 'en-US' }, 'en'],
    ['브라우저 ko', { locale: 'ko-KR' }, 'ko'],
    ['쿠키 en(브라우저 ko)', { cookie: 'en' }, 'en'],
    ['쿠키 ko(브라우저 en)', { locale: 'en-US', cookie: 'ko' }, 'ko'],
    ['키 en이 쿠키 ko보다', { key: 'en', cookie: 'ko' }, 'en'],
  ]) {
    const t = await open(b, o);
    ok((await t.page.evaluate(() => I18N.lang)) === want, `처음 언어: ${name} -> ${want}`);
    ok((await t.page.evaluate(() => document.documentElement.lang)) === want, `  html lang=${want}`);
    await t.ctx.close();
  }
  // 2) a device that finished setup earlier (no lang) stays Korean even in an English browser
  let t = await open(b, { locale: 'en-US', setup: { done: true, name: '지수' } });
  ok(
    (await t.page.evaluate(() => I18N.lang)) === 'ko' && (await t.page.evaluate(() => L('가', 'a'))) === '가',
    '설정 마친 옛 기기 + 브라우저 영어 -> 한국어 유지'
  );
  await t.ctx.close();
  // 3) setup.lang wins over key and browser, and is mirrored to localStorage
  t = await open(b, { locale: 'ko-KR', key: 'ko', setup: { done: true, lang: 'en' } });
  ok(
    (await t.page.evaluate(() => I18N.lang)) === 'en' &&
      (await t.page.evaluate(() => localStorage['lumi-lang'])) === 'en',
    'setup.lang=en 이 이기고 localStorage 에 적힘'
  );
  ok(
    (await t.page.evaluate(() => document.querySelector('#grid [data-card=cal]').textContent.trim())) === 'Calendar',
    '  앱 서랍이 영어'
  );
  await t.ctx.close();
  // 4) first-run step 0: choose language -> save -> next page
  t = await open(b, { locale: 'en-US' });
  ok(
    (await t.page.evaluate(() => document.querySelector('#welcome').dataset.step)) === '0' &&
      (await t.page.isVisible('.langs [data-lang=ko]')) &&
      (await t.page.isVisible('.langs [data-lang=en]')),
    '처음 설정 0단계에 언어 단추 둘'
  );
  await t.page.click('.langs [data-lang=ko]');
  await t.page.waitForTimeout(600);
  ok(
    (await t.page.evaluate(() => I18N.lang)) === 'ko' &&
      t.st.setup?.lang === 'ko' &&
      (await t.page.evaluate(() => document.querySelector('#welcome').dataset.step)) === '1',
    '한국어 고르면 ko 저장 + 다음 장'
  );
  ok(
    (await t.page.textContent('#welcome .step.on h2')).includes('인터넷') ||
      (await t.page.textContent('#welcome .step.on h2')).includes('이름'),
    '  다음 장이 한국어'
  );
  await t.page.evaluate(() => wgo(0));
  await t.page.click('.langs [data-lang=en]');
  await t.page.waitForTimeout(600);
  ok(
    t.st.setup?.lang === 'en' && /Connect to the internet|names/.test(await t.page.textContent('#welcome .step.on h2')),
    '영어 고르면 en 저장 + 영어 장'
  );
  // 5) Settings > General > change language; kept after reset
  await t.page.evaluate(() => {
    open('setup');
    stab('gen');
  });
  await t.page.waitForTimeout(900);
  await t.page.selectOption('#slang', 'ko');
  await t.page.waitForTimeout(400);
  ok(
    t.st.setup.lang === 'ko' &&
      (await t.page.textContent('#setup .stabs li[data-t=gen]')).trim() === '일반' &&
      (await t.page.evaluate(() => I18N.lang)) === 'ko',
    '설정에서 한국어로 바꾸면 화면·저장이 바뀜'
  );
  await t.page.selectOption('#slang', 'en');
  await t.page.waitForTimeout(400);
  await t.page.evaluate(() => {
    open('setup');
    stab('reset');
  });
  await t.page.waitForTimeout(500);
  await t.page.click('#sreset');
  await t.page.click('#sresetok');
  await t.page.waitForTimeout(800);
  ok(
    t.st.setup.lang === 'en' && !t.st.setup.done,
    '처음 설정 다시 하기: 언어는 남고 나머지는 지워짐 ' + JSON.stringify(t.st.setup)
  );
  await t.ctx.close();
  // 6) lang is sent with the request
  t = await open(b, { locale: 'en-US', setup: { done: true, lang: 'en', name: 'Sam', bot: 'Lumi' } });
  await t.page.fill('#q', 'what is the weather like');
  await t.page.press('#q', 'Enter');
  await t.page.waitForTimeout(900);
  const c = t.st.posts.find(x => x.p === '/api/chat'),
    cb = c && JSON.parse(c.body);
  console.log('   chat body:', c && JSON.stringify({ lang: cb.lang, ui: cb.ui.lang, h: c.h['x-lang'] }));
  ok(cb?.lang === 'en' && cb.ui.lang === 'en' && c.h['x-lang'] === 'en', '/api/chat 본문 lang·ui.lang·x-lang = en');
  ok(/Talk to Lumi/.test(await t.page.getAttribute('#q', 'placeholder')), '  입력칸 안내가 영어');
  ok(
    t.st.posts.some(x => x.p === '/api/tts' && JSON.parse(x.body).lang === 'en'),
    '/api/tts 본문 lang = en'
  );
  // 7) open apps / music by voice: English commands skip the AI; in Korean mode English commands go to the AI
  const n0 = t.st.posts.filter(x => x.p === '/api/chat').length;
  for (const [say, card] of [
    ['open calendar', 'cal'],
    ['Lumi, open the settings', 'setup'],
    ['please show my to-do list', 'todo'],
    ['open notes', 'memo'],
    ['open mail', 'mail'],
    ['close', null],
  ]) {
    await t.page.fill('#q', say);
    await t.page.press('#q', 'Enter');
    await t.page.waitForTimeout(500);
    ok((await t.page.evaluate(() => card)) === card, `영어 명령 "${say}" -> ${card}`);
  }
  ok(t.st.posts.filter(x => x.p === '/api/chat').length === n0, '  영어 명령은 /api/chat 을 안 부름');
  ok(
    (await t.page.evaluate(() => FAST.some(([re]) => re.test('달력 열어')))) === false,
    '영어 모드에서 한국어 명령 패턴은 안 맞음(한 언어만)'
  );
  await t.page.evaluate(() => {
    medAsk({ d: ymd(new Date()), t: '08:00', msg: 'Vitamin' });
  });
  const med = await t.page.evaluate(() => ({
    yes: ['yes', 'yeah I took it', 'already took them', 'ok'].map(medYes),
    no: ['not yet', 'later', 'no', 'did I take it?'].map(medYes),
    later: ['not yet', 'remind me later', 'no'].map(q => {
      const f = FAST.find(([re]) => re.test(q));
      return !!f && /remind you again/.test(f[1](q)[0]);
    }),
  }));
  ok(
    med.yes.every(Boolean) && med.no.every(x => !x) && med.later.every(Boolean),
    '약 대답(영어): yes/yeah/ok/took it/already = 먹음, no/not yet/later = 아직 ' + JSON.stringify(med)
  );
  const dayw = await t.page.evaluate(() => {
    alarms.v = [];
    routineDo('weekdays 07:30 tell me the weather');
    routineDo('every day 08:00 check mail');
    routineDo('weekends 09:00 stretch');
    routineDo('평일 10:00 한국어');
    return alarms.v.map(a => `${a.t}|${a.days || ''}|${a.msg}`);
  });
  ok(
    JSON.stringify(dayw) ===
      JSON.stringify(['07:30|wd|tell me the weather', '08:00||check mail', '09:00|we|stretch', '10:00|wd|한국어']),
    '로봇이 할 일 요일 말(weekdays/every day/weekends + 평일) ' + JSON.stringify(dayw)
  );
  const tm = await t.page.evaluate(() => [
    kt('15:30'),
    kt('07:00'),
    kt('00:05'),
    kt('12:00'),
    td('15:05'),
    clock(new Date(2026, 10, 8, 15, 5)),
    I18N.date('2026-11-08T00:00', { weekday: 'short', month: 'short', day: 'numeric' }),
    hon('Sam'),
    hon(''),
  ]);
  ok(
    JSON.stringify(tm) ===
      JSON.stringify(['3:30 PM', '7 AM', '12:05 AM', '12 PM', '3:05 PM', '3:05 PM', 'Sun, Nov 8', 'Sam, ', '']),
    '영어 시각·날짜·이름 모양 ' + JSON.stringify(tm)
  );
  const fr = await t.page.evaluate(() => [
    friendly(new Error('Connect Google in Settings first.')),
    friendly(new Error('구글 오류 500')),
    friendly(new Error('Failed to fetch')),
    friendly(new Error('Unexpected token < in JSON at position 0')),
    friendly(new Error('TypeError: x is undefined at app.js:12:3')),
    friendly(new TypeError('x')),
    friendly(new Error('Server error 502')),
    friendly(Object.assign(new Error('x'), { name: 'TimeoutError' })),
  ]);
  ok(
    fr[0] === 'Connect Google in Settings first.' &&
      fr[1] === 'I cannot answer right now.' &&
      fr[2] === 'I cannot answer right now.' &&
      fr[3] === 'I cannot answer right now.' &&
      fr[4] === 'I cannot answer right now.' &&
      /connection dropped/.test(fr[5]) &&
      fr[6] === 'Server error 502' &&
      /too long/.test(fr[7]),
    'friendly(): 영어 모드 오류 글 거르기 ' + JSON.stringify(fr)
  );
  const ring = await t.page.evaluate(() => {
    const o = [];
    const sn = window.sayNew;
    return [L('가', 'a')];
  });
  ok(!t.errs.length, '페이지 오류 없음(영어) ' + JSON.stringify(t.errs));
  await t.ctx.close();
  // 8) Korean mode is unchanged
  t = await open(b, { locale: 'ko-KR', setup: { done: true, name: 'Sam', bot: 'Lumi' } });
  for (const [say, card] of [
    ['달력 열어', 'cal'],
    ['할 일 보여 줘', 'todo'],
    ['Lumi야, 설정 열어줘', 'setup'],
    ['화면 닫아', null],
  ]) {
    await t.page.fill('#q', say);
    await t.page.press('#q', 'Enter');
    await t.page.waitForTimeout(500);
    ok((await t.page.evaluate(() => card)) === card, `한국어 명령 "${say}" -> ${card}`);
  }
  const n1 = t.st.posts.filter(x => x.p === '/api/chat').length;
  await t.page.fill('#q', 'open calendar');
  await t.page.press('#q', 'Enter');
  await t.page.waitForTimeout(600);
  ok(
    t.st.posts.filter(x => x.p === '/api/chat').length === n1 + 1 && (await t.page.evaluate(() => card)) !== 'cal',
    '한국어 모드에선 영어 명령이 AI 로 감'
  );
  const ko = await t.page.evaluate(() => {
    alarms.v = [];
    routineDo('평일 07:30 날씨 알려 주기');
    return [
      kt('15:30'),
      kt('07:00'),
      clock(new Date(2026, 10, 8, 15, 5)),
      td('15:05'),
      hon('지수'),
      DAYS.wd,
      alarms.v[0].days,
      friendly(new Error('구글 오류 500')),
      friendly(new Error('Failed to fetch')),
    ];
  });
  ok(
    JSON.stringify(ko) ===
      JSON.stringify([
        '오후 3시 30분',
        '오전 7시',
        '오후 3:05',
        '15:05',
        '지수님, ',
        '평일',
        'wd',
        '구글 오류 500',
        '지금은 대답하기 어려워요.',
      ]),
    '한국어 시각·이름·요일·오류 글 그대로 ' + JSON.stringify(ko)
  );
  await t.page.evaluate(() => {
    medAsk({ d: ymd(new Date()), t: '08:00', msg: '혈압약' });
  });
  ok(
    await t.page
      .evaluate(() => [medYes('응'), medYes('먹었어'), medYes('아직'), medYes('yes')])
      .then(r => JSON.stringify(r) === '[true,true,false,false]'),
    '약 대답(한국어) 그대로'
  );
  ok(!t.errs.length, '페이지 오류 없음(한국어) ' + JSON.stringify(t.errs));
  await t.ctx.close();
  await b.close();
  console.log(fails ? `FAIL ${fails}` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})();
