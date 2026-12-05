// 에뮬레이터 화면을 웹으로(emulate.avenpa.com -> 127.0.0.1:8790): web/ (화면 틀 + noVNC 1.7.0, npm @novnc/novnc, MPL-2.0) 를 주고,
// /vnc 웹소켓은 QEMU 의 VNC 웹소켓(emu.sh: 127.0.0.1:5701)에 그대로 잇는다. 누르기·키보드도 이 길로 기기에 간다
import crypto from 'node:crypto'; import fs from 'node:fs'; import http from 'node:http'; import net from 'node:net'; import path from 'node:path';
const D = path.join(path.dirname(new URL(import.meta.url).pathname), 'web'), PORT = +process.env.PORT || 8790, VNC = +process.env.VNC || 5701;
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.png': 'image/png', '.css': 'text/css; charset=utf-8' };
const SHOTS = process.env.SHOTS ? path.resolve(process.env.SHOTS) : ''; // 평가 그림 모음(있으면 /shots/ 로 준다. 저장소 밖 폴더)
const LOGIN = process.env.LUMI_LOGIN || 'https://login.avenpa.com', PUBLIC = process.env.LUMI_URL || 'https://lumi.avenpa.com', GUEST = +process.env.GUEST || 8792, SHARE = +process.env.SHARE || 8793; // GUEST: 에뮬레이터 안 기기 서버, SHARE: 폰에서 올리기 리스너(둘 다 emu.sh hostfwd)
// 실기기 구글 연결 중계: 로봇 QR = <공개 주소>/?google=<짝 코드>. 코드를 쿠키에 담아 로그인 서버에 다녀오면, 돌아온 화면(index.html)이 # 뒤 봉인 토큰을
// POST /api/google 로 보낸다 -> 쿠키의 코드 자리에 10분 둔다 -> 기기 서버가 GET /api/link/<코드> 로 한 번 가져간다(가져가면 지움). 로그인 서버는 그대로(returnTo 는 늘 <공개 주소>/)
const links = new Map(), CODE = /^[\w-]{16,64}$/, sweep = () => { for (const [k, v] of links) if (Date.now() - v.at > 600000) links.delete(k); };
const srv = http.createServer((req, res) => {
  let p, q; try { const u = new URL(req.url, 'http://x'); p = decodeURIComponent(u.pathname); q = u.searchParams; } catch { p = ''; }
  // 구글 연결: 로봇 화면 QR 을 폰으로 찍으면 로그인 서버로 -> 돌아올 때 # 뒤 봉인 토큰을 화면(index.html)이 여기로 보낸다
  if (p === '/' && q?.has('google')) {
    const code = q.get('google'), h = { location: `${LOGIN}/google/connect?returnTo=${encodeURIComponent(PUBLIC + '/')}` };
    if (CODE.test(code)) h['set-cookie'] = `lumi_link=${code}; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax`;
    res.writeHead(302, h); return res.end();
  }
  if (p.startsWith('/share/')) { // 폰에서 음악·사진 올리기: 폰은 에뮬레이터 안에 못 닿으니 기기의 올리기 리스너로 그대로(기기 lumi.conf LUMI_SHARE_URL=<공개 주소>/share)
    const g = http.request({ host: '127.0.0.1', port: SHARE, path: req.url.slice(6), method: req.method, headers: { ...req.headers, host: '127.0.0.1:8793' } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    g.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); }); return req.pipe(g);
  }
  if (p.startsWith('/api/link/') && req.method === 'GET') { // 기기 서버가 2초마다: 없으면 204
    sweep(); const code = p.slice(10), v = CODE.test(code) && links.get(code);
    if (!v) { res.writeHead(204); return res.end(); }
    // 코드 = sha256(verifier) 앞 16바이트: QR(코드)만 본 사람은 verifier 가 없어 주인 토큰을 먼저 못 가져간다(기기만 verifier 를 안다)
    if (crypto.createHash('sha256').update(String(req.headers['x-lumi-verifier'] || '')).digest().subarray(0, 16).toString('base64url') !== code) { res.writeHead(403); return res.end(); }
    links.delete(code); res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(JSON.stringify({ token: v.token }));
  }
  if (p === '/api/google' && req.method === 'POST') {
    let b = ''; req.on('data', d => { if ((b += d).length > 8192) req.destroy(); });
    const code = /(?:^|;\s*)lumi_link=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    if (code && CODE.test(code)) return req.on('end', () => { // 실기기: 맡아 두기만
      let token = ''; try { token = String(JSON.parse(b).token || ''); } catch {}
      if (!token || token.length > 4096) { res.writeHead(400, { 'content-type': 'application/json' }); return res.end('{"error":"토큰이 없어요"}'); }
      sweep(); if (links.size > 1000) links.clear(); links.set(code, { token, at: Date.now() });
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'lumi_link=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax' }); res.end('{"relay":true}');
    });
    return req.on('end', () => { // 코드 없이 = 이 에뮬레이터(옛 QR): 기기 서버에 바로
      const g = http.request({ host: '127.0.0.1', port: GUEST, path: '/api/google', method: 'POST', headers: { host: '127.0.0.1:8790', 'x-lumi': '1', 'content-type': 'application/json' } }, r => { res.writeHead(r.statusCode, { 'content-type': 'application/json' }); r.pipe(res); });
      g.on('error', () => { res.writeHead(502); res.end('{"error":"기기에 닿지 못했어요"}'); }); g.end(b);
    });
  }
  const [B, r] = SHOTS && (p === '/shots' || p.startsWith('/shots/')) ? [SHOTS, p.slice(6) || '/'] : [D, p];
  const f = path.join(B, path.normalize(r.endsWith('/') ? r + 'index.html' : r));
  if (!f.startsWith(B + path.sep) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPE[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' }); fs.createReadStream(f).pipe(res);
});
// /vnc 는 화면을 보고 누르고 키보드를 칠 수 있는 길이라, 다른 사이트의 페이지가 방문자의 브라우저로 몰래 여는 것(웹소켓은 같은 출처 정책이 없다)을 막는다: 브라우저가 늘 보내는 Origin 의 호스트가 요청 Host 와 같거나 우리 공개 호스트(VIEW_ORIGINS, 쉼표로. 기본 emulate.avenpa.com 과 LUMI_URL 의 호스트)일 때만.
// 터널(cloudflared)이 Host 를 127.0.0.1:포트로 바꿔 넘기는 경우 때문에 공개 호스트를 따로 둔다. Origin 이 없으면(브라우저가 아닌 도구) 통과
const OKORIGIN = new Set([...(process.env.VIEW_ORIGINS || 'emulate.avenpa.com').split(','), (() => { try { return new URL(PUBLIC).host; } catch { return ''; } })()].map(x => x.trim().toLowerCase()).filter(Boolean));
const originOk = req => { const o = req.headers.origin; if (!o) return true; try { const h = new URL(o).host.toLowerCase(); return h === String(req.headers.host || '').toLowerCase() || OKORIGIN.has(h); } catch { return false; } };
srv.on('upgrade', (req, sock, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/vnc') return sock.destroy();
  if (!originOk(req)) return sock.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
  const q = net.connect(VNC, '127.0.0.1', () => { // 업그레이드 요청을 그대로 넘긴다(웹소켓 핸드셰이크는 QEMU 가)
    q.write(`GET / HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`); if (head.length) q.write(head);
    sock.pipe(q).pipe(sock);
  });
  q.on('error', () => sock.destroy()); sock.on('error', () => q.destroy()); sock.on('close', () => q.destroy());
});
srv.listen(PORT, '127.0.0.1', () => console.log(`lumi-view http://127.0.0.1:${PORT} -> vnc ${VNC}`));
