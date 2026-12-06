import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import https from 'node:https';
import http from 'node:http';
import zlib from 'node:zlib';
import stream from 'node:stream';
import { L, DEVICE, oops, json } from './core.mjs';

// ---- Browser: most sites refuse to be shown inside another site (iframe), so this fetches the page and shows it inside the panel.
// The fetched page runs only under a CSP sandbox (opaque origin), so it cannot use the robot screen or terminal API (localStorage and cookies are faked in page memory). An injected script passes link clicks and the search box up to the parent (the robot screen), which comes back here.
// Names that resolve to private IPs (nip.io and similar, via DNS) are blocked using the result publicHost resolved (connecting only to the resolved address also blocks DNS rebinding: pinGet). Large JavaScript-driven sites may partly fail.
const PRIVATE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i;
const NAMEBAD =
  /(?:^|\.)(?:nip\.io|sslip\.io|xip\.io|traefik\.me|localtest\.me|lvh\.me|vcap\.me|lacolhost\.com|localhost|local|internal|lan|home|home\.arpa|corp|intranet|localdomain)\.?$/i; // names made to resolve to private addresses (192.168.0.1.nip.io etc.) and names inside a home network
function privIp(ip) {
  // private, loopback, link-local, CGNAT, reserved, multicast
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && (b === 168 || (b === 0 && ip.startsWith('192.0.0.')))) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const x = ip.toLowerCase(),
    m4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x),
    mh = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(x);
  if (m4) return privIp(m4[1]);
  if (mh) return privIp([mh[1], mh[2]].flatMap(h => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]).join('.'));
  const s6 = /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4}):/.exec(x);
  if (s6) return privIp([s6[1], s6[2]].flatMap(h => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]).join('.')); // 6to4 (2002:V4:V4::) is judged by the IPv4 inside it
  return /^::[0-9a-f:]*$/.test(x) || /^(?:f[cd]|fe[89ab]|ff)/.test(x) || x.startsWith('64:ff9b'); // ::, ::1, ::7f00:1 (IPv4-compatible), ULA, link-local, multicast, NAT64
}
const BADADDR = () =>
  Object.assign(new Error(L('열 수 없는 주소예요', 'That address cannot be opened')), { code: 400 });
// Tests only (ignored on a device, LUMI_HOME): LUMI_TEST_DNS='{"name":[["IP",...],[next answer]]}' is a fake DNS (the next answer on each call, the last one repeats). Only names resolved this way may use 127.0.0.1, so tests can reach a test server
const TESTDNS = !DEVICE && process.env.LUMI_TEST_DNS ? JSON.parse(process.env.LUMI_TEST_DNS) : null;
const resolveAll = async h =>
  TESTDNS?.[h]
    ? (TESTDNS[h].length > 1 ? TESTDNS[h].shift() : TESTDNS[h][0]).map(address => ({ address, family: isIP(address) }))
    : dns.lookup(h, { all: true }).catch(() => []);
async function publicHost(h) {
  // resolve the name exactly once and return the list only if *all* resulting addresses are public (null for an IP literal). Connections use only this list (pinGet), so the checked and connected addresses are the same and DNS rebinding does not work
  h = h.replace(/^\[|\]$/g, '');
  if (isIP(h)) {
    if (privIp(h)) throw BADADDR();
    return null;
  }
  if (!h.includes('.') || NAMEBAD.test(h)) throw BADADDR();
  const l = await resolveAll(h),
    ok = a => !privIp(a.address) || (TESTDNS?.[h] && a.address === '127.0.0.1');
  if (!l.length || !l.every(ok)) throw BADADDR();
  return l;
}
function pinGet(t, addrs, headers) {
  // instead of fetch: an http(s) request that connects only to the checked addresses (addrs). Host and TLS server name (SNI) stay the original name. The response looks like fetch's: {status, headers.get, body}
  return new Promise((ok, no) => {
    const lookup = (_h, o, cb) => {
      const l = addrs.map(a => ({ address: a.address, family: a.family }));
      o?.all ? cb(null, l) : cb(null, l[0].address, l[0].family);
    };
    const rq = (t.protocol === 'https:' ? https : http).request(
      {
        protocol: t.protocol,
        hostname: t.hostname.replace(/^\[|\]$/g, ''),
        port: t.port || undefined,
        path: t.pathname + t.search,
        method: 'GET',
        headers: { ...headers, 'accept-encoding': 'gzip, deflate, br' },
        ...(addrs && { lookup }),
        signal: AbortSignal.timeout(15000),
      },
      res => {
        const enc = String(res.headers['content-encoding'] || '').toLowerCase(),
          z =
            enc === 'gzip'
              ? zlib.createGunzip()
              : enc === 'deflate'
                ? zlib.createInflate()
                : enc === 'br'
                  ? zlib.createBrotliDecompress()
                  : null;
        const body = z ? stream.pipeline(res, z, () => {}) : res;
        body.cancel = async () => {
          body.destroy();
        };
        ok({
          status: res.statusCode,
          headers: {
            get: n => {
              const v = res.headers[n.toLowerCase()];
              return v == null ? null : [].concat(v).join(', ');
            },
          },
          body,
        });
      }
    );
    rq.on('error', no);
    rq.end();
  });
}
const HOOK = `<script>(()=>{const mem=()=>{const d=new Map;return{getItem:k=>d.has(k+'')?d.get(k+''):null,setItem:(k,v)=>{d.set(k+'',v+'')},removeItem:k=>{d.delete(k+'')},clear:()=>d.clear(),key:i=>[...d.keys()][i]??null,get length(){return d.size}}};
let ck='';try{for(const n of['localStorage','sessionStorage'])Object.defineProperty(window,n,{value:mem()});Object.defineProperty(document,'cookie',{get:()=>ck,set:v=>{ck=(ck?ck+'; ':'')+String(v).split(';')[0]}})}catch{}
const go=u=>/^https?:/.test(u)&&parent.postMessage({go:u},'*');
addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(!a||e.defaultPrevented||/^(#|javascript:)/i.test(a.getAttribute('href')))return;e.preventDefault();go(a.href)},true);
addEventListener('submit',e=>{const f=e.target,u=new URL(f.action);u.search=new URLSearchParams(new FormData(f));e.preventDefault();go(u.href)},true);
window.open=u=>(go(new URL(u,document.baseURI).href),null)})()</script>`;
async function get(url, only, cap) {
  // follows redirects one hop at a time, checking each. only: the accepted content-type (otherwise the body is not read). cap: for text-only needs, read that many bytes and stop (default up to 20MB)
  let t, r;
  try {
    t = new URL(url);
  } catch {}
  for (let i = 0; ; i++) {
    if (!t || !/^https?:$/.test(t.protocol) || PRIVATE.test(t.hostname) || i > 5)
      throw Object.assign(new Error(L('열 수 없는 주소예요', 'That address cannot be opened')), { code: 400 });
    const addrs = await publicHost(t.hostname);
    r = await pinGet(t, addrs, {
      'accept-language': L('ko-KR,ko;q=0.9,en;q=0.5', 'en-US,en;q=0.9,ko;q=0.3'),
      'user-agent':
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36',
    }); // small screen, so ask for the mobile page
    const to = r.headers.get('location');
    if (r.status < 300 || r.status > 399 || !to) break;
    t = new URL(to, t);
  }
  if (only && !only.test(r.headers.get('content-type') || 'text/html')) {
    r.body?.cancel().catch(() => {});
    throw oops(L('텍스트로 볼 수 없는 파일이에요', 'That file cannot be viewed as text'), 415);
  }
  const a = [];
  let n = 0; // stop reading past 20MB (do not load a big file link wholly into memory)
  for await (const c of r.body || []) {
    a.push(c);
    if ((n += c.length) > (cap || 2e7)) {
      if (cap) break;
      throw Object.assign(new Error(L('페이지가 너무 커요', 'The page is too big')), { code: 413 });
    }
  } // break drops the rest of the body and closes the connection
  return { t, r, b: cap ? Buffer.concat(a).subarray(0, cap) : Buffer.concat(a) };
}
async function web(res, url) {
  let t, r, b;
  try {
    ({ t, r, b } = await get(url));
  } catch (e) {
    if (!e.code) throw e;
    return json(res, e.code, { error: e.message });
  }
  const type = r.headers.get('content-type') || 'application/octet-stream';
  if (/html/i.test(type)) {
    // handle bytes as latin1 so charsets like EUC-KR are not corrupted. crossorigin is stripped: under an opaque origin every CORS-fetched script would be blocked
    const s = b.toString('latin1').replace(/\s(?:crossorigin|integrity)(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, ''),
      at = s.search(/<head[^>]*>/i),
      end = at < 0 ? 0 : s.indexOf('>', at) + 1;
    b = Buffer.from(
      s.slice(0, end) + `<base href="${t.href.replace(/"/g, '&quot;')}">` + HOOK + s.slice(end),
      'latin1'
    );
  }
  res.writeHead(r.status, {
    'content-type': type,
    'content-security-policy': 'sandbox allow-scripts allow-forms',
    'cache-control': 'no-store',
  });
  res.end(b);
}

export { get, web };
