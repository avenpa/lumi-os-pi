import path from 'node:path';
import fs from 'node:fs';
import { DATA, ROOT, L, read, put, oops } from './core.mjs';
import { keepTerms } from './legal.mjs';

const MEDIA = () => process.env.LUMI_HOME ? path.dirname(DATA) : ROOT; // 음악·사진 폴더. 기기 OS 에선 /var/lib/lumi/{music,photos}(업데이트로 안 바뀌고 lumi 사용자가 쓸 수 있는 곳)
const LISTS = { '/api/music': ['music', /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i], '/api/photos': ['photos', /\.(jpe?g|png|webp|gif|avif)$/i] }; // 기기 폴더 -> 파일 목록
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', svg: 'image/svg+xml',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', webm: 'audio/webm', woff2: 'font/woff2' };
function file(req, res, f) { // 음악 탐색(seek)이 되도록 Range 지원
  let st; try { st = fs.statSync(f); if (!st.isFile()) throw 0; } catch { res.writeHead(404); return res.end(L('없어요', 'Not found')); }
  if (f === path.join(ROOT, 'index.html')) { // 스크립트 주소에 파일 시각을 붙인다: Cloudflare 가 브라우저에 JS 를 4시간 묵혀 둬도, 고친 파일은 새 주소라 바로 받는다
    const html = fs.readFileSync(f, 'utf8').replace(/ src=([\w.-]+\.js)>/g, (_, n) => ` src=${n}?v=${Math.round(fs.statSync(path.join(ROOT, n)).mtimeMs).toString(36)}>`);
    res.writeHead(200, { 'content-type': MIME.html, 'cache-control': 'no-store' }); return res.end(html);
  }
  // no-cache: Cloudflare 가 옛 파일을 들고 있지 않게(고치면 바로 보임). 브라우저는 Last-Modified 로 물어보고 안 바뀌었으면 304
  const head = { 'content-type': MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-cache', 'last-modified': st.mtime.toUTCString() };
  if (Date.parse(req.headers['if-modified-since']) >= Math.floor(st.mtimeMs / 1000) * 1000) { res.writeHead(304, head); return res.end(); }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m || (!m[1] && !m[2])) { res.writeHead(200, { ...head, 'content-length': st.size }); return pipeFile(res, fs.createReadStream(f)); }
  const a = m[1] ? +m[1] : Math.max(0, st.size - +m[2]), b = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
  if (a > b) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
  res.writeHead(206, { ...head, 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${st.size}` });
  pipeFile(res, fs.createReadStream(f, { start: a, end: b }));
}
function pipeFile(res, rs) { rs.on('error', () => res.destroy()); res.on('close', () => rs.destroy()); rs.pipe(res); } // 읽다가 파일이 지워지거나(음악·사진 정리) 폰이 끊겨도 서버가 죽지 않게: 읽기 스트림 오류는 연결만 끊고, 연결이 끊기면 읽기도 닫는다

// 앱 데이터(할 일·일정·타이머·설정·알람·메모·약): data/<이름>.json 하나씩. 폰에서 넣어도(맞추기) 로봇 화면에 남는다
const APPDATA = /^\/api\/data\/(todo|cal|timers|setup|alarms|memo|meds)$/;
const dataGet = n => { try { return JSON.parse(read(path.join(DATA, n + '.json')) || 'null'); } catch { return null; } }; // 깨진 파일은 빈 것으로(화면이 다시 쓴다)
const dataPut = (n, b) => { let j; try { j = JSON.parse(b); } catch { throw oops(L('저장할 내용이 올바르지 않아요', 'The data to save is malformed'), 400); } put(path.join(DATA, n + '.json'), n === 'setup' ? JSON.stringify(keepTerms(j)) : b); return {}; }; // 깨진 글은 저장하지 않는다. setup 은 이미 남은 약관 동의(termsV)를 옛 사본이 지우지 않게(legal.mjs keepTerms)
const dataStamp = () => Object.fromEntries(['timers', 'alarms', 'cal', 'meds', 'setup'].map(n => { try { return [n, Math.round(fs.statSync(path.join(DATA, n + '.json')).mtimeMs)]; } catch { return [n, 0]; } })); // 파일이 바뀐 때(화면이 다시 읽을지)
const mediaList = p => { const [d, re] = LISTS[p], dir = path.join(MEDIA(), d); return fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => re.test(n) && n[0] !== '.').sort() : []; };
// 정적 파일: lumi/ 의 웹 화면(index.html·*.js·vendor/)과 음악·사진만. 서버 코드·OS·데이터(구글 토큰 등)·문서는 파일로 안 내준다
const HIDDEN = /^\/(?:data|srv|os|face|tools|test|bench|docs|node_modules)(?:\/|$)|^\/lumi-face$|\/\.|\.(?:mjs|cjs|md|sh|py|lock|jsonc|disabled)$/i;
function serveStatic(req, res, pathname) {
  let p; try { p = decodeURIComponent(pathname === '/' ? '/index.html' : pathname); } catch { res.writeHead(400); return res.end(); }
  const media = /^\/(music|photos)\//.test(p), R = media ? MEDIA() : ROOT, f = path.join(R, p);
  // media 도 HIDDEN 을 거치고, "/music/..%2fserver.mjs" 처럼 디코딩 뒤 ..가 접혀 media 밖(소스·docs·기기 /var/lib/lumi 의 pending.json)이 나오지 않게 MEDIA/<music|photos>/ 아래인지 본다
  const rel = path.relative(R, f).split(path.sep);
  if (!f.startsWith(R + path.sep) || f.startsWith(DATA + path.sep) || HIDDEN.test(p) || HIDDEN.test('/' + rel.join('/')) || (media && (rel.length < 2 || (rel[0] !== 'music' && rel[0] !== 'photos')))) { res.writeHead(403); return res.end(); }
  file(req, res, f);
}

export { MEDIA, MIME, LISTS, APPDATA, HIDDEN, dataGet, dataPut, dataStamp, mediaList, serveStatic };
