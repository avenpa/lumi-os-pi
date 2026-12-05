import { HTML_CAP, htmlText, mapTags, JUNK, JUNK_EN, stripNaverAds, stripBang, stripPairs } from '../ai.mjs';
import { lang, L, rpt, more } from './core.mjs';
import { get } from './safeget.mjs';
import { remember, ai, ctx, outside } from './chat.mjs';

// 말로 한 검색: 네이버 결과 글을 앞부분만 뽑아 AI 가 1~2문장으로 (판에는 같은 페이지가 따로 뜬다)
const NAVER = 'https://m.search.naver.com/search.naver?query=', DDG = 'https://html.duckduckgo.com/html/?q='; // 영어 검색: 이 기기에는 네이버 말고 따로 둔 검색이 없어서 DuckDuckGo 의 글자 판(html.duckduckgo.com/html)을 같은 식으로 읽는다
const SRC = () => lang() === 'en' ? DDG : NAVER, SRCN = () => lang() === 'en' ? 'DuckDuckGo' : L('네이버', 'Naver');
async function load(url, only, cap) { // 받아서 문자셋(content-type 대로, EUC-KR 사이트도)에 맞게 풀기 -> {t, r, h}
  const { t, r, b } = await get(url, only, cap); let h;
  try { h = new TextDecoder(/charset=([\w-]+)/i.exec(r.headers.get('content-type'))?.[1] || 'utf-8').decode(b); } catch { h = b.toString(); }
  return { t, r, h };
}
async function pageText(url, max) { // 페이지 -> 글만, max 글자까지(AI 에 넣는 양 = 시간·사용량)
  const { r, h } = await load(url, null, HTML_CAP);
  if (r.status >= 400) throw Object.assign(new Error(L(`그 페이지가 열리지 않아요 (HTTP ${r.status})`, `That page would not open (HTTP ${r.status})`)), { code: r.status === 429 ? 429 : 502 }); // 429·404·500 안내 글("이용이 제한되었습니다")을 페이지 글로 읽지 않는다(맡긴 일 검색도 실패로 표시)
  return htmlText(h, max, lang()); // 글만 뽑을 때도 읽기 모드도 앞 300KB(HTML_CAP)까지만 받고 푼다(그 뒤는 대개 푸터·스크립트)
}
// 화면 프로그램(face/)의 브라우저: 페이지 -> 제목 + 덩어리[{h: 소제목} · {p: 글} · {a: 링크 글, u: 주소}] (스크립트 없이 글 읽기 모드). 네이버 검색 페이지 자체로 가는 링크·광고는 뺀다
const ENT = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", middot: '·', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
const ent = s => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(parseInt(e[1].toLowerCase() === 'x' ? e.slice(2) : e.slice(1), e[1].toLowerCase() === 'x' ? 16 : 10) || 32) : ENT[e.toLowerCase()] ?? m);
const BLOCK = /^(p|div|li|ul|ol|br|tr|td|th|section|article|main|aside|dd|dt|dl|blockquote|pre|table|figure|figcaption|h[5-6])$/i, SKIP = /^https?:\/\/(?:m\.)?search\.naver\.com\/|ader\.naver\.com|^javascript:|^https?:\/\/(?:html\.|lite\.)?duckduckgo\.com\/(?!l\/)/i;
function* htmlTokens(h) { // 읽기 모드용 조각: {text} · {a: 속성글, in: 안글} · {h: 'h1'.., in} · {tag: 이름, close}. 정규식 lazy 는 안 닫힌 입력에서 O(n²) 라 직접 훑는다(닫는 태그가 없는 이름은 "더 없음" 을 기억)
  const dead = new Set(), cl = {}, A = /<a\b/iy, H = /<(h[1-4])\b/iy, G = /<(\/?)(\w+)/y; let pos = 0;
  const closer = (n, from) => { if (dead.has(n)) return null; const c = cl[n] ||= new RegExp(`<\\/${n}>`, 'gi'); c.lastIndex = from; const e = c.exec(h); if (!e) dead.add(n); return e; };
  for (;;) {
    const i = h.indexOf('<', pos), text = h.slice(pos, i < 0 ? h.length : i); if (text) yield { text }; if (i < 0) return;
    G.lastIndex = i; const g = G.exec(h); if (!g) { pos = i + 1; continue; } // 태그가 아닌 '<' 는 버린다
    const j = h.indexOf('>', i); if (j < 0) { for (const x of h.slice(i).split('<')) if (x) yield { text: x }; return; } // 뒤에 '>' 가 없으면 태그도 없다
    A.lastIndex = i; if (A.test(h)) { const e = closer('a', j + 1); if (e) { yield { a: h.slice(i + 2, j), in: h.slice(j + 1, e.index) }; pos = e.index + 4; continue; } }
    H.lastIndex = i; const m = H.exec(h); if (m) { const n = m[1].toLowerCase(), e = closer(n, j + 1); if (e) { yield { h: n, in: h.slice(j + 1, e.index) }; pos = e.index + 5; continue; } }
    yield { tag: g[2], close: !!g[1] }; pos = j + 1;
  }
}
const between = (h, n) => { const o = new RegExp(`<${n}\\b`, 'i').exec(h); if (!o) return ''; const j = h.indexOf('>', o.index); if (j < 0) return ''; const c = new RegExp(`<\\/${n}>`, 'gi'); c.lastIndex = j + 1; const e = c.exec(h); return e ? h.slice(j + 1, e.index) : ''; };
async function reader(url) { return readerOf(await load(url, /html|text/i, HTML_CAP)); }
function readerOf({ t, h }) { // 받은 페이지(글) -> 제목 + 덩어리
  h = h.slice(0, HTML_CAP);
  const clean = x => ent(mapTags(x, () => ' ')).replace(JUNK, ' ').replace(lang() === 'en' ? JUNK_EN : /(?!)/g, ' ').replace(/\s+/g, ' ').trim();
  const title = clean(between(h, 'title'));
  h = stripNaverAds(stripBang(stripPairs(h, 'script|style|noscript|svg|head|nav|header|footer|form|button|select|template|iframe')));
  const out = [], seen = new Set(), links = new Map(); let para = '', bits = []; // bits: 표 칸 같은 짧은 조각은 한 줄로(" · ")
  const emit = () => { if (bits.length) out.push({ p: bits.join(' · ').slice(0, 1500) }); bits = []; };
  const flush = () => { const x = para.replace(JUNK, ' ').replace(lang() === 'en' ? JUNK_EN : /(?!)/g, ' ').replace(/\s+/g, ' ').trim(); para = ''; if (!(x.length >= 12 || /\d/.test(x) && x.length >= 2) || seen.has(x)) return; seen.add(x);
    if (x.length < 40) { bits.push(x); if (bits.join(' · ').length > 160) emit(); } else { emit(); out.push({ p: x.slice(0, 1500) }); } };
  for (const m of htmlTokens(h)) {
    if (m.a !== undefined) { // 링크: 글이 6자 넘는 바깥 링크만 따로, 짧은 건 글에 섞는다
      const hr = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m.a), x = clean(m.in); let l; try { l = new URL(ent(hr?.[1] ?? hr?.[2] ?? hr?.[3] ?? ''), t); if (/(?:^|\.)duckduckgo\.com$/.test(l.hostname) && l.pathname === '/l/' && l.searchParams.get('uddg')) l = new URL(l.searchParams.get('uddg')); } catch {} // DuckDuckGo 는 결과 링크를 /l/?uddg=<진짜 주소> 로 감싼다
      if (l && /^https?:$/.test(l.protocol) && x.length >= 6 && !SKIP.test(l.href)) { const k = links.get(l.href); if (k === undefined) { flush(); emit(); links.set(l.href, out.length); out.push({ a: x.slice(0, 200), u: l.href }); } else if (x.length > out[k].a.length) out[k].a = x.slice(0, 200); } // 같은 곳 링크(날짜·제목)는 긴 글로
      else para += ' ' + x;
    } else if (m.h) { flush(); emit(); const x = clean(m.in); if (x && !seen.has(x)) { seen.add(x); out.push({ h: x.slice(0, 200) }); } }
    else if (m.tag) { if (BLOCK.test(m.tag)) flush(); }
    else if (m.text) para += ' ' + ent(m.text);
    if (out.length >= 250) break;
  }
  flush(); emit();
  return { url: t.href, title, blocks: out };
}
async function readPage(url, messages, ui) { // "이 페이지 요약해 줘": 판에 떠 있는 페이지를 읽는다
  if (!url) throw new Error(L('읽을 페이지가 없어요. 먼저 브라우저로 열어 주세요', 'There is no page to read. Open one in the browser first'));
  const txt = await pageText(url, 3000);
  remember(L(`최근 읽은 페이지 ${url} 글(앞부분):\n${txt.slice(0, 800)}`, `Text of the page I recently read ${url} (beginning):\n${txt.slice(0, 800)}`));
  const r = await ai(rpt(messages, ['이 페이지 읽어 줘', '읽어 볼게요.', '그 페이지 글(<참고> 안)로 내 말에 답해 줘.'], ['Read this page', 'Let me read it.', 'Answer my message using that page text (inside <context>).']), `${ctx(ui, false)}\n\n${L(`지금 브라우저 페이지(${url}) 글(앞부분):\n${outside(txt)}`, `Text of the page now in the browser (${url}) (beginning):\n${outside(txt)}`)}\n${more()}`);
  return r;
}
const NOTDOC = /^https?:\/\/(?:[\w-]+\.)*(?:help|keep|media|pay|shopping|msearch|in)\.naver\.com|^https?:\/\/[^/]*search\.|^https?:\/\/m\.(?:blog|cafe)\.naver\.com\/[^/?]+\/?$|\/wiki\/[^/]*:/; // 검색 결과 중 글이 아닌 링크(도움말·쇼핑·블로그 첫 화면 등)
async function both(url, max) { // 같은 페이지를 한 번만 받아 글(AI 에 넣을 앞부분)과 링크(읽기 모드)를 둘 다 만든다. 맡긴 일(agent)의 검색도 같이 쓴다
  const p = await load(url, null, HTML_CAP), text = htmlText(p.h, max, lang()); let blocks = []; try { blocks = readerOf(p).blocks; } catch {}
  return { text, blocks };
}
async function search(q, messages, ui) {
  if (/^https?:\/\/\S+$/i.test(String(q || '').trim())) return readPage(String(q).trim(), messages, ui); // 사용자가 준 주소: 검색하지 말고 그 페이지를 읽는다(화면도 그 주소를 연다)
  q = String(q || '').slice(0, 100); if (!q) throw new Error(L('무엇을 찾을지 말해 주세요', 'Tell me what to search for'));
  const { text: txt, blocks } = await both(SRC() + encodeURIComponent(q), 2200), pg = { blocks };
  const links = pg.blocks.filter(b => b.u && b.a.length >= 8 && !/^[\d.\s]+$/.test(b.a) && !NOTDOC.test(b.u)).slice(0, 2), wait = ms => new Promise(ok => setTimeout(ok, ms, ''));
  const deep = (await Promise.all(links.map(b => Promise.race([pageText(b.u, 1200).then(t => t && `[${b.a}] ${t}`, () => ''), wait(6000)])))).filter(Boolean).join('\n\n'); // 결과 글 위 두 개도 읽는다(늦으면 빼고)
  remember(L(`최근 검색 "${q}" 결과 글(앞부분):\n${txt.slice(0, 800)}`, `Results text of the recent search "${q}" (beginning):\n${txt.slice(0, 800)}`));
  const r = await ai(rpt(messages, [`${q} 검색해 줘`, '찾아볼게요.', '검색 결과(<참고> 안)로 내 말에 답해 줘. 광고는 빼고.'], [`Search for ${q}`, 'Let me look that up.', 'Answer my message using the search results (inside <context>). Leave out ads.']), `${ctx(ui, false)}\n\n${L(`방금 "${q}" 를 네이버에서 검색했어. 결과 글(앞부분):\n${outside(`${txt}${deep && '\n\n결과 페이지 글(앞부분):\n' + deep}`)}`, `You just searched "${q}" on ${SRCN()}. Results text (beginning):\n${outside(`${txt}${deep && '\n\nText of the result pages (beginning):\n' + deep}`)}`)}\n${more()}`);
  return r;
}

export { pageText, SRC, reader, both, NAVER, DDG, search, readPage };
