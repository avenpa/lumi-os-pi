import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import https from 'node:https';
import http from 'node:http';
import zlib from 'node:zlib';
import stream from 'node:stream';
import { L, DEVICE, oops, json } from './core.mjs';

// ---- 브라우저: 대부분 사이트는 다른 사이트 안(iframe)에 뜨는 걸 막아서, 여기서 대신 받아 판 안에 띄운다.
// 받은 페이지는 CSP sandbox(빈 출처)로만 돌아 로봇 화면·터미널 API 를 못 쓴다(그래서 localStorage·쿠키는 페이지 안 메모리로 흉내). 끼워 넣은 스크립트가 링크·검색창을 부모(로봇 화면)에게 넘겨 다시 여기로 온다.
// 이름이 사설 IP 로 풀리는 주소(nip.io 같은 것·DNS)는 publicHost 가 푼 결과로 막는다(풀린 주소로만 접속해 DNS 리바인딩도 막음: pinGet). 자바스크립트로 움직이는 큰 사이트는 일부가 안 될 수 있다
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i;
const NAMEBAD = /(?:^|\.)(?:nip\.io|sslip\.io|xip\.io|traefik\.me|localtest\.me|lvh\.me|vcap\.me|lacolhost\.com|localhost|local|internal|lan|home|home\.arpa|corp|intranet|localdomain)\.?$/i; // 사설 주소로 풀리게 만든 이름(192.168.0.1.nip.io 등)·집 안 이름
function privIp(ip) { // 사설·루프백·링크로컬·CGNAT·예약·멀티캐스트
  if (isIP(ip) === 4) { const [a, b] = ip.split('.').map(Number); return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || (b === 0 && ip.startsWith('192.0.0.')))) || (a === 198 && (b === 18 || b === 19)) || a >= 224; }
  const x = ip.toLowerCase(), m4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x), mh = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
  if (m4) return privIp(m4[1]); if (mh) return privIp([mh[1], mh[2]].flatMap(h => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]).join('.'));
  const s6 = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4}):/.exec(x); if (s6) return privIp([s6[1], s6[2]].flatMap(h => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]).join('.')); // 6to4(2002:V4:V4::) 도 안의 IPv4 로 본다
  return /^::[0-9a-f:]*$/.test(x) || /^(?:f[cd]|fe[89ab]|ff)/.test(x) || x.startsWith('64:ff9b'); // ::, ::1, ::7f00:1(IPv4 호환) · ULA · 링크로컬 · 멀티캐스트 · NAT64
}
const BADADDR = () => Object.assign(new Error(L('열 수 없는 주소예요', 'That address cannot be opened')), { code: 400 });
// 시험 전용(기기 LUMI_HOME 에선 무시): LUMI_TEST_DNS='{"이름":[["IP",...],[다음번 답]]}' 가짜 DNS(부를 때마다 다음 답, 마지막은 반복). 이렇게 풀린 이름만 127.0.0.1 을 허용해 시험 서버에 붙을 수 있다
const TESTDNS = !DEVICE && process.env.LUMI_TEST_DNS ? JSON.parse(process.env.LUMI_TEST_DNS) : null;
const resolveAll = async h => TESTDNS?.[h] ? (TESTDNS[h].length > 1 ? TESTDNS[h].shift() : TESTDNS[h][0]).map(address => ({ address, family: isIP(address) })) : dns.lookup(h, { all: true }).catch(() => []);
async function publicHost(h) { // 이름을 딱 한 번 풀어 나온 주소 *전부* 가 공개 주소일 때만 그 목록을 돌려준다(IP 글자면 null). 연결은 이 목록으로만 한다(pinGet) = 검사한 주소와 접속한 주소가 같아 DNS 리바인딩이 안 통한다
  h = h.replace(/^\[|\]$/g, '');
  if (isIP(h)) { if (privIp(h)) throw BADADDR(); return null; }
  if (!h.includes('.') || NAMEBAD.test(h)) throw BADADDR();
  const l = await resolveAll(h), ok = a => !privIp(a.address) || (TESTDNS?.[h] && a.address === '127.0.0.1');
  if (!l.length || !l.every(ok)) throw BADADDR(); return l;
}
function pinGet(t, addrs, headers) { // fetch 대신: 검사한 주소(addrs)로만 접속하는 http(s) 요청. Host·TLS 서버 이름(SNI)은 원래 이름 그대로. 응답은 fetch 처럼 {status, headers.get, body}
  return new Promise((ok, no) => {
    const lookup = (_h, o, cb) => { const l = addrs.map(a => ({ address: a.address, family: a.family })); o?.all ? cb(null, l) : cb(null, l[0].address, l[0].family); };
    const rq = (t.protocol === 'https:' ? https : http).request({ protocol: t.protocol, hostname: t.hostname.replace(/^\[|\]$/g, ''), port: t.port || undefined, path: t.pathname + t.search, method: 'GET', headers: { ...headers, 'accept-encoding': 'gzip, deflate, br' }, ...(addrs && { lookup }), signal: AbortSignal.timeout(15000) }, res => {
      const enc = String(res.headers['content-encoding'] || '').toLowerCase(), z = enc === 'gzip' ? zlib.createGunzip() : enc === 'deflate' ? zlib.createInflate() : enc === 'br' ? zlib.createBrotliDecompress() : null;
      const body = z ? stream.pipeline(res, z, () => {}) : res; body.cancel = async () => { body.destroy(); };
      ok({ status: res.statusCode, headers: { get: n => { const v = res.headers[n.toLowerCase()]; return v == null ? null : [].concat(v).join(', '); } }, body });
    });
    rq.on('error', no); rq.end();
  });
}
const HOOK = `<script>(()=>{const mem=()=>{const d=new Map;return{getItem:k=>d.has(k+'')?d.get(k+''):null,setItem:(k,v)=>{d.set(k+'',v+'')},removeItem:k=>{d.delete(k+'')},clear:()=>d.clear(),key:i=>[...d.keys()][i]??null,get length(){return d.size}}};
let ck='';try{for(const n of['localStorage','sessionStorage'])Object.defineProperty(window,n,{value:mem()});Object.defineProperty(document,'cookie',{get:()=>ck,set:v=>{ck=(ck?ck+'; ':'')+String(v).split(';')[0]}})}catch{}
const go=u=>/^https?:/.test(u)&&parent.postMessage({go:u},'*');
addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(!a||e.defaultPrevented||/^(#|javascript:)/i.test(a.getAttribute('href')))return;e.preventDefault();go(a.href)},true);
addEventListener('submit',e=>{const f=e.target,u=new URL(f.action);u.search=new URLSearchParams(new FormData(f));e.preventDefault();go(u.href)},true);
window.open=u=>(go(new URL(u,document.baseURI).href),null)})()</script>`;
async function get(url, only, cap) { // 넘겨주기(redirect)도 하나씩 따라가며 검사. only: 받을 content-type(아니면 몸통을 안 받는다) · cap: 글만 필요할 땐 그만큼(바이트)만 받고 끊는다(안 주면 20MB 까지)
  let t, r; try { t = new URL(url); } catch {}
  for (let i = 0; ; i++) {
    if (!t || !/^https?:$/.test(t.protocol) || PRIVATE.test(t.hostname) || i > 5) throw Object.assign(new Error(L('열 수 없는 주소예요', 'That address cannot be opened')), { code: 400 });
    const addrs = await publicHost(t.hostname);
    r = await pinGet(t, addrs, { 'accept-language': L('ko-KR,ko;q=0.9,en;q=0.5', 'en-US,en;q=0.9,ko;q=0.3'),
      'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' }); // 작은 화면이라 모바일 페이지
    const to = r.headers.get('location'); if (r.status < 300 || r.status > 399 || !to) break;
    t = new URL(to, t);
  }
  if (only && !only.test(r.headers.get('content-type') || 'text/html')) { r.body?.cancel().catch(() => {}); throw oops(L('텍스트로 볼 수 없는 파일이에요', 'That file cannot be viewed as text'), 415); }
  const a = []; let n = 0; // 20MB 를 넘으면 받다가 끊는다(큰 파일 링크를 통째로 메모리에 올리지 않게)
  for await (const c of r.body || []) { a.push(c); if ((n += c.length) > (cap || 2e7)) { if (cap) break; throw Object.assign(new Error(L('페이지가 너무 커요', 'The page is too big')), { code: 413 }); } } // break 하면 남은 몸통은 받지 않고 끊긴다
  return { t, r, b: cap ? Buffer.concat(a).subarray(0, cap) : Buffer.concat(a) };
}
async function web(res, url) {
  let t, r, b; try { ({ t, r, b } = await get(url)); } catch (e) { if (!e.code) throw e; return json(res, e.code, { error: e.message }); }
  const type = r.headers.get('content-type') || 'application/octet-stream';
  if (/html/i.test(type)) { // latin1 로 바이트 그대로 다뤄 EUC-KR 같은 문자셋도 안 깨진다. crossorigin 은 뺀다: 빈 출처라 CORS 로 받는 스크립트는 다 막힌다
    const s = b.toString('latin1').replace(/\s(?:crossorigin|integrity)(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, ''), at = s.search(/<head[^>]*>/i), end = at < 0 ? 0 : s.indexOf('>', at) + 1;
    b = Buffer.from(s.slice(0, end) + `<base href="${t.href.replace(/"/g, '&quot;')}">` + HOOK + s.slice(end), 'latin1');
  }
  res.writeHead(r.status, { 'content-type': type, 'content-security-policy': 'sandbox allow-scripts allow-forms', 'cache-control': 'no-store' });
  res.end(b);
}

export { get, web };
