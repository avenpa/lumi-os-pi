import { HTML_CAP, htmlText, mapTags, JUNK, JUNK_EN, stripNaverAds, stripBang, stripPairs } from '../ai.mjs';
import { lang, L, rpt, more } from './core.mjs';
import { get } from './safeget.mjs';
import { remember, ai, ctx, outside } from './chat.mjs';

// Search by voice: take only the start of the Naver result text and let the AI answer in 1-2 sentences (the panel shows the same page separately)
const NAVER = 'https://m.search.naver.com/search.naver?query=',
  DDG = 'https://html.duckduckgo.com/html/?q='; // English search: this device has no search other than Naver, so the text version of DuckDuckGo (html.duckduckgo.com/html) is read the same way
const SRC = () => (lang() === 'en' ? DDG : NAVER),
  SRCN = () => (lang() === 'en' ? 'DuckDuckGo' : L('네이버', 'Naver'));
async function load(url, only, cap) {
  // fetch and decode with the right charset (per content-type, EUC-KR sites too) -> {t, r, h}
  const { t, r, b } = await get(url, only, cap);
  let h;
  try {
    h = new TextDecoder(/charset=([\w-]+)/i.exec(r.headers.get('content-type'))?.[1] || 'utf-8').decode(b);
  } catch {
    h = b.toString();
  }
  return { t, r, h };
}
async function pageText(url, max) {
  // page -> text only, up to max characters (the amount fed to the AI = time and usage)
  const { r, h } = await load(url, null, HTML_CAP);
  if (r.status >= 400)
    throw Object.assign(
      new Error(L(`그 페이지가 열리지 않아요 (HTTP ${r.status})`, `That page would not open (HTTP ${r.status})`)),
      { code: r.status === 429 ? 429 : 502 }
    ); // error pages (429, 404, 500, e.g. "usage limited") must not be read as page text (a delegated search task also shows failure)
  return htmlText(h, max, lang()); // both text extraction and reader mode take only the first 300KB (HTML_CAP); what follows is usually footer and scripts
}
// The browser of the screen program (face/): page -> title + blocks [{h: heading} | {p: text} | {a: link text, u: address}] (script-free reading mode). Links back to the Naver search page itself and ads are dropped
const ENT = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  middot: '·',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};
const ent = s =>
  s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) =>
    e[0] === '#'
      ? String.fromCodePoint(
          parseInt(e[1].toLowerCase() === 'x' ? e.slice(2) : e.slice(1), e[1].toLowerCase() === 'x' ? 16 : 10) || 32
        )
      : (ENT[e.toLowerCase()] ?? m)
  );
const BLOCK =
    /^(p|div|li|ul|ol|br|tr|td|th|section|article|main|aside|dd|dt|dl|blockquote|pre|table|figure|figcaption|h[5-6])$/i,
  SKIP =
    /^https?:\/\/(?:m\.)?search\.naver\.com\/|ader\.naver\.com|^javascript:|^https?:\/\/(?:html\.|lite\.)?duckduckgo\.com\/(?!l\/)/i;
function* htmlTokens(h) {
  // pieces for reader mode: {text} | {a: attribute text, in: inner text} | {h: 'h1'.., in} | {tag: name, close}. Lazy regexes are O(n^2) on unclosed input, so it scans by hand (a name with no closing tag is remembered as 'no more')
  const dead = new Set(),
    cl = {},
    A = /<a\b/iy,
    H = /<(h[1-4])\b/iy,
    G = /<(\/?)(\w+)/y;
  let pos = 0;
  const closer = (n, from) => {
    if (dead.has(n)) return null;
    const c = (cl[n] ||= new RegExp(`<\\/${n}>`, 'gi'));
    c.lastIndex = from;
    const e = c.exec(h);
    if (!e) dead.add(n);
    return e;
  };
  for (;;) {
    const i = h.indexOf('<', pos),
      text = h.slice(pos, i < 0 ? h.length : i);
    if (text) yield { text };
    if (i < 0) return;
    G.lastIndex = i;
    const g = G.exec(h);
    if (!g) {
      pos = i + 1;
      continue;
    } // a '<' that is not a tag is dropped
    const j = h.indexOf('>', i);
    if (j < 0) {
      for (const x of h.slice(i).split('<')) if (x) yield { text: x };
      return;
    } // no '>' after it means no tag either
    A.lastIndex = i;
    if (A.test(h)) {
      const e = closer('a', j + 1);
      if (e) {
        yield { a: h.slice(i + 2, j), in: h.slice(j + 1, e.index) };
        pos = e.index + 4;
        continue;
      }
    }
    H.lastIndex = i;
    const m = H.exec(h);
    if (m) {
      const n = m[1].toLowerCase(),
        e = closer(n, j + 1);
      if (e) {
        yield { h: n, in: h.slice(j + 1, e.index) };
        pos = e.index + 5;
        continue;
      }
    }
    yield { tag: g[2], close: !!g[1] };
    pos = j + 1;
  }
}
const between = (h, n) => {
  const o = new RegExp(`<${n}\\b`, 'i').exec(h);
  if (!o) return '';
  const j = h.indexOf('>', o.index);
  if (j < 0) return '';
  const c = new RegExp(`<\\/${n}>`, 'gi');
  c.lastIndex = j + 1;
  const e = c.exec(h);
  return e ? h.slice(j + 1, e.index) : '';
};
async function reader(url) {
  return readerOf(await load(url, /html|text/i, HTML_CAP));
}
function readerOf({ t, h }) {
  // fetched page (text) -> title + blocks
  h = h.slice(0, HTML_CAP);
  const clean = x =>
    ent(mapTags(x, () => ' '))
      .replace(JUNK, ' ')
      .replace(lang() === 'en' ? JUNK_EN : /(?!)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const title = clean(between(h, 'title'));
  h = stripNaverAds(
    stripBang(stripPairs(h, 'script|style|noscript|svg|head|nav|header|footer|form|button|select|template|iframe'))
  );
  const out = [],
    seen = new Set(),
    links = new Map();
  let para = '',
    bits = []; // bits: short pieces such as table cells are joined into one line (" · ")
  const emit = () => {
    if (bits.length) out.push({ p: bits.join(' · ').slice(0, 1500) });
    bits = [];
  };
  const flush = () => {
    const x = para
      .replace(JUNK, ' ')
      .replace(lang() === 'en' ? JUNK_EN : /(?!)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    para = '';
    if (!(x.length >= 12 || (/\d/.test(x) && x.length >= 2)) || seen.has(x)) return;
    seen.add(x);
    if (x.length < 40) {
      bits.push(x);
      if (bits.join(' · ').length > 160) emit();
    } else {
      emit();
      out.push({ p: x.slice(0, 1500) });
    }
  };
  for (const m of htmlTokens(h)) {
    if (m.a !== undefined) {
      // link: only outside links with text over 6 characters stand alone; short ones are mixed into the text
      const hr = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m.a),
        x = clean(m.in);
      let l;
      try {
        l = new URL(ent(hr?.[1] ?? hr?.[2] ?? hr?.[3] ?? ''), t);
        if (/(?:^|\.)duckduckgo\.com$/.test(l.hostname) && l.pathname === '/l/' && l.searchParams.get('uddg'))
          l = new URL(l.searchParams.get('uddg'));
      } catch {} // DuckDuckGo wraps result links as /l/?uddg=<real address>
      if (l && /^https?:$/.test(l.protocol) && x.length >= 6 && !SKIP.test(l.href)) {
        const k = links.get(l.href);
        if (k === undefined) {
          flush();
          emit();
          links.set(l.href, out.length);
          out.push({ a: x.slice(0, 200), u: l.href });
        } else if (x.length > out[k].a.length) out[k].a = x.slice(0, 200);
      } // links to the same place (date, title) keep the longer text
      else para += ' ' + x;
    } else if (m.h) {
      flush();
      emit();
      const x = clean(m.in);
      if (x && !seen.has(x)) {
        seen.add(x);
        out.push({ h: x.slice(0, 200) });
      }
    } else if (m.tag) {
      if (BLOCK.test(m.tag)) flush();
    } else if (m.text) para += ' ' + ent(m.text);
    if (out.length >= 250) break;
  }
  flush();
  emit();
  return { url: t.href, title, blocks: out };
}
async function readPage(url, messages, ui) {
  // "summarize this page": reads the page open in the panel
  if (!url)
    throw new Error(
      L('읽을 페이지가 없어요. 먼저 브라우저로 열어 주세요', 'There is no page to read. Open one in the browser first')
    );
  const txt = await pageText(url, 3000);
  remember(
    L(
      `최근 읽은 페이지 ${url} 글(앞부분):\n${txt.slice(0, 800)}`,
      `Text of the page I recently read ${url} (beginning):\n${txt.slice(0, 800)}`
    )
  );
  const r = await ai(
    rpt(
      messages,
      ['이 페이지 읽어 줘', '읽어 볼게요.', '그 페이지 글(<참고> 안)로 내 말에 답해 줘.'],
      ['Read this page', 'Let me read it.', 'Answer my message using that page text (inside <context>).']
    ),
    `${ctx(ui, false)}\n\n${L(`지금 브라우저 페이지(${url}) 글(앞부분):\n${outside(txt)}`, `Text of the page now in the browser (${url}) (beginning):\n${outside(txt)}`)}\n${more()}`
  );
  return r;
}
const NOTDOC =
  /^https?:\/\/(?:[\w-]+\.)*(?:help|keep|media|pay|shopping|msearch|in)\.naver\.com|^https?:\/\/[^/]*search\.|^https?:\/\/m\.(?:blog|cafe)\.naver\.com\/[^/?]+\/?$|\/wiki\/[^/]*:/; // search results that are not articles (help, shopping, a blog's front page, etc.)
async function both(url, max) {
  // fetch the same page once and build both the text (the start, for the AI) and the links (reader mode). The delegated task (agent) search uses it too
  const p = await load(url, null, HTML_CAP),
    text = htmlText(p.h, max, lang());
  let blocks = [];
  try {
    blocks = readerOf(p).blocks;
  } catch {}
  return { text, blocks };
}
async function search(q, messages, ui) {
  if (/^https?:\/\/\S+$/i.test(String(q || '').trim())) return readPage(String(q).trim(), messages, ui); // an address given by the user: do not search, read that page (the screen opens that address too)
  q = String(q || '').slice(0, 100);
  if (!q) throw new Error(L('무엇을 찾을지 말해 주세요', 'Tell me what to search for'));
  const { text: txt, blocks } = await both(SRC() + encodeURIComponent(q), 2200),
    pg = { blocks };
  const links = pg.blocks
      .filter(b => b.u && b.a.length >= 8 && !/^[\d.\s]+$/.test(b.a) && !NOTDOC.test(b.u))
      .slice(0, 2),
    wait = ms => new Promise(ok => setTimeout(ok, ms, ''));
  const deep = (
    await Promise.all(
      links.map(b =>
        Promise.race([
          pageText(b.u, 1200).then(
            t => t && `[${b.a}] ${t}`,
            () => ''
          ),
          wait(6000),
        ])
      )
    )
  )
    .filter(Boolean)
    .join('\n\n'); // also read the top two results (dropped if slow)
  remember(
    L(
      `최근 검색 "${q}" 결과 글(앞부분):\n${txt.slice(0, 800)}`,
      `Results text of the recent search "${q}" (beginning):\n${txt.slice(0, 800)}`
    )
  );
  const r = await ai(
    rpt(
      messages,
      [`${q} 검색해 줘`, '찾아볼게요.', '검색 결과(<참고> 안)로 내 말에 답해 줘. 광고는 빼고.'],
      [
        `Search for ${q}`,
        'Let me look that up.',
        'Answer my message using the search results (inside <context>). Leave out ads.',
      ]
    ),
    `${ctx(ui, false)}\n\n${L(`방금 "${q}" 를 네이버에서 검색했어. 결과 글(앞부분):\n${outside(`${txt}${deep && '\n\n결과 페이지 글(앞부분):\n' + deep}`)}`, `You just searched "${q}" on ${SRCN()}. Results text (beginning):\n${outside(`${txt}${deep && '\n\nText of the result pages (beginning):\n' + deep}`)}`)}\n${more()}`
  );
  return r;
}

export { pageText, SRC, reader, both, NAVER, DDG, search, readPage };
