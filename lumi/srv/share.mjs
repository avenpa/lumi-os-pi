import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import { pipeline } from 'node:stream/promises';
import { lang, oops, L, reqLang, json, body } from './core.mjs';
import { MEDIA, MIME, LISTS } from './files.mjs';
import { sys } from './system.mjs';
import { HA } from './parts.mjs';

// ---- 폰에서 음악·사진 올리기(QR): 화면이 켤 때만 LAN 에 두 번째 리스너(0.0.0.0:8793). 토큰 주소의 페이지와 업로드뿐(/api 없음). 폰 요청이 10분 없으면 닫힌다
let share = null; const SHARE_PORT = +process.env.LUMI_SHARE_PORT || 8793; // 시험은 다른 포트(에뮬 호스트는 8793 을 QEMU 가 쓴다)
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
const SHARE_PAGE = () => lang() === 'en' ? SHARE_PAGE_EN : SHARE_PAGE_KO; // 폰 페이지는 설정 언어로(요청 밖이라 lang() 은 설정 값)
const touch = s => { if (share !== s) return; clearTimeout(s.timer); s.until = Date.now() + 6e5; s.timer = setTimeout(shareOff, 6e5); };
function shareOff() { if (share) { clearTimeout(share.timer); share.srv.close(); share = null; } } // 받는 중인 업로드는 끝까지 받는다
let inflight = 0; const upTmp = new Set(); // 지금 받는 중인 바이트(모든 요청 합)와 임시 파일. 빈 공간 검사는 "남은 공간 - 받는 중 - 이번 것" 으로: 500MB 를 동시에 여럿 올려도 디스크가 가득 차지 않게
const RESERVE = (+process.env.LUMI_SHARE_RESERVE_MB || 256) * 2 ** 20; // 기록·설정 저장이 깨지지 않게 남겨 둘 공간
const cutBytes = (str, n) => { let o = '', b = 0; for (const ch of str) { const k = Buffer.byteLength(ch); if (b + k > n) break; o += ch; b += k; } return o; }; // UTF-8 n 바이트까지, 글자(코드포인트) 중간에서 자르지 않는다
function shareClean() { for (const d of ['music', 'photos']) { const dir = path.join(MEDIA(), d); try { for (const n of fs.readdirSync(dir)) if (n.startsWith('.up-') && !upTmp.has(path.join(dir, n))) fs.rmSync(path.join(dir, n), { force: true }); } catch {} } } // 전에 끊겨 남은 임시 파일(.up-*)
function shareOn() { // 이미 켜져 있으면 그대로
  if (share) return share;
  shareClean();
  const ip = sys().ip; if (!process.env.LUMI_SHARE_URL && !ip) throw oops(L('먼저 Wi‑Fi에 연결해 주세요', 'Please connect to Wi-Fi first'));
  const s = share = { token: crypto.randomBytes(12).toString('base64url'), got: [] };
  s.url = `${process.env.LUMI_SHARE_URL || `http://${ip}:${SHARE_PORT}`}/${s.token}`; // LUMI_SHARE_URL: 폰이 기기에 바로 못 닿을 때(에뮬레이터) 중계 주소
  s.srv = http.createServer({ requestTimeout: 36e5, headersTimeout: 15e3 }, (req, res) => reqLang.run({}, () => upload(s, req, res)).catch(e => { if (!res.headersSent) json(res, 500, { error: String(e.message || e) }); }))
    .setTimeout(6e4).on('error', e => { console.error('share', e.message); if (share === s) shareOff(); }); s.srv.maxConnections = 8; s.srv.listen(SHARE_PORT, '0.0.0.0');
  touch(s); return s; // 한 요청 최대 1시간(기본 5분은 느린 Wi‑Fi 의 500MB 에 모자라다)·머리글은 15초 안에·1분 동안 아무것도 안 오면 끊는다(setTimeout)·동시 연결 8개까지(폰 하나면 충분)
}
async function upload(s, req, res) { // 폰 쪽: GET /<토큰> 페이지 · POST /<토큰>/up?name= 파일 하나(몸통 = 원본 그대로)
  const u = new URL(req.url, 'http://x');
  if (share !== s || !u.pathname.startsWith('/' + s.token)) { res.writeHead(404); return res.end(); }
  touch(s); res.on('finish', () => touch(s));
  if (req.method === 'GET' && u.pathname === '/' + s.token) { res.writeHead(200, { 'content-type': MIME.html, 'cache-control': 'no-store' }); return res.end(SHARE_PAGE()); }
  if (u.pathname === `/${s.token}/home`) return HA.web(req, res, { body, json, lang: lang() }); // 스마트홈 연결 페이지(주소·토큰 넣기): 같은 토큰 주소 아래에서만
  if (req.method !== 'POST' || u.pathname !== `/${s.token}/up`) { res.writeHead(404); return res.end(); }
  const n = path.basename(String(u.searchParams.get('name') || '').normalize('NFC').replace(/[\x00-\x1f\x7f]/g, '')).trim(), len = +req.headers['content-length'];
  const kind = Object.values(LISTS).find(([, re]) => re.test(n))?.[0]; // 확장자로 music/ · photos/
  if (!kind) return json(res, 415, { error: L('음악·사진 파일만 올릴 수 있어요', 'Only music and photo files can be uploaded') });
  if (!(len >= 0)) return json(res, 411, { error: L('파일 크기를 몰라요', 'The file size is unknown') });
  if (len > 5e8) return json(res, 413, { error: L('한 파일은 500MB까지예요', 'One file can be up to 500MB') });
  const dir = path.join(MEDIA(), kind); fs.mkdirSync(dir, { recursive: true });
  const st = fs.statfsSync(dir); if (st.bavail * st.bsize - inflight - len < RESERVE) return json(res, 507, { error: L('기기 저장 공간이 모자라요', 'The device is out of storage space') }); // 가득 차면 기록·설정 저장이 다 깨진다
  const tmp = path.join(dir, `.up-${crypto.randomBytes(6).toString('hex')}`); // 다 받기 전엔 목록에 안 뜨는 이름
  inflight += len; upTmp.add(tmp);
  try {
    await pipeline(req, fs.createWriteStream(tmp, { flags: 'wx' }));
    const ext = path.extname(n), stem = cutBytes([...n.slice(0, n.length - ext.length)].slice(0, 120 - ext.length).join(''), 200); // 글자 120 자·UTF-8 200 바이트 중 먼저 닿는 쪽(한글은 3바이트라 100 자면 파일 이름 한계 255 바이트를 넘어 ENAMETOOLONG)
    let name = stem + ext; for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${stem} (${i})${ext}`;
    fs.renameSync(tmp, path.join(dir, name)); s.got.push(name);
    json(res, 200, { name });
  } catch (e) { if (!res.destroyed && !res.headersSent) json(res, e.code === 'ENOSPC' ? 507 : 400, { error: e.code === 'ENOSPC' ? L('기기 저장 공간이 모자라요', 'The device is out of storage space') : L('받다가 끊겼어요', 'The upload was interrupted') }); }
  finally { inflight -= len; upTmp.delete(tmp); fs.rmSync(tmp, { force: true }); } // 어떤 실패에도 임시 파일은 남기지 않는다(이름 바꾸기에 성공했으면 이미 없다)
}

export { upTmp, RESERVE, share, shareOff, shareOn };
