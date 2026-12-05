import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DATA, fcached, put, jarr, setupJ, lang } from './core.mjs';
import * as P from './persona.mjs';
import { glink } from './google.mjs';
import { logAll } from './memory.mjs';

// ---- 이 사용자만의 루미(성격·말투·기분·함께한 날): 웹 Lumi(ai.avenpa.com)와 같은 규칙(srv/persona.mjs). AI 를 따로 부르지 않는다.
// 상태 data/_persona.json = { by: 'robot'|'web', at, uid, p }(먼저 말 걸 때를 볼 시각은 이 기기만의 data/look.json). 계정과 _persona 로 맞춘다(srv/sync.mjs: 나중에 바뀐 쪽이 이긴다).
// 웹이 쓴 것엔 계정 id(uid)가 있어 기질이 웹과 같다. 웹을 안 쓴 계정은 이메일로 만든 id(웹이 쓰기 시작하면 그 id 로 바뀐다).
// 캐시: 시스템 글엔 밤에만 바뀌는 칸(blockOf)만, 말마다 바뀌는 기분·안부는 <참고>(feelOf)에.
const PF = () => path.join(DATA, '_persona.json'), LOOKF = () => path.join(DATA, 'look.json'), H = 3600e3;
const st = () => fcached(PF(), t => { try { const o = JSON.parse(t || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } });
const uidOf = o => o.uid || (glink?.email ? 'e:' + crypto.createHash('sha256').update(String(glink.email).trim().toLowerCase()).digest('hex').slice(0, 16) : 'h:' + os.hostname());
function save(p, more = {}) { const o = st(); put(PF(), JSON.stringify({ ...o, ...more, by: 'robot', at: Date.now(), uid: uidOf(o), p })); }
// 같이 쓰는 설정(setup: 계정과 맞춘다): 부를 이름·반말·먼저 말 걸기·잘 시간·일어날 시간. over: 이번 말에서 바뀐 것(반말해 -> 이 답부터)
const meOf = (over = {}) => { const s = setupJ(); return { ...(s.name && { name: String(s.name) }), speech: s.speech === 'casual' ? 'casual' : 'polite', talk: s.talk || 'need', sleep: s.sleep || '', wake: s.wake || '', ...(s.heart != null && { heart: String(s.heart) }), lang: lang(), ...over }; };
const userMsgs = () => logAll().filter(m => m.role === 'user' && !m.nudge);
const since = () => { const l = userMsgs(); return l.length ? { first: l[0].at, days: new Set(l.map(m => P.dayOf(m.at))).size, n: l.length } : null; }; // 기억하기 전부터 말해 온 계정: 처음 말한 날·날 수·말 수
const bots = () => logAll().filter(m => m.role === 'assistant').slice(-6).map(m => String(m.content || ''));

// 사용자 말 하나(규칙만): 말투 요청·쓰는 버릇·기분·함께한 날. tid: 이 말의 이름(답의 숨은 <feel> 이 같은 말에 붙는다). speech: "반말해"·"존댓말 해" 로 바꿀 말투('' 면 그대로)
function heartIn(said, lastBot = '') {
  const o = st(), now = Date.now(), me = meOf(), tid = 'r' + now.toString(36);
  if (!String(said || '').trim()) return { tid, speech: '' };
  const r = P.observe(o.p || null, String(said).slice(0, 600), now, { uid: uidOf(o), me, tid, lastBot: String(lastBot || '').slice(0, 600), first: o.p?.first ? null : since() });
  if (!r.same) save(r.p);
  return { tid, speech: r.speech && r.speech !== me.speech ? r.speech : '' };
}
const heartSys = (over) => { const o = st(); return P.blockOf(o.p, uidOf(o), meOf(over)); }; // 시스템 글 칸(하루 내내 같다)
function heartCtx(said, tid, over) { // <참고> 에 붙일 지금의 둘: 기분·안부·기념일·말투 메모, 지난 답들이 이미 한 말(같은 위로·같은 첫마디를 피하게)
  const o = st(), me = meOf(over);
  return (P.feelOf(o.p, Date.now(), { uid: uidOf(o), me, tid, said: String(said || '') }) + (P.voice.on ? P.echoOf(bots(), me) : '')).trim();
}
function heartOut(felt, said, tid, over) { // 답 앞의 숨은 줄 <feel>낱말 세기: 까닭</feel> = 그 말에 대한 루미의 지금 기분(얼굴에도)
  const o = st(); if (!felt || !o.p) return;
  const np = P.afterReply(o.p, uidOf(o), felt, Date.now(), { me: meOf(over), tid, said: String(said || '') });
  if (np && np !== o.p) save(np);
}
// 답 고르기: 지난 답에서 한 문장을 또 하거나, 자라·쉬라는 말을 되풀이하거나, 묻는 말에 "그쪽은" 이면 그 문장을 뺀다(다 빼지는 않는다)
function heartTidy(text, said) {
  let t = P.noYou(String(text || '')); const before = bots();
  for (const x of [...P.repeatsOf(t, before.slice(-3)), ...P.nagsOf(t, before, String(said || ''))]) { const i = t.lastIndexOf(x); if (i >= 0) t = (t.slice(0, i) + t.slice(i + x.length)).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/ {2,}/g, ' ').trim(); }
  return t || String(text || '');
}
const heartFace = () => { const o = st(); return P.faceOf(o.p, Date.now(), meOf()) || ''; }; // 말 사이 얼굴(기분·밤엔 졸림·이틀 조용하면 시무룩)
function heartWork(status, calls) { const o = st(); const np = P.workOf(o.p, uidOf(o), Date.now(), { big: true, calls, status }); if (np) save(np); } // 맡긴 일을 해냈으면 뿌듯, 못 끝냈으면 조금 미안

// 먼저 말 걸기(AI 없음, 웹과 같은 규칙): 09:30·13:00·19:30(일어난 시각 뒤) 즈음 화면이 깨어 있을 때. 밤에 정한 응원·힘든 날 다음 아침·기념일·며칠 조용함·일정 챙기기.
// 웹이 먼저 말했으면(계정 대화의 nudge, p.nudged) 또 하지 않는다. spent: 이번 달 한도를 다 씀(알림만)
function heartFirst(spent = false) {
  const o = st(), now = Date.now(), me = meOf(); if (!o.p) return null;
  const look = fcached(LOOKF(), t => { try { return +JSON.parse(t).at || 0; } catch { return 0; } }), next = () => put(LOOKF(), JSON.stringify({ at: P.nextLook(now, me) }));
  if (!look || now < look) { if (!look) next(); return null; }
  const l = logAll(), i = l.findLastIndex(m => m.role === 'user' && !m.nudge), last = i < 0 ? 0 : +l[i].at || 0, waiting = i < 0 ? 0 : l.slice(i + 1).filter(m => m.nudge).length;
  const apps = { event: fcached(path.join(DATA, 'cal.json'), jarr), todo: fcached(path.join(DATA, 'todo.json'), jarr) };
  const f = P.firstOf(o.p, uidOf(o), now, { me, last, waiting, apps, spent });
  next(); if (f) save(P.saidFirst(o.p, f, now));
  return f;
}
// 밤: 웹이 밤 정리를 했으면(30시간 안, 계정의 _persona 로 옴) 그것을 쓰고, 아니면 여기서 규칙만으로(낮에 들은 요청·조금씩 바뀐 말투·관심사·말버릇·사이).
// p.rfold = 여기서 한 때(웹이 한 건 folded 만 바뀐다). 돌려주는 값: 웹이 했나
const webNight = () => { const p = st().p, now = Date.now(); return !!p?.folded && p.folded !== p.rfold && now - p.folded < 30 * H; };
function heartNight() {
  const o = st(), now = Date.now(); if (!o.p || webNight() || (o.p.rfold && now - o.p.rfold < 20 * H)) return false;
  const said = userMsgs().filter(m => now - m.at < 36 * H).map(m => m.content).join('\n').slice(-6000);
  const f = P.fold(o.p, uidOf(o), now, '', said, false, meOf());
  save({ ...f.p, rfold: f.p.folded }); return true;
}
const heartMind = () => (st().p?.mind || []).slice(-2); // 밤(웹)에 남긴 속생각: 생각 일기에

export { heartIn, heartSys, heartCtx, heartOut, heartTidy, heartFace, heartWork, heartFirst, heartNight, webNight, heartMind, PF as PERSONAF };
