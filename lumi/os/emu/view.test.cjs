// Test for the Google-link relay (view.mjs): node os/emu/view.test.cjs
// QR (/?google=<code>) -> cookie + redirect to login / returning page POSTs the token -> device fetches it once via /api/link/<code> / a POST without a code goes to the emulator's device
const { spawn } = require('child_process'),
  http = require('http'),
  assert = require('assert');
const PORT = 8781,
  GUEST = 8782,
  SHARE = 8783,
  ver = 'verifier-only-the-device-knows',
  code = require('crypto').createHash('sha256').update(ver).digest().subarray(0, 16).toString('base64url');
const guest = http
  .createServer((req, res) => {
    let b = '';
    req.on('data', d => (b += d));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ email: 'guest@x', got: JSON.parse(b).token }));
    });
  })
  .listen(GUEST, '127.0.0.1');
const share = http
  .createServer((req, res) => {
    let n = 0;
    req.on('data', d => (n += d.length));
    req.on('end', () => {
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ path: req.url, method: req.method, n }));
    });
  })
  .listen(SHARE, '127.0.0.1');
const v = spawn(process.execPath, [__dirname + '/view.mjs'], {
  env: { ...process.env, PORT, GUEST, SHARE, VNC: 1 },
  stdio: 'ignore',
});
const req = (method, path, body, headers = {}) =>
  new Promise((ok, no) => {
    const r = http.request(
      { host: '127.0.0.1', port: PORT, method, path, headers: { 'content-type': 'application/json', ...headers } },
      s => {
        let d = '';
        s.on('data', x => (d += x));
        s.on('end', () => ok({ status: s.statusCode, headers: s.headers, body: d }));
      }
    );
    r.on('error', no);
    r.end(body ? JSON.stringify(body) : undefined);
  });
(async () => {
  try {
    for (let i = 0; i < 50; i++) {
      try {
        await req('GET', '/api/link/x');
        break;
      } catch {
        await new Promise(r => setTimeout(r, 100));
      }
    }
    let r = await req('GET', '/?google=' + code);
    assert.equal(r.status, 302);
    assert.match(r.headers.location, /\/google\/connect\?returnTo=/);
    const ck = r.headers['set-cookie'][0].split(';')[0];
    assert.equal(ck, 'lumi_link=' + code);
    assert.equal((await req('GET', '/?google=bad%20code')).headers['set-cookie'], undefined, '이상한 코드엔 쿠키 없음');
    assert.equal((await req('GET', '/api/link/' + code)).status, 204, '아직 없음');
    r = await req('POST', '/api/google', { token: 'T1' }, { cookie: ck });
    assert.deepEqual(JSON.parse(r.body), { relay: true });
    assert.match(r.headers['set-cookie'][0], /Max-Age=0/);
    assert.equal((await req('GET', '/api/link/' + code)).status, 403, 'QR 만 본 사람(verifier 없음)은 못 가져감');
    r = await req('GET', '/api/link/' + code, null, { 'x-lumi-verifier': ver });
    assert.equal(r.status, 200);
    assert.deepEqual(JSON.parse(r.body), { token: 'T1' });
    assert.equal((await req('GET', '/api/link/' + code, null, { 'x-lumi-verifier': ver })).status, 204, '한 번만');
    assert.equal((await req('POST', '/api/google', { token: '' }, { cookie: ck })).status, 400);
    r = await req('POST', '/api/google', { token: 'T2' });
    assert.equal(JSON.parse(r.body).got, 'T2', '코드 없으면 에뮬레이터 기기로');
    r = await req('POST', '/share/tok123/up?name=a.mp3', { x: 'y'.repeat(1000) });
    assert.equal(r.status, 201);
    assert.deepEqual(
      JSON.parse(r.body),
      { path: '/tok123/up?name=a.mp3', method: 'POST', n: 1008 },
      '올리기는 /share 를 떼고 그대로'
    );
    // /vnc websocket: another site (Origin host != Host) gets 403, the same host passes (the connection then drops because there is no VNC here), and a tool without Origin passes
    const ws = origin =>
      new Promise(ok => {
        const q = http.request({
          host: '127.0.0.1',
          port: PORT,
          path: '/vnc',
          headers: {
            connection: 'Upgrade',
            upgrade: 'websocket',
            'sec-websocket-version': '13',
            'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
            ...(origin ? { origin } : {}),
          },
        });
        q.on('response', r => {
          r.resume();
          ok(r.statusCode);
        });
        q.on('upgrade', (r, s) => {
          s.destroy();
          ok(101);
        });
        q.on('error', () => ok('closed'));
        q.end();
      });
    assert.equal(await ws('https://evil.example'), 403, 'cross-site websocket refused');
    assert.equal(await ws('http://127.0.0.1:' + (PORT + 1)), 403, 'same host different port is a different origin');
    assert.equal(await ws('http://127.0.0.1:' + PORT), 'closed', 'same origin passes the check (then no VNC here)');
    assert.equal(await ws(), 'closed', 'no Origin (not a browser) passes');
    assert.equal(await ws('https://emulate.avenpa.com'), 'closed', 'our public host passes (tunnel rewrites Host)');
    assert.equal(await ws('null'), 403);
    console.log('view ok');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    v.kill();
    guest.close();
    share.close();
  }
})();
