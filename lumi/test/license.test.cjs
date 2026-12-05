// 라이선스 게이트(로봇 쪽) 시험: 가짜 중계·OS API(토큰)·업데이트 서버·로그인 게이트웨이를 하나의 가짜 서버로 띄우고 기기 서버를 거기로 돌린다. 진짜 AI·Lemon Squeezy 는 안 부른다.
// 기기 키 만들기·권한, QR 링크의 dk/fp, 중계 응답 -> license.json(없을 때·모양이 틀릴 때), 증명(proof) 서명, 토큰 캐시, 업데이트 두 요청의 Authorization·401 한 번 재시도·403 사유,
// AI·구글·/api/dev/* 의 x-lumi-os, 403 license 안내, /api/sys 에 비밀 없음.   node license.test.cjs
const { spawn } = require('child_process'), fs = require('fs'), http = require('http'), assert = require('assert'), crypto = require('crypto');
const PORT = 8791, FAKE = 8792, OTHER = 8793, T = '/tmp/lumi-license-test', sleep = ms => new Promise(r => setTimeout(r, ms)), U = `http://127.0.0.1:${PORT}`, F = `http://127.0.0.1:${FAKE}`;
fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T + '/home', { recursive: true });
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519'); fs.writeFileSync(T + '/update.pub', publicKey.export({ type: 'spki', format: 'pem' }));
const ARCH = { arm64: 'arm64', x64: 'amd64' }[process.arch] ?? process.arch;
const INSTANCE = '0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9', SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const upJson = (url = 'lumi-9.9.9.tar.gz') => { const j = { version: '9.9.9', url, sha256: '0'.repeat(64), arch: ARCH }; return { ...j, sig2: crypto.sign(null, Buffer.from(`lumi-update-v2\n${j.version}\n${j.sha256}\n${j.arch}`), privateKey).toString('base64') }; }; // sha256 이 틀려서 두 번째 요청(묶음)까지 받고 "깨졌어요" 로 끝난다

// ---- 가짜 서버 상태
const S = { relay: null, osMode: 'ok', osExpIn: 3600, upMode: 'ok', upUrl: 'lumi-9.9.9.tar.gz', gwMode: 'ok', dk: null, osReqs: [], upReqs: [], gwReqs: [], siteReqs: [], otherReqs: [], valid: new Set(), revoked: new Set(), n: 0 };
const fake = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname, b = await new Promise(ok => { const a = []; req.on('data', d => a.push(d)); req.on('end', () => ok(Buffer.concat(a).toString())); });
  const out = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  const m = /^\/api\/link\/([\w-]+)$/.exec(p);
  if (m) return S.relay ? out(S.relay) : (res.writeHead(204), res.end()); // 폰 로그인이 이미 끝난 것처럼 바로 준다(verifier 확인은 os.test.cjs)
  if (p === '/api/os/token') { // OS API: 증명을 이 기기 공개키(QR 의 dk)로 확인하고 토큰을 준다
    const j = JSON.parse(b); S.osReqs.push(j);
    if (S.osMode === 'down') return req.socket.destroy();
    if (S.osMode === 'invalid') return out({ error: 'invalid', code: 'invalid' }, 403);
    if (S.osMode === 'device') return out({ error: 'device', code: 'device' }, 403);
    const ok = S.dk && crypto.verify(null, Buffer.from(`lumi-os-token\n${j.instance}\n${j.ts}\n${j.fp}`), crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(S.dk, 'base64url')]), format: 'der', type: 'spki' }), Buffer.from(j.proof, 'base64'));
    if (!ok || j.instance !== INSTANCE) return out({ error: 'device', code: 'device' }, 403);
    const exp = Math.floor(Date.now() / 1000) + S.osExpIn, token = `os.${exp}.os-1.${INSTANCE.slice(0, 8)}.sig${++S.n}`; S.valid.add(token);
    return out({ token, ent: 'os-1', expires: S.osExpIn });
  }
  if (p.startsWith('/upd/')) { // 업데이트 서버: 토큰이 맞아야(401 unauthorized) 준다
    const t = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1]; S.upReqs.push({ path: p, t });
    if (S.upMode === 'generation') return out({ error: 'generation', code: 'generation' }, 403);
    if (S.upMode === 'invalid' || S.upMode === 'device') return out({ error: S.upMode, code: S.upMode }, 403);
    if (S.upMode === 'always401' || !t || !S.valid.has(t) || S.revoked.has(t)) return out({ error: 'unauthorized', code: 'unauthorized' }, 401);
    return p === '/upd/latest.json' ? out(upJson(S.upUrl)) : (res.writeHead(200), res.end('not a tarball'));
  }
  if (p === '/api/google/token') { S.gwReqs.push({ path: p, os: req.headers['x-lumi-os'] }); return S.gwMode === 'license' ? out({ error: 'license', code: 'license' }, 403) : out({ access_token: 'at-1', expires_in: 3600, email: 'me@x.com' }); }
  if (p === '/api/lumi/run') {
    S.gwReqs.push({ path: p, os: req.headers['x-lumi-os'] });
    return S.gwMode === 'license' ? out({ error: 'license', code: 'license' }, 403) : out({ result: { response: '[happy] 안녕하세요!' } });
  }
  if (p.startsWith('/api/dev/')) { S.siteReqs.push({ path: p, os: req.headers['x-lumi-os'], auth: req.headers.authorization }); return out(p === '/api/dev/pc' ? { text: '했어요' } : { msgs: [], data: {}, last: 0 }); }
  out({}, 404);
}).listen(FAKE, '127.0.0.1');
const other = http.createServer((req, res) => { S.otherReqs.push(req.headers.authorization || null); res.writeHead(200); res.end('x'); }).listen(OTHER, '127.0.0.1'); // 다른 출처: 토큰을 받으면 안 된다

let srv, dataN = 0, DATA = '';
// 기기 모드(LUMI_HOME)에선 AI 주소를 https *.avenpa.com 만 쓴다(loopback 가짜 게이트웨이 불가) -> 진짜 주소(login.avenpa.com)를 그대로 쓰되, 서버 프로세스의 fetch 가 그 주소를 가짜 서버로 돌리게 한다(시험 전용 --import 조각)
fs.mkdirSync(T, { recursive: true }); fs.writeFileSync(T + '/fetch-shim.mjs', "const f = globalThis.fetch, L = 'https://login.avenpa.com'; globalThis.fetch = (u, i) => { const s = String(u && u.url || u); return f(s.startsWith(L) ? process.env.FAKE_LOGIN + s.slice(L.length) : u, i); };");
const LEGALV = /LEGAL_VERSION = '([^']+)'/.exec(fs.readFileSync(`${__dirname}/../srv/legal.mjs`, 'utf8'))[1]; // 지금 약관 버전(srv/legal.mjs): 동의한 기기로 시험한다(test/terms.test.mjs)
const env = () => ({ ...process.env, LUMI_LEGAL_URL: '', PORT, HOME: T + '/home', LUMI_HOME: T + '/opt', LUMI_DATA: DATA, LUMI_PUBKEY: T + '/update.pub', LUMI_UPDATE: `${F}/upd/latest.json`, LUMI_URL: F, LUMI_LINK: F, LUMI_OS_API: F, FAKE_LOGIN: F, NODE_OPTIONS: `--import=file://${T}/fetch-shim.mjs` });
const start = async (fresh, terms = true) => { if (fresh) { DATA = `${T}/data${++dataN}`; if (terms) { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(`${DATA}/setup.json`, JSON.stringify({ terms: true, termsV: LEGALV })); } /* 동의(만 14세 이상·약관) 한 기기: 안 하면 서버가 QR 주소를 안 준다(첫 시작만 안 한 채로 본다) */ fs.mkdirSync(T + '/opt/releases', { recursive: true }); fs.mkdirSync(T + '/opt/factory', { recursive: true }); try { fs.symlinkSync(T + '/opt/factory', T + '/opt/current'); } catch {} } srv = spawn('node', [`${__dirname}/../server.mjs`], { env: env(), stdio: ['ignore', 'ignore', 'inherit'] }); for (let i = 0; i < 50; i++) { await sleep(100); if (await fetch(U + '/api/sys').then(r => r.ok, () => false)) return; } throw new Error('server did not start'); };
const stop = async () => { srv.kill(); await new Promise(r => srv.once('exit', r)); };
const get = p => fetch(U + p).then(async r => [r.status, await r.json()]);
const post = (p, b) => fetch(U + p, { method: 'POST', headers: { 'x-lumi': '1', 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(async r => [r.status, await r.json()]);
const until = async (f, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { const v = await f(); if (v) return v; } throw new Error('시간 초과'); };
const chat = () => post('/api/chat', { messages: [{ role: 'user', content: '안녕' }] });
const aiCalls = () => S.gwReqs.filter(r => r.path === '/api/lumi/run');
const LICMSG = '라이선스 확인이 필요해요. 설정 › 구글 계정에서 QR을 열고, 폰에서 구매한 키를 넣어 주세요.';

(async () => {
  try {
    // ---- 1. 기기 키: 처음 켤 때 만든다(0600, PKCS8 PEM), 다시 켜도 같다
    await start(true, false);
    const KF = `${DATA}/device.key`; assert.ok(fs.existsSync(KF), 'device.key created at first start');
    assert.equal(fs.statSync(KF).mode & 0o777, 0o600, 'device.key is 0600');
    const pem = fs.readFileSync(KF, 'utf8'); assert.ok(pem.startsWith('-----BEGIN ' + 'PRIVATE KEY-----')); /* 글자를 나눠 둔다: export-public.sh 가 비밀키 머리를 찾아 멈춘다 */ const key = crypto.createPrivateKey(pem); assert.equal(key.asymmetricKeyType, 'ed25519');
    { const [c0, j0] = await get('/api/google'); assert.ok(c0 === 200 && j0.needTerms === true && !j0.link, '동의(만 14세 이상·약관) 전엔 QR 주소가 없다'); fs.writeFileSync(`${DATA}/setup.json`, JSON.stringify({ terms: true, termsV: LEGALV })); } // 화면의 동의 단추가 남기는 값(test/terms.test.mjs)
    let [c, j] = await get('/api/google'); assert.equal(c, 200);
    const L = /^http:\/\/127\.0\.0\.1:8792\/\?google=([\w-]{22})&dk=([\w-]{43})&fp=([0-9a-f]{32})$/.exec(j.link); assert.ok(L, 'link has dk and fp: ' + j.link);
    const [, , dk, fp] = L; S.dk = dk;
    assert.equal(Buffer.from(dk, 'base64url').length, 32); assert.deepEqual(crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32), Buffer.from(dk, 'base64url'), 'dk = raw public key of device.key');
    await stop(); await start(); [c, j] = await get('/api/google'); assert.ok(j.link.includes(`&dk=${dk}&fp=${fp}`), 'same device key and fp after restart');
    console.log('device key ok');

    // ---- 2. 중계가 instance 를 안 줄 때(아직 라이선스를 안 물을 때): 구글만 연결, license.json 없음, 토큰·헤더 없음
    S.relay = { token: 'sealed-1' }; [c, j] = await get('/api/google');
    await until(async () => (await get('/api/google'))[1].email === 'me@x.com');
    assert.ok(!fs.existsSync(`${DATA}/license.json`), 'no license.json without instance');
    [c, j] = await get('/api/sys'); assert.deepEqual(j.license, { ok: false, ent: null, instance8: null });
    [c, j] = await chat(); assert.equal(c, 200); assert.equal(aiCalls().at(-1).os, undefined, 'no x-lumi-os without a license'); assert.equal(S.osReqs.length, 0);
    [c, j] = await get('/api/update'); assert.equal(S.upReqs.at(-1).t, undefined, 'no bearer without a license'); assert.match(j.latest.error, /라이선스 확인이 필요해요/); // 서버가 401 -> 토큰을 못 받으니 안내
    await stop(); console.log('absent instance ok');

    // ---- 3. 모양이 틀린 instance/ent 는 저장하지 않는다
    S.relay = null; await start(true); S.dk = (await get('/api/google').then(([, o]) => /&dk=([\w-]{43})/.exec(o.link)[1]));
    S.relay = { token: 'sealed-1', instance: 'not a valid id!', ent: 'os-0' }; await until(async () => (await get('/api/google'))[1].email);
    assert.ok(!fs.existsSync(`${DATA}/license.json`), 'malformed instance/ent ignored'); await stop(); console.log('malformed ok');

    // ---- 4. 중계가 instance+ent 를 줄 때: license.json(0600) -> 토큰(증명 확인) -> 구글 토큰 요청에 x-lumi-os
    S.relay = null; await start(true); const g1 = (await get('/api/google'))[1]; const link = g1.link; S.dk = /&dk=([\w-]{43})/.exec(link)[1]; const FP = /&fp=([0-9a-f]{32})/.exec(link)[1];
    S.relay = { token: 'sealed-2', instance: INSTANCE, ent: 'os-1' };
    await until(async () => (await get('/api/google'))[1].email === 'me@x.com');
    const lf = `${DATA}/license.json`; assert.deepEqual(JSON.parse(fs.readFileSync(lf, 'utf8')), { instance: INSTANCE, ent: 'os-1' }); assert.equal(fs.statSync(lf).mode & 0o777, 0o600);
    assert.equal(S.osReqs.length, 1, 'one token request so far'); const rq = S.osReqs[0];
    assert.equal(rq.instance, INSTANCE); assert.equal(rq.fp, FP); assert.ok(Math.abs(rq.ts - Date.now() / 1000) < 30, 'ts is unix seconds');
    const dkKey = crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(S.dk, 'base64url')]), format: 'der', type: 'spki' });
    assert.ok(crypto.verify(null, Buffer.from(`lumi-os-token\n${INSTANCE}\n${rq.ts}\n${rq.fp}`), dkKey, Buffer.from(rq.proof, 'base64')), 'proof verifies with the device public key');
    assert.ok(!crypto.verify(null, Buffer.from(`lumi-os-token\n${INSTANCE}\n${rq.ts + 1}\n${rq.fp}`), dkKey, Buffer.from(rq.proof, 'base64')), 'proof is bound to ts');
    assert.match(S.gwReqs.findLast(r => r.path === '/api/google/token').os, /^os\.\d+\.os-1\.0a1b2c3d\.sig1$/, 'x-lumi-os on the google token call');
    const A = [...S.valid][0]; console.log('license save + proof ok');

    // ---- 5. 토큰 캐시: 같은 토큰을 AI·업데이트·동기화가 같이 쓰고 서버를 다시 안 부른다. 어디서나 같은 헤더
    [c, j] = await chat(); assert.equal(c, 200); assert.equal(aiCalls().at(-1).os, A, 'x-lumi-os on the AI call');
    [c, j] = await post('/api/pc', { q: '파일 정리해' }); assert.equal(S.siteReqs.findLast(r => r.path === '/api/dev/pc').os, A, 'x-lumi-os on /api/dev/pc');
    await until(() => S.siteReqs.find(r => r.path === '/api/dev/sync'), 14000); assert.equal(S.siteReqs.find(r => r.path === '/api/dev/sync').os, A, 'x-lumi-os on /api/dev/sync');
    assert.equal(S.siteReqs.find(r => r.path === '/api/dev/sync').auth, 'Bearer sealed-2', 'google link token is still the bearer there');
    // 업데이트: latest.json·묶음 둘 다 Authorization (묶음은 sha256 이 일부러 틀려서 "깨졌어요")
    [c, j] = await post('/api/update'); assert.deepEqual([c, j.error], [409, '내려받은 파일이 손상됐어요']);
    assert.deepEqual(S.upReqs.slice(-2).map(r => [r.path, r.t]), [['/upd/latest.json', A], ['/upd/lumi-9.9.9.tar.gz', A]], 'both updater fetches carry the token');
    assert.equal(S.osReqs.length, 1, 'token cached across AI, sync, update'); console.log('token cache + headers ok');

    // ---- 6. 묶음 주소가 다른 출처면 토큰을 보내지 않는다(url 은 서명 밖)
    S.upUrl = `http://127.0.0.1:${OTHER}/x.tgz`; [c, j] = await post('/api/update'); assert.equal(j.error, '내려받은 파일이 손상됐어요'); assert.deepEqual(S.otherReqs, [null], 'no token to another origin'); S.upUrl = 'lumi-9.9.9.tar.gz';

    // ---- 7. 401: 새 토큰으로 딱 한 번 더
    S.revoked.add(A); S.osExpIn = 200; const n0 = S.osReqs.length, u0 = S.upReqs.length;
    [c, j] = await get('/api/update'); assert.equal(j.latest.version, '9.9.9', 'retry succeeded');
    assert.equal(S.osReqs.length, n0 + 1, 'one new token'); assert.deepEqual(S.upReqs.slice(u0).map(r => r.t === A), [true, false], '401 then retried once with the new token');
    S.upMode = 'always401'; const u1 = S.upReqs.length; [c, j] = await get('/api/update'); assert.equal(S.upReqs.length - u1, 2, 'retries once only'); assert.match(j.latest.error, /라이선스 확인이 필요해요/);
    S.upMode = 'ok'; console.log('401 retry ok');

    // ---- 8. 토큰이 만료 5분 전 안이면(200초짜리) 매번 새로, 길면 다시 캐시
    const n1 = S.osReqs.length; await chat(); await chat(); assert.equal(S.osReqs.length, n1 + 2, 'token within 5 minutes of expiry is renewed');
    S.osExpIn = 3600; await chat(); const n2 = S.osReqs.length; await chat(); await chat(); assert.equal(S.osReqs.length, n2, 'long token cached again'); console.log('expiry window ok');

    // ---- 9. 업데이트 403 사유
    for (const [mode, re] of [['generation', /^큰 업데이트는 새로 구매해야 해요$/], ['invalid', /라이선스를 쓸 수 없어요/], ['device', /등록된 기기와 달라요/]]) { S.upMode = mode; [c, j] = await get('/api/update'); assert.match(j.latest.error, re, mode); [c, j] = await post('/api/update'); assert.equal(c, 403); assert.match(j.error, re); }
    S.upMode = 'ok';
    console.log('update 403 ok');

    // ---- 10. AI 가 403 license 면 안내
    S.gwMode = 'license'; [c, j] = await chat(); assert.ok(JSON.stringify(j).includes(LICMSG), 'license message surfaces: ' + JSON.stringify(j).slice(0, 200));
    const lim = JSON.stringify((await post('/api/chat', { messages: [{ role: 'user', content: 'hi' }], lang: 'en' })).at(1)); assert.ok(lim.includes('A license check is needed'), 'english message');
    S.gwMode = 'ok'; console.log('ai license message ok');

    // ---- 11. /api/sys 와 다른 응답에 비밀이 없다
    [c, j] = await get('/api/sys'); const sysTxt = JSON.stringify(j), priv = pem.replace(/-----[A-Z ]+-----|\s/g, '');
    assert.deepEqual(Object.keys(j.license).sort(), ['ent', 'instance8', 'ok']); assert.deepEqual([j.license.ok, j.license.ent, j.license.instance8], [true, 'os-1', INSTANCE.slice(0, 8)]);
    for (const secret of [INSTANCE, INSTANCE.slice(9), S.dk, FP, priv, 'sealed-2']) assert.ok(!sysTxt.includes(secret), '/api/sys leaks ' + secret.slice(0, 6));
    for (const p of ['/api/google', '/api/data/setup', '/api/sys']) { const t = JSON.stringify((await get(p))[1]); assert.ok(!t.includes(priv) && !t.includes(INSTANCE), p + ' leaks'); }
    console.log('sys secrets ok');

    // ---- 12. 네트워크가 끊겨도 아직 유효한 토큰은 그대로 쓴다(200초짜리: 갱신 구간 안이라 다시 물어보지만 못 받으면 옛 것)
    await stop(); S.osExpIn = 200; await start(); await chat(); const T1 = aiCalls().at(-1).os; assert.ok(T1); S.osMode = 'down'; await chat(); assert.equal(aiCalls().at(-1).os, T1, 'network error keeps the last valid token'); S.osMode = 'ok';
    await stop(); console.log('network error ok');

    // ---- 13. 서버가 invalid 로 거절: licenseBad, 토큰 없이 부르고, 구글은 이미 연결돼 있어도 QR 을 다시 띄운다
    S.osMode = 'invalid'; S.osExpIn = 3600; await start(); [c, j] = await chat(); assert.equal(aiCalls().at(-1).os, undefined, 'no token after invalid');
    [c, j] = await get('/api/sys'); assert.deepEqual([j.license.ok, j.license.bad], [false, 'invalid']);
    [c, j] = await get('/api/google'); assert.ok(/&dk=/.test(j.link || ''), 'QR is offered again so the key can be entered'); await stop();
    // 기기가 달라졌을 때 -> 폰으로 새 키를 넣으면 풀린다
    S.osMode = 'device'; await start(); await chat(); [c, j] = await get('/api/sys'); assert.deepEqual([j.license.ok, j.license.bad], [false, 'device']);
    assert.ok((await get('/api/google'))[1].link, 'link offered when the license is not usable');
    S.osMode = 'ok'; S.relay = { token: 'sealed-3', instance: INSTANCE, ent: 'os-1' };
    await until(async () => (await get('/api/sys'))[1].license.ok); await chat(); assert.match(aiCalls().at(-1).os, /^os\./); console.log('invalid/device ok');
    console.log('license ok');
  } finally { try { srv.kill(); } catch {} fake.close(); other.close(); }
})().catch(e => { console.error(e); process.exit(1); });
