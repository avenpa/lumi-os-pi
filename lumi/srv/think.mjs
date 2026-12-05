import path from 'node:path';
import fs from 'node:fs';
import { chat } from '../ai.mjs';
import { DATA, fcached, jsonl, inval, L, read, RX, lang, setupJ, put } from './core.mjs';
import { recent as recentText, ctx, outside } from './chat.mjs';
import { glink, g } from './google.mjs';
import { MAILQ, hdr, mailText } from './gapps.mjs';
import { logAll, hist, memText, memAdd, logAdd, learn } from './memory.mjs';
import { run } from './gateway.mjs';
import { heartFirst, heartFace, heartNight, webNight, heartMind, heartSys } from './heart.mjs';
import { aiUsage } from './gateway.mjs';

// ---- 혼자 생각하기: 화면이 깨어 있는 동안 10분마다(메일이 오거나 대화가 끝나면 바로) 부른다. 11-21부터 AI 는 새 메일·내일 준비 때만(한 단계).
// 그 밖(10분마다·대화가 끝남)은 AI 없이 웹 Lumi 와 같은 규칙으로 먼저 말 걸기(heart.mjs heartFirst): 예전엔 대화가 끝날 때마다 1~3번 불러 한도를 썼다.
// AI 로 생각할 땐 상태·기억·앞 대화를 보고 할 말·할 일(묻지 않아도 되는 것만)을 화면에 돌려준다. 생각은 생각 일기(thoughts.jsonl)에
const THF = () => path.join(DATA, 'thoughts.jsonl');
const thoughts = () => fcached(THF(), jsonl);
function thoughtAdd(o) { fs.mkdirSync(DATA, { recursive: true }); fs.appendFileSync(THF(), JSON.stringify({ at: Date.now(), ...o }) + '\n'); inval(THF()); if (fs.statSync(THF()).size > 2e5) { put(THF(), thoughts().slice(-300).map(x => JSON.stringify(x) + '\n').join('')); } }
const THINK = `(지금은 사용자가 말을 건 게 아니라 네가 혼자 생각하는 시간이야. 위 상태·<기억>·앞 대화·시각을 보고 속으로 생각해.)
이 꼴로 써:
생각: 지금 떠오른 속마음 1~2문장(눈에 띄는 것, 사용자에게 뭐가 도움이 될지, 궁금한 것)
말: 사용자에게 지금 꼭 할 말 1문장(알림·안부·제안·질문). 할 말이 없으면 "없음" — 대부분은 없음
할 일이 있으면 태그를 붙여(묻지 않고 해도 되는 것만): 대화에서 나온 약속·살 것 <todo>+…</todo> · <memo>…</memo> · <event>날짜 시각 제목</event> · <timer>…</timer> · <open>판</open> · 사용자에 대해 새로 안 것 <remember>…</remember>
새 메일 내용에 날짜·시각이 있는 약속·모임은 <event>날짜 시각 제목</event>, 마감·해 달라는 일은 <todo>+…(마감 날짜)</todo> 로 넣어(광고·알림 메일은 빼고). 까닭이 "내일 준비"면 내일 일정·날씨를 보고 챙길 것(우산·준비물·이른 출발·마감)을 한 문장으로 말해(챙길 게 없으면 없음).
<참고>의 최근 사용자 기분이 안 좋았으면(피곤·아픔·속상) 몇 시간~하루 뒤 그 일로 따뜻하게 안부를 물어도 좋아(최근 생각에 이미 물었으면 또 묻지 마).
태그로 한 일은 바로 된 거야: 말할 땐 "적어 뒀어요"처럼 한 일로 말해(묻지 마). 상태에 이미 있는 건(날씨 등) 찾지 마. 지우기·끄기·보내기·음악 켜기는 하지 마. 최근 생각과 같은 걸 되풀이하지 마.`;
const THINK_EN = `(This is not the user talking to you; it is your own time to think alone. Look at the state above, <memory>, the earlier conversation and the time, and think to yourself.)
Write in this form:
Thought: the feeling that comes to mind now in 1-2 sentences (what stands out, what would help the user, what you are curious about)
Say: one sentence that you really must tell the user now (a notice, a check-in, a suggestion, a question). If there is nothing to say, "none" - most of the time it is none
If there is something to do, attach tags (only what is fine to do without asking): promises or things to buy from the conversation <todo>+…</todo> · <memo>…</memo> · <event>date time title</event> · <timer>…</timer> · <open>panel</open> · something new you learned about the user <remember>…</remember>
For a promise or meeting with a date and time in a new mail, put <event>date time title</event>; for a deadline or a requested task put <todo>+…(deadline date)</todo> (skip ads and notification mails). If the reason is "tomorrow prep", look at tomorrow's schedule and weather and say in one sentence what to take care of (umbrella, things to bring, leaving early, a deadline) (if nothing, none).
If the user's recent mood in <context> was bad (tired, in pain, upset), it is fine to ask warmly about it some hours to a day later (do not ask again if a recent thought already did).
What you do with tags is done right away: when you speak, say it as something done like "I noted it" (do not ask). Do not look up what is already in the state (weather, etc.). Do not delete, turn off, send or play music. Do not repeat what a recent thought already said.`;
const SELF = { open: a => a, todo: a => /^\+/.test(a) && a, memo: a => !a.includes('|') && a, event: a => !/^-/.test(a) && a, timer: a => !/^0\b/.test(a) && a }; // 혼자 해도 되는 일(넣기만)
let thinkAt = 0, thinking = false;
const TALK = { often: '\n(사용자는 네가 먼저 자주 말 걸어 주길 원해: 할 말이 마땅하면 안부·제안·재미있는 소식도 좋아)', rare: '\n(사용자는 먼저 말 거는 걸 거의 원하지 않아: 일정·메일·맡긴 일처럼 꼭 알릴 것만)' },
  TALK_EN = { often: '\n(The user wants you to talk first often: if you have something fitting to say, a check-in, a suggestion or fun news is fine)', rare: '\n(The user hardly ever wants you to talk first: only what you really must tell them, like events, mail or entrusted jobs)' };
async function freshMail() { // 혼자 생각하기용: 아직 안 본 새 메일(기본함, 하루 안) 내용 앞부분. 한 번 본 메일은 다시 안 넣는다(일정이 두 번 들어가지 않게)
  if (!glink) return { text: '', ids: [] }; const seen = mailSeen(), ids = [];
  const l = (await g(`gmail/v1/users/me/messages?maxResults=5&q=${encodeURIComponent(MAILQ + ' newer_than:1d')}`).catch(() => ({}))).messages || [], out = [];
  for (const x of l.filter(x => !seen.includes(x.id)).slice(0, 3)) { const m = await g(`gmail/v1/users/me/messages/${x.id}?format=full`).catch(() => null); if (!m) continue;
    out.push(L(`- 보낸 사람: ${hdr(m, 'from')} / 제목: ${hdr(m, 'subject')} / 받은 때: ${new Date(+m.internalDate).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}`, `- From: ${hdr(m, 'from')} / Subject: ${hdr(m, 'subject')} / Received: ${new Date(+m.internalDate).toLocaleString('en-US', { timeZone: 'Asia/Seoul' })}`) + `
  ${(mailText(m.payload) || m.snippet || '').replace(/\s+/g, ' ').slice(0, 600)}`); ids.push(x.id); }
  return { text: out.join('\n'), ids }; // 본 것으로 적는 건 생각이 성공한 뒤(markMailSeen): AI 가 실패했는데 먼저 적어 버리면 그 메일은 영영 다시 안 본다
}
const MAILSEEN = () => path.join(DATA, 'mailseen.json'), mailSeen = () => { try { return JSON.parse(read(MAILSEEN()) || '[]'); } catch { return []; } };
const markMailSeen = ids => { if (ids.length) put(MAILSEEN(), JSON.stringify([...mailSeen(), ...ids].slice(-200))); };
async function think(ui, still, why, talk) {
  if (why === 'night') return dayEnd();
  if (!RX().prep.test(String(why || ''))) return firstWords(); // 새 메일·내일 준비가 아니면 AI 없이
  if (thinking || Date.now() - thinkAt < (why ? 9e4 : 5.4e5)) return {}; thinking = true; thinkAt = Date.now(); // 정해진 때는 9분, 일이 생기면 1분 반 간격은 둔다
  try {
    const l = logAll(), u = l.findLastIndex(m => m.role === 'user'), near = Math.min(+still || 1e9, u < 0 ? 1e9 : (Date.now() - l[u].at) / 1000) < 3600;
    const recent = thoughts().slice(-4).map(t => `- ${new Date(t.at).toLocaleTimeString(L('ko-KR', 'en-US'), { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit' })} ${t.t}`).join('\n');
    const fm = RX().newMail.test(why || '') ? await freshMail().catch(() => ({ text: '', ids: [] })) : { text: '', ids: [] }, nm = fm.text;
    const en = lang() === 'en'; let ext = !!nm || !!recentText(), extra = `${ctx(ui)}${recent && L('\n\n최근 혼자 한 생각:\n', '\n\nRecent thoughts of your own:\n') + recent}${nm && L('\n\n새 메일 내용:\n', '\n\nContents of the new mail:\n') + outside(nm)}\n\n${en ? THINK_EN : THINK}${(en ? TALK_EN : TALK)[talk] || ''}${why ? L(`\n\n지금 생각하게 된 까닭(이것부터 생각해): ${String(why).slice(0, 200)}`, `\n\nWhy you are thinking now (think about this first): ${String(why).slice(0, 200)}`) : ''}`, r, said = '', th = [], did = [], acts = [];
    { // 한 번만: 메일에서 일정·할 일 넣기, 내일 챙길 것 한 문장(11-21부터 찾아보기·기기 점검으로 다시 생각하지 않는다: 한도)
      r = await chat(run, [...hist(10), { role: 'user', content: L('(혼자 생각할 시간)', '(time to think alone)') }], extra, { persona: heartSys(), speech: setupJ().speech, mem: memText(), bot: setupJ().bot, lang: lang() }); // 시스템 글은 대화와 같게(성격 칸까지: 캐시)
      markMailSeen(fm.ids); // AI 가 답한 뒤에야 "본 메일"로 적는다(실패하면 다음에 다시 본다)
      const t = /(?:생각|\bThought)\s*:\s*([^\n]+?)(?=\s*(?:말|\bSay)\s*:|$)/m.exec(r.text)?.[1]?.trim(), m = /(?:말|\bSay)\s*:\s*([^\n]+)/.exec(r.text)?.[1]?.trim(); // 영어 답은 Thought: / Say: (한국어 표시도 받는다)
      if (t) th.push(t); said = m && !/^(?:없음|none\b)/i.test(m) ? m.replace(/^["']|["']$/g, '') : '';
      for (const a of r.acts) if (a.type === 'remember') { if (!ext) { memAdd(a.arg); did.push(L('기억: ', 'Remembered: ') + a.arg); } } /* 밖에서 온 글(메일·웹)이 프롬프트에 있으면 "기억해" 나 타이머를 심을 수 있어 받지 않는다 */ else if (ext && a.type === 'timer') continue; else if (SELF[a.type]?.(a.arg) && !acts.some(x => x.type === a.type && x.arg === a.arg)) acts.push(a.type === 'memo' ? { type: 'note', arg: a.arg } : a);
    }
    for (const a of acts) did.push(`${L({ open: '판 열기', todo: '할 일', note: '메모', event: '일정', timer: '타이머' }, { open: 'Opened panel', todo: 'To-do', note: 'Memo', event: 'Event', timer: 'Timer' })[a.type]}: ${a.arg}`);
    // 말은 사람이 근처에 있고, 10분 넘게 조용하고, 대답 없이 두 번 말하지 않았을 때만(할 일을 해 놨으면 알려 주는 건 조용함만 안 따짐)
    const unanswered = l.slice(u + 1).filter(m => m.nudge).length, quietMs = Date.now() - (l.at(-1)?.at || 0), must = acts.length || RX().prep.test(why || ''); // 먼저 말 걸기: 설정(talk) 대로
    if (said && !(talk === 'rare' ? must && unanswered < 2 : talk === 'often' ? (near || must) && unanswered < 3 && (must || quietMs > 3e5) : (near || must) && unanswered < 2 && (must || quietMs > 6e5))) said = '';
    if (th.length || did.length) thoughtAdd({ t: th.join(' → ') || L('(생각 없음)', '(no thought)'), ...(did.length ? { did } : {}), ...(said ? { said } : {}), ...(why ? { why: String(why).slice(0, 100) } : {}) });
    if (said) logAdd('assistant', said, true);
    return { ...(said ? { text: said, emo: r.emo } : {}), acts, mood: heartFace() };
  } finally { thinking = false; }
}
// 먼저 말 걸기(AI 없음): 볼 때(09:30·13:00·19:30)가 지났고 할 말이 있으면. 말 사이 얼굴(mood)은 늘 돌려준다
const FIRST_EMO = { own: 'happy', care: 'smile', down: 'worried', good: 'happy', mark: 'excited', miss: 'smile', thread: 'curious' };
async function firstWords() {
  if (thinking) return { mood: heartFace() }; thinking = true;
  try {
    const spent = await aiUsage().then(u => u.limit > 0 && u.used >= u.limit, () => false); // 이번 달 한도를 다 썼으면 알림만(대답을 바라는 말은 안 한다)
    const f = heartFirst(spent); if (!f?.text) return { mood: heartFace() };
    thoughtAdd({ t: L('먼저 말 걸기', 'Spoke first'), said: f.text, why: f.k }); logAdd('assistant', f.text, true);
    return { text: f.text, emo: FIRST_EMO[f.k] || 'smile', mood: heartFace() };
  } finally { thinking = false; }
}
// 잘 시간(화면) 또는 새벽 3~6시(startNight): 하루 한 번. 11-21: 계정(웹)의 밤 정리가 돌았으면(웹이 이 기기 대화까지 읽는다) 기억 고르기는 건너뛰고, 성격은 규칙만으로(heart.mjs heartNight). 일기는 AI 대신 밤의 속생각(웹)으로
let nightAt = 0;
async function dayEnd() {
  if (Date.now() - nightAt < 20 * 36e5) return {}; nightAt = Date.now();
  const today = logAll().filter(m => Date.now() - m.at < 864e5 && m.role === 'user' && !m.nudge);
  if (today.length && !webNight()) await learn().catch(() => {});
  heartNight();
  const seen = new Set(thoughts().slice(-20).map(t => t.t));
  for (const x of heartMind()) { const t = L('밤에 든 생각: ', 'A thought from the night: ') + x.t; if (!seen.has(t)) thoughtAdd({ t, why: L('잘 시간', 'bedtime') }); }
  return {};
}
function startNight() { const tick = () => { const h = +new Date(Date.now() + 9 * 36e5).toISOString().slice(11, 13); if (h >= 3 && h < 6) dayEnd().catch(e => console.error('밤 정리', e.message)); }; setInterval(tick, 30 * 6e4).unref(); } // 화면이 잘 시간을 못 알려도(잘 시간 안 정함·화면 꺼짐) 새벽 3~6시에 한 번

export { THF, think, thoughts, startNight };
