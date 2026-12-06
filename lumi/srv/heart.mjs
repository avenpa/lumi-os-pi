import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { DATA, fcached, put, jarr, setupJ, lang } from './core.mjs';
import * as P from './persona.mjs';
import { glink } from './google.mjs';
import { logAll } from './memory.mjs';

// Lumi's per-user personality (character, speech style, mood, days together): same rules as the web Lumi (srv/persona.mjs). No separate AI call.
// State data/_persona.json = { by: 'robot'|'web', at, uid, p } (the time to check for speaking first is kept per device in data/look.json). Synced with the account as _persona (srv/sync.mjs: the later write wins).
// Web-written state carries the account id (uid), so the temperament matches the web. An account that never used the web gets an id derived from its email (replaced once the web starts writing).
// Caching: the system text holds only the block that changes at night (blockOf); per-message mood and check-ins go in the <참고> reference block (feelOf).
const PF = () => path.join(DATA, '_persona.json'),
  LOOKF = () => path.join(DATA, 'look.json'),
  H = 3600e3;
const st = () =>
  fcached(PF(), t => {
    try {
      const o = JSON.parse(t || '{}');
      return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
    } catch {
      return {};
    }
  });
const uidOf = o =>
  o.uid ||
  (glink?.email
    ? 'e:' + crypto.createHash('sha256').update(String(glink.email).trim().toLowerCase()).digest('hex').slice(0, 16)
    : 'h:' + os.hostname());
function save(p, more = {}) {
  const o = st();
  put(PF(), JSON.stringify({ ...o, ...more, by: 'robot', at: Date.now(), uid: uidOf(o), p }));
}
// Shared settings (setup, synced with the account): name to call, casual speech, speaking first, bedtime, wake time. over: changes made in this message (e.g. a request for casual speech applies from this reply)
const meOf = (over = {}) => {
  const s = setupJ();
  return {
    ...(s.name && { name: String(s.name) }),
    speech: s.speech === 'casual' ? 'casual' : 'polite',
    talk: s.talk || 'need',
    sleep: s.sleep || '',
    wake: s.wake || '',
    ...(s.heart != null && { heart: String(s.heart) }),
    lang: lang(),
    ...over,
  };
};
const userMsgs = () => logAll().filter(m => m.role === 'user' && !m.nudge);
const since = () => {
  const l = userMsgs();
  return l.length ? { first: l[0].at, days: new Set(l.map(m => P.dayOf(m.at))).size, n: l.length } : null;
}; // an account that talked before memory existed: first day, number of days, number of messages
const bots = () =>
  logAll()
    .filter(m => m.role === 'assistant')
    .slice(-6)
    .map(m => String(m.content || ''));

// One user message (rules only): speech-style requests, habits, mood, days together. tid: id of this message (the hidden <feel> in the reply attaches to it). speech: the style to switch to for a casual/polite request ('' keeps it)
function heartIn(said, lastBot = '') {
  const o = st(),
    now = Date.now(),
    me = meOf(),
    tid = 'r' + now.toString(36);
  if (!String(said || '').trim()) return { tid, speech: '' };
  const r = P.observe(o.p || null, String(said).slice(0, 600), now, {
    uid: uidOf(o),
    me,
    tid,
    lastBot: String(lastBot || '').slice(0, 600),
    first: o.p?.first ? null : since(),
  });
  if (!r.same) save(r.p);
  return { tid, speech: r.speech && r.speech !== me.speech ? r.speech : '' };
}
const heartSys = over => {
  const o = st();
  return P.blockOf(o.p, uidOf(o), meOf(over));
}; // system text block (constant all day)
function heartCtx(said, tid, over) {
  // what goes into <참고>: current mood, check-in, anniversary, style notes, and what earlier replies already said (to avoid the same comfort or opening)
  const o = st(),
    me = meOf(over);
  return (
    P.feelOf(o.p, Date.now(), { uid: uidOf(o), me, tid, said: String(said || '') }) +
    (P.voice.on ? P.echoOf(bots(), me) : '')
  ).trim();
}
function heartOut(felt, said, tid, over) {
  // the hidden line before a reply, <feel>word intensity: reason</feel>, is Lumi's current mood about that message (shown on the face too)
  const o = st();
  if (!felt || !o.p) return;
  const np = P.afterReply(o.p, uidOf(o), felt, Date.now(), { me: meOf(over), tid, said: String(said || '') });
  if (np && np !== o.p) save(np);
}
// Pick a reply: drop a sentence that repeats one from the previous reply, repeats advice to rest or sleep, or answers a question with a counter-question (never drop everything)
function heartTidy(text, said) {
  let t = P.noYou(String(text || ''));
  const before = bots();
  for (const x of [...P.repeatsOf(t, before.slice(-3)), ...P.nagsOf(t, before, String(said || ''))]) {
    const i = t.lastIndexOf(x);
    if (i >= 0)
      t = (t.slice(0, i) + t.slice(i + x.length))
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/ {2,}/g, ' ')
        .trim();
  }
  return t || String(text || '');
}
const heartFace = () => {
  const o = st();
  return P.faceOf(o.p, Date.now(), meOf()) || '';
}; // face between messages (mood; sleepy at night; sulky after two quiet days)
function heartWork(status, calls) {
  const o = st();
  const np = P.workOf(o.p, uidOf(o), Date.now(), { big: true, calls, status });
  if (np) save(np);
} // proud when a delegated task was done, a bit sorry when not finished

// Speaking first (no AI, same rules as the web): around 09:30, 13:00 and 19:30 (after wake time) while the screen is awake. Covers night-time encouragement, the morning after a hard day, anniversaries, a few quiet days, schedule reminders.
// Skipped if the web already did it (the account conversation's nudge, p.nudged). spent: this month's limit is used up (notifications only)
function heartFirst(spent = false) {
  const o = st(),
    now = Date.now(),
    me = meOf();
  if (!o.p) return null;
  const look = fcached(LOOKF(), t => {
      try {
        return +JSON.parse(t).at || 0;
      } catch {
        return 0;
      }
    }),
    next = () => put(LOOKF(), JSON.stringify({ at: P.nextLook(now, me) }));
  if (!look || now < look) {
    if (!look) next();
    return null;
  }
  const l = logAll(),
    i = l.findLastIndex(m => m.role === 'user' && !m.nudge),
    last = i < 0 ? 0 : +l[i].at || 0,
    waiting = i < 0 ? 0 : l.slice(i + 1).filter(m => m.nudge).length;
  const apps = { event: fcached(path.join(DATA, 'cal.json'), jarr), todo: fcached(path.join(DATA, 'todo.json'), jarr) };
  const f = P.firstOf(o.p, uidOf(o), now, { me, last, waiting, apps, spent });
  next();
  if (f) save(P.saidFirst(o.p, f, now));
  return f;
}
// Night: if the web did a night summary (within 30 hours, arriving via the account's _persona) use it; otherwise do it here with rules only (requests heard during the day, drifted speech style, interests, verbal habits, closeness).
// p.rfold = when it ran here (a web run changes only folded). Returns whether the web did it
const webNight = () => {
  const p = st().p,
    now = Date.now();
  return !!p?.folded && p.folded !== p.rfold && now - p.folded < 30 * H;
};
function heartNight() {
  const o = st(),
    now = Date.now();
  if (!o.p || webNight() || (o.p.rfold && now - o.p.rfold < 20 * H)) return false;
  const said = userMsgs()
    .filter(m => now - m.at < 36 * H)
    .map(m => m.content)
    .join('\n')
    .slice(-6000);
  const f = P.fold(o.p, uidOf(o), now, '', said, false, meOf());
  save({ ...f.p, rfold: f.p.folded });
  return true;
}
const heartMind = () => (st().p?.mind || []).slice(-2); // inner thoughts left at night (web), for the thought diary

export {
  heartIn,
  heartSys,
  heartCtx,
  heartOut,
  heartTidy,
  heartFace,
  heartWork,
  heartFirst,
  heartNight,
  webNight,
  heartMind,
  PF as PERSONAF,
};
