import { mapTags, stripPairs, HTML_CAP, MODEL } from '../ai.mjs';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { g, tok, gerr, glink, gtok } from './google.mjs';
import { L, rpt, more, GAPI, lang, setupJ } from './core.mjs';
import { remember, ai, ctx, recent, outside } from './chat.mjs';
import { MEDIA } from './files.mjs';
import { run } from './gateway.mjs';
import { logAdd } from './memory.mjs';

// 메일: "그 메일 뭐래?" -> 단서(보낸 사람·제목)에 맞는 기본함 안 읽은 메일(없으면 받은편지함 검색, 그것도 없으면 가장 최근 것)의 본문을 AI 가 정리
const MAILQ = 'is:unread category:primary', hdr = (m, n) => m.payload?.headers?.find(h => h.name.toLowerCase() === n)?.value || '';
function mailText(p) { // 본문 -> 글: text/plain 이 있으면 그것, 없으면 html 태그를 걷는다. 문자셋은 그 부분의 content-type 대로(EUC-KR 메일도)
  const ps = [], walk = x => x.parts ? x.parts.forEach(walk) : /^text\/(plain|html)/.test(x.mimeType) && x.body?.data && ps.push(x); walk(p || {});
  const x = ps.find(x => x.mimeType === 'text/plain') || ps[0]; if (!x) return '';
  const b = Buffer.from(x.body.data, 'base64url').subarray(0, 6e5); let t;
  try { t = new TextDecoder(/charset="?([\w-]+)/i.exec(x.headers?.find(h => /^content-type$/i.test(h.name))?.value || '')?.[1] || 'utf-8').decode(b); } catch { t = b.toString(); }
  if (x.mimeType === 'text/html') t = mapTags(stripPairs(t.slice(0, HTML_CAP), 'style|script|head').replace(/<br\s*\/?>|<\/(p|div|tr|li)>/gi, '\n'), () => ' ') // 선형(ai.mjs): 닫히지 않은 태그를 수만 번 보낸 메일이 서버를 멈추지 못하게
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  return t.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
async function readMail(q, messages, ui) {
  q = String(q || '').replace(/["']/g, ' ').trim().slice(0, 100);
  const find = async s => (await g(`gmail/v1/users/me/messages?maxResults=1&q=${encodeURIComponent(s)}`)).messages?.[0]?.id;
  const id = /^[0-9a-f]{12,24}$/.test(q) ? q : (q && (await find(`${MAILQ} ${q}`) || await find(`in:inbox ${q}`))) || await find(MAILQ) || await find('in:inbox');
  if (!id) throw new Error(L('읽을 메일이 없어요', 'There is no mail to read'));
  const m = await g(`gmail/v1/users/me/messages/${id}?format=full`), from = hdr(m, 'from'), subject = hdr(m, 'subject'), txt = (mailText(m.payload) || m.snippet || '').slice(0, 3000);
  remember(L(`최근 읽은 메일 — 보낸 사람: ${from}, 제목: ${subject}\n본문(앞부분):\n${txt.slice(0, 800)}`, `Mail I recently read — From: ${from}, Subject: ${subject}\nBody (beginning):\n${txt.slice(0, 800)}`));
  const r = await ai(rpt(messages, ['그 메일 읽어 줘', '읽어 볼게요.', '그 메일(<참고> 안)로 내 말에 답해 줘. 누가 무슨 일로 보냈는지부터.'], ['Read that mail', 'Let me read it.', 'Answer my message using that mail (inside <context>). Start with who sent it and why.']), `${ctx(ui, false)}\n\n${L(`메일 — 보낸 사람: ${from}, 제목: ${subject}\n본문(앞부분):\n${outside(txt)}`, `Mail — From: ${from}, Subject: ${subject}\nBody (beginning):\n${outside(txt)}`)}\n${more()}`);
  return r;
}
async function savePhotos(id) { // 구글 포토에서 고른 사진 -> 기기 photos/. baseUrl 은 60분, 토큰을 붙여야 받힌다
  const dir = path.join(MEDIA(), 'photos'); let n = 0, pg = '';
  fs.mkdirSync(dir, { recursive: true });
  do {
    const j = await g(`photos/v1/mediaItems?sessionId=${encodeURIComponent(id)}&pageSize=100${pg ? '&pageToken=' + encodeURIComponent(pg) : ''}`);
    for (const it of j.mediaItems || []) {
      const u = it.type === 'PHOTO' && it.mediaFile?.baseUrl; if (!u || !(GAPI || /^https:\/\/[\w.-]+\.googleusercontent\.com\//.test(u))) continue; // 토큰은 구글 주소에만
      const r = await fetch(u + '=w2048-h2048', { headers: { authorization: 'Bearer ' + await tok() }, signal: AbortSignal.timeout(60000) });
      if (!r.ok) continue;
      const ct = r.headers.get('content-type') || '', ext = /png/.test(ct) ? 'png' : /webp/.test(ct) ? 'webp' : /gif/.test(ct) ? 'gif' : 'jpg';
      fs.writeFileSync(path.join(dir, `google-${String(it.id).replace(/[^\w-]/g, '').slice(-24)}.${ext}`), Buffer.from(await r.arrayBuffer())); n++;
    }
    pg = j.nextPageToken;
  } while (pg);
  await g(`photos/v1/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  return { n };
}
// 드라이브: 문서를 찾아 글을 꺼낸다(요약·한 단락씩 읽기). 메모·덧붙이기는 구글 문서 끝에, 저장은 'Lumi' 폴더에 새 문서로. 지우기는 화면(apps.js)이 확인받고 휴지통으로
const DOC = 'application/vnd.google-apps.document', DIR = 'application/vnd.google-apps.folder';
const EXPORT = { [DOC]: 'text/plain', 'application/vnd.google-apps.spreadsheet': 'text/csv', 'application/vnd.google-apps.presentation': 'text/plain' };
const dq = s => `'${String(s).replace(/[\\']/g, '\\$&')}'`; // 드라이브 검색식 안의 글
const dlist = async (q, more = '') => (await g(`drive/v3/files?pageSize=1&fields=files(id,name,mimeType)${more}&q=${encodeURIComponent(q)}`)).files?.[0];
async function dfile(q, id) { // 파일 id(화면에서 누름) 또는 단서(말) -> 파일. 이름이 맞는 것(최근 순) 먼저, 없으면 내용까지
  q = String(q || '').trim().slice(0, 100);
  const base = `trashed=false and mimeType!='${DIR}'`;
  const f = id ? await g(`drive/v3/files/${encodeURIComponent(id)}?fields=id,name,mimeType`) : q && (await dlist(`${base} and name contains ${dq(q)}`, '&orderBy=' + encodeURIComponent('recency desc')) || await dlist(`${base} and fullText contains ${dq(q)}`));
  if (!f) throw gerr(L(`드라이브에서 "${q}"에 맞는 파일을 못 찾았어요`, `I could not find a file matching "${q}" in Drive`), 404);
  return f;
}
async function dtext(f) { // 구글 문서·시트(첫 장)·슬라이드·글 파일 -> 글
  const t = EXPORT[f.mimeType] ? await g(`drive/v3/files/${f.id}/export?mimeType=${encodeURIComponent(EXPORT[f.mimeType])}`, { raw: true })
    : /^text\/|json$|xml$/.test(f.mimeType) ? await g(`drive/v3/files/${f.id}?alt=media`, { raw: true }) : null; // shortcut: 글 파일은 UTF-8 로만 읽는다
  if (t == null) throw gerr(L(`"${f.name}" 파일은 글을 꺼낼 수 없어요. 구글 문서·시트·슬라이드·글 파일만 돼요`, `I cannot pull text out of "${f.name}". Only Google Docs, Sheets, Slides and text files work`), 415);
  return t.replace(/^\uFEFF/, '').replace(/\r/g, '').trim();
}
function chunks(t) { // 소리 내어 읽기 단위: 짧은 단락은 200자까지 묶고, 긴 단락은 문장 끝에서 자른다(목소리는 한 번에 300자까지)
  const out = []; let c = '';
  const put = s => { if (c && c.length + s.length > 200) { out.push(c); c = ''; } c = c ? c + '\n' + s : s; };
  for (const p of t.split('\n').map(s => s.trim()).filter(Boolean))
    for (const s of p.length <= 250 ? [p] : (p.match(/[^.!?。]+[.!?。]*\s*/g) || [p]).flatMap(s => s.match(/[\s\S]{1,250}/g))) put(s.trim());
  if (c) out.push(c);
  return out.slice(0, 400);
}
const READ = /읽어|읽기/, ASKED = /요약|뭐래|뭐라|내용|알려|정리|무슨|어떤|몇|얼마|누가|언제|어디|왜/, READ_EN = /\bread\b/i, ASKED_EN = /summar|what|tell|content|how (?:much|many)|who|when|where|why|which|\babout\b|explain/i;
async function readDoc(q, id, read, messages, ui) { // read: true 한 단락씩 그대로 읽기("계속"으로 다음) · false 요약·질문에 답 · 없으면 말("읽어 줘" / "요약해 줘")로
  const f = await dfile(q, id), t = await dtext(f), said = String(Array.isArray(messages) ? messages.at(-1)?.content || '' : '');
  remember(L(`최근 읽은 드라이브 문서 "${f.name}" 글(앞부분):\n${t.slice(0, 800)}`, `Drive document I recently read "${f.name}" (beginning):\n${t.slice(0, 800)}`));
  if (read ?? (lang() === 'en' ? READ_EN.test(said) && !ASKED_EN.test(said) : READ.test(said) && !ASKED.test(said))) {
    const paras = chunks(t); if (!paras.length) throw gerr(L(`"${f.name}" 문서는 비어 있어요`, `"${f.name}" is empty`), 404);
    return { text: `${f.name.slice(0, 40)}. ${paras[0]}`, emo: 'neutral', act: null, ...(paras.length > 1 ? { read: { name: f.name, paras, i: 1 } } : {}) }; // 남은 게 있을 때만 "계속"
  }
  const r = await ai(rpt(messages, [`"${f.name}" 요약해 줘`, '읽어 볼게요.', '그 문서(<참고> 안)로 내 말에 답해 줘. 무슨 문서인지부터.'], [`Summarize "${f.name}"`, 'Let me read it.', 'Answer my message using that document (inside <context>). Start with what kind of document it is.']), `${ctx(ui, false)}\n\n${L(`드라이브 문서 "${f.name}" 글(앞부분):\n${outside(t.slice(0, 3000))}`, `Drive document "${f.name}" text (beginning):\n${outside(t.slice(0, 3000))}`)}\n${more()}`);
  return r;
}
const stamp = () => lang() === 'en' ? new Date().toLocaleString('en-US', { timeZone: 'Asia/Seoul', month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' }) : new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); // en: Mon, Nov 2, 3:30 PM // 11월 2일 (월) 15:30
const dlumi = async () => (await dlist(`${lang() === 'en' ? "(name='Robot' or name='로봇')" : "name='로봇'"} and mimeType='${DIR}' and trashed=false and 'root' in parents`))?.id // 'Lumi' 폴더(내 드라이브 맨 위; 영어는 'Robot', 예전 '로봇' 폴더도 찾는다). 없으면 만든다
  || (await g('drive/v3/files?fields=id', { method: 'POST', body: JSON.stringify({ name: L('로봇', 'Robot'), mimeType: DIR }) })).id;
const dadd = (f, text) => g(`docs/v1/documents/${f.id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: [{ insertText: { endOfSegmentLocation: {}, text } }] }) }); // 문서 끝에
async function dnew(name, text, dir) { const f = await g('drive/v3/files?fields=id,name', { method: 'POST', body: JSON.stringify({ name, mimeType: DOC, parents: [dir || await dlumi()] }) }); await dadd(f, text); return f; }
async function memo(q) { // "메모해 줘 …" -> '로봇 메모' 끝에 시각과 함께 · "회의록|…" -> 그 문서 끝에
  const m = /^(?:([^|]{1,60})\|)?\s*(\S[\s\S]*)$/.exec(String(q || '').trim()); if (!m) throw gerr(L('무엇을 적을지 말해 주세요', 'Tell me what to write down'), 400);
  let f;
  if (m[1]) { f = await dfile(m[1]); if (f.mimeType !== DOC) throw gerr(L(`"${f.name}" 파일은 구글 문서가 아니라서 덧붙일 수 없어요`, `"${f.name}" is not a Google Doc, so I cannot append to it`), 415); }
  else { const dir = await dlumi(); f = await dlist(`${lang() === 'en' ? "(name='Robot memo' or name='로봇 메모')" : "name='로봇 메모'"} and '${dir}' in parents and mimeType='${DOC}' and trashed=false`) || await dnew(L('로봇 메모', 'Robot memo'), L('로봇 메모', 'Robot memo'), dir); }
  await dadd(f, `\n${m[1] ? '' : stamp() + '  '}${m[2].trim().slice(0, 1000)}`);
  return { text: L(`"${f.name}" 문서에 적었어요.`, `Written in the document "${f.name}".`), emo: 'happy', act: null };
}
async function save(q, messages) { // "방금 거 저장해 줘" -> 루미가 마지막에 한 말 + 최근 결과(검색·페이지·메일·문서)를 'Lumi' 폴더에 새 문서로
  const said = [...(Array.isArray(messages) ? messages : [])].reverse().find(m => m?.role === 'assistant')?.content, src = recent();
  if (!said && !src) throw gerr(L('저장할 게 없어요. 먼저 찾아보거나 물어봐 주세요', 'There is nothing to save. Look something up or ask me something first'), 400);
  const f = await dnew(String(q || '').trim().slice(0, 60) || L(`저장 ${stamp()}`, `Saved ${stamp()}`), [said, src].filter(Boolean).join('\n\n'));
  return { text: L(`드라이브 '로봇' 폴더에 "${f.name}" 문서로 저장했어요.`, `Saved as the document "${f.name}" in the 'Robot' folder in Drive.`), emo: 'happy', act: null };
}
// ---- 메일 보내기·답장: 받는 사람을 메일함에서 찾고 글을 써서 미리 보여 준 뒤, 사람이 [보내기](또는 "응, 보내")라고 해야 보낸다
const drafts = new Map(); // id -> {to, name, subject, body, threadId, mid, at}
const draftLast = () => { const d = [...drafts.values()].at(-1); return d && Date.now() - d.at < 6e5 ? d : null; };
async function who(name) { // 이름 -> 주소: 그 사람과 주고받은 메일의 From/To 에서
  const m0 = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(name); if (m0) return { addr: m0[0], name: '' };
  const me = (glink?.email || '').toLowerCase(), l = await g(`gmail/v1/users/me/messages?maxResults=8&q=${encodeURIComponent(`from:(${name}) OR to:(${name})`)}`);
  for (const x of l.messages || []) {
    const m = await g(`gmail/v1/users/me/messages/${x.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc`);
    for (const h of ['from', 'to', 'cc']) for (const p of hdr(m, h).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) {
      const a = (/<([^>]+)>/.exec(p)?.[1] || /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(p)?.[0] || '').trim(), n = p.replace(/<[^>]*>/, '').replace(/"/g, '').trim();
      if (a && a.toLowerCase() !== me && (n.includes(name) || a.toLowerCase().includes(name.toLowerCase()))) return { addr: a, name: n !== a ? n : '' };
    }
  }
  return null;
}
async function mailPrep(q, isReply, messages) { // q: "받는 사람|요지" · 답장이면 "단서|요지"
  const [k, ...rest] = String(q || '').split('|'), gist = rest.join('|').trim() || String(messages?.findLast?.(m => m?.role === 'user')?.content || '').slice(0, 300), key = k.trim().replace(/님$/, '');
  let to, orig = null;
  if (isReply) {
    const find = async s => (await g(`gmail/v1/users/me/messages?maxResults=1&q=${encodeURIComponent(s)}`)).messages?.[0]?.id;
    const id = (key && (await find(`in:inbox ${key}`))) || await find('in:inbox'); if (!id) throw gerr(L('답장할 메일을 못 찾았어요', 'I could not find a mail to reply to'), 404);
    const m = await g(`gmail/v1/users/me/messages/${id}?format=full`), from = hdr(m, 'from') || hdr(m, 'reply-to'), rt = hdr(m, 'reply-to'); // 받는 사람 = 보낸 사람(From). Reply-To 는 보낸 쪽이 마음대로 정하는 주소라(스팸·피싱이 답장을 엉뚱한 곳으로 보냄) 안 따른다
    orig = { rt, from, subject: hdr(m, 'subject'), mid: hdr(m, 'message-id'), threadId: m.threadId, text: (mailText(m.payload) || m.snippet || '').slice(0, 1500) };
    to = { addr: (/<([^>]+)>/.exec(from)?.[1] || from).trim(), name: from.replace(/<[^>]*>/, '').replace(/"/g, '').trim() };
    orig.rtDiff = !!rt && (/<([^>]+)>/.exec(rt)?.[1] || rt).trim().toLowerCase() !== to.addr.toLowerCase();
  } else if (!key || !(to = await who(key))) return { text: L(`${key ? key + '님 ' : ''}메일 주소를 메일함에서 못 찾았어요. 주소를 말해 주세요.`, `I could not find ${key ? key + "'s " : 'the '}email address in your mailbox. Please tell me the address.`), emo: 'curious', act: null };
  const user = setupJ().name || '';
  const r = await run(MODEL, { messages: [{ role: 'system', content: L('너는 사용자 대신 메일을 쓰는 비서야. 요지를 살려 자연스럽고 정중한 한국어로 짧게 써. 지어낸 사실(날짜·금액·약속)을 더하지 마.', 'You are an assistant who writes mail on behalf of the user. Keep the gist and write it short, in natural, polite English. Do not add made-up facts (dates, amounts, promises).') },
    { role: 'user', content: L(`${orig ? `원래 메일 — 보낸 사람: ${orig.from}, 제목: ${orig.subject}\n본문:\n${orig.text}\n\n이 메일에 답장을 써.` : `받는 사람: ${to.name || to.addr}`}\n보내는 사람(사용자): ${user || '(이름 모름)'}\n하고 싶은 말: ${gist}\n\n이 꼴로만:\n제목: …\n본문:\n…(끝인사와 보내는 사람 이름까지)`, `${orig ? `Original mail — From: ${orig.from}, Subject: ${orig.subject}\nBody:\n${orig.text}\n\nWrite a reply to this mail.` : `Recipient: ${to.name || to.addr}`}\nSender (the user): ${user || '(name unknown)'}\nWhat they want to say: ${gist}\n\nOnly in this form:\nSubject: …\nBody:\n…(with a closing and the sender's name)`) }],
    max_tokens: 700, temperature: 0.4, chat_template_kwargs: { enable_thinking: false } });
  const out = String(r?.response ?? r?.choices?.[0]?.message?.content ?? '');
  const subject = orig ? (/^re:/i.test(orig.subject) ? orig.subject : 'Re: ' + orig.subject) : (/(?:제목|Subject)\s*:\s*(.+)/i.exec(out)?.[1] || L('안녕하세요', 'Hello')).trim().slice(0, 120), body = (/(?:본문|Body)\s*:\s*\n?([\s\S]+)/i.exec(out)?.[1] || out).trim().slice(0, 4000);
  if (!body) throw new Error(L('메일을 못 썼어요', 'I could not write the mail'));
  const id = crypto.randomBytes(6).toString('hex'); drafts.set(id, { to: to.addr, name: to.name, subject, body, threadId: orig?.threadId, mid: orig?.mid, at: Date.now() });
  for (const [k2, v] of drafts) if (Date.now() - v.at > 6e5) drafts.delete(k2);
  return { text: L(`${to.name || to.addr}님께 "${subject}" 메일을 써 뒀어요.${orig?.rtDiff ? ' 그 메일에 다른 회신 주소가 적혀 있었지만 보낸 사람 주소로 썼어요.' : ''} 화면에서 보고 보낼까요?`, `I wrote a mail "${subject}" to ${to.name || to.addr}.${orig?.rtDiff ? ' That mail listed a different reply address, but I used the sender address.' : ''} Want to look at it on screen and send it?`), emo: 'curious', act: null, acts: [{ type: 'mailok', arg: id }], draft: { id, to: to.addr, name: to.name, subject, body } };
}
async function mailSend(id) {
  const d = drafts.get(id); if (!d) throw gerr(L('보낼 메일이 없어요(10분이 지났어요). 다시 말해 주세요', 'There is no mail to send (10 minutes have passed). Please tell me again'), 404);
  if (gtok?.scope && !/gmail\.send|mail\.google\.com/.test(gtok.scope)) throw gerr(L('메일을 보내려면 설정에서 구글을 끊고 다시 연결해 주세요(보내기 권한이 새로 필요해요)', 'To send mail, disconnect Google in Settings and connect it again (a new send permission is needed)'), 403);
  const b64 = x => Buffer.from(x).toString('base64');
  const raw = [`To: ${d.to}`, `Subject: =?UTF-8?B?${b64(d.subject)}?=`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64',
    ...(d.mid ? [`In-Reply-To: ${d.mid}`, `References: ${d.mid}`] : []), '', b64(d.body).replace(/.{76}/g, '$&\r\n')].join('\r\n');
  await g('gmail/v1/users/me/messages/send', { method: 'POST', body: JSON.stringify({ raw: Buffer.from(raw).toString('base64url'), ...(d.threadId ? { threadId: d.threadId } : {}) }) });
  drafts.delete(id); logAdd('assistant', L(`(${d.to} 에게 "${d.subject}" 메일을 보냄)`, `(Sent a mail "${d.subject}" to ${d.to})`));
  return { text: L(`${d.name || d.to}님께 메일을 보냈어요.`, `I sent the mail to ${d.name || d.to}.`), emo: 'happy', act: null, acts: [{ type: 'mailsent', arg: id }] };
}

export { draftLast, mailSend, drafts, MAILQ, hdr, mailText, dnew, savePhotos, readMail, readDoc, memo, save, mailPrep };
