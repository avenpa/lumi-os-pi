import path from 'node:path';
import fs from 'node:fs';
import { DATA, ROOT, L, read, put, oops } from './core.mjs';
import { keepTerms } from './legal.mjs';

const MEDIA = () => (process.env.LUMI_HOME ? path.dirname(DATA) : ROOT); // Music and photo folders. On the device OS: /var/lib/lumi/{music,photos} (not changed by updates, writable by the lumi user)
const LISTS = {
  '/api/music': ['music', /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i],
  '/api/photos': ['photos', /\.(jpe?g|png|webp|gif|avif)$/i],
}; // Device folder -> file list
const MIME = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  png: 'image/png',
  svg: 'image/svg+xml',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  webm: 'audio/webm',
  woff2: 'font/woff2',
};
function file(req, res, f) {
  // Range support so music seeking works
  let st;
  try {
    st = fs.statSync(f);
    if (!st.isFile()) throw 0;
  } catch {
    res.writeHead(404);
    return res.end(L('없어요', 'Not found'));
  }
  if (f === path.join(ROOT, 'index.html')) {
    // Append the file mtime to script URLs: even if Cloudflare lets browsers cache JS for 4 hours, a changed file has a new URL and is fetched at once
    const html = fs
      .readFileSync(f, 'utf8')
      .replace(
        / src=([\w.-]+\.js)>/g,
        (_, n) => ` src=${n}?v=${Math.round(fs.statSync(path.join(ROOT, n)).mtimeMs).toString(36)}>`
      );
    res.writeHead(200, { 'content-type': MIME.html, 'cache-control': 'no-store' });
    return res.end(html);
  }
  // no-cache: so Cloudflare does not keep an old file (edits show at once). Browsers revalidate with Last-Modified and get 304 if unchanged.
  const head = {
    'content-type': MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream',
    'accept-ranges': 'bytes',
    'cache-control': 'no-cache',
    'last-modified': st.mtime.toUTCString(),
  };
  if (Date.parse(req.headers['if-modified-since']) >= Math.floor(st.mtimeMs / 1000) * 1000) {
    res.writeHead(304, head);
    return res.end();
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (!m || (!m[1] && !m[2])) {
    res.writeHead(200, { ...head, 'content-length': st.size });
    return pipeFile(res, fs.createReadStream(f));
  }
  const a = m[1] ? +m[1] : Math.max(0, st.size - +m[2]),
    b = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
  if (a > b) {
    res.writeHead(416, { 'content-range': `bytes */${st.size}` });
    return res.end();
  }
  res.writeHead(206, { ...head, 'content-length': b - a + 1, 'content-range': `bytes ${a}-${b}/${st.size}` });
  pipeFile(res, fs.createReadStream(f, { start: a, end: b }));
}
function pipeFile(res, rs) {
  rs.on('error', () => res.destroy());
  res.on('close', () => rs.destroy());
  rs.pipe(res);
} // So the server does not die if a file is deleted while being read (music and photo cleanup) or the phone disconnects: a read stream error only closes the connection, and a closed connection closes the read too

// App data (to-dos, events, timers, settings, alarms, memos, medicines): one data/<name>.json each. What is added from the phone (sync) also stays on the robot screen.
const APPDATA = /^\/api\/data\/(todo|cal|timers|setup|alarms|memo|meds)$/;
const dataGet = n => {
  try {
    return JSON.parse(read(path.join(DATA, n + '.json')) || 'null');
  } catch {
    return null;
  }
}; // A broken file counts as empty (the screen writes it again)
const dataPut = (n, b) => {
  let j;
  try {
    j = JSON.parse(b);
  } catch {
    throw oops(L('저장할 내용이 올바르지 않아요', 'The data to save is malformed'), 400);
  }
  put(path.join(DATA, n + '.json'), n === 'setup' ? JSON.stringify(keepTerms(j)) : b);
  return {};
}; // Broken text is not saved. For setup, an old copy must not erase the already recorded terms consent (termsV) (legal.mjs keepTerms).
const dataStamp = () =>
  Object.fromEntries(
    ['timers', 'alarms', 'cal', 'meds', 'setup'].map(n => {
      try {
        return [n, Math.round(fs.statSync(path.join(DATA, n + '.json')).mtimeMs)];
      } catch {
        return [n, 0];
      }
    })
  ); // When the file changed (whether the screen should re-read)
const mediaList = p => {
  const [d, re] = LISTS[p],
    dir = path.join(MEDIA(), d);
  return fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter(n => re.test(n) && n[0] !== '.')
        .sort()
    : [];
};
// Static files: only the web screen in lumi/ (index.html, *.js, vendor/) plus music and photos. Server code, the OS, data (Google tokens etc.) and docs are never served.
const HIDDEN =
  /^\/(?:data|srv|os|face|tools|test|bench|docs|node_modules)(?:\/|$)|^\/lumi-face$|\/\.|\.(?:mjs|cjs|md|sh|py|lock|jsonc|disabled)$/i;
function serveStatic(req, res, pathname) {
  let p;
  try {
    p = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }
  const media = /^\/(music|photos)\//.test(p),
    R = media ? MEDIA() : ROOT,
    f = path.join(R, p);
  // media also goes through HIDDEN, and the path must be under MEDIA/<music|photos>/ after decoding and folding .. (like "/music/..%2fserver.mjs"), so sources, docs and the device's /var/lib/lumi pending.json cannot be reached
  const rel = path.relative(R, f).split(path.sep);
  if (
    !f.startsWith(R + path.sep) ||
    f.startsWith(DATA + path.sep) ||
    HIDDEN.test(p) ||
    HIDDEN.test('/' + rel.join('/')) ||
    (media && (rel.length < 2 || (rel[0] !== 'music' && rel[0] !== 'photos')))
  ) {
    res.writeHead(403);
    return res.end();
  }
  file(req, res, f);
}

export { MEDIA, MIME, LISTS, APPDATA, HIDDEN, dataGet, dataPut, dataStamp, mediaList, serveStatic };
