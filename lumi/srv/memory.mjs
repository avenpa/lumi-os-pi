import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { MODEL } from '../ai.mjs';
import { DATA, fcached, jarr, inval, lang, L, jsonl, BOTN, rpt, more, put } from './core.mjs';
import { run } from './gateway.mjs';
import { ai, ctx } from './chat.mjs';

// ---- 기억: 사용자 이야기(memory.json, 설정에서 보고 지움)와 대화 기록(chat.jsonl). 기기 안에만 두고 공장 초기화 때 같이 지운다
const MEMF = () => path.join(DATA, 'memory.json'), LOGF = () => path.join(DATA, 'chat.jsonl');
const memList = () => fcached(MEMF(), jarr);
const memSave = l => put(MEMF(), JSON.stringify(l.slice(-300))); // 계정 쪽이 칸마다 줄 수를 맞춘다: 여기서 잘라 내면 장기 기억이 빠진다
// 기억은 계정(ai.avenpa.com 의 Lumi)과 같은 세 칸 목록: k 가 s 단기 · m 중기 · l(또는 없음) 장기. 프롬프트엔 장기 전부·단기·최근 중기를 60줄까지
const memText = () => { const l = memList(), long = l.filter(m => !m.k || m.k === 'l').slice(-60), short = l.filter(m => m.k === 's'), mid = l.filter(m => m.k === 'm').slice(-Math.max(0, 60 - long.length - short.length));
  return [...long, ...mid, ...short].map(m => '- ' + m.t).join('\n'); };
const memKey = (t, lg = lang()) => lg === 'en' ? enWords(t).join(' ') : t.replace(/[\s.]|(?:이|가|은|는)?\s*(?:있음|없음|임|함)$/g, ''); // 영어: 소문자·구두점·관사·be/have 동사·복수 s 를 걷은 낱말들 ("Hates cucumbers." = "hates cucumber")
const EN_SKIP = new Set(['a', 'an', 'the', 'is', 'are', 'was', 'were', 'has', 'have', 'had', 'user', 'users', 'to', 'of', 'that', 'this', 'very', 'really']), enStem = w => w.length > 4 && w.endsWith('ies') ? w.slice(0, -3) + 'y' : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;
const enWords = t => String(t).toLowerCase().replace(/[^a-z0-9'\s]/g, ' ').replace(/'s\b/g, '').split(/\s+/).filter(w => w && !EN_SKIP.has(w)).map(enStem);
function memAdd(t) { t = String(t).replace(/\s+/g, ' ').trim().slice(0, 120); const l = memList(); if (t.length >= 2 && !l.some(m => memKey(m.t) === memKey(t))) memSave([...l, { id: crypto.randomUUID().slice(0, 8), t, at: Date.now() }]); }
// 낱말(조사가 붙어도 맞게 3글자 넘으면 끝 글자를 뗀다): "오이를 싫어함" ~ "오이" · "싫어해"
const words = (q, lg = lang()) => lg === 'en' ? [...new Set(enWords(q).filter(w => w.length >= 3 && !EN_QSTOP.has(w)))] : [...new Set(String(q).split(/[\s,.?!~"'·]+/).filter(w => w.length >= 2 && !/^(?:얘기|이야기|기억|그거|이거|내가|나는|제가|전에|지난번|뭐라고|했지|했었지)$/.test(w)).map(w => w.length > 2 ? w.slice(0, -1) : w))];
const EN_QSTOP = new Set(['you', 'your', 'what', 'did', 'say', 'said', 'tell', 'told', 'about', 'before', 'last', 'time', 'remember', 'forget', 'remind', 'please', 'can', 'could', 'would', 'earlier', 'ago', 'ever', 'talk', 'talked', 'conversation', 'once', 'when', 'how', 'was', 'that', 'thing', 'with', 'for', 'and', 'not', 'any', 'now']);
function memForget(q) { const w = words(q), l = memList(), k = l.filter(m => !w.length || !w.every(x => (lang() === 'en' ? m.t.toLowerCase() : m.t).includes(x))); if (k.length < l.length && l.length - k.length <= 5) memSave(k); } // 단서 낱말이 다 들어 있는 기억만, 다섯 줄 넘게 걸리면 너무 넓어서 안 지운다
// 사용자 기분·몸 상태(<feel>): 며칠만 두고 안부를 묻는 데 쓴다 · 함께한 날(처음 말한 날부터)
const FEELF = () => path.join(DATA, 'feel.json'), BONDF = () => path.join(DATA, 'bond.json'), kday = at => new Date(at).toLocaleDateString('sv', { timeZone: 'Asia/Seoul' });
const feels = () => fcached(FEELF(), jarr);
function feelAdd(t) { t = String(t).replace(/\s+/g, ' ').trim().slice(0, 60); if (t.length < 2) return; put(FEELF(), JSON.stringify([...feels(), { at: Date.now(), t }].slice(-10))); }
const feelText = () => feels().filter(f => Date.now() - f.at < 3 * 864e5).slice(-3).map(f => `${new Date(f.at).toLocaleString(L('ko-KR', 'en-US'), { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric' })} ${f.t}`).join(' · ');
function bond() {
  let since; try { since = JSON.parse(fs.readFileSync(BONDF(), 'utf8')).since; } catch {}
  const l = logAll(); if (!since) { if (!l.length) return ''; since = l[0].at; put(BONDF(), JSON.stringify({ since })); }
  const days = Math.round((Date.parse(kday(Date.now())) - Date.parse(kday(since))) / 864e5) + 1, today = l.filter(m => m.role === 'user' && !m.nudge && kday(m.at) === kday(Date.now())).length;
  return L(`함께한 지 ${days}일째 · 오늘 사용자가 말 건 횟수 ${today}번`, `Day ${days} together · times the user talked to you today: ${today}`);
}
const logAll = () => fcached(LOGF(), jsonl);
function logAdd(role, content, nudge) {
  content = String(content || '').trim().slice(0, 600); if (!content) return;
  fs.mkdirSync(DATA, { recursive: true }); fs.appendFileSync(LOGF(), JSON.stringify({ at: Date.now(), role, content, ...(nudge ? { nudge: 1 } : {}) }) + '\n'); inval(LOGF());
  if (fs.statSync(LOGF()).size > 5e5) put(LOGF(), logAll().slice(-1500).map(m => JSON.stringify(m) + '\n').join('')); // 약 3천 줄이 넘으면 반으로
}
const hist = n => logAll().filter(m => Date.now() - m.at < 864e5).slice(-n).map(m => ({ role: m.role, content: m.content })); // 화면이 다시 켜지면 하루 안의 대화를 이어 간다
// 대화에서 오래 기억할 것을 고른다: "+ 새 사실" · "- 번호"(틀리거나 바뀐 기억). 11-21부터 밤에 한 번(think.mjs dayEnd, 계정의 밤 정리가 안 돌았을 때만), 지난번 뒤의 대화를
// 빠른 모델(Gemma)로: 전엔 사용자 말 6번마다 gpt-oss(한 번에 72뉴런)였다. 그사이 바로 기억할 것은 대화 중 <remember> 가 한다
const LEARN = `너는 대화에서 사용자 자신에 대해 몇 주 넘게 안 바뀔 사실만 고르는 도구야: 이름·가족·친구·반려동물(이름)·좋아하는 것·싫어하는 것·알레르기·생일·기념일·직업·학교·사는 동네·목표·습관.
빼: 부탁·질문·궁금해한 것("~를 알고 싶어함" "~를 요청함" "~를 듣고 싶어함" 같은 것), 할 일·일정·알람·타이머·메모(앱에 따로 있음), 그날 날씨·기분, 로봇이 한 말, 검색 결과, 기존 기억과 같은 뜻.
대부분의 대화엔 고를 게 없어. 한 줄에 하나씩만 출력해: "+ 새 사실"(짧게 "~함·~임" 체, 예: "+ 이름은 지수임", "+ 동생 이름은 민호임", "+ 오이를 싫어함") 또는 "- 번호"(대화를 보니 틀렸거나 바뀐 기존 기억). 고를 게 없으면 "없음".`;
const LEARN_EN = `You are a tool that picks from a conversation only facts about the user that will not change for several weeks: name, family, friends, pets (names), likes, dislikes, allergies, birthday, anniversaries, job, school, neighborhood, goals, habits.
Leave out: requests, questions, things they were curious about (things like "wants to know ~", "asked for ~", "wants to hear ~"), to-dos, events, alarms, timers, memos (the apps have them separately), that day's weather or mood, what the robot said, search results, and anything with the same meaning as an existing memory.
Most conversations have nothing to pick. Output one per line: "+ new fact" (short, third person, e.g. "+ Name is Jisoo", "+ Younger brother is named Minho", "+ Dislikes cucumbers") or "- number" (an existing memory that the conversation shows is wrong or changed). If there is nothing, output "none".`;
const LEARNF = () => path.join(DATA, 'learn.json');
async function learn() {
  let since = 0; try { since = +JSON.parse(fs.readFileSync(LEARNF(), 'utf8')).at || 0; } catch {}
  const now = Date.now(), en = lang() === 'en', l = memList(), talk = logAll().filter(m => m.at > since && (m.role === 'user' || m.role === 'assistant')).slice(-60).map(m => `${m.role === 'user' ? L('사용자', 'User') : BOTN()}: ${String(m.content).slice(0, 300)}`).join('\n').slice(-9000);
  if (!talk) return;
  const r = await run(MODEL, { messages: [{ role: 'system', content: en ? LEARN_EN : LEARN }, { role: 'user', content: en ? `Existing memories:\n${l.map((m, i) => `${i + 1}. ${m.t}`).join('\n') || '(none)'}\n\nRecent conversation:\n${talk}` : `기존 기억:\n${l.map((m, i) => `${i + 1}. ${m.t}`).join('\n') || '(없음)'}\n\n최근 대화:\n${talk}` }], max_tokens: 600, temperature: 0.2, chat_template_kwargs: { enable_thinking: false } }, { ms: 6e4 });
  put(LEARNF(), JSON.stringify({ at: now }));
  const out = String(r?.choices?.[0]?.message?.content ?? r?.response ?? ''), del = new Set();
  for (const x of out.split('\n')) { // 모델이 자주 넣는 부탁·앱 일(할 일·일정·알람)은 버린다
    const m = /^\s*([+-])\s*(.+)/.exec(x); if (!m) continue; if (m[1] === '+') { if (!(en ? /to-?do|schedule|event|alarm|timer|memo|request|asked|wants? to (?:know|hear)|curious|added|search|checked|volume|brightness|weather place|bedtime|wake-?up time|name is/i : /할\s*일|일정|알람|타이머|메모|요청|부탁|싶어함|궁금|추가함|검색|확인함|소리|볼륨|음량|밝기|날씨\s*지역|잘\s*시간|일어나는\s*시간|이름은/).test(m[2])) memAdd(m[2]); } else if (l[parseInt(m[2]) - 1]) del.add(l[parseInt(m[2]) - 1].id); }
  if (del.size) memSave(memList().filter(m => !del.has(m.id)));
}
// "전에 내가 뭐라고 했지?": 옛 대화에서 낱말이 많이 맞는 말 + 그다음 말을 찾아 답한다(지금 대화 끝 4줄은 빼고)
async function recall(q, messages, ui) {
  const w = words(q), l = logAll().slice(0, -4), day = at => new Date(at).toLocaleString(L('ko-KR', 'en-US'), { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const hit = l.map((m, i) => [w.filter(x => (lang() === 'en' ? m.content.toLowerCase() : m.content).includes(x)).length, i]).filter(x => x[0]).sort((a, b) => b[0] - a[0] || b[1] - a[1]).slice(0, 6);
  const txt = [...new Set(hit.flatMap(([, i]) => [i, i + 1]))].filter(i => l[i]).sort((a, b) => a - b).map(i => `${day(l[i].at)} ${l[i].role === 'user' ? L('사용자', 'User') : BOTN()}: ${l[i].content}`).join('\n').slice(0, 3000);
  return ai(rpt(messages, [`${q} 얘기 찾아 줘`, '찾아볼게요.', '옛 대화(<참고> 안)로 내 말에 답해 줘. 언제 한 얘기인지도. 못 찾았으면 못 찾았다고.'], [`Find what we said about ${q}`, 'Let me look that up.', 'Answer my message using the old conversation (inside <context>), including when it was said. If you could not find it, say so.']), `${ctx(ui, false)}\n\n${L(`옛 대화에서 "${q}" 찾은 것:\n${txt || '(못 찾음)'}`, `Found in old conversations for "${q}":\n${txt || '(not found)'}`)}\n${more()}`);
}

export { bond, feelText, memForget, memAdd, feelAdd, memText, logAll, MEMF, memList, LOGF, FEELF, memSave, hist, logAdd, learn, recall };
