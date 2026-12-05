import path from 'node:path';
import { DATA, read, put, jarr, setupJ, lang } from './core.mjs';
import { ringWords, quickAnswer, quickWords } from './ringtalk.mjs';

// ---- 알람·약·타이머가 울릴 때(화면 lumi-face 의 ring): 하는 말은 기기 Lumi(ESP32)와 같은 규칙(srv/ringtalk.mjs = 웹 worker/ringtalk.js 사본).
// 존댓말/반말대로, 약은 "드시면 ‘먹었어’라고 말해 주세요", 아침 알람은 "좋은 아침이에요"
// 울린 뒤 짧은 대답("먹었어"·"10분만"·"알았어")은 AI 없이 여기서: 먹었어 = 약 기록(웹 "먹었어요"와 같은 꼴), 10분만 = 화면이 진짜 타이머를 다시 건다.
// 대답한 것은 계정에 알린다(rang.json -> 다음 맞추기, srv/sync.mjs): 폰의 같은 알림이 닫히고 ai.avenpa.com 대화에 한 줄이 남는다
const RANGF = () => path.join(DATA, 'rang.json'), MEDF = () => path.join(DATA, 'meds.json');
const kday = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜(웹 약 기록과 같은 날짜)
const meNow = () => { const s = setupJ(); return { speech: s.speech === 'casual' ? 'casual' : 'polite', lang: lang(), sleep: s.sleep || '', wake: s.wake || '', ...(s.name && { name: String(s.name) }) }; };
const KINDS = new Set(['med', 'alarm', 'timer', 'event']);
function ringOf(r) { // 화면이 보낸 울림: { key, kind, msg, t, at, again }
  if (!r || typeof r !== 'object' || !KINDS.has(r.kind)) return null;
  return { key: String(r.key || '').slice(0, 120), kind: r.kind, msg: String(r.msg || '').slice(0, 80), ...(/^\d\d:\d\d$/.test(r.t || '') && { t: r.t }), ...(Number.isFinite(+r.at) && +r.at > 0 && { at: +r.at }), ...(r.again && { again: String(r.again).slice(0, 10) }) };
}
/** 울릴 때 할 말: { say, mood, short, status } (화면은 say·mood 만 쓴다: 로봇 판은 제 모양이 있다) */
export function ringSay(b) {
  const r = ringOf(b?.ring); if (!r) return { say: '' };
  if (!r.at) r.at = Date.now();
  return ringWords(r, meNow());
}
/** 울린 뒤 들은 말(heard) 또는 판의 단추(act: took | snooze, min): 짧은 대답이면 { act, min, say, mood, short }, 아니면 { pass: true }(AI 에게) */
export function ringAnswer(b, after = () => {}) {
  const r = ringOf(b?.ring); if (!r) return { pass: true };
  const q = ['took', 'snooze', 'ack'].includes(b.act) ? { act: b.act, ...(b.act === 'snooze' && { min: Math.max(1, Math.min(60, Math.round(+b.min) || (r.kind === 'med' ? 10 : 5))) }) } : quickAnswer(b?.heard, r);
  if (!q || (q.act === 'took' && r.kind !== 'med')) return { pass: true };
  const me = meNow(), w = quickWords(q, r, me);
  if (q.act === 'took' && r.t) after(() => medTook(r)); // 맞추기로 계정의 약 기록을 먼저 받은 뒤 적는다(폰에서 방금 적은 다른 약을 덮지 않게)
  const l = jarr(read(RANGF())).filter(x => x?.at > Date.now() - 864e5);
  put(RANGF(), JSON.stringify([...l, { act: q.act, ...(q.min && { min: q.min }), ring: r, name: String(setupJ().bot || '').slice(0, 30), at: Date.now() }].slice(-20)));
  return { act: q.act, ...(q.min && { min: q.min }), say: w.say, mood: w.mood, short: w.short };
}
export function medTook(r, now = Date.now()) { // 웹 "먹었어요"·기기 Lumi 와 같은 기록 { d, t, msg, ok, at }: 같은 날 같은 약은 한 번, 60일 치만
  const today = kday(now), old = kday(now - 60 * 864e5), l = jarr(read(MEDF()));
  put(MEDF(), JSON.stringify([...l.filter(m => m?.d >= old && !(m.d === today && m.t === r.t && m.msg === r.msg)), { d: today, t: r.t, msg: r.msg, ok: true, at: now }]));
}
// 맞추기(srv/sync.mjs)가 계정에 보낼 것과, 보낸 뒤 지울 것
export const rangList = () => jarr(read(RANGF())).filter(x => x?.at > Date.now() - 864e5).slice(-5);
export function rangSent(sent) { const s = new Set(sent.map(x => x.at + x.ring?.key)); put(RANGF(), JSON.stringify(jarr(read(RANGF())).filter(x => !s.has(x.at + x.ring?.key)))); }
