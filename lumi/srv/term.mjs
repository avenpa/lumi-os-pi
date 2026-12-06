import { spawn, execFile } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import { shellEnv, read } from './core.mjs';

// ---- Terminal: util-linux `script` provides the pty (no native module such as node-pty). One session; the last 64KB of output is kept so reopening continues where it was
let term = null;
const subs = new Set();
const DONE = '\x1b]777;lumi\x07'; // an invisible marker the shell prints at every prompt (xterm ignores it) -> the command finished and the shell is idle
function termStart(cols, rows) {
  const p = spawn('script', ['-qfc', `stty rows ${rows} cols ${cols}; exec bash -l`, '/dev/null'], {
    cwd: os.homedir(),
    env: { ...shellEnv, TERM: 'xterm-256color', PROMPT_COMMAND: `printf '\\033]777;lumi\\007'` },
  });
  p.stdin.on('error', () => {}); // writing after the shell ended (termType, doCmd) raises EPIPE: do not let an unhandled error event kill the server
  const t = (term = { p, buf: Buffer.alloc(0), ready: false, tail: '', cap: null });
  const out = d => {
    const s = d.toString();
    if (t.cap != null && t.cap.length < 262144) t.cap += s;
    /* do not collect all output poured out over 20s (only the first 3000 characters are used) */ if (
      (t.tail + s).includes(DONE)
    )
      t.ready = true;
    t.tail = s.slice(-16);
    t.buf = Buffer.concat([t.buf, d]).subarray(-65536);
    for (const s of subs) s.write(`data: ${d.toString('base64')}\n\n`);
  };
  p.stdout.on('data', out);
  p.stderr.on('data', out);
  p.on('exit', () => {
    if (term === t) term = null;
    for (const s of subs) s.write('event: exit\ndata:\n\n');
  });
}
setInterval(() => {
  for (const s of subs) s.write(': ping\n\n');
}, 20000).unref(); // Cloudflare drops connections silent for 100s -> keep the terminal from flickering and reconnecting
function termSize(cols, rows) {
  // find the pts on the bash side; resizing it makes the kernel send SIGWINCH
  try {
    const kid = read(`/proc/${term.p.pid}/task/${term.p.pid}/children`).split(' ')[0];
    execFile('stty', ['-F', fs.readlinkSync(`/proc/${kid}/fd/0`), 'rows', rows, 'cols', cols], () => {});
  } catch {}
}

// GET /api/term: output stream (SSE). A reconnect gets the buffer after a reset. POST /api/term: raw key input
function termOpen(req, res, cols, rows) {
  if (!term) termStart(cols, rows);
  else termSize(cols, rows);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  res.write(`event: reset\ndata:\n\ndata: ${term.buf.toString('base64')}\n\n`);
  subs.add(res);
  req.on('close', () => subs.delete(res));
}
const termWrite = d => {
  if (term) {
    if (/[\r\n]/.test(d)) term.ready = false;
    term.p.stdin.write(d);
  }
};

export { term, termStart, termSize, termOpen, termWrite };
