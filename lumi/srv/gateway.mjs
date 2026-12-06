import { MODEL, BIG, SMART, STT, VOICE } from '../ai.mjs';
import os from 'node:os';
import { DEVICE, reqLang, oops, L, LOGIN, loc, NETERR } from './core.mjs';
import { glink } from './google.mjs';
import { osHeader, licFail, licMsg } from './license.mjs';
import { needTerms, termsErr } from './legal.mjs';

const aiHost = u => {
  try {
    const h = new URL(u);
    return /^https?:$/.test(h.protocol) ? h : null;
  } catch {
    return null;
  }
};
const aiOk = h =>
  !!h &&
  ((!DEVICE && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(h.hostname)) ||
    (h.protocol === 'https:' && /(^|\.)avenpa\.com$/.test(h.hostname)));
let AI_HOST = aiHost(process.env.LUMI_AI);
if (process.env.LUMI_AI && !aiOk(AI_HOST)) {
  console.error('LUMI_AI 무시: 어벤파 AI(https *.avenpa.com) 주소만 써요');
  AI_HOST = null;
}
AI_HOST ||= aiHost(process.env.LUMI_LOGIN || 'https://login.avenpa.com');
const AI_OK = aiOk(AI_HOST),
  AI_DEV = (AI_OK && AI_HOST.protocol !== 'https:') || (AI_OK && !/(^|\.)avenpa\.com$/.test(AI_HOST.hostname)),
  AI_URL = AI_OK ? AI_HOST.origin : '';
const aiState = () => (!AI_OK ? 'blocked' : AI_DEV ? 'dev' : glink ? 'avenpa' : 'login'); // For the settings screen
// AI calls: a short per-call time per model (small model 20 s, big model 35 s, voice 15 s, transcription 20 s). The screen app gives up at 90 s, and a chain of big model -> small model -> retry used to exceed 120 s, so one message (ai()) has a total deadline of 45 s.
// After the deadline, "the AI is slow" is returned as 504 and the screen shows it as is. Delegated jobs (agent) take long, so ms gives them 60 s unchanged. LUMI_AI_TSCALE: a multiplier that shortens time in tests (not used on devices).
const TSCALE = +process.env.LUMI_AI_TSCALE || 1,
  AI_MS = { [MODEL]: 2e4, [BIG]: 12e3, [SMART]: 2e4, [STT]: 2e4, [VOICE]: 15e3 },
  AI_DEADLINE = 45e3;
// So the fast model (Gemma) is not starved within one message (45 s deadline): the big model (BIG) waits at most 12 s, and the big model and gpt-oss use the remaining time minus 8 s reserved for Gemma (earlier BIG 30 -> SMART 15 -> Gemma 0 s ended in 504).
// Circuit breaker: if DeepSeek is slow mid-message (timeout) or dead (network, 5xx), skip it for 3 minutes and go straight to Gemma (delegated jobs get ms, so they are unaffected). When skipping it throws a skip error -> ai.mjs big() does not call gpt-oss either and returns '' so the caller uses Gemma.
const GEMMA_KEEP = 8e3,
  BREAK_MS = 18e4,
  skip = why => Object.assign(new Error('skip: ' + why), { skip: true });
let bigDownUntil = 0;
const transient = e =>
  e?.skip !== true &&
  !e?.novoice &&
  (e?.http >= 500 || NETERR.test(String(e?.message || e)) || /Timeout|Abort/.test(e?.name) || e?.code === 504); // Errors worth retrying (not 429, 401, 403, 400)
async function run(model, input, o = {}) {
  // Transient errors (network, 5xx, timeout): twice for delegated jobs (o.ms), once within the deadline for messages
  const big = model === BIG || model === SMART,
    chatCall = !o.ms;
  if (model === BIG && chatCall && Date.now() < bigDownUntil) throw skip('big model recently failed'); // gpt-oss is not blocked: on a message where DeepSeek just ended with an error, gpt-oss takes over (ai.mjs big)
  for (let n = 0; ; n++) {
    try {
      const r = await run1(model, input, o);
      if (model === BIG) bigDownUntil = 0;
      return r;
    } catch (e) {
      if (model === BIG && chatCall && transient(e)) bigDownUntil = Date.now() + BREAK_MS * TSCALE;
      const dl = chatCall ? reqLang.getStore()?.dl : 0,
        tmo = e?.code === 504 || /Timeout|Abort/.test(e?.name);
      if (
        !transient(e) ||
        n >= (chatCall ? 1 : 2) ||
        (chatCall && (tmo || big || (dl && dl - Date.now() < 6e3 * TSCALE)))
      )
        throw e; // For messages, timeouts and the big model are not repeated (they eat the deadline)
      await new Promise(ok => setTimeout(ok, (chatCall ? 300 : 1500 * (n + 1)) * Math.min(1, TSCALE)));
    }
  }
}
async function run1(model, input, o = {}) {
  // x-session-affinity: send to the same model instance so the prefix cache hits (about half the usage)
  if (needTerms()) throw termsErr(); // Before consent to the terms and privacy policy (first time or after a change) the AI is never called: speech, delegated jobs, night thinking and speaking first all pass here (legal.mjs)
  const t0 = Date.now(),
    dl = o.ms ? 0 : reqLang.getStore()?.dl,
    big = model === BIG || model === SMART,
    ms = Math.min((o.ms ?? AI_MS[model] ?? 6e4) * TSCALE, dl ? dl - t0 - (big ? GEMMA_KEEP * TSCALE : 0) : Infinity);
  const slow = () =>
      oops(L('AI가 느려요. 잠시 뒤에 다시 해 주세요', 'The AI is slow right now. Please try again in a moment'), 504),
    timedOut = e => /Timeout|Abort/.test(e?.name);
  if (ms < 1500 * TSCALE) throw big && dl ? skip('no time left for the big model') : slow(); // If there is no time share for the big model, skip it and use Gemma instead of returning 504
  const headers = { 'content-type': 'application/json', 'x-session-affinity': `lumi-${os.hostname()}` };
  if (!AI_DEV) {
    if (!glink)
      throw new Error(L('AI를 쓰려면 설정에서 구글을 연결해 주세요', 'To use AI, connect Google in Settings'));
    headers.authorization = 'Bearer ' + glink.token;
  }
  if (AI_URL === LOGIN.replace(/\/$/, '')) Object.assign(headers, await osHeader()); // The license token goes only to the login gateway (never to a server at another address)
  let r, j;
  try {
    r = await fetch(AI_URL + '/api/lumi/run', {
      method: 'POST',
      headers,
      body: JSON.stringify({ model, input }),
      signal: AbortSignal.timeout(ms),
    });
    j = await r.json().catch(e => {
      if (timedOut(e)) throw e;
      return {};
    });
  } catch (e) {
    throw timedOut(e) ? slow() : e;
  }
  if (r.status === 403 && (j.code === 'license' || j.error === 'license')) {
    licFail();
    throw new Error(licMsg());
  } // License token missing or rejected
  if (r.status === 401)
    throw new Error(
      L(
        '구글 연결이 풀렸어요. 설정에서 다시 연결해 주세요',
        'Your Google connection was lost. Please reconnect it in Settings'
      )
    );
  if (r.status === 429)
    throw new Error(
      loc(j.error, "You have used up this month's AI allowance") ||
        L('이번 달 AI 사용량을 다 썼어요', "You have used up this month's AI allowance")
    );
  if (r.status === 503 && j.code === 'novoice')
    throw Object.assign(new Error(L('이 말을 읽어 줄 목소리가 아직 없어요', 'There is no voice for this yet')), {
      http: 503,
      novoice: true,
    }); // The gateway has no voice for that language: do not retry
  if (!r.ok || j.result === undefined)
    throw Object.assign(new Error(loc(j.error, `AI error (HTTP ${r.status})`) || `AI HTTP ${r.status}`), {
      http: r.status,
    });
  if (process.env.LUMI_DEBUG)
    console.log('ai', model.split('/').pop(), JSON.stringify(j.result?.usage), Date.now() - t0, 'ms');
  if (process.env.LUMI_DEBUG === '2')
    console.log(
      'ai>',
      JSON.stringify(String(j.result?.response ?? j.result?.choices?.[0]?.message?.content ?? '').slice(0, 300))
    );
  return j.result;
}

// Settings > AI: this month's usage (the limit of one Avenpa account) and booster. Gateway GET /api/lumi/meter (with the Google connection token). 1-minute cache.
// Reply: {state, plan:'free', used, limit, boosted, canBoost, month} | {state, error} if unreadable. state: blocked, dev, login, avenpa (aiState above)
let meter = null,
  meterAt = 0;
async function aiUsage(fresh = false) {
  const state = aiState();
  if (state !== 'avenpa') return { state };
  if (!fresh && meter && Date.now() - meterAt < 6e4) return { state, ...meter };
  try {
    const headers = { authorization: 'Bearer ' + glink.token };
    if (AI_URL === LOGIN.replace(/\/$/, '')) Object.assign(headers, await osHeader());
    const r = await fetch(AI_URL + '/api/lumi/meter', { headers, signal: AbortSignal.timeout(8000) }),
      j = await r.json().catch(() => ({}));
    if (r.status === 401) return { state: 'login', error: 'login' };
    if (!r.ok || !(Number(j.limit) > 0)) return { state, error: 'unavailable' };
    meter = {
      plan: 'free',
      used: Math.max(0, Math.round(+j.used || 0)),
      limit: Math.round(+j.limit),
      boosted: !!j.boosted,
      canBoost: !!j.canBoost,
      month: String(j.month || '').slice(0, 7),
    };
    meterAt = Date.now();
    return { state, ...meter };
  } catch {
    return { state, error: 'unavailable' };
  }
}

export { AI_DEADLINE, TSCALE, run, aiState, aiUsage };
