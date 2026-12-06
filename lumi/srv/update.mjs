import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { HOME, oops, L, read, put, VAR, VERSION, sh, setupJ, used } from './core.mjs';
import { osFetch, licReject, device } from './license.mjs';

const UPD = process.env.LUMI_UPDATE,
  PUB = process.env.LUMI_PUBKEY || '/usr/lib/lumi/update.pub';
// Signed text (v2): binds the device architecture (arm64, amd64) so a bundle for another CPU (the screen program would not start) is never accepted. "sig" (version and sha256 only) stays in latest.json for devices on earlier versions
const ARCH = process.env.LUMI_ARCH || ({ arm64: 'arm64', x64: 'amd64' }[process.arch] ?? process.arch);
const signed2 = j => `lumi-update-v2\n${j.version}\n${j.sha256}\n${j.arch}`;
const vcmp = (a, b) => {
  const x = String(a)
      .split(/[.-]/)
      .map(n => +n || 0),
    y = String(b)
      .split(/[.-]/)
      .map(n => +n || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};
const elfArch = f => {
  try {
    const b = Buffer.alloc(20),
      fd = fs.openSync(f, 'r');
    fs.readSync(fd, b, 0, 20, 0);
    fs.closeSync(fd);
    return b.readUInt32BE(0) === 0x7f454c46 ? { 183: 'arm64', 62: 'amd64' }[b.readUInt16LE(18)] || 'other' : 'other';
  } catch {
    return null;
  }
}; // which CPU lumi-face is built for (ELF e_machine); null if absent
const faceBad = () => HOME && ![null, ARCH].includes(elfArch(path.join(HOME, 'current', 'lumi-face'))); // the current version's screen program cannot run on this device (an old image received another CPU's bundle) -> reinstall even at the same version
async function latest() {
  if (!UPD) throw oops(L('업데이트 주소가 없어요', 'There is no update address'), 501);
  const unreachable = () => oops(L('업데이트 서버에 닿지 못했어요', 'I could not reach the update server'), 502);
  const r = await osFetch(UPD, 10000).catch(() => {
    throw unreachable();
  });
  if (!r.ok) throw (await licReject(r)) || unreachable();
  const j = await r.json().catch(() => {
    throw unreachable();
  });
  if (
    !/^\w[\w.-]{0,39}$/.test(j.version) ||
    j.version.includes('..') ||
    !/^[0-9a-f]{64}$/.test(j.sha256) ||
    !/^\w{1,16}$/.test(j.arch) ||
    !crypto.verify(null, Buffer.from(signed2(j)), fs.readFileSync(PUB), Buffer.from(String(j.sig2), 'base64'))
  )
    throw oops(L('업데이트 서명이 맞지 않아요', 'The update signature does not match'));
  if (j.arch !== ARCH) throw oops(L('이 기기용 업데이트가 아니에요', 'That update is not for this device'));
  return {
    ...j,
    bad: [GBAD, path.join(VAR, 'bad')].some(f => (read(f) || '').split('\n').includes(j.version)),
    newer: vcmp(j.version, VERSION) > 0,
    fix: j.version === VERSION && faceBad(),
  };
}
const GBAD = process.env.LUMI_GUARD_BAD || '/var/lib/lumi-guard/bad'; // versions the guard (root) rolled back. Older devices also have them in VAR/bad
let installing = null;
const MAXPKG = 200 * 2 ** 20; // one update at a time (an automatic update and the settings [Update] would delete each other's temp folder): a late caller waits for the same result. Bundle up to 200MB
const install = () => (installing ??= installOnce().finally(() => (installing = null)));
// Write the received body (in chunks) to a file while counting sha256 -> hex hash. Avoids holding the whole bundle in memory twice (512MB RAM devices); the announced size is not trusted, it is counted while receiving (tooBig() beyond max).
// Write errors (disk full, ENOSPC) arrive as the stream's 'error': with no listener the server would die on an unhandled exception, so attach it first and check per chunk. Test: test/srv.test.mjs (/dev/full)
async function saveStream(chunks, file, max, tooBig = () => new Error('too big')) {
  const hash = crypto.createHash('sha256'),
    out = fs.createWriteStream(file);
  let got = 0,
    werr = null;
  out.on('error', e => {
    werr = e;
  });
  try {
    for await (const c of chunks) {
      if (werr) throw werr;
      if ((got += c.length) > max) throw tooBig();
      hash.update(c);
      if (!out.write(c)) await Promise.race([once(out, 'drain'), once(out, 'close')]);
    }
    if (werr) throw werr;
    out.end();
    await finished(out);
  } catch (e) {
    out.destroy();
    throw werr || e;
  }
  return hash.digest('hex');
}
async function installOnce() {
  const j = await latest(),
    rel = path.join(HOME, 'releases'),
    dir = path.join(rel, j.version),
    tmp = dir + '.tmp',
    tgz = tmp + '.tgz',
    cur = path.join(HOME, 'current');
  if (j.version === VERSION && !j.fix) return { version: VERSION };
  if (!j.newer && !j.fix)
    throw oops(
      L(
        '지금 버전보다 낮은 버전이라 설치하지 않아요',
        'That is older than the current version, so I will not install it'
      )
    ); // re-presenting an old signed latest.json cannot downgrade
  if (j.bad)
    throw oops(
      L('이 버전은 전에 켜지지 않아서 건너뛰어요', 'This version failed to start before, so I am skipping it')
    );
  const bu = new URL(j.url, UPD),
    dl = await osFetch(bu, 600000, bu.origin === new URL(UPD).origin),
    tooBig = () => oops(L('업데이트 파일이 너무 커요', 'The update package is too big'), 413); // url is outside the signature, so the token is not sent if it points elsewhere
  if (!dl.ok) {
    const e = await licReject(dl);
    if (e) throw e;
  }
  if (+dl.headers.get('content-length') > MAXPKG) throw tooBig();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(tgz, { force: true });
  fs.mkdirSync(tmp, { recursive: true });
  try {
    if ((await saveStream(dl.body || [], tgz, MAXPKG, tooBig)) !== j.sha256)
      throw oops(L('내려받은 파일이 손상됐어요', 'The downloaded package is corrupted'));
    await sh('tar', ['-xzf', tgz, '-C', tmp, '--no-same-owner']);
    if (read(path.join(tmp, 'VERSION')) !== j.version)
      throw oops(L('파일 안의 버전이 달라요', 'The version inside the package does not match'));
    if (![null, ARCH].includes(elfArch(path.join(tmp, 'lumi-face'))))
      throw oops(L('이 기기용 파일이 아니에요', 'That package is not for this device'));
    osPart(tgz, j); // only a bundle that passed every check is handed to the guard
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  } finally {
    fs.rmSync(tgz, { force: true });
  }
  try {
    const prev = fs.realpathSync(cur);
    if (prev === dir) {
      fs.rmSync(dir + '.fix', { recursive: true, force: true });
      fs.renameSync(tmp, dir + '.fix');
      return await swap(dir + '.fix', prev, j.version);
    } // same-version repair: next to the running folder
    for (const n of fs.readdirSync(rel))
      if (![tmp, prev].includes(path.join(rel, n))) fs.rmSync(path.join(rel, n), { recursive: true, force: true }); // keep only the current and the new one
    fs.renameSync(tmp, dir);
    return await swap(dir, prev, j.version);
  } catch (e) {
    for (const f of ['os-part.tgz', 'os-part.json']) fs.rmSync(path.join(VAR, f), { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  } // if the swap failed, also remove the OS bundle that was handed over (up to 200MB)
}
// The bundle VAR/os-part.{tgz,json} used when the guard (root) installs the OS part: the update address needs a license token, so root cannot download it directly. The guard re-verifies signature and sha256 and deletes it.
// If it cannot be written (disk full), no half file is left: the app still changes and only the OS part waits for the next update
function osPart(tgz, j) {
  const t = path.join(VAR, 'os-part.tgz'),
    m = path.join(VAR, 'os-part.json');
  try {
    fs.rmSync(m, { force: true }); // so the old json never points at the new bundle while it is being written
    try {
      fs.renameSync(tgz, t + '.tmp');
    } catch {
      fs.copyFileSync(tgz, t + '.tmp');
    } // on the same filesystem just move (avoid rewriting 200MB)
    fs.renameSync(t + '.tmp', t);
    put(m, JSON.stringify({ version: j.version, sha256: j.sha256, arch: j.arch, sig2: j.sig2 }));
  } catch (e) {
    console.error('os-part:', e.code || e.message);
    for (const f of [t + '.tmp', t, m]) fs.rmSync(f, { force: true });
  }
}
// Switch to a new version: write pending.json (where to roll back) first, switch the current link, then exit (systemd starts the new version). If the guard does not see it up within 90s it rolls back to prev.
// If the link cannot be switched, delete pending (otherwise the guard sees the old version running and marks the new one bad). sync before switching, so a power loss cannot leave extracted files or pending as 0 bytes
async function swap(dir, prev, version) {
  const cur = path.join(HOME, 'current'),
    pend = path.join(VAR, 'pending.json');
  await sh('sync', []).catch(() => {});
  put(pend, JSON.stringify({ prev, next: version })); // written in one step (rename): if a half-written file were left, the guard would find it malformed, delete it and be unable to roll back
  try {
    fs.rmSync(cur + '.new', { force: true });
    fs.symlinkSync(dir, cur + '.new');
    fs.renameSync(cur + '.new', cur);
  } catch (e) {
    // switch the link in one step (rename)
    fs.rmSync(pend, { force: true });
    fs.rmSync(cur + '.new', { force: true });
    throw e;
  }
  await sh('sync', []).catch(() => {});
  setTimeout(() => process.exit(0), 300);
  return { version };
}
function night(s = setupJ()) {
  const m = t => (/^\d\d?:\d\d$/.test(t || '') ? +t.split(':')[0] * 60 + +t.split(':')[1] : null),
    a = m(s.sleep) ?? 120,
    b = m(s.wake) ?? 300,
    d = new Date(),
    n = d.getHours() * 60 + d.getMinutes();
  return a <= b ? n >= a && n < b : n >= a || n < b;
}
async function autoUpdate() {
  if (!HOME || !UPD || setupJ().autoup === false) return;
  const j = await latest().catch(() => null);
  if (!j || j.bad || !(j.newer || j.fix) || !(j.fix || (night() && Date.now() - used > 30 * 60e3))) return;
  console.log(`자동 업데이트: ${VERSION} -> ${j.version}${j.fix ? ' (화면 프로그램 고치기)' : ''}`);
  await install().catch(e => console.log('자동 업데이트 실패:', e.message));
}
function startUpdates() {
  if (!HOME) return;
  setTimeout(autoUpdate, 120e3).unref();
  setInterval(autoUpdate, 20 * 60e3).unref();
  try {
    device();
  } catch (e) {
    console.error('device key:', e.code || 'error');
  } // the device key is created at first start (QR and token requests use it)
}

export { night, install, latest, startUpdates, saveStream };
