// Lumi OS device API test (on the host, no root or QEMU): runs the device server with fake nmcli and systemctl, temporary /opt/lumi and /var/lib/lumi, and a test signing key for the update server.
// Covers Wi-Fi list and connect, updates (signature, sha256, link swap, pending, bad), developer settings (SSH, AI key), admin password, phone upload (LAN listener), Google-link QR (relay), factory reset, and 501 on a server that is not a device.  node os/os.test.cjs
// guard's rollback is checked on the emulator (see README) and with os/tools/guard-test.sh.
const { spawn, execFileSync } = require('child_process'),
  fs = require('fs'),
  path = require('path'),
  http = require('http'),
  crypto = require('crypto'),
  assert = require('assert');
const T = '/tmp/lumi-ostest',
  APP = path.join(__dirname, '..'),
  PORT = 8783,
  U = `http://127.0.0.1:${PORT}`,
  UPD = 8784;
fs.rmSync(T, { recursive: true, force: true });
for (const d of ['opt/factory', 'opt/releases', 'var/data', 'bin', 'home', 'www'])
  fs.mkdirSync(`${T}/${d}`, { recursive: true });
fs.symlinkSync(`${T}/opt/factory`, `${T}/opt/current`);
fs.writeFileSync(`${T}/var/data/todo.json`, '[]');
fs.writeFileSync(`${T}/var/bad`, '0.0.9\n');
// Fake nmcli and systemctl: the arguments they are called with are written to a log. Includes a Wi-Fi name containing ":" (printed as "\:" with -t), two networks with the same name (only the stronger one is kept), and only the password "right" is accepted
fs.writeFileSync(
  `${T}/bin/nmcli`,
  `#!/bin/sh
echo "nmcli $*" >> ${T}/log
case "$*" in
  "-t -f DEVICE,TYPE,STATE,CONNECTION dev") printf 'wlan0:wifi:disconnected:--\\neth0:ethernet:connected:Wired connection 1\\nlo:loopback:connected (externally):lo\\n';;
  "-t -f IN-USE,SSID,SIGNAL,SECURITY dev wifi list") printf ' :Cafe\\\\:5G:80:WPA2\\n :Home:70:WPA2\\n :Home:20:WPA2\\n :Free:30:\\n';;
  "-t -f NAME,TYPE con show") printf 'Home:802-11-wireless\\nWired connection 1:802-3-ethernet\\n';;
  "dev wifi connect Home password right"|"dev wifi connect Free"|"--ask dev wifi connect Free") ;;
  "--ask dev wifi connect Home") read p; [ "$p" = right ] && exit 0; echo "Error: Connection activation failed: Secrets were required, but not provided." >&2; exit 4;;
  "--ask dev wifi connect Secret Net hidden yes") read p; [ "$p" = right ] && exit 0; exit 4;;
  "--ask dev wifi connect Nope hidden yes") echo "Error: No network with SSID 'Nope' found." >&2; exit 10;;
  "dev wifi connect"*) echo "Error: Connection activation failed: Secrets were required, but not provided." >&2; exit 4;;
esac`,
  { mode: 0o755 }
);
fs.writeFileSync(`${T}/bin/systemctl`, `#!/bin/sh\necho "systemctl $*" >> ${T}/log`, { mode: 0o755 });
const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
fs.writeFileSync(`${T}/update.pub`, publicKey.export({ type: 'spki', format: 'pem' }));
const ARCH = { arm64: 'arm64', x64: 'amd64' }[process.arch],
  OTHER = ARCH === 'arm64' ? 'amd64' : 'arm64';
const elf = a => {
  const b = Buffer.alloc(64);
  b.writeUInt32BE(0x7f454c46, 0);
  b.writeUInt16LE(a === 'arm64' ? 183 : 62, 18);
  return b;
}; // ELF header only (e_machine)
const sign2 = j =>
  crypto.sign(null, Buffer.from(`lumi-update-v2\n${j.version}\n${j.sha256}\n${j.arch}`), privateKey).toString('base64');
// release.sh signing: runs only the NOBUILD=1 signing step with a test key (HOME set to a temporary folder) and checks that sig2 (version, sha256, device type) and sig (for older devices) in latest.json match the text the device side (srv/update.mjs, guard) verifies. A password-protected key stops without signing if the password is wrong. PUBLISH is never enabled
{
  const R = `${T}/rel`,
    W = `${R}/lumi/os/out/www`;
  fs.mkdirSync(`${R}/lumi/os`, { recursive: true });
  fs.mkdirSync(W, { recursive: true });
  fs.mkdirSync(`${R}/home/.secrets`, { recursive: true });
  fs.copyFileSync(`${APP}/os/release.sh`, `${R}/lumi/os/release.sh`);
  fs.writeFileSync(`${R}/lumi/VERSION`, '7.7.7\n');
  fs.writeFileSync(`${W}/lumi-7.7.7.tar.gz`, 'not really a tarball');
  const keyFile = `${R}/home/.secrets/lumi-update.key`,
    run = env => {
      const x = require('child_process').spawnSync('bash', [`${R}/lumi/os/release.sh`], {
        env: { PATH: process.env.PATH, HOME: `${R}/home`, NOBUILD: '1', ...env },
        encoding: 'utf8',
        input: '',
      });
      return { rc: x.status, out: x.stdout + x.stderr };
    };
  const sha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(`${W}/lumi-7.7.7.tar.gz`))
      .digest('hex'),
    vf = (m, sg) => crypto.verify(null, Buffer.from(m), publicKey, Buffer.from(sg, 'base64'));
  const check = () => {
    const j = JSON.parse(fs.readFileSync(`${W}/latest.json`, 'utf8'));
    assert.deepEqual([j.version, j.sha256, j.arch, j.url], ['7.7.7', sha, 'arm64', 'lumi-7.7.7.tar.gz']);
    assert.ok(vf(`lumi-update-v2\n7.7.7\n${sha}\narm64`, j.sig2), 'sig2 가 기기가 확인하는 글과 안 맞음');
    assert.ok(vf(`7.7.7\n${sha}`, j.sig), '옛 sig 가 안 맞음');
    assert.ok(
      !vf(`lumi-update-v2\n7.7.8\n${sha}\narm64`, j.sig2) && !vf(`lumi-update-v2\n7.7.7\n${sha}\namd64`, j.sig2),
      '다른 버전·기기 종류에도 맞음(서명이 안 묶임)'
    );
    fs.rmSync(`${W}/latest.json`);
  };
  assert.equal(run({}).rc, 0, '키가 없어도 묶음만 있으면 멈추지 않음');
  assert.ok(!fs.existsSync(`${W}/latest.json`), '키가 없으면 latest.json 을 안 만듦');
  fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  let r = run({});
  assert.equal(r.rc, 0, r.out);
  assert.match(r.out, /올리지 않음/, 'PUBLISH 없이는 안 올림');
  check();
  fs.writeFileSync(
    keyFile,
    privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw-ok' })
  );
  r = run({ LUMI_KEY_PASS: 'pw-wrong' });
  assert.notEqual(r.rc, 0, '틀린 암호인데 통과');
  assert.ok(!fs.existsSync(`${W}/latest.json`), '틀린 암호인데 latest.json 이 생김');
  r = run({ LUMI_KEY_PASS: 'pw-ok' });
  assert.equal(r.rc, 0, r.out);
  check();
  console.log('release sign ok');
}
function bundle(v, broken, o = {}) {
  // bundle with the same layout as release.sh + latest.json. o.face = CPU of the lumi-face in the bundle, o.arch = device type in latest.json
  const d = `${T}/src-${v}${o.tag || ''}`;
  fs.mkdirSync(d);
  fs.copyFileSync(`${APP}/server.mjs`, `${d}/server.mjs`);
  fs.writeFileSync(`${d}/VERSION`, broken ? 'other' : v);
  if (o.face) fs.writeFileSync(`${d}/lumi-face`, elf(o.face));
  const f = `lumi-${v}${o.tag || ''}.tar.gz`;
  execFileSync('tar', ['-czf', `${T}/www/${f}`, '-C', d, '.']);
  const sha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(`${T}/www/${f}`))
      .digest('hex'),
    j = { version: v, url: f, sha256: sha, arch: o.arch || ARCH };
  return { ...j, sig: crypto.sign(null, Buffer.from(`${v}\n${sha}`), privateKey).toString('base64'), sig2: sign2(j) };
}
let latest = null;
const upd = http
  .createServer((q, r) =>
    q.url === '/latest.json'
      ? r.end(JSON.stringify(latest))
      : q.url === '/huge1.tgz'
        ? (r.writeHead(200, { 'content-length': 3e8 }), r.write(Buffer.alloc(1000)), setTimeout(() => r.destroy(), 200))
        : q.url === '/huge2.tgz'
          ? (r.writeHead(200),
            (function w(n) {
              if (n > 0 && !r.destroyed) r.write(Buffer.alloc(2 ** 20), () => w(n - 1));
              else r.end();
            })(230))
          : fs
              .createReadStream(`${T}/www${q.url}`)
              .on('error', () => {
                r.statusCode = 404;
                r.end();
              })
              .pipe(r)
  )
  .listen(UPD, '127.0.0.1');
const LEGALV = /LEGAL_VERSION = '([^']+)'/.exec(fs.readFileSync(`${__dirname}/../srv/legal.mjs`, 'utf8'))[1]; // current terms version: used to simulate a device that has agreed (test/terms.test.mjs)
const env = {
  ...process.env,
  LUMI_LEGAL_URL: '',
  PORT,
  PATH: `${T}/bin:${process.env.PATH}`,
  HOME: `${T}/home`,
  LUMI_HOME: `${T}/opt`,
  LUMI_DATA: `${T}/var/data`,
  LUMI_PUBKEY: `${T}/update.pub`,
  LUMI_UPDATE: `http://127.0.0.1:${UPD}/latest.json`,
  LUMI_PASSWD: `${T}/passwd.sock`,
  LUMI_SHARE_URL: 'http://127.0.0.1:8788',
  LUMI_SHARE_PORT: 8788,
  LUMI_URL: 'http://127.0.0.1:8786',
  LUMI_LINK: 'http://127.0.0.1:8785',
  LUMI_LOGIN: 'http://127.0.0.1:8785',
}; // the QR uses LUMI_URL, the device polls LUMI_LINK
// fake relay + login server: when the phone login finishes, the sealed token is placed under the code (linked). The device fetches it by sending the verifier
const linked = {};
let verOk = false;
const relay = http
  .createServer((q, r) => {
    const m = /^\/api\/link\/([\w-]+)$/.exec(q.url);
    if (m) {
      const tk = linked[m[1]];
      if (!tk) {
        r.statusCode = 204;
        return r.end();
      }
      delete linked[m[1]];
      verOk =
        crypto
          .createHash('sha256')
          .update(String(q.headers['x-lumi-verifier']))
          .digest()
          .subarray(0, 16)
          .toString('base64url') === m[1];
      return r.end(JSON.stringify({ token: tk }));
    }
    let b = '';
    q.on('data', d => (b += d)).on('end', () => {
      const ok = q.url === '/api/google/token' && JSON.parse(b).token === 'sealed-1';
      r.statusCode = ok ? 200 : 401;
      r.end(JSON.stringify(ok ? { access_token: 'at', expires_in: 3600, email: 'me@example.com' } : {}));
    });
  })
  .listen(8785, '127.0.0.1');
// Fake admin password helper (the root side): received lines go to `said`. Once a password is set, later set calls return exists ('no touch 1' = the screen was not pressed -> notouch, 'old os 12' = bad like an old OS, 'too many 1' = over 5 attempts per day -> limit); clear needs the current password (none if there is none). 'try later' = blocked (busy)
// SSH (sshon <pw>\t<key>, sshoff, sshreset, sshstat): enabling needs the current password, and nokey if there is no key
const said = [];
let pw = null,
  sshOn = false,
  keyT = null;
const helper = require('net')
  .createServer(s =>
    s.on('data', d => {
      const l = String(d).trim(),
        [cmd, ...a] = l.split(' '),
        arg = a.join(' ');
      said.push(l);
      if (cmd.startsWith('ssh')) {
        const [p0, k] = arg.split('\t');
        let r = 'ok';
        if (cmd === 'sshstat') r = `${sshOn ? 'on' : 'off'} ${keyT || '-'}`;
        else if (cmd === 'sshoff') sshOn = false;
        else if (cmd === 'sshreset') {
          sshOn = false;
          keyT = null;
        } else if (k && !/^ssh-ed25519 [A-Za-z0-9+/=]{40,}/.test(k)) r = 'badkey';
        else if (!pw) r = 'none';
        else if (p0 !== pw) r = 'wrong';
        else {
          if (k) keyT = k.split(' ')[0];
          if (keyT) sshOn = true;
          else r = 'nokey';
        }
        return s.end(r + '\n');
      }
      if (cmd === 'check')
        return s.end((arg === 'try later' ? 'busy' : !pw ? 'none' : arg === pw ? 'ok' : 'wrong') + '\n');
      s.end(
        (cmd === 'status'
          ? pw
            ? 'set'
            : 'none'
          : arg === 'try later'
            ? 'busy'
            : cmd === 'set'
              ? pw
                ? 'exists'
                : arg === 'no touch 1'
                  ? 'notouch'
                  : arg === 'old os 12'
                    ? 'bad'
                    : arg === 'too many 1'
                      ? 'limit'
                      : ((pw = arg), 'ok')
              : !pw
                ? 'none'
                : arg === pw
                  ? ((pw = null), 'ok')
                  : 'wrong') + '\n'
      );
    })
  )
  .listen(`${T}/passwd.sock`);
let srv;
const start = (e = env) =>
  new Promise(ok => {
    srv = spawn('node', [`${APP}/server.mjs`], { env: e, stdio: ['ignore', 'pipe', 'inherit'] });
    srv.stdout.once('data', ok);
  });
const get = u => fetch(U + u).then(async r => [r.status, await r.json()]);
const post = (u, b) =>
  fetch(U + u, { method: 'POST', headers: { 'x-lumi': '1' }, body: JSON.stringify(b || {}) }).then(async r => [
    r.status,
    await r.json(),
  ]);
const log = () => fs.readFileSync(`${T}/log`, 'utf8');
(async () => {
  try {
    await start();
    // the terminal (shell) does not receive the server's secret environment variables (admin hash, tokens...); the server itself still uses them
    srv.kill();
    await new Promise(ok => srv.once('exit', ok));
    await start({
      ...env,
      ADMIN_HASH: '$6$LEAKME',
      ADMIN_RESET: '1',
      CF_ACCOUNT_ID: 'LEAKCF',
      MY_SECRET_TOKEN: 'LEAKTOK',
      WORKERS_AI_TOKEN: 'LEAKWAI',
    });
    {
      const ctl = new AbortController(),
        sse = await fetch(`${U}/api/term?cols=100&rows=30`, { signal: ctl.signal });
      let out = '';
      (async () => {
        try {
          for await (const ch of sse.body)
            for (const m of Buffer.from(ch)
              .toString()
              .matchAll(/^data: (\S+)$/gm))
              out += Buffer.from(m[1], 'base64').toString();
        } catch {}
      })();
      await fetch(`${U}/api/term`, {
        method: 'POST',
        headers: { 'x-lumi': '1' },
        body: "env | grep -c 'LEAK[MKCTW]'; env | grep -c 'LUMI_DAT[A]'; echo END$((6*7))\r",
      });
      for (let i = 0; i < 50 && !out.includes('END42'); i++) await new Promise(r => setTimeout(r, 100));
      ctl.abort();
      assert.ok(out.includes('END42'), 'shell ran: ' + out.slice(-200));
      assert.match(
        out,
        /0\r?\n1\r?\nEND42/,
        '비밀 환경변수 0개·일반 환경변수는 그대로: ' + JSON.stringify(out.slice(-120))
      );
      console.log('shell env ok');
    }
    srv.kill();
    await new Promise(ok => srv.once('exit', ok));
    await start();
    // Wi‑Fi
    let [c, j] = await get('/api/net');
    assert.deepEqual([c, j.wifi, j.conn], [200, true, { type: 'wired', name: 'Wired connection 1' }]);
    assert.deepEqual(
      j.list.map(n => [n.ssid, n.signal, n.secure]),
      [
        ['Cafe:5G', 80, true],
        ['Home', 70, true],
        ['Free', 30, false],
      ],
      'escaped ":" and strongest of the same name'
    );
    [c, j] = await post('/api/net', { ssid: 'Home', pass: 'wrong' });
    assert.deepEqual([c, j.error], [409, '비밀번호가 맞지 않아요']);
    [c] = await post('/api/net', { ssid: 'Home', pass: 'right' });
    assert.equal(c, 200);
    [c] = await post('/api/net', { ssid: 'x'.repeat(33) });
    assert.equal(c, 400);
    [c, j] = await post('/api/net', { ssid: ' ', hidden: true });
    assert.deepEqual([c, j.error], [400, 'Wi‑Fi 이름을 넣어 주세요']);
    [c] = await post('/api/net', { ssid: 'Secret Net', pass: 'right', hidden: true });
    assert.equal(c, 200, '숨긴 Wi‑Fi: 이름으로 찾아 붙는다');
    [c, j] = await post('/api/net', { ssid: 'Nope', pass: 'right', hidden: true });
    assert.deepEqual([c, j.error], [409, '그 이름의 Wi‑Fi를 못 찾았어요. 이름을 다시 봐 주세요(대소문자도)']);
    assert.ok(log().includes('nmcli --ask dev wifi connect Secret Net hidden yes'), 'hidden yes');
    assert.ok(
      !log().includes('password wrong'),
      '틀린 비밀번호도 명령 인자로 다시 해 보지 않는다(LUMI_WIFI_ARGV 를 켜지 않으면)'
    );
    assert.ok(
      log().includes('nmcli --ask dev wifi connect Home') && !log().includes('password right'),
      '맞는 비밀번호는 표준 입력으로만(명령 인자에 안 남는다)'
    );
    console.log('net ok');
    // Update: a wrong signature is refused, a version that failed before (bad) is not installed, and a valid one is extracted into releases/, current is switched and the server exits
    latest = { ...bundle('1.0.0'), sig2: bundle('0.0.8').sig2 };
    [c, j] = await get('/api/update');
    assert.equal(j.latest.error, '업데이트 서명이 맞지 않아요');
    [c, j] = await post('/api/update');
    assert.equal(c, 409);
    latest = bundle('1.0.4');
    delete latest.sig2;
    [c, j] = await get('/api/update');
    assert.equal(j.latest.error, '업데이트 서명이 맞지 않아요', '옛 서명(sig)만 있으면 안 받는다');
    latest = { ...bundle('1.0.5'), arch: OTHER };
    [c, j] = await get('/api/update');
    assert.equal(j.latest.error, '업데이트 서명이 맞지 않아요', '서명 뒤에 기기 종류만 바꾸면 거절');
    latest = bundle('1.0.6', false, { arch: OTHER });
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [409, '이 기기용 업데이트가 아니에요']);
    latest = bundle('1.0.7', false, { face: OTHER });
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [409, '이 기기용 파일이 아니에요']);
    latest = bundle('0.0.1');
    [c, j] = await get('/api/update');
    assert.equal(j.latest.newer, false);
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [409, '지금 버전보다 낮은 버전이라 설치하지 않아요']);
    latest = bundle('0.0.9');
    [c, j] = await get('/api/update');
    assert.equal(j.latest.bad, true);
    [c] = await post('/api/update');
    assert.equal(c, 409);
    latest = { ...bundle('1.0.1'), sha256: '0'.repeat(64) };
    latest.sig2 = sign2(latest);
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [409, '내려받은 파일이 손상됐어요']);
    latest = bundle('1.0.2', true);
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [409, '파일 안의 버전이 달라요']);
    latest = bundle('1.0.3');
    [c, j] = await get('/api/update');
    assert.deepEqual(
      [j.version, j.latest],
      [fs.readFileSync(`${APP}/VERSION`, 'utf8').trim(), { version: '1.0.3', bad: false, newer: true, fix: false }]
    );
    // a bundle over 200 MB (both the announced size and the size actually received) is refused
    const L3 = latest,
      b8 = bundle('1.0.8');
    latest = { ...b8, url: 'huge1.tgz' };
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [413, '업데이트 파일이 너무 커요'], 'content-length 로 거절');
    latest = { ...b8, url: 'huge2.tgz' };
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j.error], [413, '업데이트 파일이 너무 커요'], '받으면서 세다가 거절');
    latest = L3;
    const exited = new Promise(ok => srv.once('exit', ok));
    {
      const both = await Promise.all([post('/api/update'), post('/api/update')]);
      assert.deepEqual(
        both,
        [
          [200, { version: '1.0.3' }],
          [200, { version: '1.0.3' }],
        ],
        '겹쳐 눌러도(자동 업데이트와 수동) 한 번만 깔고 둘 다 같은 결과'
      );
      [c, j] = both[0];
    }
    assert.equal(await exited, 0, 'server exits so systemd starts the new one');
    assert.equal(fs.readlinkSync(`${T}/opt/current`), `${T}/opt/releases/1.0.3`);
    assert.deepEqual(JSON.parse(fs.readFileSync(`${T}/var/pending.json`)), { prev: `${T}/opt/factory`, next: '1.0.3' });
    assert.deepEqual(fs.readdirSync(`${T}/opt/releases`), ['1.0.3']);
    console.log('update ok');
    await start();
    // same version but the current display program is for another CPU (an old image fetched the wrong bundle): it is installed again even though the version is the same
    const V = fs.readFileSync(`${APP}/VERSION`, 'utf8').trim();
    latest = bundle(V, false, { face: ARCH });
    [c, j] = await get('/api/update');
    assert.deepEqual([j.latest.newer, j.latest.fix], [false, false]);
    fs.writeFileSync(`${T}/opt/current/lumi-face`, elf(OTHER));
    [c, j] = await get('/api/update');
    assert.equal(j.latest.fix, true);
    const ex2 = new Promise(ok => srv.once('exit', ok));
    [c, j] = await post('/api/update');
    assert.deepEqual([c, j], [200, { version: V }]);
    await ex2;
    assert.equal(fs.readlinkSync(`${T}/opt/current`), `${T}/opt/releases/${V}`);
    console.log('fix ok');
    await start();
    // Developer: SSH is enabled only after the root helper verifies the admin password (the server does not use ~/.ssh and does not call systemctl). Malformed keys are refused. AI keys are not accepted
    [c, j] = await post('/api/dev', { ssh: true });
    assert.deepEqual(
      [c, j.error],
      [409, 'SSH는 관리자 비밀번호가 있어야 켤 수 있어요. SD 카드 lumi.conf에 ADMIN_HASH를 적어 주세요']
    );
    [c] = await post('/api/dev', { key: 'ssh-ed25519 nope' });
    assert.equal(c, 400);
    pw = 'dev pw';
    [c, j] = await post('/api/dev', { ssh: true, pw: 'dev pw' });
    assert.deepEqual([c, j.error], [400, '공개키를 먼저 넣어 주세요']);
    const K1 = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl me@pc';
    [c, j] = await post('/api/dev', { key: K1, ssh: true, pw: 'nope' });
    assert.deepEqual([c, j.error], [403, '비밀번호가 맞지 않아요']);
    [c, j] = await post('/api/dev', { ssh: true, pw: 'dev pw' });
    assert.deepEqual([c, j.ssh, j.key], [200, true, 'ssh-ed25519']);
    assert.ok(said.includes(`sshon dev pw\t${K1}`), '넣어 둔 키를 도우미에');
    assert.ok(
      !fs.existsSync(`${T}/var/ssh-key.pub`) &&
        !fs.existsSync(`${T}/home/.ssh/authorized_keys`) &&
        !log().includes('ssh.service'),
      '서버는 키 파일·ssh 를 직접 안 만진다'
    );
    [c, j] = await post('/api/dev', { ssh: false });
    assert.deepEqual([c, j.ssh], [200, false]);
    pw = null;
    [c, j] = await post('/api/dev', { acct: 'a'.repeat(32), token: 't'.repeat(40) });
    assert.equal(c, 200);
    assert.ok(!fs.existsSync(`${T}/var/secrets.env`), 'AI 키는 받지 않는다');
    assert.ok(['avenpa', 'login', 'blocked'].includes(j.ai));
    srv.kill();
    await new Promise(ok => srv.once('exit', ok)); // the server used to be restarted here after receiving an AI key; keys are no longer accepted, so the test stops it itself
    console.log('dev ok');
    // Admin password: shorter than 4 characters is refused, a password containing spaces is kept as is, the second set returns 409, and clearing needs the current password
    await start();
    [c, j] = await get('/api/admin');
    assert.deepEqual([c, j], [200, { set: false }]);
    [c, j] = await post('/api/admin', { pw: 'short' });
    assert.equal(c, 400);
    [c] = await post('/api/admin', { pw: 'a'.repeat(65) });
    assert.equal(c, 400);
    [c] = await post('/api/admin', { pw: 'abc\ndef12' });
    assert.equal(c, 400);
    [c] = await post('/api/admin', {});
    assert.equal(c, 400);
    assert.ok(!said.some(l => l.startsWith('set')), '잘못된 비밀번호는 도우미까지 안 간다');
    [c, j] = await post('/api/admin', { pw: 'no touch 1' });
    assert.deepEqual([c, j.error], [408, '화면을 누르고 있지 않아서 정하지 않았어요']);
    assert.deepEqual(await get('/api/admin'), [200, { set: false }]);
    [c] = await post('/api/admin', { pw: 'old os 12' });
    assert.equal(c, 501);
    [c, j] = await post('/api/admin', { pw: 'too many 1' });
    assert.deepEqual([c, j.error], [429, '오늘은 더 해 볼 수 없어요. 내일 다시 해 주세요']);
    [c, j] = await post('/api/admin', { pw: 'my pass 1' });
    assert.deepEqual([c, j], [200, { ok: true }]);
    assert.ok(said.includes('set my pass 1'), '띄어쓰기 든 비밀번호가 그대로');
    assert.deepEqual(await get('/api/admin'), [200, { set: true }]);
    [c, j] = await post('/api/admin', { pw: 'another one' });
    assert.deepEqual([c, j.error], [409, '이미 정해져 있어요']);
    assert.equal(pw, 'my pass 1', '이미 정한 비밀번호는 못 바꾼다');
    [c, j] = await post('/api/admin/check', { pw: 'nope' });
    assert.deepEqual([c, j.error], [403, '비밀번호가 맞지 않아요']);
    assert.equal((await post('/api/admin/check', { pw: 'try later' }))[0], 429);
    assert.equal((await post('/api/admin/check', {}))[0], 403);
    [c, j] = await post('/api/admin/check', { pw: 'my pass 1' });
    assert.deepEqual([c, j], [200, { ok: true }]);
    assert.equal(pw, 'my pass 1', '확인은 비밀번호를 안 지운다');
    [c, j] = await post('/api/admin/clear', { pw: 'nope' });
    assert.deepEqual([c, j.error], [403, '비밀번호가 맞지 않아요']);
    assert.equal((await post('/api/admin/clear', { pw: 'try later' }))[0], 429);
    [c, j] = await post('/api/admin/clear', { pw: 'my pass 1' });
    assert.deepEqual([c, j], [200, { ok: true }]);
    assert.deepEqual(await get('/api/admin'), [200, { set: false }]);
    assert.deepEqual(
      await post('/api/admin/clear', { pw: 'my pass 1' }),
      [200, { ok: true }],
      'nothing to clear is fine'
    );
    assert.deepEqual(
      await post('/api/admin/check', { pw: 'my pass 1' }),
      [200, { ok: true, none: true }],
      '비밀번호가 없으면 잠금을 푼다'
    );
    console.log('admin ok');
    // Phone upload: only the token URL is open; names are reduced to the basename, limited to 120 characters (extension kept), and a duplicate gets (2); only music and photos; over 500 MB gives 413 before the body is read; the listener closes when switched off
    [c, j] = await get('/api/share');
    assert.deepEqual([c, j], [200, { on: false, got: [] }]);
    for (const d of ['music', 'photos']) {
      fs.mkdirSync(`${T}/var/${d}`, { recursive: true });
      fs.writeFileSync(`${T}/var/${d}/.up-stale1`, 'x');
      fs.writeFileSync(`${T}/var/${d}/keep.${d === 'music' ? 'txt' : 'txt'}`, 'k');
    } // leftover temporary file from an interrupted upload
    [c, j] = await post('/api/share', { on: true });
    for (const d of ['music', 'photos']) {
      assert.ok(!fs.existsSync(`${T}/var/${d}/.up-stale1`), '켤 때 낡은 .up-* 를 지운다');
      assert.ok(fs.existsSync(`${T}/var/${d}/keep.txt`), '남의 파일은 안 건드림');
      fs.rmSync(`${T}/var/${d}/keep.txt`);
    }
    const S = j.url;
    assert.ok(c === 200 && /^http:\/\/127\.0\.0\.1:8788\/[\w-]{16}$/.test(S) && j.until > Date.now());
    assert.equal((await post('/api/share', { on: true }))[1].url, S, 'already on = same address');
    const page = await fetch(S);
    assert.ok(page.ok && (await page.text()).includes('음악·사진 올리기'));
    assert.equal((await fetch(S.slice(0, -1) + (S.endsWith('_') ? '-' : '_'))).status, 404);
    assert.equal((await fetch('http://127.0.0.1:8788/api/sys')).status, 404);
    const up = (name, b = 'abc') =>
      fetch(`${S}/up?name=${encodeURIComponent(name)}`, { method: 'POST', body: b }).then(async r => [
        r.status,
        await r.json(),
      ]);
    assert.deepEqual(await up('../../x/노래.mp3'), [200, { name: '노래.mp3' }]);
    assert.deepEqual(await up('노래.mp3'), [200, { name: '노래 (2).mp3' }]);
    assert.equal(fs.readFileSync(`${T}/var/music/노래.mp3`, 'utf8'), 'abc');
    assert.equal((await up('a.txt'))[0], 415);
    const long = (await up('x'.repeat(200) + '.png'))[1].name;
    assert.ok(long.length === 120 && long.endsWith('.png') && fs.existsSync(`${T}/var/photos/${long}`));
    assert.equal(
      await new Promise(ok => {
        const q = http.request(`${S}/up?name=big.mp3`, { method: 'POST', headers: { 'content-length': 6e8 } }, r => {
          ok(r.statusCode);
          q.destroy();
        });
        q.on('error', () => {});
        q.flushHeaders();
      }),
      413
    );
    assert.deepEqual(fs.readdirSync(`${T}/var/music`).sort(), ['노래 (2).mp3', '노래.mp3'], 'no temp files left');
    [c, j] = await get('/api/share');
    assert.deepEqual([j.on, j.got], [true, ['노래.mp3', '노래 (2).mp3', long]]);
    // A name of 100 Korean characters (300 bytes) exceeds the filename limit (255 bytes): it is shortened to within 200 bytes (on a character boundary) and no temporary file is left
    {
      const kr = '가나다라마바사아자차'.repeat(10) + '.png',
        [kc, kj] = await up(kr);
      assert.equal(kc, 200);
      assert.ok(
        Buffer.byteLength(kj.name) <= 204 &&
          kj.name.endsWith('.png') &&
          Buffer.byteLength(kj.name.slice(0, -4)) <= 200 &&
          !kj.name.includes('\ufffd') &&
          fs.existsSync(`${T}/var/photos/${kj.name}`),
        kj.name
      );
      assert.equal(kj.name.slice(0, -4), [...kr.slice(0, -4)].slice(0, 66).join(''), '66 글자(198 바이트)');
      assert.deepEqual((await up(kr))[1].name, kj.name.slice(0, -4) + ' (2).png', '같은 이름은 (2)');
    }
    // no temporary file is left even if the upload is cut off
    await new Promise(ok => {
      const q = http.request(
        `${S}/up?name=cut.mp3`,
        { method: 'POST', headers: { 'content-length': 5000 }, agent: false },
        () => {}
      );
      q.on('error', () => ok());
      q.write('abc');
      setTimeout(() => q.destroy(), 150);
      setTimeout(ok, 400);
    });
    await new Promise(r => setTimeout(r, 300));
    for (const d of ['music', 'photos'])
      assert.ok(
        !fs.readdirSync(`${T}/var/${d}`).some(n => n.startsWith('.up-')),
        '끊긴 업로드의 임시 파일: ' + fs.readdirSync(`${T}/var/${d}`)
      );
    await post('/api/share', { on: false });
    assert.deepEqual(await get('/api/share'), [200, { on: false, got: [] }]);
    await assert.rejects(fetch(S), 'listener closed');
    // Concurrent uploads: free space accounts for all bytes being received (507 if free space - in progress - this one < reserve), up to 8 concurrent connections, and the reservation is released when an upload ends
    srv.kill();
    await new Promise(ok => srv.once('exit', ok));
    {
      const st = fs.statfsSync(T),
        freeMB = Math.floor((st.bavail * st.bsize) / 2 ** 20);
      await start({ ...env, LUMI_SHARE_RESERVE_MB: String(freeMB - 700) });
    } // reserve set to "free space - 700 MB": two 400 MB uploads do not fit, one does
    {
      const S2 = (await post('/api/share', { on: true }))[1].url,
        port = 8788;
      await new Promise(r => setTimeout(r, 300));
      const rq = (len, name = 'p.mp3', hold = true) =>
        new Promise(ok => {
          const q = http.request(
            `${S2}/up?name=${name}`,
            { method: 'POST', headers: { 'content-length': len, connection: 'close' }, agent: false },
            r => {
              r.resume();
              r.on('end', () => ok([r.statusCode, q]));
            }
          );
          q.on('error', () => ok(['err', q]));
          q.flushHeaders();
          if (!hold) q.end('abc');
          if (hold) setTimeout(() => ok(['held', q]), 250);
        });
      const socks = await Promise.all(
        Array.from(
          { length: 8 },
          () =>
            new Promise(ok => {
              const k = require('net').connect(port, '127.0.0.1', () => ok(k));
              k.on('error', () => ok(k));
            })
        )
      );
      assert.equal(
        await new Promise(ok => {
          const q = http.get(S2, { agent: false }, r => {
            r.resume();
            ok(r.statusCode);
          });
          q.on('error', () => ok('refused'));
          setTimeout(() => ok('refused'), 1500);
        }),
        'refused',
        '9번째 연결은 안 받는다'
      );
      socks.forEach(k => k.destroy());
      await new Promise(r => setTimeout(r, 300));
      const [h1, q1] = await rq(4e8);
      assert.equal(h1, 'held');
      const [r2] = await rq(4e8, 'p2.mp3', false);
      assert.equal(r2, 507, '첫 400MB 가 받는 중이면 둘째 400MB 는 공간 부족');
      q1.destroy();
      await new Promise(r => setTimeout(r, 400));
      const [r3] = await rq(3, 'p3.mp3', false);
      assert.equal(r3, 200, '끊기면 예약이 풀려 다시 받는다');
      assert.ok(!fs.readdirSync(`${T}/var/music`).some(n => n.startsWith('.up-')));
      await post('/api/share', { on: false });
      console.log('share parallel ok');
    }
    console.log('share ok');
    // Device Google link (QR): link is only present before connecting; when the phone login finishes (token at the relay) the device fetches it (verifier checked). Afterwards there is no link
    [c, j] = await get('/api/google');
    assert.ok(j.needTerms === true && !j.link, '동의 전엔 QR 주소가 없다');
    fs.writeFileSync(`${T}/var/data/setup.json`, JSON.stringify({ terms: true, termsV: LEGALV })); // the value the on-screen consent button leaves (test/terms.test.mjs)
    [c, j] = await get('/api/google');
    const L = /^http:\/\/127\.0\.0\.1:8786\/\?google=([\w-]{22})&dk=[\w-]{43}&fp=[0-9a-f]{32}$/.exec(j.link);
    assert.ok(c === 200 && L && j.email === null, 'link to scan');
    assert.equal((await get('/api/google'))[1].link, j.link, 'same code while fresh');
    linked[L[1]] = 'sealed-1';
    for (let i = 0; i < 40 && (await get('/api/google'))[1].email !== 'me@example.com'; i++)
      await new Promise(r => setTimeout(r, 200));
    [c, j] = await get('/api/google');
    assert.deepEqual([j.email, j.link, verOk], ['me@example.com', undefined, true]);
    assert.ok(fs.existsSync(`${T}/var/data/google.json`));
    console.log('google link ok');
    srv.kill();
    await new Promise(ok => srv.once('exit', ok));
    // Factory reset: removes only the Wi-Fi connections, leaves in var/ only bad and empty data, music and photos, removes the public key too, and restarts
    fs.writeFileSync(`${T}/var/music/a.mp3`, '');
    await start();
    pw = 'still set';
    [c, j] = await post('/api/factory');
    assert.deepEqual(
      [c, j.error],
      [409, '관리자 비밀번호가 아직 있어요. 설정에서 비밀번호를 먼저 지워 주세요'],
      '비밀번호가 남아 있으면 서버가 거절'
    );
    assert.ok(!log().includes('systemctl reboot'));
    pw = null;
    [c] = await post('/api/factory');
    assert.equal(c, 200);
    await new Promise(r => setTimeout(r, 800));
    assert.ok(
      log().includes('nmcli con delete id Home') &&
        !log().includes('delete id Wired') &&
        log().includes('systemctl reboot')
    );
    assert.deepEqual(fs.readdirSync(`${T}/var`).sort(), ['bad', 'data', 'music', 'photos']);
    for (const d of ['data', 'music', 'photos']) assert.deepEqual(fs.readdirSync(`${T}/var/${d}`), []);
    assert.ok(!fs.existsSync(`${T}/home/.ssh/authorized_keys`));
    assert.ok(said.includes('sshreset'), 'SSH 도 끄고 키도 지운다');
    console.log('factory ok');
    // Hardware detection (device mode, overridden with LUMI_HW): missing parts are false, speech and dictation are refused immediately without calling the AI, no camera gives 501. LUMI_AI pointing at another address (LAN, loopback) is ignored on a device
    srv.kill();
    await new Promise(ok => srv.once('exit', ok));
    await start({
      ...env,
      LUMI_HW: '{"mic":false,"speaker":false,"camera":false,"battery":false}',
      LUMI_AI: 'http://192.168.0.9:8801',
    });
    [c, j] = await get('/api/hw');
    assert.equal(c, 200);
    for (const k of ['mic', 'speaker', 'camera', 'battery', 'body']) assert.equal(j[k], false, k);
    for (const k of ['cameraTool', 'model']) assert.ok(k in j);
    assert.ok(Array.isArray(j.sensors) && Array.isArray(j.serial) && j.cores > 0);
    [c, j] = await get('/api/sys');
    assert.deepEqual([j.hw.mic, j.hw.speaker, j.hw.camera, j.hw.body], [false, false, false, false]);
    [c, j] = await post('/api/tts', { text: '안녕' });
    assert.deepEqual([c, j.nospeaker], [409, true]);
    [c, j] = await post('/api/stt');
    assert.deepEqual([c, j.nomic], [409, true]);
    [c, j] = await post('/api/camera');
    assert.equal(c, 501);
    assert.match(j.error, /카메라/);
    [c, j] = await get('/api/dev');
    assert.notEqual(j.ai, 'dev', '기기에선 loopback 시험 주소가 없다');
    console.log('hw ok');
    srv.kill();
    const { LUMI_HOME, ...plain } = env;
    await start(plain); // a server that is not a device (development)
    for (const u of ['/api/net', '/api/update', '/api/dev', '/api/share'])
      assert.deepEqual(await get(u), [200, { error: '로봇 기기에서만 돼요' }]);
    assert.equal((await get('/api/google'))[1].link, undefined, 'web version keeps the old way');
    assert.equal((await post('/api/net', { ssid: 'Home' }))[0], 501);
    assert.equal((await post('/api/factory'))[0], 501);
    console.log('not-device ok');
    // OS files (static): admin password limits, polkit, service hardening, sudo attempt limit
    {
      const F = f => fs.readFileSync(path.join(__dirname, 'files', f), 'utf8');
      assert.match(
        F('usr/lib/lumi/passwd'),
        /^F=\/var\/lib\/lumi-os\/passwd\.fail /m,
        '틀린 횟수는 다시 켜도 남는 디스크(root 폴더)에'
      );
      {
        // the touch check must read the device's key bits correctly (the kernel omits leading zeros: a virtio tablet whose last word is "0" used to be missed)
        const has = /^sub has \{.*\n.*\n.*\}$/m.exec(F('usr/lib/lumi/passwd'))[0],
          cap = `${T}/cap`;
        const hit = s => (
          fs.writeFileSync(cap, s + '\n'),
          execFileSync('perl', ['-e', `${has}\nprint has($ARGV[0], 330, 272)`, cap], { encoding: 'utf8' })
        );
        assert.deepEqual(
          ['30400 1f0000 0 0 0 0', '400 0 0 0 0 0', '10000 0 0 0 0', '10000000000000 0', 'fffffffffffffffe', '0'].map(
            hit
          ),
          ['1', '1', '1', '0', '0', '0']
        );
      }
      const vm = require('vm'),
        rules = [],
        polkit = { Result: { YES: 'yes', NOT_HANDLED: 'nh' }, addRule: f => rules.push(f) };
      vm.runInNewContext(F('etc/polkit-1/rules.d/50-lumi.rules'), { polkit });
      const pk = (id, d = {}, u = 'lumi') => rules[0]({ id, lookup: k => d[k] }, { user: u }),
        NM = 'org.freedesktop.NetworkManager.';
      for (const a of ['network-control', 'settings.modify.system', 'wifi.scan']) assert.equal(pk(NM + a), 'yes', a);
      for (const a of ['enable-disable-wwan', 'sleep-wake', 'settings.modify.hostname', 'settings.modify.global-dns'])
        assert.equal(pk(NM + a), 'nh', a);
      assert.equal(pk('org.freedesktop.login1.reboot'), 'yes');
      for (const a of ['org.freedesktop.login1.power-off', 'org.freedesktop.timedate1.set-time'])
        assert.equal(pk(a), 'nh', a);
      assert.equal(pk(NM + 'network-control', {}, 'bob'), 'nh');
      assert.equal(
        pk('org.freedesktop.systemd1.manage-units', { unit: 'ssh.service', verb: 'restart' }),
        'nh',
        'SSH 는 root 도우미로만'
      );
      assert.equal(pk('org.freedesktop.systemd1.manage-units', { unit: 'ssh.service', verb: 'kill' }), 'nh');
      assert.equal(pk('org.freedesktop.systemd1.manage-units', { unit: 'lumi.service', verb: 'stop' }), 'nh');
      const svc = F('etc/systemd/system/lumi.service');
      for (const d of [
        'ProtectControlGroups',
        'ProtectKernelModules',
        'ProtectHostname',
        'LockPersonality',
        'RestrictRealtime',
      ])
        assert.match(svc, new RegExp(`^${d}=yes$`, 'm'), d);
      assert.match(svc, /^SystemCallArchitectures=native$/m);
      for (const d of [
        'NoNewPrivileges',
        'RestrictSUIDSGID',
        'RestrictNamespaces',
        'ProtectSystem',
        'ProtectKernelTunables',
        'ProtectClock',
        'ProtectKernelLogs',
      ])
        assert.doesNotMatch(svc, new RegExp(`^${d}=`, 'm'), `${d}: 터미널 sudo·만들기 격리·밝기·장치가 깨진다`);
      const fl = F('etc/security/faillock.conf');
      assert.match(fl, /^dir = \/var\/lib\/lumi-os\/faillock$/m);
      assert.match(fl, /^unlock_time = [1-9]\d*$/m);
      assert.match(fl, /^deny = [3-9]$|^deny = \d\d$/m);
      assert.match(F('usr/lib/lumi/os-apply'), /^\/usr\/lib\/lumi\/pam-sudo$/m);
      assert.ok(fs.statSync(path.join(__dirname, 'files/usr/lib/lumi/pam-sudo')).mode & 0o100, 'pam-sudo 실행 권한');
      const pd = `${T}/pam`,
        sudoPam =
          '#%PAM-1.0\nsession    required   pam_env.so readenv=1 user_readenv=0\n@include common-auth\n@include common-account\n@include common-session-noninteractive\n';
      fs.mkdirSync(pd);
      fs.writeFileSync(`${pd}/sudo`, sudoPam);
      const pe = { ...process.env, PAM_SUDO: `${pd}/sudo`, LUMI_FAILLOCK: `${pd}/fl` },
        ps = () => execFileSync(path.join(__dirname, 'files/usr/lib/lumi/pam-sudo'), { env: pe });
      ps();
      let pam = fs.readFileSync(`${pd}/sudo`, 'utf8');
      assert.ok(fs.statSync(`${pd}/fl`).isDirectory() && (fs.statSync(`${pd}/fl`).mode & 0o777) === 0o700);
      const L = pam.split('\n'),
        ix = s => L.findIndex(l => l.includes(s));
      assert.ok(
        ix('faillock.so preauth') < ix('pam_unix.so') &&
          ix('pam_unix.so') < ix('faillock.so authfail') &&
          ix('faillock.so authfail') < ix('pam_permit.so'),
        'auth 순서'
      );
      assert.match(
        pam,
        /pam_unix\.so\n.*authfail\n.*pam_permit\.so\n.*account.*pam_faillock\.so\n@include common-account/,
        'success=1 은 authfail 한 줄만 건너뛰어 permit 로'
      );
      assert.match(pam, /^auth .*preauth/m);
      assert.ok(!/common-auth/.test(pam));
      assert.match(pam, /^@include common-session-noninteractive$/m);
      ps();
      assert.equal(fs.readFileSync(`${pd}/sudo`, 'utf8'), pam, '두 번 돌려도 같다');
      fs.writeFileSync(`${pd}/sudo`, 'auth required pam_unix.so\n');
      ps();
      assert.equal(fs.readFileSync(`${pd}/sudo`, 'utf8'), 'auth required pam_unix.so\n', '모양이 다르면 손대지 않는다');
    }
    console.log('os files ok');
    console.log('os ok');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    srv?.kill();
    upd.close();
    helper.close();
    relay.close();
  }
})();
