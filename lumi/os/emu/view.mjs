// Serves the emulator display over the web (public host -> 127.0.0.1:8790): web/ (page frame + noVNC 1.7.0, npm @novnc/novnc, MPL-2.0).
// The /vnc websocket is piped straight to QEMU's VNC websocket (emu.sh: 127.0.0.1:5701); touch and keyboard input travel the same way.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
const D = path.join(path.dirname(new URL(import.meta.url).pathname), 'web'),
  PORT = +process.env.PORT || 8790,
  VNC = +process.env.VNC || 5701;
const TYPE = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.css': 'text/css; charset=utf-8',
};
const SHOTS = process.env.SHOTS ? path.resolve(process.env.SHOTS) : ''; // optional folder of screenshots, served under /shots/ (outside the repository)
const LOGIN = process.env.LUMI_LOGIN || 'https://login.avenpa.com',
  PUBLIC = process.env.LUMI_URL || 'https://lumi.avenpa.com',
  GUEST = +process.env.GUEST || 8792,
  SHARE = +process.env.SHARE || 8793; // GUEST: device server inside the emulator, SHARE: phone-upload listener (both forwarded by emu.sh hostfwd)
// Google-link relay for real devices: the robot's QR = <public address>/?google=<pairing code>. The code is stored in a cookie while the user visits the login server;
// the page that comes back (index.html) POSTs the sealed token from the # fragment to /api/google -> held for 10 minutes under the cookie's code -> the device server fetches it once with GET /api/link/<code> (deleted on fetch). The login server is unchanged (returnTo is always <public address>/)
const links = new Map(),
  CODE = /^[\w-]{16,64}$/,
  sweep = () => {
    for (const [k, v] of links) if (Date.now() - v.at > 600000) links.delete(k);
  };
const srv = http.createServer((req, res) => {
  let p, q;
  try {
    const u = new URL(req.url, 'http://x');
    p = decodeURIComponent(u.pathname);
    q = u.searchParams;
  } catch {
    p = '';
  }
  // Google link: scanning the robot's QR with a phone goes to the login server; on return the page (index.html) sends the sealed token after # to this server
  if (p === '/' && q?.has('google')) {
    const code = q.get('google'),
      h = { location: `${LOGIN}/google/connect?returnTo=${encodeURIComponent(PUBLIC + '/')}` };
    if (CODE.test(code)) h['set-cookie'] = `lumi_link=${code}; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax`;
    res.writeHead(302, h);
    return res.end();
  }
  if (p.startsWith('/share/')) {
    // phone upload of music and photos: the phone cannot reach the inside of the emulator, so forward to the device's upload listener (device lumi.conf LUMI_SHARE_URL=<public address>/share)
    const g = http.request(
      {
        host: '127.0.0.1',
        port: SHARE,
        path: req.url.slice(6),
        method: req.method,
        headers: { ...req.headers, host: '127.0.0.1:8793' },
      },
      r => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      }
    );
    g.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    return req.pipe(g);
  }
  if (p.startsWith('/api/link/') && req.method === 'GET') {
    // polled by the device server every 2 s: 204 if nothing is waiting
    sweep();
    const code = p.slice(10),
      v = CODE.test(code) && links.get(code);
    if (!v) {
      res.writeHead(204);
      return res.end();
    }
    // code = first 16 bytes of sha256(verifier): someone who only saw the QR (the code) has no verifier and cannot fetch the owner's token first (only the device knows the verifier)
    if (
      crypto
        .createHash('sha256')
        .update(String(req.headers['x-lumi-verifier'] || ''))
        .digest()
        .subarray(0, 16)
        .toString('base64url') !== code
    ) {
      res.writeHead(403);
      return res.end();
    }
    links.delete(code);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ token: v.token }));
  }
  if (p === '/api/google' && req.method === 'POST') {
    let b = '';
    req.on('data', d => {
      if ((b += d).length > 8192) req.destroy();
    });
    const code = /(?:^|;\s*)lumi_link=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    if (code && CODE.test(code))
      return req.on('end', () => {
        // real device: just hold the token
        let token = '';
        try {
          token = String(JSON.parse(b).token || '');
        } catch {}
        if (!token || token.length > 4096) {
          res.writeHead(400, { 'content-type': 'application/json' });
          return res.end('{"error":"토큰이 없어요"}');
        }
        sweep();
        if (links.size > 1000) links.clear();
        links.set(code, { token, at: Date.now() });
        res.writeHead(200, {
          'content-type': 'application/json',
          'set-cookie': 'lumi_link=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax',
        });
        res.end('{"relay":true}');
      });
    return req.on('end', () => {
      // no code = this emulator (legacy QR): forward directly to the device server
      const g = http.request(
        {
          host: '127.0.0.1',
          port: GUEST,
          path: '/api/google',
          method: 'POST',
          headers: { host: '127.0.0.1:8790', 'x-lumi': '1', 'content-type': 'application/json' },
        },
        r => {
          res.writeHead(r.statusCode, { 'content-type': 'application/json' });
          r.pipe(res);
        }
      );
      g.on('error', () => {
        res.writeHead(502);
        res.end('{"error":"기기에 닿지 못했어요"}');
      });
      g.end(b);
    });
  }
  const [B, r] = SHOTS && (p === '/shots' || p.startsWith('/shots/')) ? [SHOTS, p.slice(6) || '/'] : [D, p];
  const f = path.join(B, path.normalize(r.endsWith('/') ? r + 'index.html' : r));
  if (!f.startsWith(B + path.sep) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, {
    'content-type': TYPE[path.extname(f)] || 'application/octet-stream',
    'cache-control': 'no-cache',
  });
  fs.createReadStream(f).pipe(res);
});
// /vnc lets a client see the screen and send touch and keyboard input, so other sites must not be able to open it from a visitor's browser (websockets have no same-origin policy). Allowed only when the Origin header (always sent by browsers) has the same host as the request's Host or is one of the public hosts (VIEW_ORIGINS, comma separated; default emulate.avenpa.com plus the host of LUMI_URL).
// The public hosts are listed separately because a tunnel (cloudflared) may rewrite Host to 127.0.0.1:port. A request without Origin (a non-browser tool) passes
const OKORIGIN = new Set(
  [
    ...(process.env.VIEW_ORIGINS || 'emulate.avenpa.com').split(','),
    (() => {
      try {
        return new URL(PUBLIC).host;
      } catch {
        return '';
      }
    })(),
  ]
    .map(x => x.trim().toLowerCase())
    .filter(Boolean)
);
const originOk = req => {
  const o = req.headers.origin;
  if (!o) return true;
  try {
    const h = new URL(o).host.toLowerCase();
    return h === String(req.headers.host || '').toLowerCase() || OKORIGIN.has(h);
  } catch {
    return false;
  }
};
srv.on('upgrade', (req, sock, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/vnc') return sock.destroy();
  if (!originOk(req)) return sock.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\ncontent-length: 0\r\n\r\n');
  const q = net.connect(VNC, '127.0.0.1', () => {
    // pass the upgrade request through (QEMU performs the websocket handshake)
    q.write(
      `GET / HTTP/1.1\r\n${Object.entries(req.headers)
        .map(([k, v]) => `${k}: ${v}\r\n`)
        .join('')}\r\n`
    );
    if (head.length) q.write(head);
    sock.pipe(q).pipe(sock);
  });
  q.on('error', () => sock.destroy());
  sock.on('error', () => q.destroy());
  sock.on('close', () => q.destroy());
});
srv.listen(PORT, '127.0.0.1', () => console.log(`lumi-view http://127.0.0.1:${PORT} -> vnc ${VNC}`));
