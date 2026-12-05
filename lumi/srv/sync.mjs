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

// ---- 하나의 Lumi: 대화·기억·앱 데이터를 계정(lumi.avenpa.com)과 30초마다 맞춘다(구글 연결이 있을 때). 웹 Lumi·ai.avenpa.com 의 Lumi 와
// 한 몸이라, 거기서 한 말이 여기 대화 기록(from 붙음)에 이어지고 여기서 한 말은 거기로 간다. 앱 데이터·기억은 파일마다 나중에 바뀐 쪽이 이긴다
const SYNCF = () => path.join(DATA, 'sync.json'), SYNCED = ['todo', 'cal', 'timers', 'setup', 'alarms', 'memo', 'meds', '_persona']; // _persona: 이 사용자만의 루미(srv/heart.mjs, 웹 Lumi 와 같은 상태)
const mtime = f => { try { return Math.round(fs.statSync(f).mtimeMs); } catch { return 0; } };
// "웹과 같은 설정 쓰기"(follow, 기기마다 계정에서 정한다: 제어 줄이 hello 때와 바뀔 때 {type:'follow', on} 을 보낸다, srv/link.mjs): 끄면 설정(setup)은 보내지도 받지도 않는다(이 기기만의 설정).
// 다시 켜면 다음 맞추기 한 번은 계정의 설정을 받기만 한다(take): "같은 설정 쓰기"인데 이 기기에서 그동안 바꾼 게 더 새것이라고 계정을 덮지 않게. 정한 값은 data/follow.json(다시 켜도 그대로)
const FOLLOWF = () => path.join(DATA, 'follow.json'), followJ = () => { try { return JSON.parse(read(FOLLOWF()) || '{}') || {}; } catch { return {}; } };
const follows = () => followJ().on !== false;
// 같이 쓰는 설정(SETTINGS-SPEC, 웹·모든 기기가 같음): 계정에서 받을 땐 이것만 계정 것으로(계정에 없으면 지움: 잘 시간 끄기 같은 것). 나머지(글자 크기·화면 끄기·움직임·시계·액자·자막·판·처음 설정 끝남 등)는 기기마다
export const SHARED_SETUP = ['name', 'bot', 'speech', 'talk', 'eye', 'tone', 'sleep', 'wake', 'lang', 'dvoice', 'loc'];
function setupMerge(acc) { let mine = {}; try { mine = JSON.parse(read(path.join(DATA, 'setup.json')) || '{}') || {}; } catch {}
  if (!acc || typeof acc !== 'object' || Array.isArray(acc)) return mine; const out = { ...mine }; for (const k of SHARED_SETUP) { if (k in acc) out[k] = acc[k]; else delete out[k]; } return out; }
function setFollow(on) { on = on !== false; const was = follows(); if (was === on && fs.existsSync(FOLLOWF())) return false; put(FOLLOWF(), JSON.stringify({ on, at: Date.now(), ...(on && !was && { take: true }) })); return true; }
let syncing = null, syncOff = 0;
const sync = () => syncing ||= syncOnce().catch(e => console.error('맞추기', e.message)).finally(() => syncing = null);
async function syncOnce() {
  if (needTerms()) return; // 이용약관·개인정보처리방침 동의 전엔 대화·기억을 계정으로 보내지 않는다(legal.mjs)
  if (!glink || Date.now() < syncOff) return;
  const st = (() => { try { return JSON.parse(read(SYNCF()) || '{}'); } catch { return {}; } })(), seen = st.at || {}, data = {}; /* 반쯤 쓰인 파일이면 처음부터 다시 맞춘다(전엔 30초마다 오류만 찍고 영영 못 맞췄다) */
  const mine = logAll().filter(m => !m.from && m.at > (st.pushed || 0) && (m.role === 'user' || m.role === 'assistant')).slice(-50);
  const fw = followJ(), names = SYNCED.filter(n => n !== 'setup' || fw.on !== false);
  for (const n of [...names, '_mem']) { const f = n === '_mem' ? MEMF() : path.join(DATA, n + '.json'), at = mtime(f);
    data[n] = { at: at || 0, ...(at && at !== seen[n] ? { json: n === '_mem' ? JSON.stringify(memList().map(({ t, at, k }) => ({ t, at, ...(k && { k }) }))) : read(f) } : {}) }; } // 바뀐 것만 내용까지
  if (fw.on !== false && fw.take) data.setup = { at: 0 }; // 다시 켠 뒤 처음: 받기만
  data._mem.base = seen._mem || 0; // 기억은 줄 단위로 합친다: 마지막으로 맞춘 서버 때(그 뒤 서버에 생긴 줄은 남고, 그 전 줄이 여기 없으면 여기서 지운 것)
  data._reset = { at: seen._reset || 0 }; // 받기만: 사용자가 계정에서 처음부터 다시 했는지
  const rang = rangList(); // 로봇에서 대답한 울림(srv/ring.mjs): 계정이 폰의 같은 알림을 닫고 대화에 한 줄 남긴다
  const r = await fetch(PUBLIC + '/api/dev/sync', { method: 'POST', headers: { authorization: 'Bearer ' + glink.token, 'content-type': 'application/json', ...await osHeader() }, body: JSON.stringify({ since: st.last || 0, msgs: mine, data, ...(rang.length && { rang }) }), signal: AbortSignal.timeout(15000) });
  if (r.status === 401 || r.status === 403) { syncOff = Date.now() + 36e5; return; } // 비공개 계정이 아니거나 연결이 풀림: 한 시간 뒤에
  if (!r.ok) throw new Error('맞추기 ' + r.status);
  const j = await r.json(); if (rang.length) rangSent(rang);
  if (j.msgs?.length) { fs.mkdirSync(DATA, { recursive: true }); fs.appendFileSync(LOGF(), j.msgs.map(m => JSON.stringify({ at: m.at, role: m.role, content: String(m.content).slice(0, 600), ...(m.nudge ? { nudge: 1 } : {}), from: m.src || 'web' }) + '\n').join('')); }
  for (const [n, v] of Object.entries(j.data || {})) {
    if (n === '_reset') { if ('_reset' in seen) for (const f of [LOGF(), THF(), FEELF(), PERSONAF()]) fs.rmSync(f, { force: true }); data._reset = { at: v.at }; continue; } // 처음부터 다시: 대화 기록·생각 일기·기분도(기억은 빈 _mem 으로 온다). 처음 맞출 땐(아직 _reset 을 본 적 없음) 때만 받는다
    if (n !== '_mem' && !names.includes(n)) continue; // 따라가기를 끈 기기는 설정을 안 받는다
    let val; try { val = JSON.parse(v.json); } catch { continue; }
    if (n === '_mem') { const ids = new Map(memList().map(m => [m.t, m.id])); memSave((Array.isArray(val) ? val : []).map(m => ({ id: ids.get(m.t) || crypto.randomUUID().slice(0, 8), t: String(m.t || '').slice(0, 120), at: +m.at || Date.now(), ...(/^[sml]$/.test(m.k) && { k: m.k }) })).filter(m => m.t)); }
    else if (n === 'setup') put(path.join(DATA, n + '.json'), JSON.stringify(setupMerge(val))); // 같이 쓰는 설정만 계정 것으로, 기기마다 다른 설정(글자·화면 끄기·밝기 등)은 이 기기 것 그대로
    else put(path.join(DATA, n + '.json'), v.json);
    const f = n === '_mem' ? MEMF() : path.join(DATA, n + '.json'); fs.utimesSync(f, new Date(v.at), new Date(v.at)); data[n].at = v.at; } // 받은 건 서버 때로: 다시 안 보낸다
  for (const n of Object.keys(data)) seen[n] = data[n].at;
  if (fw.take && followJ().take) put(FOLLOWF(), JSON.stringify({ on: true, at: fw.at })); // 받았다(계정에 설정이 없으면 이 기기 것이 다음에 올라간다)
  put(SYNCF(), JSON.stringify({ last: j.last ?? st.last ?? 0, pushed: Math.max(st.pushed || 0, ...mine.map(m => m.at)), at: seen })); FC.clear();
}
let started = false, soonT = null;
function startSync() { if (process.env.LUMI_HOME || process.env.LUMI_SYNC === '1') { started = true; setTimeout(sync, 5e3).unref(); setInterval(sync, 30e3).unref(); } } // 기기에서만(시험은 LUMI_SYNC=1)
// 화면이 설정·목록을 저장함: 30초를 안 기다리고 1.5초 뒤 한 번(잇달아 저장해도 한 번). 웹에서 로봇 설정이 바로 보이게(11-22 한몸)
const syncSoon = () => { if (!started || soonT) return; soonT = setTimeout(() => { soonT = null; sync(); }, 1500); soonT.unref?.(); };
// 컴퓨터 일(<pc>): 부탁한 말이 계정에 먼저 가게 맞추고, ai.avenpa.com 의 Lumi 가 끝낼 때까지 기다린다(그쪽 말은 다음 맞추기로 대화 기록에 온다)
async function pcJob(q) {
  if (!glink) return { text: L('컴퓨터 일은 설정에서 구글을 연결하면 할 수 있어요.', 'To do jobs on your computer, connect Google in Settings.'), emo: 'curious' };
  await sync();
  const r = await fetch(PUBLIC + '/api/dev/pc', { method: 'POST', headers: { authorization: 'Bearer ' + glink.token, 'content-type': 'application/json', ...await osHeader() }, body: JSON.stringify({ q: String(q || '').slice(0, 600) }), signal: AbortSignal.timeout(100e3) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { text: r.status === 403 ? L('컴퓨터 일은 아직 시험 중이에요.', 'Computer jobs are still being tested.') : L('컴퓨터에 일을 넘기지 못했어요. 잠시 뒤에 다시 해 주세요.', 'I could not hand the job to your computer. Please try again in a moment.'), emo: 'sad' };
  sync(); return { text: String(j.text || L('다 했어요.', 'All done.')), emo: j.emo || 'happy' };
}

// 지금 맞추기(울림에 대답한 뒤: 약 기록·다시 울릴 타이머가 폰·웹에 바로 가게). 구글 연결·동의가 없으면 그냥 끝난다
const syncNow = () => sync();
export { pcJob, startSync, syncNow, syncSoon, setFollow, follows };
