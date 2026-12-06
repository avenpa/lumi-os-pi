import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import { pipeline } from 'node:stream/promises';
import { lang, oops, L, reqLang, json, body } from './core.mjs';
import { MEDIA, MIME, LISTS } from './files.mjs';
import { sys } from './system.mjs';
import { HA } from './parts.mjs';

// ---- Uploading music and photos from a phone (QR): only while the screen is on, a second listener on the LAN (0.0.0.0:8793). Just the token-address page and uploads (no /api). Closes after 10 minutes without a phone request
let share = null;
const SHARE_PORT = +process.env.LUMI_SHARE_PORT || 8793; // tests use another port (on the emulator host QEMU uses 8793)
const SHARE_PAGE_KO = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>올리기</title>
<style>body{font:17px system-ui,sans-serif;margin:24px auto;max-width:480px;padding:0 16px}label{display:block;padding:28px;border:2px dashed #888;border-radius:16px;text-align:center}input{display:none}li{margin:8px 0;word-break:break-all}</style>
<h2>음악·사진 올리기</h2><label>파일 고르기<input type=file multiple accept="audio/*,image/*"></label><ul></ul>
<script>const ul=document.querySelector('ul');document.querySelector('input').onchange=async e=>{for(const f of[...e.target.files]){const li=ul.appendChild(document.createElement('li'));li.textContent=f.name+' …';
await new Promise(ok=>{const x=new XMLHttpRequest();x.open('POST',location.pathname+'/up?name='+encodeURIComponent(f.name));x.upload.onprogress=p=>li.textContent=f.name+' '+Math.round(p.loaded/p.total*100)+'%';
x.onload=()=>{let j={};try{j=JSON.parse(x.responseText)}catch{}li.textContent=x.status==200?'✓ '+j.name:'✗ '+f.name+' — '+(j.error||x.status);ok()};x.onerror=()=>{li.textContent='✗ '+f.name+' — 연결이 끊겼어요';ok()};x.send(f)})}e.target.value=''}</script>`;
const SHARE_PAGE_EN = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Upload</title>
<style>body{font:17px system-ui,sans-serif;margin:24px auto;max-width:480px;padding:0 16px}label{display:block;padding:28px;border:2px dashed #888;border-radius:16px;text-align:center}input{display:none}li{margin:8px 0;word-break:break-all}</style>
<h2>Upload music and photos</h2><label>Choose files<input type=file multiple accept="audio/*,image/*"></label><ul></ul>
<script>const ul=document.querySelector('ul');document.querySelector('input').onchange=async e=>{for(const f of[...e.target.files]){const li=ul.appendChild(document.createElement('li'));li.textContent=f.name+' …';
await new Promise(ok=>{const x=new XMLHttpRequest();x.open('POST',location.pathname+'/up?name='+encodeURIComponent(f.name));x.upload.onprogress=p=>li.textContent=f.name+' '+Math.round(p.loaded/p.total*100)+'%';
x.onload=()=>{let j={};try{j=JSON.parse(x.responseText)}catch{}li.textContent=x.status==200?'✓ '+j.name:'✗ '+f.name+' — '+(j.error||x.status);ok()};x.onerror=()=>{li.textContent='✗ '+f.name+' — connection lost';ok()};x.send(f)})}e.target.value=''}</script>`;
const SHARE_PAGE = () => (lang() === 'en' ? SHARE_PAGE_EN : SHARE_PAGE_KO); // the phone page follows the configured language (outside a request, lang() is the setting)
const touch = s => {
  if (share !== s) return;
  clearTimeout(s.timer);
  s.until = Date.now() + 6e5;
  s.timer = setTimeout(shareOff, 6e5);
};
function shareOff() {
  if (share) {
    clearTimeout(share.timer);
    share.srv.close();
    share = null;
  }
} // an upload in progress is received to the end
let inflight = 0;
const upTmp = new Set(); // bytes being received now (all requests combined) and their temp files. The free-space check is 'free space - in progress - this one', so several concurrent 500MB uploads cannot fill the disk
const RESERVE = (+process.env.LUMI_SHARE_RESERVE_MB || 256) * 2 ** 20; // space kept free so history and settings saves do not break
const cutBytes = (str, n) => {
  let o = '',
    b = 0;
  for (const ch of str) {
    const k = Buffer.byteLength(ch);
    if (b + k > n) break;
    o += ch;
    b += k;
  }
  return o;
}; // up to n UTF-8 bytes, never cutting inside a code point
function shareClean() {
  for (const d of ['music', 'photos']) {
    const dir = path.join(MEDIA(), d);
    try {
      for (const n of fs.readdirSync(dir))
        if (n.startsWith('.up-') && !upTmp.has(path.join(dir, n))) fs.rmSync(path.join(dir, n), { force: true });
    } catch {}
  }
} // temp files (.up-*) left by earlier interrupted uploads
function shareOn() {
  // if already on, keep it
  if (share) return share;
  shareClean();
  const ip = sys().ip;
  if (!process.env.LUMI_SHARE_URL && !ip) throw oops(L('먼저 Wi‑Fi에 연결해 주세요', 'Please connect to Wi-Fi first'));
  const s = (share = { token: crypto.randomBytes(12).toString('base64url'), got: [] });
  s.url = `${process.env.LUMI_SHARE_URL || `http://${ip}:${SHARE_PORT}`}/${s.token}`; // LUMI_SHARE_URL: relay address for when the phone cannot reach the device directly (emulator)
  s.srv = http
    .createServer({ requestTimeout: 36e5, headersTimeout: 15e3 }, (req, res) =>
      reqLang
        .run({}, () => upload(s, req, res))
        .catch(e => {
          if (!res.headersSent) json(res, 500, { error: String(e.message || e) });
        })
    )
    .setTimeout(6e4)
    .on('error', e => {
      console.error('share', e.message);
      if (share === s) shareOff();
    });
  s.srv.maxConnections = 8;
  s.srv.listen(SHARE_PORT, '0.0.0.0');
  touch(s);
  return s; // a request may last up to 1 hour (the default 5 minutes is too short for 500MB on slow Wi-Fi); headers within 15s; drop after 1 minute of silence (setTimeout); at most 8 concurrent connections (one phone needs few)
}
async function upload(s, req, res) {
  // phone side: GET /<token> is the page; POST /<token>/up?name= is one file (body = the raw file)
  const u = new URL(req.url, 'http://x');
  if (share !== s || !u.pathname.startsWith('/' + s.token)) {
    res.writeHead(404);
    return res.end();
  }
  touch(s);
  res.on('finish', () => touch(s));
  if (req.method === 'GET' && u.pathname === '/' + s.token) {
    res.writeHead(200, { 'content-type': MIME.html, 'cache-control': 'no-store' });
    return res.end(SHARE_PAGE());
  }
  if (u.pathname === `/${s.token}/home`) return HA.web(req, res, { body, json, lang: lang() }); // smart-home connection page (enter address and token): only under the same token address
  if (req.method !== 'POST' || u.pathname !== `/${s.token}/up`) {
    res.writeHead(404);
    return res.end();
  }
  const n = path
      .basename(
        String(u.searchParams.get('name') || '')
          .normalize('NFC')
          .replace(/[\x00-\x1f\x7f]/g, '')
      )
      .trim(),
    len = +req.headers['content-length'];
  const kind = Object.values(LISTS).find(([, re]) => re.test(n))?.[0]; // music/ or photos/ by extension
  if (!kind)
    return json(res, 415, {
      error: L('음악·사진 파일만 올릴 수 있어요', 'Only music and photo files can be uploaded'),
    });
  if (!(len >= 0)) return json(res, 411, { error: L('파일 크기를 몰라요', 'The file size is unknown') });
  if (len > 5e8) return json(res, 413, { error: L('한 파일은 500MB까지예요', 'One file can be up to 500MB') });
  const dir = path.join(MEDIA(), kind);
  fs.mkdirSync(dir, { recursive: true });
  const st = fs.statfsSync(dir);
  if (st.bavail * st.bsize - inflight - len < RESERVE)
    return json(res, 507, { error: L('기기 저장 공간이 모자라요', 'The device is out of storage space') }); // a full disk would break history and settings saves
  const tmp = path.join(dir, `.up-${crypto.randomBytes(6).toString('hex')}`); // a name that does not show in the lists until fully received
  inflight += len;
  upTmp.add(tmp);
  try {
    await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }));
    const ext = path.extname(n),
      stem = cutBytes([...n.slice(0, n.length - ext.length)].slice(0, 120 - ext.length).join(''), 200); // limit of 120 characters or 200 UTF-8 bytes, whichever comes first (Hangul is 3 bytes, so 100 characters would exceed the 255-byte file name limit: ENAMETOOLONG)
    let name = stem + ext;
    for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${stem} (${i})${ext}`;
    fs.renameSync(tmp, path.join(dir, name));
    s.got.push(name);
    json(res, 200, { name });
  } catch (e) {
    if (!res.destroyed && !res.headersSent)
      json(res, e.code === 'ENOSPC' ? 507 : 400, {
        error:
          e.code === 'ENOSPC'
            ? L('기기 저장 공간이 모자라요', 'The device is out of storage space')
            : L('받다가 끊겼어요', 'The upload was interrupted'),
      });
  } finally {
    inflight -= len;
    upTmp.delete(tmp);
    fs.rmSync(tmp, { force: true });
  } // never leave the temp file on any failure (already gone if the rename succeeded)
}

export { upTmp, RESERVE, share, shareOff, shareOn };
