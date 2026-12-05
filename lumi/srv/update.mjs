import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import { HOME, oops, L, read, put, VAR, VERSION, sh, setupJ, used } from './core.mjs';
import { osFetch, licReject, device } from './license.mjs';

const UPD = process.env.LUMI_UPDATE, PUB = process.env.LUMI_PUBKEY || '/usr/lib/lumi/update.pub';
// 서명하는 글(v2): 기기 종류(arm64·amd64)까지 묶는다 — 다른 CPU 용 묶음(화면 프로그램이 안 켜짐)을 받지 않게. "sig"(버전·sha256 만)는 이 전 버전 기기용으로 latest.json 에 같이 남는다
const ARCH = process.env.LUMI_ARCH || ({ arm64: 'arm64', x64: 'amd64' }[process.arch] ?? process.arch);
const signed2 = j => `lumi-update-v2\n${j.version}\n${j.sha256}\n${j.arch}`;
const vcmp = (a, b) => { const x = String(a).split(/[.-]/).map(n => +n || 0), y = String(b).split(/[.-]/).map(n => +n || 0); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
const elfArch = f => { try { const b = Buffer.alloc(20), fd = fs.openSync(f, 'r'); fs.readSync(fd, b, 0, 20, 0); fs.closeSync(fd); return b.readUInt32BE(0) === 0x7f454c46 ? ({ 183: 'arm64', 62: 'amd64' }[b.readUInt16LE(18)] || 'other') : 'other'; } catch { return null; } }; // lumi-face 가 어느 CPU 용인지(ELF e_machine), 없으면 null
const faceBad = () => HOME && ![null, ARCH].includes(elfArch(path.join(HOME, 'current', 'lumi-face'))); // 지금 버전의 화면 프로그램이 이 기기에서 못 돈다(옛 이미지가 다른 CPU 묶음을 받았을 때) -> 같은 버전이라도 다시 깐다
async function latest() {
  if (!UPD) throw oops(L('업데이트 주소가 없어요', 'There is no update address'), 501);
  const unreachable = () => oops(L('업데이트 서버에 닿지 못했어요', 'I could not reach the update server'), 502);
  const r = await osFetch(UPD, 10000).catch(() => { throw unreachable(); });
  if (!r.ok) throw (await licReject(r)) || unreachable();
  const j = await r.json().catch(() => { throw unreachable(); });
  if (!/^\w[\w.-]{0,39}$/.test(j.version) || j.version.includes('..') || !/^[0-9a-f]{64}$/.test(j.sha256) || !/^\w{1,16}$/.test(j.arch) || !crypto.verify(null, Buffer.from(signed2(j)), fs.readFileSync(PUB), Buffer.from(String(j.sig2), 'base64')))
    throw oops(L('업데이트 서명이 맞지 않아요', 'The update signature does not match'));
  if (j.arch !== ARCH) throw oops(L('이 기기용 업데이트가 아니에요', 'That update is not for this device'));
  return { ...j, bad: [GBAD, path.join(VAR, 'bad')].some(f => (read(f) || '').split('\n').includes(j.version)), newer: vcmp(j.version, VERSION) > 0, fix: j.version === VERSION && faceBad() };
}
const GBAD = process.env.LUMI_GUARD_BAD || '/var/lib/lumi-guard/bad'; // guard(root)가 되돌린 버전. 옛 기기는 VAR/bad 에도 있다
let installing = null; const MAXPKG = 200 * 2 ** 20; // 업데이트는 한 번에 하나만(자동 업데이트와 설정의 [업데이트] 가 겹치면 서로의 임시 폴더를 지운다): 늦게 온 쪽은 같은 결과를 기다린다. 묶음은 200MB 까지
const install = () => installing ??= installOnce().finally(() => installing = null);
// 받는 몸통(조각들)을 파일에 쓰면서 sha256 을 센다 -> 16진 해시. 묶음 전체를 메모리에 두 벌 쥐지 않게(램 512MB 기기), 알려 준 크기를 믿지 않고 받으면서도 센다(max 넘으면 tooBig()).
// 쓰기 오류(디스크 가득·ENOSPC)는 스트림 'error' 로 온다: 받는 쪽이 없으면 처리 안 된 예외로 서버가 죽는다 -> 먼저 붙여 두고 조각마다 확인. 시험: test/srv.test.mjs(/dev/full)
async function saveStream(chunks, file, max, tooBig = () => new Error('too big')) {
  const hash = crypto.createHash('sha256'), out = fs.createWriteStream(file); let got = 0, werr = null;
  out.on('error', e => { werr = e; });
  try {
    for await (const c of chunks) { if (werr) throw werr; if ((got += c.length) > max) throw tooBig(); hash.update(c); if (!out.write(c)) await Promise.race([once(out, 'drain'), once(out, 'close')]); }
    if (werr) throw werr; out.end(); await finished(out);
  } catch (e) { out.destroy(); throw werr || e; }
  return hash.digest('hex');
}
async function installOnce() {
  const j = await latest(), rel = path.join(HOME, 'releases'), dir = path.join(rel, j.version), tmp = dir + '.tmp', tgz = tmp + '.tgz', cur = path.join(HOME, 'current');
  if (j.version === VERSION && !j.fix) return { version: VERSION };
  if (!j.newer && !j.fix) throw oops(L('지금 버전보다 낮은 버전이라 설치하지 않아요', 'That is older than the current version, so I will not install it')); // 옛 서명 latest.json 을 다시 내밀어도 내려가지 않는다
  if (j.bad) throw oops(L('이 버전은 전에 켜지지 않아서 건너뛰어요', 'This version failed to start before, so I am skipping it'));
  const bu = new URL(j.url, UPD), dl = await osFetch(bu, 600000, bu.origin === new URL(UPD).origin), tooBig = () => oops(L('업데이트 파일이 너무 커요', 'The update package is too big'), 413); // url 은 서명 밖이라 다른 곳을 가리키면 토큰을 보내지 않는다
  if (!dl.ok) { const e = await licReject(dl); if (e) throw e; }
  if (+dl.headers.get('content-length') > MAXPKG) throw tooBig();
  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(tgz, { force: true }); fs.mkdirSync(tmp, { recursive: true });
  try {
    if (await saveStream(dl.body || [], tgz, MAXPKG, tooBig) !== j.sha256) throw oops(L('내려받은 파일이 손상됐어요', 'The downloaded package is corrupted'));
    await sh('tar', ['-xzf', tgz, '-C', tmp, '--no-same-owner']);
    if (read(path.join(tmp, 'VERSION')) !== j.version) throw oops(L('파일 안의 버전이 달라요', 'The version inside the package does not match'));
    if (![null, ARCH].includes(elfArch(path.join(tmp, 'lumi-face')))) throw oops(L('이 기기용 파일이 아니에요', 'That package is not for this device'));
    osPart(tgz, j); // 검사를 다 통과한 묶음만 감시에게 넘긴다
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  finally { fs.rmSync(tgz, { force: true }); }
  try {
    const prev = fs.realpathSync(cur);
    if (prev === dir) { fs.rmSync(dir + '.fix', { recursive: true, force: true }); fs.renameSync(tmp, dir + '.fix'); return await swap(dir + '.fix', prev, j.version); } // 같은 버전 고치기: 돌고 있는 폴더 옆에
    for (const n of fs.readdirSync(rel)) if (![tmp, prev].includes(path.join(rel, n))) fs.rmSync(path.join(rel, n), { recursive: true, force: true }); // 지금 것과 새 것만 남긴다
    fs.renameSync(tmp, dir);
    return await swap(dir, prev, j.version);
  } catch (e) { for (const f of ['os-part.tgz', 'os-part.json']) fs.rmSync(path.join(VAR, f), { force: true }); fs.rmSync(tmp, { recursive: true, force: true }); throw e; } // 못 바꿨으면 넘긴 OS 묶음(최대 200MB)도 거둔다
}
// 감시(guard, root)가 OS 부분을 깔 때 쓰는 묶음 VAR/os-part.{tgz,json}: 업데이트 주소는 라이선스 토큰이 있어야 받아서 root 는 직접 못 받는다. guard 가 서명·sha256 을 다시 확인하고 지운다.
// 못 쓰면(디스크 부족) 반쪽 파일을 남기지 않고 지운다: 앱은 그대로 바뀌고 OS 부분만 다음 업데이트로 미뤄진다
function osPart(tgz, j) {
  const t = path.join(VAR, 'os-part.tgz'), m = path.join(VAR, 'os-part.json');
  try {
    fs.rmSync(m, { force: true }); // 묶음을 쓰는 동안 옛 json 이 새 묶음을 가리키지 않게
    try { fs.renameSync(tgz, t + '.tmp'); } catch { fs.copyFileSync(tgz, t + '.tmp'); } // 같은 파일 시스템이면 옮기기만(200MB 를 다시 쓰지 않게)
    fs.renameSync(t + '.tmp', t); put(m, JSON.stringify({ version: j.version, sha256: j.sha256, arch: j.arch, sig2: j.sig2 }));
  } catch (e) { console.error('os-part:', e.code || e.message); for (const f of [t + '.tmp', t, m]) fs.rmSync(f, { force: true }); }
}
// 새 버전으로 바꾸기: pending.json(되돌릴 곳)을 먼저 남기고 current 링크를 바꾼 뒤 끝낸다(systemd 가 새 버전으로 띄운다). 감시가 90초 안에 안 뜨면 prev 로 되돌린다.
// 링크를 못 바꾸면 pending 을 지운다(안 그러면 감시가 옛 버전이 도는 걸 보고 새 버전을 불량으로 적는다). 바꾸기 전에 sync: 전원이 나가도 풀린 파일·pending 이 0바이트로 남지 않게
async function swap(dir, prev, version) {
  const cur = path.join(HOME, 'current'), pend = path.join(VAR, 'pending.json');
  await sh('sync', []).catch(() => {});
  put(pend, JSON.stringify({ prev, next: version })); // 한 번에(rename): 쓰다 꺼져 반쪽이 남으면 감시가 모양이 이상하다고 지워 되돌리기를 못 한다
  try { fs.rmSync(cur + '.new', { force: true }); fs.symlinkSync(dir, cur + '.new'); fs.renameSync(cur + '.new', cur); } // 링크 바꾸기는 한 번에(rename)
  catch (e) { fs.rmSync(pend, { force: true }); fs.rmSync(cur + '.new', { force: true }); throw e; }
  await sh('sync', []).catch(() => {});
  setTimeout(() => process.exit(0), 300);
  return { version };
}
function night(s = setupJ()) {
  const m = t => /^\d\d?:\d\d$/.test(t || '') ? +t.split(':')[0] * 60 + +t.split(':')[1] : null, a = m(s.sleep) ?? 120, b = m(s.wake) ?? 300, d = new Date(), n = d.getHours() * 60 + d.getMinutes();
  return a <= b ? n >= a && n < b : n >= a || n < b;
}
async function autoUpdate() {
  if (!HOME || !UPD || setupJ().autoup === false) return;
  const j = await latest().catch(() => null);
  if (!j || j.bad || !(j.newer || j.fix) || !(j.fix || (night() && Date.now() - used > 30 * 60e3))) return;
  console.log(`자동 업데이트: ${VERSION} -> ${j.version}${j.fix ? ' (화면 프로그램 고치기)' : ''}`); await install().catch(e => console.log('자동 업데이트 실패:', e.message));
}
function startUpdates() {
  if (!HOME) return;
  setTimeout(autoUpdate, 120e3).unref(); setInterval(autoUpdate, 20 * 60e3).unref();
  try { device(); } catch (e) { console.error('device key:', e.code || 'error'); } // 기기 키는 처음 켤 때 만들어 둔다(QR·토큰 요청이 쓴다)
}

export { night, install, latest, startUpdates, saveStream };
