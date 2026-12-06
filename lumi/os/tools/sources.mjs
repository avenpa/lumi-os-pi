// Implementation of os/tools/sources.sh (node 22). Usage and description are at the top of sources.sh
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
const [lock, out] = process.argv.slice(2),
  ARCH = process.env.SRC_ARCH || 'arm64',
  DEB = 'http://deb.debian.org/debian',
  SEC = 'http://deb.debian.org/debian-security',
  RPI = 'http://archive.raspberrypi.com/debian';
const SNAP = 'https://snapshot.debian.org',
  COMPS = ['main', 'contrib', 'non-free', 'non-free-firmware'];
const REPOS = [
  [DEB, 'trixie', COMPS],
  [DEB, 'trixie-updates', COMPS],
  [SEC, 'trixie-security', COMPS],
  [RPI, 'trixie', ['main']],
];
const pool = path.join(out, 'pool');
fs.mkdirSync(pool, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, as = 'buf') {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { redirect: 'follow' });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(r.status);
      const b = Buffer.from(await r.arrayBuffer());
      return as === 'json' ? JSON.parse(b) : b;
    } catch (e) {
      if (i === 3) throw new Error(`${url}: ${e.message}`);
      await sleep(1500 * (i + 1));
    }
  }
}
const stanzas = txt =>
  txt
    .split(/\n\n+/)
    .filter(Boolean)
    .map(b => {
      const o = {};
      let k = null;
      for (const l of b.split('\n')) {
        if (/^\s/.test(l)) {
          if (k) o[k] += '\n' + l.trim();
        } else {
          const m = l.match(/^([\w-]+):\s*(.*)$/);
          if (m) {
            k = m[1];
            o[k] = m[2];
          }
        }
      }
      return o;
    });
const noEpoch = v => v.replace(/^\d+:/, '');
// 1. list of packages to fetch
const want = []; // {pkg, ver, src, srcver}
for (const l of fs.readFileSync(lock, 'utf8').split('\n')) {
  if (!l.trim() || l.startsWith('#')) continue;
  if (l.includes('\t')) {
    const [pkg, ver, , src, srcver] = l.split('\t');
    want.push({ pkg, ver, src: src || pkg, srcver: srcver || ver });
  } else {
    const [pkg, ...v] = l.trim().split('=');
    want.push({ pkg, ver: v.join('='), src: null });
  }
}
const stub = w => /\+lumi$/.test(w.ver); // empty package made by build.sh (stands in for netplan.io): no source, ours
// 2. repository indexes (live ones): package -> source name and version, source -> files
const binMap = new Map(),
  srcMap = new Map();
for (const [base, suite, comps] of REPOS)
  for (const c of comps) {
    const dir = `${base}/dists/${suite}/${c}`;
    const origin = base.includes('raspberrypi') ? 'raspberrypi' : 'debian';
    const P = await get(`${dir}/binary-${ARCH}/Packages.gz`),
      S = await get(`${dir}/source/Sources.gz`);
    if (P)
      for (const s of stanzas(zlib.gunzipSync(P).toString())) {
        const m = (s.Source || s.Package).match(/^(\S+)(?: \((.+)\))?$/);
        binMap.set(`${s.Package}=${s.Version}`, { src: m[1], srcver: m[2] || s.Version });
      }
    if (S)
      for (const s of stanzas(zlib.gunzipSync(S).toString()))
        srcMap.set(`${s.Package}=${s.Version}`, {
          base,
          origin,
          dir: s.Directory,
          files: (s['Checksums-Sha256'] || '')
            .split('\n')
            .filter(Boolean)
            .map(x => {
              const [sha256, size, name] = x.trim().split(/\s+/);
              return { sha256, size: +size, name };
            }),
        });
    console.error(`index ${suite}/${c}: ${binMap.size} binary, ${srcMap.size} source`);
  }
// 3. fill in source names (for a lock with only package=version): from the repository indexes, otherwise snapshot
const failed = [];
for (const w of want)
  if (!w.src && !stub(w)) {
    const b = binMap.get(`${w.pkg}=${w.ver}`);
    if (b) {
      w.src = b.src;
      w.srcver = b.srcver;
      continue;
    }
    try {
      const j = await get(`${SNAP}/mr/binary/${encodeURIComponent(w.pkg)}/`, 'json');
      const r = j?.result?.find(x => x.binary_version === w.ver || x.binary_version === noEpoch(w.ver));
      if (r) {
        w.src = r.source;
        w.srcver = r.version;
      }
    } catch {}
    if (!w.src) failed.push(`${w.pkg}=${w.ver}\t소스 꾸러미 이름을 못 찾음`);
  }
const srcs = new Map(); // "src=srcver" -> 바이너리들
for (const w of want) {
  if (stub(w) || !w.src) continue;
  const k = `${w.src}=${w.srcver}`;
  (srcs.get(k) || srcs.set(k, []).get(k)).push(w.pkg);
}
console.error(`binary ${want.length}, source ${srcs.size}`);
// 4. download
const have = f => {
  try {
    return fs.statSync(path.join(pool, f)).size > 0;
  } catch {
    return false;
  }
};
const sha = (f, a) =>
  crypto
    .createHash(a)
    .update(fs.readFileSync(path.join(pool, f)))
    .digest('hex');
async function fetchLive(e) {
  for (const f of e.files) {
    if (have(f.name) && sha(f.name, 'sha256') === f.sha256) continue;
    const b = await get(`${e.base}/${e.dir}/${f.name}`);
    if (!b) throw new Error(`${f.name} 404`);
    if (crypto.createHash('sha256').update(b).digest('hex') !== f.sha256) throw new Error(`${f.name} sha256 불일치`);
    fs.writeFileSync(path.join(pool, f.name), b);
  }
  return e.files.map(f => f.name);
}
async function fetchSnap(src, ver) {
  let j = null;
  for (const v of [ver, noEpoch(ver)]) {
    j = await get(`${SNAP}/mr/package/${encodeURIComponent(src)}/${encodeURIComponent(v)}/srcfiles?fileinfo=1`, 'json');
    if (j?.result?.length) break;
  }
  if (!j?.result?.length) throw new Error('snapshot 에도 없음');
  const names = [];
  for (const { hash } of j.result) {
    const name = j.fileinfo?.[hash]?.[0]?.name;
    if (!name) throw new Error(`snapshot 파일 이름 없음 ${hash}`);
    names.push(name);
    if (have(name) && sha(name, 'sha1') === hash) continue;
    const b = await get(`${SNAP}/file/${hash}`);
    if (!b) throw new Error(`${name} snapshot 404`);
    if (crypto.createHash('sha1').update(b).digest('hex') !== hash) throw new Error(`${name} sha1 불일치`);
    fs.writeFileSync(path.join(pool, name), b);
  }
  return names;
}
const index = [];
const todo = [...srcs.entries()];
let done = 0;
async function worker() {
  for (let it; (it = todo.shift());) {
    const [k, bins] = it,
      [src, srcver] = k.split('=');
    let names, from;
    try {
      const e = srcMap.get(k) || srcMap.get(`${src}=${noEpoch(srcver)}`);
      if (e) {
        names = await fetchLive(e);
        from = e.origin + ' (현재 저장소)';
      } else {
        names = await fetchSnap(src, srcver);
        from = 'snapshot.debian.org';
      }
      index.push([src, srcver, from, names.join(' '), [...new Set(bins)].join(' ')]);
    } catch (e) {
      failed.push(`${src}=${srcver}\t${e.message}\t(꾸러미: ${[...new Set(bins)].join(' ')})`);
    }
    if (++done % 20 === 0) console.error(`  ${done}/${srcs.size}`);
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
index.sort();
fs.writeFileSync(
  path.join(out, 'INDEX.tsv'),
  '소스\t버전\t받은 곳\t파일\t바이너리 꾸러미\n' + index.map(r => r.join('\t')).join('\n') + '\n'
);
fs.writeFileSync(path.join(out, 'FAILED.txt'), failed.sort().join('\n') + (failed.length ? '\n' : ''));
const files = fs.readdirSync(pool).sort();
fs.writeFileSync(path.join(out, 'SHA256SUMS'), files.map(f => `${sha(f, 'sha256')}  pool/${f}`).join('\n') + '\n');
console.error(
  `받음 ${index.length}/${srcs.size} 소스, 파일 ${files.length}개, 실패 ${failed.length} (${path.join(out, 'FAILED.txt')})`
);
process.exit(failed.length ? 2 : 0);
