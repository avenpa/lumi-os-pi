import path from 'node:path';
import { DATA, read, put, jarr, setupJ, lang } from './core.mjs';
import { ringWords, quickAnswer, quickWords } from './ringtalk.mjs';

// ---- When an alarm, medicine or timer rings (the screen's ring in lumi-face): what it says follows the same rules as the ESP32 device Lumi (srv/ringtalk.mjs, a copy of the web ringtalk).
// Polite or casual by the user's style; for medicine, "tell me you took it once you have"; for a morning alarm, "good morning".
// Short answers after ringing ("took it", "10 more minutes", "okay") are handled here without AI: took it = a medicine record (same shape as the web's), 10 more minutes = the screen sets a real timer again.
// What was answered is reported to the account (rang.json -> the next sync, srv/sync.mjs): the same notification on the phone closes and one line is left in the web conversation.
const RANGF = () => path.join(DATA, 'rang.json'),
  MEDF = () => path.join(DATA, 'meds.json');
const kday = (ms = Date.now()) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10); // Korean-time date (same date as the web medicine log)
const meNow = () => {
  const s = setupJ();
  return {
    speech: s.speech === 'casual' ? 'casual' : 'polite',
    lang: lang(),
    sleep: s.sleep || '',
    wake: s.wake || '',
    ...(s.name && { name: String(s.name) }),
  };
};
const KINDS = new Set(['med', 'alarm', 'timer', 'event']);
function ringOf(r) {
  // a ring sent by the screen: { key, kind, msg, t, at, again }
  if (!r || typeof r !== 'object' || !KINDS.has(r.kind)) return null;
  return {
    key: String(r.key || '').slice(0, 120),
    kind: r.kind,
    msg: String(r.msg || '').slice(0, 80),
    ...(/^\d\d:\d\d$/.test(r.t || '') && { t: r.t }),
    ...(Number.isFinite(+r.at) && +r.at > 0 && { at: +r.at }),
    ...(r.again && { again: String(r.again).slice(0, 10) }),
  };
}
/** What to say when ringing: { say, mood, short, status } (the screen uses only say and mood: the robot UI has its own look) */
export function ringSay(b) {
  const r = ringOf(b?.ring);
  if (!r) return { say: '' };
  if (!r.at) r.at = Date.now();
  return ringWords(r, meNow());
}
/** What was heard after a ring (heard) or a panel button (act: took | snooze, min): for a short answer { act, min, say, mood, short }, otherwise { pass: true } (hand to the AI) */
export function ringAnswer(b, after = () => {}) {
  const r = ringOf(b?.ring);
  if (!r) return { pass: true };
  const q = ['took', 'snooze', 'ack'].includes(b.act)
    ? {
        act: b.act,
        ...(b.act === 'snooze' && {
          min: Math.max(1, Math.min(60, Math.round(+b.min) || (r.kind === 'med' ? 10 : 5))),
        }),
      }
    : quickAnswer(b?.heard, r);
  if (!q || (q.act === 'took' && r.kind !== 'med')) return { pass: true };
  const me = meNow(),
    w = quickWords(q, r, me);
  if (q.act === 'took' && r.t) after(() => medTook(r)); // write it after sync has fetched the account's medicine record (so a different medicine just logged on the phone is not overwritten)
  const l = jarr(read(RANGF())).filter(x => x?.at > Date.now() - 864e5);
  put(
    RANGF(),
    JSON.stringify(
      [
        ...l,
        {
          act: q.act,
          ...(q.min && { min: q.min }),
          ring: r,
          name: String(setupJ().bot || '').slice(0, 30),
          at: Date.now(),
        },
      ].slice(-20)
    )
  );
  return { act: q.act, ...(q.min && { min: q.min }), say: w.say, mood: w.mood, short: w.short };
}
export function medTook(r, now = Date.now()) {
  // same record as the web 'took it' and the device Lumi { d, t, msg, ok, at }: one per medicine per day, 60 days kept
  const today = kday(now),
    old = kday(now - 60 * 864e5),
    l = jarr(read(MEDF()));
  put(
    MEDF(),
    JSON.stringify([
      ...l.filter(m => m?.d >= old && !(m.d === today && m.t === r.t && m.msg === r.msg)),
      { d: today, t: r.t, msg: r.msg, ok: true, at: now },
    ])
  );
}
// What sync (srv/sync.mjs) sends to the account, and what to clear after sending
export const rangList = () =>
  jarr(read(RANGF()))
    .filter(x => x?.at > Date.now() - 864e5)
    .slice(-5);
export function rangSent(sent) {
  const s = new Set(sent.map(x => x.at + x.ring?.key));
  put(RANGF(), JSON.stringify(jarr(read(RANGF())).filter(x => !s.has(x.at + x.ring?.key))));
}
