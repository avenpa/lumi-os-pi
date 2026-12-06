import tls from 'node:tls';
import net from 'node:net';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

// ---- A tiny WebSocket client (text frames only, no dependencies). The Node 20 on the robot image has an experimental global WebSocket that cannot be trusted, and the control channel needs headers (Authorization, Client-Id), so it is built here.
// Events: open, message (text), close (code), error. send(text), ping(), close(). Server fragments and pings are handled automatically. One text frame is limited to 1MB
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11',
  MAXF = 1 << 20;
export class WS extends EventEmitter {
  constructor(url, headers = {}) {
    super();
    this.open = false;
    this.closed = false;
    this.buf = Buffer.alloc(0);
    this.frag = null;
    const u = new URL(url),
      secure = u.protocol === 'wss:',
      port = +u.port || (secure ? 443 : 80),
      key = crypto.randomBytes(16).toString('base64');
    if (!/^wss?:$/.test(u.protocol)) return void queueMicrotask(() => this.#fail(new Error('bad url')));
    const s = (this.s = secure
      ? tls.connect({ host: u.hostname, port, servername: u.hostname })
      : net.connect({ host: u.hostname, port }));
    s.setNoDelay(true);
    s.on('error', e => this.#fail(e));
    s.on('close', () => this.#fail(null));
    s.once(secure ? 'secureConnect' : 'connect', () => {
      const h = {
        Host: u.host,
        Upgrade: 'websocket',
        Connection: 'Upgrade',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
        ...headers,
      };
      s.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
          Object.entries(h)
            .map(([k, v]) => `${k}: ${String(v).replace(/[\r\n]/g, '')}\r\n`)
            .join('') +
          '\r\n'
      );
    });
    const accept = crypto
      .createHash('sha1')
      .update(key + GUID)
      .digest('base64');
    let head = Buffer.alloc(0);
    const onData = d => {
      if (this.open) {
        this.buf = Buffer.concat([this.buf, d]);
        return this.#frames();
      }
      head = Buffer.concat([head, d]);
      const i = head.indexOf('\r\n\r\n');
      if (i < 0) {
        if (head.length > 16384) this.#fail(new Error('bad handshake'));
        return;
      }
      const lines = head.subarray(0, i).toString('latin1').split('\r\n'),
        status = +/^HTTP\/1\.1 (\d+)/.exec(lines[0])?.[1];
      const hv = Object.fromEntries(
        lines.slice(1).map(l => {
          const k = l.indexOf(':');
          return [l.slice(0, k).toLowerCase(), l.slice(k + 1).trim()];
        })
      );
      if (status !== 101 || hv['sec-websocket-accept'] !== accept) {
        const e = new Error('handshake ' + (status || 'bad'));
        e.status = status || 0;
        return this.#fail(e);
      }
      this.open = true;
      this.buf = head.subarray(i + 4);
      this.emit('open');
      this.#frames();
    };
    s.on('data', onData);
  }
  #fail(e) {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    this.s?.destroy();
    if (e) this.emit('error', e);
    this.emit('close', e?.status || 1006);
  }
  #frames() {
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const op = b[0] & 15,
        fin = !!(b[0] & 128);
      let n = b[1] & 127,
        o = 2;
      if (n === 126) {
        if (b.length < 4) return;
        n = b.readUInt16BE(2);
        o = 4;
      } else if (n === 127) {
        if (b.length < 10) return;
        n = Number(b.readBigUInt64BE(2));
        o = 10;
      }
      if (n > MAXF) return this.#fail(new Error('frame too big'));
      if (b[1] & 128) {
        if (b.length < o + 4 + n) return;
        const m = b.subarray(o, o + 4),
          p = Buffer.from(b.subarray(o + 4, o + 4 + n));
        for (let i = 0; i < n; i++) p[i] ^= m[i & 3];
        this.buf = b.subarray(o + 4 + n);
        this.#got(op, fin, p);
      } else {
        if (b.length < o + n) return;
        const p = b.subarray(o, o + n);
        this.buf = b.subarray(o + n);
        this.#got(op, fin, p);
      }
      if (this.closed) return;
    }
  }
  #got(op, fin, p) {
    if (op === 9) return this.#send(10, p);
    if (op === 10) return this.emit('pong');
    if (op === 8) {
      const code = p.length >= 2 ? p.readUInt16BE(0) : 1005;
      this.#send(8, p.subarray(0, 2));
      this.closed = true;
      this.open = false;
      this.s.end();
      setTimeout(() => this.s.destroy(), 500).unref();
      return this.emit('close', code);
    }
    if (op === 1 || op === 2) this.frag = { op, parts: [] };
    else if (op !== 0 || !this.frag) return;
    this.frag.parts.push(p);
    if (!fin) return;
    const all = Buffer.concat(this.frag.parts),
      isText = this.frag.op === 1;
    this.frag = null;
    if (isText) this.emit('message', all.toString('utf8'));
  }
  #send(op, p = Buffer.alloc(0)) {
    if (!this.open && op !== 8) return false;
    const n = p.length,
      m = crypto.randomBytes(4);
    const h =
      n < 126
        ? Buffer.from([128 | op, 128 | n])
        : n < 65536
          ? Buffer.from([128 | op, 128 | 126, n >> 8, n & 255])
          : (() => {
              const x = Buffer.alloc(10);
              x[0] = 128 | op;
              x[1] = 128 | 127;
              x.writeBigUInt64BE(BigInt(n), 2);
              return x;
            })();
    const q = Buffer.from(p);
    for (let i = 0; i < n; i++) q[i] ^= m[i & 3];
    try {
      this.s.write(Buffer.concat([h, m, q]));
      return true;
    } catch {
      return false;
    }
  }
  send(text) {
    return this.#send(1, Buffer.from(String(text)));
  }
  ping() {
    return this.#send(9);
  }
  close(code = 1000) {
    if (this.closed) return;
    if (this.open) {
      const p = Buffer.alloc(2);
      p.writeUInt16BE(code);
      this.#send(8, p);
    }
    setTimeout(() => this.#fail(null), 300).unref();
  }
}
