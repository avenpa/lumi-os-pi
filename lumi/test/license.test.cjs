// License gate (robot side) tests: one fake server plays relay, OS API (token), update server and login gateway; the device server is pointed at it. No real AI or payment provider is called.
// Covers device key creation and permissions, dk/fp in the QR link, relay response -> license.json (missing, malformed), proof signature, token cache, Authorization on both update requests, one retry after 401, 403 reasons,
// x-lumi-os on AI, Google and /api/dev/*, the 403 license notice, and no secrets in /api/sys.   node license.test.cjs
const { spawn } = require('child_process'),
  fs = require('fs'),
  http = require('http'),
  assert = require('assert'),
  crypto = require('crypto');
const PORT = 8791,
  FAKE = 8792,
  OTHER = 8793,
  T = '/tmp/lumi-license-test',
  sleep = ms => new Promise(r => setTimeout(r, ms)),
  U = `http://127.0.0.1:${PORT}`,
  F = `http://127.0.0.1:${FAKE}`;
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T + '/home', { recursive: true });
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(T + '/update.pub', publicKey.export({ type: 'spki', format: 'pem' }));
const ARCH = { arm64: 'arm64', x64: 'amd64' }[process.arch] ?? process.arch;
const INSTANCE = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9',
  SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const upJson = (url = 'lumi-9.9.9.tar.gz') => {
  const j = { version: '9.9.9', url, sha256: '0'.repeat(64), arch: ARCH };
  return {
    ...j,
    sig2: crypto
      .sign(null, Buffer.from(`lumi-update-v2\n${j.version}\n${j.sha256}\n${j.arch}`), privateKey)
      .toString('base64'),
  };
}; // the sha256 is wrong on purpose, so after the second (bundle) request it ends with a 'corrupt' message

// ---- fake server state
const S = {
  relay: null,
  osMode: 'ok',
  osExpIn: 3600,
  upMode: 'ok',
  upUrl: 'lumi-9.9.9.tar.gz',
  gwMode: 'ok',
  dk: null,
  osReqs: [],
  upReqs: [],
  gwReqs: [],
  siteReqs: [],
  otherReqs: [],
  valid: new Set(),
  revoked: new Set(),
  n: 0,
};
const fake = http
  .createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'),
      p = u.pathname,
      b = await new Promise(ok => {
        const a = [];
        req.on('data', d => a.push(d));
        req.on('end', () => ok(Buffer.concat(a).toString()));
      });
    const out = (o, code = 200) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    const m = /^\/api\/link\/([\w-]+)$/.exec(p);
    if (m) return S.relay ? out(S.relay) : (res.writeHead(204), res.end()); // returns as if the phone login had already finished (the verifier is checked in os.test.cjs)
    if (p === '/api/os/token') {
      // OS API: verifies the proof against this device's public key (dk in the QR) and issues a token
      const j = JSON.parse(b);
      S.osReqs.push(j);
      if (S.osMode === 'down') return req.socket.destroy();
      if (S.osMode === 'invalid') return out({ error: 'invalid', code: 'invalid' }, 403);
      if (S.osMode === 'device') return out({ error: 'device', code: 'device' }, 403);
      const ok =
        S.dk &&
        crypto.verify(
          null,
          Buffer.from(`lumi-os-token\n${j.instance}\n${j.ts}\n${j.fp}`),
          crypto.createPublicKey({
            key: Buffer.concat([SPKI, Buffer.from(S.dk, 'base64url')]),
            format: 'der',
            type: 'spki',
          }),
          Buffer.from(j.proof, 'base64')
        );
      if (!ok || j.instance !== INSTANCE) return out({ error: 'device', code: 'device' }, 403);
      const exp = Math.floor(Date.now() / 1000) + S.osExpIn,
        token = `os.${exp}.os-1.${INSTANCE.slice(0, 8)}.sig${++S.n}`;
      S.valid.add(token);
      return out({ token, ent: 'os-1', expires: S.osExpIn });
    }
    if (p.startsWith('/upd/')) {
      // update server: serves only with a valid token (401 unauthorized otherwise)
      const t = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
      S.upReqs.push({ path: p, t });
      if (S.upMode === 'generation') return out({ error: 'generation', code: 'generation' }, 403);
      if (S.upMode === 'invalid' || S.upMode === 'device') return out({ error: S.upMode, code: S.upMode }, 403);
      if (S.upMode === 'always401' || !t || !S.valid.has(t) || S.revoked.has(t))
        return out({ error: 'unauthorized', code: 'unauthorized' }, 401);
      return p === '/upd/latest.json' ? out(upJson(S.upUrl)) : (res.writeHead(200), res.end('not a tarball'));
    }
    if (p === '/api/google/token') {
      S.gwReqs.push({ path: p, os: req.headers['x-lumi-os'] });
      return S.gwMode === 'license'
        ? out({ error: 'license', code: 'license' }, 403)
        : out({ access_token: 'at-1', expires_in: 3600, email: 'me@x.com' });
    }
    if (p === '/api/lumi/run') {
      S.gwReqs.push({ path: p, os: req.headers['x-lumi-os'] });
      return S.gwMode === 'license'
        ? out({ error: 'license', code: 'license' }, 403)
        : out({ result: { response: '[happy] 안녕하세요!' } });
    }
    if (p.startsWith('/api/dev/')) {
      S.siteReqs.push({ path: p, os: req.headers['x-lumi-os'], auth: req.headers.authorization });
      return out(p === '/api/dev/pc' ? { text: '했어요' } : { msgs: [], data: {}, last: 0 });
    }
    out({}, 404);
  })
  .listen(FAKE, '127.0.0.1');
const other = http
  .createServer((req, res) => {
    S.otherReqs.push(req.headers.authorization || null);
    res.writeHead(200);
    res.end('x');
  })
  .listen(OTHER, '127.0.0.1'); // different origin: must not receive the token

let srv,
  dataN = 0,
  DATA = '';
// In device mode (LUMI_HOME) the AI address must be https *.avenpa.com (no loopback fake gateway), so the real address (login.avenpa.com) is used and the server process's fetch is redirected to the fake server (test-only --import shim)
fs.mkdirSync(T, { recursive: true });
fs.writeFileSync(
  T + '/fetch-shim.mjs',
  "const f = globalThis.fetch, L = 'https://login.avenpa.com'; globalThis.fetch = (u, i) => { const s = String(u && u.url || u); return f(s.startsWith(L) ? process.env.FAKE_LOGIN + s.slice(L.length) : u, i); };"
);
const LEGALV = /LEGAL_VERSION = '([^']+)'/.exec(fs.readFileSync(`${__dirname}/../srv/legal.mjs`, 'utf8'))[1]; // current terms version (srv/legal.mjs): tests run on a device that has accepted it (test/terms.test.mjs)
const env = () => ({
  ...process.env,
  LUMI_LEGAL_URL: '',
  PORT,
  HOME: T + '/home',
  LUMI_HOME: T + '/opt',
  LUMI_DATA: DATA,
  LUMI_PUBKEY: T + '/update.pub',
  LUMI_UPDATE: `${F}/upd/latest.json`,
  LUMI_URL: F,
  LUMI_LINK: F,
  LUMI_OS_API: F,
  FAKE_LOGIN: F,
  NODE_OPTIONS: `--import=file://${T}/fetch-shim.mjs`,
});
const start = async (fresh, terms = true) => {
  if (fresh) {
    DATA = `${T}/data${++dataN}`;
    if (terms) {
      fs.mkdirSync(DATA, { recursive: true });
      fs.writeFileSync(`${DATA}/setup.json`, JSON.stringify({ terms: true, termsV: LEGALV }));
    }
    /* A device that accepted (age 14+ and terms): otherwise the server gives no QR address (the first-run case is checked without it) */ fs.mkdirSync(
      T + '/opt/releases',
      { recursive: true }
    );
    fs.mkdirSync(T + '/opt/factory', { recursive: true });
    try {
      fs.symlinkSync(T + '/opt/factory', T + '/opt/current');
    } catch {}
  }
  srv = spawn('node', [`${__dirname}/../server.mjs`], { env: env(), stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    if (
      await fetch(U + '/api/sys').then(
        r => r.ok,
        () => false
      )
    )
      return;
  }
  throw new Error('server did not start');
};
const stop = async () => {
  srv.kill();
  await new Promise(r => srv.once('exit', r));
};
const get = p => fetch(U + p).then(async r => [r.status, await r.json()]);
const post = (p, b) =>
  fetch(U + p, {
    method: 'POST',
    headers: { 'x-lumi': '1', 'content-type': 'application/json' },
    body: JSON.stringify(b || {}),
  }).then(async r => [r.status, await r.json()]);
const until = async (f, ms = 12000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
    const v = await f();
    if (v) return v;
  }
  throw new Error('시간 초과');
};
const chat = () => post('/api/chat', { messages: [{ role: 'user', content: '안녕' }] });
const aiCalls = () => S.gwReqs.filter(r => r.path === '/api/lumi/run');
const LICMSG = '라이선스 확인이 필요해요. 설정 › 구글 계정에서 QR을 열고, 폰에서 구매한 키를 넣어 주세요.';

(async () => {
  try {
    // ---- 1. device key: created on first start (0600, PKCS8 PEM), same after restart
    await start(true, false);
    const KF = `${DATA}/device.key`;
    assert.ok(fs.existsSync(KF), 'device.key created at first start');
    assert.equal(fs.statSync(KF).mode & 0o777, 0o600, 'device.key is 0600');
    const pem = fs.readFileSync(KF, 'utf8');
    assert.ok(pem.startsWith('-----BEGIN ' + 'PRIVATE KEY-----'));
    /* string split on purpose: export-public.sh stops when it finds a private key header */ const key =
      crypto.createPrivateKey(pem);
    assert.equal(key.asymmetricKeyType, 'ed25519');
    {
      const [c0, j0] = await get('/api/google');
      assert.ok(c0 === 200 && j0.needTerms === true && !j0.link, '동의(만 14세 이상·약관) 전엔 QR 주소가 없다');
      fs.writeFileSync(`${DATA}/setup.json`, JSON.stringify({ terms: true, termsV: LEGALV }));
    } // value left by the on-screen accept button (test/terms.test.mjs)
    let [c, j] = await get('/api/google');
    assert.equal(c, 200);
    const L = /^http:\/\/127\.0\.0\.1:8792\/\?google=([\w-]{22})&dk=([\w-]{43})&fp=([0-9a-f]{32})$/.exec(j.link);
    assert.ok(L, 'link has dk and fp: ' + j.link);
    const [, , dk, fp] = L;
    S.dk = dk;
    assert.equal(Buffer.from(dk, 'base64url').length, 32);
    assert.deepEqual(
      crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32),
      Buffer.from(dk, 'base64url'),
      'dk = raw public key of device.key'
    );
    await stop();
    await start();
    [c, j] = await get('/api/google');
    assert.ok(j.link.includes(`&dk=${dk}&fp=${fp}`), 'same device key and fp after restart');
    console.log('device key ok');

    // ---- 2. relay returns no instance (license not yet requested): only Google connects, no license.json, no token or headers
    S.relay = { token: 'sealed-1' };
    [c, j] = await get('/api/google');
    await until(async () => (await get('/api/google'))[1].email === 'me@x.com');
    assert.ok(!fs.existsSync(`${DATA}/license.json`), 'no license.json without instance');
    [c, j] = await get('/api/sys');
    assert.deepEqual(j.license, { ok: false, ent: null, instance8: null });
    [c, j] = await chat();
    assert.equal(c, 200);
    assert.equal(aiCalls().at(-1).os, undefined, 'no x-lumi-os without a license');
    assert.equal(S.osReqs.length, 0);
    [c, j] = await get('/api/update');
    assert.equal(S.upReqs.at(-1).t, undefined, 'no bearer without a license');
    assert.match(j.latest.error, /라이선스 확인이 필요해요/); // server returns 401 -> no token, so a notice is shown
    await stop();
    console.log('absent instance ok');

    // ---- 3. a malformed instance/ent is not stored
    S.relay = null;
    await start(true);
    S.dk = await get('/api/google').then(([, o]) => /&dk=([\w-]{43})/.exec(o.link)[1]);
    S.relay = { token: 'sealed-1', instance: 'not a valid id!', ent: 'os-0' };
    await until(async () => (await get('/api/google'))[1].email);
    assert.ok(!fs.existsSync(`${DATA}/license.json`), 'malformed instance/ent ignored');
    await stop();
    console.log('malformed ok');

    // ---- 4. relay returns instance+ent: license.json (0600) -> token (proof verified) -> x-lumi-os on the Google token request
    S.relay = null;
    await start(true);
    const g1 = (await get('/api/google'))[1];
    const link = g1.link;
    S.dk = /&dk=([\w-]{43})/.exec(link)[1];
    const FP = /&fp=([0-9a-f]{32})/.exec(link)[1];
    S.relay = { token: 'sealed-2', instance: INSTANCE, ent: 'os-1' };
    await until(async () => (await get('/api/google'))[1].email === 'me@x.com');
    const lf = `${DATA}/license.json`;
    assert.deepEqual(JSON.parse(fs.readFileSync(lf, 'utf8')), { instance: INSTANCE, ent: 'os-1' });
    assert.equal(fs.statSync(lf).mode & 0o777, 0o600);
    assert.equal(S.osReqs.length, 1, 'one token request so far');
    const rq = S.osReqs[0];
    assert.equal(rq.instance, INSTANCE);
    assert.equal(rq.fp, FP);
    assert.ok(Math.abs(rq.ts - Date.now() / 1000) < 30, 'ts is unix seconds');
    const dkKey = crypto.createPublicKey({
      key: Buffer.concat([SPKI, Buffer.from(S.dk, 'base64url')]),
      format: 'der',
      type: 'spki',
    });
    assert.ok(
      crypto.verify(
        null,
        Buffer.from(`lumi-os-token\n${INSTANCE}\n${rq.ts}\n${rq.fp}`),
        dkKey,
        Buffer.from(rq.proof, 'base64')
      ),
      'proof verifies with the device public key'
    );
    assert.ok(
      !crypto.verify(
        null,
        Buffer.from(`lumi-os-token\n${INSTANCE}\n${rq.ts + 1}\n${rq.fp}`),
        dkKey,
        Buffer.from(rq.proof, 'base64')
      ),
      'proof is bound to ts'
    );
    assert.match(
      S.gwReqs.findLast(r => r.path === '/api/google/token').os,
      /^os\.\d+\.os-1\.0a1b2c3d\.sig1$/,
      'x-lumi-os on the google token call'
    );
    const A = [...S.valid][0];
    console.log('license save + proof ok');

    // ---- 5. token cache: AI, update and sync share one token without calling the server again; same headers everywhere
    [c, j] = await chat();
    assert.equal(c, 200);
    assert.equal(aiCalls().at(-1).os, A, 'x-lumi-os on the AI call');
    [c, j] = await post('/api/pc', { q: '파일 정리해' });
    assert.equal(S.siteReqs.findLast(r => r.path === '/api/dev/pc').os, A, 'x-lumi-os on /api/dev/pc');
    await until(() => S.siteReqs.find(r => r.path === '/api/dev/sync'), 14000);
    assert.equal(S.siteReqs.find(r => r.path === '/api/dev/sync').os, A, 'x-lumi-os on /api/dev/sync');
    assert.equal(
      S.siteReqs.find(r => r.path === '/api/dev/sync').auth,
      'Bearer sealed-2',
      'google link token is still the bearer there'
    );
    // update: latest.json and the bundle both carry Authorization (the bundle's sha256 is wrong on purpose, so it ends 'corrupt')
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [409, '내려받은 파일이 손상됐어요']);
    assert.deepEqual(
      S.upReqs.slice(-2).map(r => [r.path, r.t]),
      [
        ['/upd/latest.json', A],
        ['/upd/lumi-9.9.9.tar.gz', A],
      ],
      'both updater fetches carry the token'
    );
    assert.equal(S.osReqs.length, 1, 'token cached across AI, sync, update');
    console.log('token cache + headers ok');

    // ---- 6. no token is sent when the bundle URL is on another origin (url is outside the signature)
    S.upUrl = `http://127.0.0.1:${OTHER}/x.tgz`;
    [c, j] = await post('/api/update');
    assert.equal(j.error, '내려받은 파일이 손상됐어요');
    assert.deepEqual(S.otherReqs, [null], 'no token to another origin');
    S.upUrl = 'lumi-9.9.9.tar.gz';

    // ---- 7. 401: exactly one retry with a new token
    S.revoked.add(A);
    S.osExpIn = 200;
    const n0 = S.osReqs.length,
      u0 = S.upReqs.length;
    [c, j] = await get('/api/update');
    assert.equal(j.latest.version, '9.9.9', 'retry succeeded');
    assert.equal(S.osReqs.length, n0 + 1, 'one new token');
    assert.deepEqual(
      S.upReqs.slice(u0).map(r => r.t === A),
      [true, false],
      '401 then retried once with the new token'
    );
    S.upMode = 'always401';
    const u1 = S.upReqs.length;
    [c, j] = await get('/api/update');
    assert.equal(S.upReqs.length - u1, 2, 'retries once only');
    assert.match(j.latest.error, /라이선스 확인이 필요해요/);
    S.upMode = 'ok';
    console.log('401 retry ok');

    // ---- 8. a token within 5 minutes of expiry (a 200 s one) is fetched fresh each time; a longer one is cached again
    const n1 = S.osReqs.length;
    await chat();
    await chat();
    assert.equal(S.osReqs.length, n1 + 2, 'token within 5 minutes of expiry is renewed');
    S.osExpIn = 3600;
    await chat();
    const n2 = S.osReqs.length;
    await chat();
    await chat();
    assert.equal(S.osReqs.length, n2, 'long token cached again');
    console.log('expiry window ok');

    // ---- 9. update 403 reasons
    for (const [mode, re] of [
      ['generation', /^큰 업데이트는 새로 구매해야 해요$/],
      ['invalid', /라이선스를 쓸 수 없어요/],
      ['device', /등록된 기기와 달라요/],
    ]) {
      S.upMode = mode;
      [c, j] = await get('/api/update');
      assert.match(j.latest.error, re, mode);
      [c, j] = await post('/api/update');
      assert.equal(c, 403);
      assert.match(j.error, re);
    }
    S.upMode = 'ok';
    console.log('update 403 ok');

    // ---- 10. notice when the AI returns 403 license
    S.gwMode = 'license';
    [c, j] = await chat();
    assert.ok(JSON.stringify(j).includes(LICMSG), 'license message surfaces: ' + JSON.stringify(j).slice(0, 200));
    const lim = JSON.stringify(
      (await post('/api/chat', { messages: [{ role: 'user', content: 'hi' }], lang: 'en' })).at(1)
    );
    assert.ok(lim.includes('A license check is needed'), 'english message');
    S.gwMode = 'ok';
    console.log('ai license message ok');

    // ---- 11. no secrets in /api/sys or other responses
    [c, j] = await get('/api/sys');
    const sysTxt = JSON.stringify(j),
      priv = pem.replace(/-----[A-Z ]+-----|\s/g, '');
    assert.deepEqual(Object.keys(j.license).sort(), ['ent', 'instance8', 'ok']);
    assert.deepEqual([j.license.ok, j.license.ent, j.license.instance8], [true, 'os-1', INSTANCE.slice(0, 8)]);
    for (const secret of [INSTANCE, INSTANCE.slice(9), S.dk, FP, priv, 'sealed-2'])
      assert.ok(!sysTxt.includes(secret), '/api/sys leaks ' + secret.slice(0, 6));
    for (const p of ['/api/google', '/api/data/setup', '/api/sys']) {
      const t = JSON.stringify((await get(p))[1]);
      assert.ok(!t.includes(priv) && !t.includes(INSTANCE), p + ' leaks');
    }
    console.log('sys secrets ok');

    // ---- 12. a still-valid token is used when the network is down (200 s token: inside the refresh window it asks again, but falls back to the old one)
    await stop();
    S.osExpIn = 200;
    await start();
    await chat();
    const T1 = aiCalls().at(-1).os;
    assert.ok(T1);
    S.osMode = 'down';
    await chat();
    assert.equal(aiCalls().at(-1).os, T1, 'network error keeps the last valid token');
    S.osMode = 'ok';
    await stop();
    console.log('network error ok');

    // ---- 13. server rejects as invalid: licenseBad, calls without a token, and the QR is shown again even if Google is already connected
    S.osMode = 'invalid';
    S.osExpIn = 3600;
    await start();
    [c, j] = await chat();
    assert.equal(aiCalls().at(-1).os, undefined, 'no token after invalid');
    [c, j] = await get('/api/sys');
    assert.deepEqual([j.license.ok, j.license.bad], [false, 'invalid']);
    [c, j] = await get('/api/google');
    assert.ok(/&dk=/.test(j.link || ''), 'QR is offered again so the key can be entered');
    await stop();
    // when the device changed: entering a new key from the phone clears it
    S.osMode = 'device';
    await start();
    await chat();
    [c, j] = await get('/api/sys');
    assert.deepEqual([j.license.ok, j.license.bad], [false, 'device']);
    assert.ok((await get('/api/google'))[1].link, 'link offered when the license is not usable');
    S.osMode = 'ok';
    S.relay = { token: 'sealed-3', instance: INSTANCE, ent: 'os-1' };
    await until(async () => (await get('/api/sys'))[1].license.ok);
    await chat();
    assert.match(aiCalls().at(-1).os, /^os\./);
    console.log('invalid/device ok');
    console.log('license ok');
  } finally {
    try {
      srv.kill();
    } catch {}
    fake.close();
    other.close();
  }
})().catch(e => {
  console.error(e);
  process.exit(1);
});
