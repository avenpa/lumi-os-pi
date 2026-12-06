import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DATA, read, PUBLIC, FC, L, put } from './core.mjs';
import { glink } from './google.mjs';
import { logAll, MEMF, memList, LOGF, FEELF, memSave } from './memory.mjs';
import { osHeader } from './license.mjs';
import { THF } from './think.mjs';
import { needTerms } from './legal.mjs';
import { PERSONAF } from './heart.mjs';
import { rangList, rangSent } from './ring.mjs';

// ---- One Lumi: conversations, memory and app data are synced with the account (lumi.avenpa.com) every 30s (when a Google link exists). It is one body with the web Lumi,
// so what is said there continues in the local chat history (marked from) and what is said here goes there. App data and memory: per file, the side that changed later wins
const SYNCF = () => path.join(DATA, 'sync.json'),
  SYNCED = ['todo', 'cal', 'timers', 'setup', 'alarms', 'memo', 'meds', '_persona']; // _persona: this user's personality (srv/heart.mjs, same state as the web Lumi)
const mtime = f => {
  try {
    return Math.round(fs.statSync(f).mtimeMs);
  } catch {
    return 0;
  }
};
// "Same settings as the web" (follow, decided per device by the account: the control channel sends {type:'follow', on} on hello and on change, srv/link.mjs): when off, setup is neither sent nor received (device-only settings).
// When turned back on, the next sync only receives the account's settings (take), so a newer local change does not overwrite the account. The chosen value is in data/follow.json (kept across restarts)
const FOLLOWF = () => path.join(DATA, 'follow.json'),
  followJ = () => {
    try {
      return JSON.parse(read(FOLLOWF()) || '{}') || {};
    } catch {
      return {};
    }
  };
const follows = () => followJ().on !== false;
// Shared settings (SETTINGS-SPEC, the same on the web and every device): when receiving from the account only these come from the account (and are removed if absent there, e.g. clearing bedtime). The rest (text size, screen off, motion, clock, frame, captions, panel, first-setup done, etc.) is per device
export const SHARED_SETUP = ['name', 'bot', 'speech', 'talk', 'eye', 'tone', 'sleep', 'wake', 'lang', 'dvoice', 'loc'];
function setupMerge(acc) {
  let mine = {};
  try {
    mine = JSON.parse(read(path.join(DATA, 'setup.json')) || '{}') || {};
  } catch {}
  if (!acc || typeof acc !== 'object' || Array.isArray(acc)) return mine;
  const out = { ...mine };
  for (const k of SHARED_SETUP) {
    if (k in acc) out[k] = acc[k];
    else delete out[k];
  }
  return out;
}
function setFollow(on) {
  on = on !== false;
  const was = follows();
  if (was === on && fs.existsSync(FOLLOWF())) return false;
  put(FOLLOWF(), JSON.stringify({ on, at: Date.now(), ...(on && !was && { take: true }) }));
  return true;
}
let syncing = null,
  syncOff = 0;
const sync = () =>
  (syncing ||= syncOnce()
    .catch(e => console.error('맞추기', e.message))
    .finally(() => (syncing = null)));
async function syncOnce() {
  if (needTerms()) return; // no conversations or memory go to the account before the terms and privacy policy are accepted (legal.mjs)
  if (!glink || Date.now() < syncOff) return;
  const st = (() => {
      try {
        return JSON.parse(read(SYNCF()) || '{}');
      } catch {
        return {};
      }
    })(),
    seen = st.at || {},
    data =
      {}; /* a half-written file means syncing from scratch (otherwise it would log an error every 30s and never sync) */
  const mine = logAll()
    .filter(m => !m.from && m.at > (st.pushed || 0) && (m.role === 'user' || m.role === 'assistant'))
    .slice(-50);
  const fw = followJ(),
    names = SYNCED.filter(n => n !== 'setup' || fw.on !== false);
  for (const n of [...names, '_mem']) {
    const f = n === '_mem' ? MEMF() : path.join(DATA, n + '.json'),
      at = mtime(f);
    data[n] = {
      at: at || 0,
      ...(at && at !== seen[n]
        ? {
            json:
              n === '_mem' ? JSON.stringify(memList().map(({ t, at, k }) => ({ t, at, ...(k && { k }) }))) : read(f),
          }
        : {}),
    };
  } // content only for what changed
  if (fw.on !== false && fw.take) data.setup = { at: 0 }; // right after turning on again: receive only
  data._mem.base = seen._mem || 0; // memory is merged per line: base = the server time of the last sync (lines added on the server since stay; a line from before that which is missing here was deleted here)
  data._reset = { at: seen._reset || 0 }; // receive only: whether the user restarted from scratch on the account
  const rang = rangList(); // rings answered on the robot (srv/ring.mjs): the account closes the same notification on the phone and leaves one line in the conversation
  const r = await fetch(PUBLIC + '/api/dev/sync', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + glink.token, 'content-type': 'application/json', ...(await osHeader()) },
    body: JSON.stringify({ since: st.last || 0, msgs: mine, data, ...(rang.length && { rang }) }),
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 401 || r.status === 403) {
    syncOff = Date.now() + 36e5;
    return;
  } // not a private account or the link was removed: retry in an hour
  if (!r.ok) throw new Error('맞추기 ' + r.status);
  const j = await r.json();
  if (rang.length) rangSent(rang);
  if (j.msgs?.length) {
    fs.mkdirSync(DATA, { recursive: true });
    fs.appendFileSync(
      LOGF(),
      j.msgs
        .map(
          m =>
            JSON.stringify({
              at: m.at,
              role: m.role,
              content: String(m.content).slice(0, 600),
              ...(m.nudge ? { nudge: 1 } : {}),
              from: m.src || 'web',
            }) + '\n'
        )
        .join('')
    );
  }
  for (const [n, v] of Object.entries(j.data || {})) {
    if (n === '_reset') {
      if ('_reset' in seen) for (const f of [LOGF(), THF(), FEELF(), PERSONAF()]) fs.rmSync(f, { force: true });
      data._reset = { at: v.at };
      continue;
    } // start over: also delete the chat log, thought diary and mood (memory arrives as an empty _mem). Applied only after a _reset has been seen once (not on the very first sync)
    if (n !== '_mem' && !names.includes(n)) continue; // a device with follow turned off does not take settings
    let val;
    try {
      val = JSON.parse(v.json);
    } catch {
      continue;
    }
    if (n === '_mem') {
      const ids = new Map(memList().map(m => [m.t, m.id]));
      memSave(
        (Array.isArray(val) ? val : [])
          .map(m => ({
            id: ids.get(m.t) || crypto.randomUUID().slice(0, 8),
            t: String(m.t || '').slice(0, 120),
            at: +m.at || Date.now(),
            ...(/^[sml]$/.test(m.k) && { k: m.k }),
          }))
          .filter(m => m.t)
      );
    } else if (n === 'setup')
      put(path.join(DATA, n + '.json'), JSON.stringify(setupMerge(val))); // only the shared settings come from the account; per-device settings (text, screen off, brightness, etc.) stay as on this device
    else put(path.join(DATA, n + '.json'), v.json);
    const f = n === '_mem' ? MEMF() : path.join(DATA, n + '.json');
    fs.utimesSync(f, new Date(v.at), new Date(v.at));
    data[n].at = v.at;
  } // mark received files with the server time so they are not sent again
  for (const n of Object.keys(data)) seen[n] = data[n].at;
  if (fw.take && followJ().take) put(FOLLOWF(), JSON.stringify({ on: true, at: fw.at })); // received (if the account has no settings, this device's go up next time)
  put(
    SYNCF(),
    JSON.stringify({
      last: j.last ?? st.last ?? 0,
      pushed: Math.max(st.pushed || 0, ...mine.map(m => m.at)),
      at: seen,
    })
  );
  FC.clear();
}
let started = false,
  soonT = null;
function startSync() {
  if (process.env.LUMI_HOME || process.env.LUMI_SYNC === '1') {
    started = true;
    setTimeout(sync, 5e3).unref();
    setInterval(sync, 30e3).unref();
  }
} // only on a device (LUMI_SYNC=1 in tests)
// The screen saved settings or lists: sync once after 1.5s instead of waiting 30s (repeated saves collapse into one), so the web shows robot settings right away
const syncSoon = () => {
  if (!started || soonT) return;
  soonT = setTimeout(() => {
    soonT = null;
    sync();
  }, 1500);
  soonT.unref?.();
};
// Computer task (<pc>): sync the request to the account first, then wait for the web Lumi to finish (its words arrive in the chat history at the next sync)
async function pcJob(q) {
  if (!glink)
    return {
      text: L(
        '컴퓨터 일은 설정에서 구글을 연결하면 할 수 있어요.',
        'To do jobs on your computer, connect Google in Settings.'
      ),
      emo: 'curious',
    };
  await sync();
  const r = await fetch(PUBLIC + '/api/dev/pc', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + glink.token, 'content-type': 'application/json', ...(await osHeader()) },
    body: JSON.stringify({ q: String(q || '').slice(0, 600) }),
    signal: AbortSignal.timeout(100e3),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok)
    return {
      text:
        r.status === 403
          ? L('컴퓨터 일은 아직 시험 중이에요.', 'Computer jobs are still being tested.')
          : L(
              '컴퓨터에 일을 넘기지 못했어요. 잠시 뒤에 다시 해 주세요.',
              'I could not hand the job to your computer. Please try again in a moment.'
            ),
      emo: 'sad',
    };
  sync();
  return { text: String(j.text || L('다 했어요.', 'All done.')), emo: j.emo || 'happy' };
}

// Sync now (after answering a ring, so the medicine record and the re-ring timer reach the phone and web at once). Does nothing without a Google link and consent
const syncNow = () => sync();
export { pcJob, startSync, syncNow, syncSoon, setFollow, follows };
