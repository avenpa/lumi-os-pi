import { spawn, execFile } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import { shellEnv, read } from './core.mjs';

// ---- 터미널: util-linux `script` 가 pty 를 만들어 준다(node-pty 같은 네이티브 모듈 불필요). 세션은 하나, 출력 64KB 를 기억해 다시 열면 이어 보인다.
let term = null; const subs = new Set();
const DONE = '\x1b]777;lumi\x07'; // 프롬프트마다 셸이 내는 보이지 않는 표시(xterm 은 무시) -> 명령이 끝났고 셸이 비었다
function termStart(cols, rows) {
  const p = spawn('script', ['-qfc', `stty rows ${rows} cols ${cols}; exec bash -l`, '/dev/null'], { cwd: os.homedir(), env: { ...shellEnv, TERM: 'xterm-256color', PROMPT_COMMAND: `printf '\\033]777;lumi\\007'` } });
  p.stdin.on('error', () => {}); // 셸이 끝난 뒤 termType·doCmd 가 쓰면 EPIPE: 처리 안 된 오류 이벤트로 서버가 죽지 않게
  const t = term = { p, buf: Buffer.alloc(0), ready: false, tail: '', cap: null };
  const out = d => {
    const s = d.toString(); if (t.cap != null && t.cap.length < 262144) t.cap += s; /* 20초 동안 쏟아지는 출력을 다 모으지 않는다(쓰는 건 앞 3000자) */ if ((t.tail + s).includes(DONE)) t.ready = true; t.tail = s.slice(-16);
    t.buf = Buffer.concat([t.buf, d]).subarray(-65536); for (const s of subs) s.write(`data: ${d.toString('base64')}\n\n`); };
  p.stdout.on('data', out); p.stderr.on('data', out);
  p.on('exit', () => { if (term === t) term = null; for (const s of subs) s.write('event: exit\ndata:\n\n'); });
}
setInterval(() => { for (const s of subs) s.write(': ping\n\n'); }, 20000).unref(); // Cloudflare 는 100초 동안 조용한 연결을 끊는다 -> 터미널이 깜빡이며 다시 붙지 않게
function termSize(cols, rows) { // bash 쪽 pts 를 찾아 크기를 바꾸면 커널이 SIGWINCH 를 보낸다
  try {
    const kid = read(`/proc/${term.p.pid}/task/${term.p.pid}/children`).split(' ')[0];
    execFile('stty', ['-F', fs.readlinkSync(`/proc/${kid}/fd/0`), 'rows', rows, 'cols', cols], () => {});
  } catch {}
}

// GET /api/term: 출력 스트림(SSE). 다시 붙으면 reset 뒤 버퍼부터 · POST /api/term: 키 입력 그대로
function termOpen(req, res, cols, rows) {
  if (!term) termStart(cols, rows); else termSize(cols, rows);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  res.write(`event: reset\ndata:\n\ndata: ${term.buf.toString('base64')}\n\n`);
  subs.add(res); req.on('close', () => subs.delete(res));
}
const termWrite = d => { if (term) { if (/[\r\n]/.test(d)) term.ready = false; term.p.stdin.write(d); } };

export { term, termStart, termSize, termOpen, termWrite };
