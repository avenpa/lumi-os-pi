import { MODEL, BIG, SMART, STT, VOICE } from '../ai.mjs';
import os from 'node:os';
import { DEVICE, reqLang, oops, L, LOGIN, loc, NETERR } from './core.mjs';
import { glink } from './google.mjs';
import { osHeader, licFail, licMsg } from './license.mjs';
import { needTerms, termsErr } from './legal.mjs';

const aiHost = u => { try { const h = new URL(u); return /^https?:$/.test(h.protocol) ? h : null; } catch { return null; } };
const aiOk = h => !!h && ((!DEVICE && /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(h.hostname)) || (h.protocol === 'https:' && /(^|\.)avenpa\.com$/.test(h.hostname)));
let AI_HOST = aiHost(process.env.LUMI_AI); if (process.env.LUMI_AI && !aiOk(AI_HOST)) { console.error('LUMI_AI 무시: 어벤파 AI(https *.avenpa.com) 주소만 써요'); AI_HOST = null; }
AI_HOST ||= aiHost(process.env.LUMI_LOGIN || 'https://login.avenpa.com');
const AI_OK = aiOk(AI_HOST), AI_DEV = AI_OK && AI_HOST.protocol !== 'https:' || AI_OK && !/(^|\.)avenpa\.com$/.test(AI_HOST.hostname), AI_URL = AI_OK ? AI_HOST.origin : '';
const aiState = () => !AI_OK ? 'blocked' : AI_DEV ? 'dev' : glink ? 'avenpa' : 'login'; // 설정 화면용
// AI 부르기: 한 번에 걸리는 시간을 모델마다 짧게(작은 모델 20초·큰 모델 35초·목소리 15초·받아쓰기 20초). 화면 앱은 90초에 포기하는데 큰 모델 -> 작은 모델 -> 다시 묻기가 이어지면 120초가 넘던 것을, 말 한 번(ai())에 총 45초 마감으로
// 마감이 지나면 "AI 가 느려요" 를 504 로 돌려 화면이 그대로 보여 준다. 맡긴 일(agent)은 길게 걸리는 일이라 ms 로 60초를 그대로 준다. LUMI_AI_TSCALE: 시험에서 시간을 줄이는 곱(기기에선 안 씀)
const TSCALE = +process.env.LUMI_AI_TSCALE || 1, AI_MS = { [MODEL]: 2e4, [BIG]: 12e3, [SMART]: 2e4, [STT]: 2e4, [VOICE]: 15e3 }, AI_DEADLINE = 45e3;
// 말 한 번(45초 마감)에서 빠른 모델(Gemma)이 굶지 않게: 큰 모델(BIG)은 12초까지만 기다리고, 큰 모델·gpt-oss 는 남은 시간에서 Gemma 몫 8초를 빼고 쓴다(예전엔 BIG 30 -> SMART 15 -> Gemma 0초로 504).
// 서킷브레이커: DeepSeek 가 말 도중 느리거나(타임아웃) 죽으면(네트워크·5xx) 3분간 건너뛰고 바로 Gemma(맡긴 일은 ms 를 주니 상관없음). 건너뛸 땐 skip 오류 -> ai.mjs big() 이 gpt-oss 도 안 부르고 '' 로 돌려 부른 쪽이 Gemma 로
const GEMMA_KEEP = 8e3, BREAK_MS = 18e4, skip = why => Object.assign(new Error('skip: ' + why), { skip: true }); let bigDownUntil = 0;
const transient = e => e?.skip !== true && !e?.novoice && (e?.http >= 500 || NETERR.test(String(e?.message || e)) || /Timeout|Abort/.test(e?.name) || e?.code === 504); // 다시 해 볼 만한 오류(429·401·403·400 은 아님)
async function run(model, input, o = {}) { // 일시 오류(네트워크·5xx·타임아웃)는 맡긴 일(o.ms)이면 2번, 말(마감 있음)이면 마감 안에서 1번 다시 해 본다
  const big = model === BIG || model === SMART, chatCall = !o.ms;
  if (model === BIG && chatCall && Date.now() < bigDownUntil) throw skip('big model recently failed'); // gpt-oss 는 막지 않는다: DeepSeek 가 방금 오류로 끝난 그 말에서는 gpt-oss 가 이어받는다(ai.mjs big)
  for (let n = 0; ; n++) {
    try { const r = await run1(model, input, o); if (model === BIG) bigDownUntil = 0; return r; }
    catch (e) {
      if (model === BIG && chatCall && transient(e)) bigDownUntil = Date.now() + BREAK_MS * TSCALE;
      const dl = chatCall ? reqLang.getStore()?.dl : 0, tmo = e?.code === 504 || /Timeout|Abort/.test(e?.name);
      if (!transient(e) || n >= (chatCall ? 1 : 2) || (chatCall && (tmo || big || (dl && dl - Date.now() < 6e3 * TSCALE)))) throw e; // 말에서는 타임아웃·큰 모델은 되풀이하지 않는다(마감을 갉아먹음)
      await new Promise(ok => setTimeout(ok, (chatCall ? 300 : 1500 * (n + 1)) * Math.min(1, TSCALE)));
    }
  }
}
async function run1(model, input, o = {}) { // x-session-affinity: 같은 모델 인스턴스로 보내야 앞부분 캐시가 맞는다(사용량 약 절반)
  if (needTerms()) throw termsErr(); // 이용약관·개인정보처리방침 동의 전(처음이거나 바뀐 뒤)엔 AI 를 한 번도 부르지 않는다: 말·맡긴 일·밤 생각·먼저 말 걸기 모두 여기를 지난다(legal.mjs)
  const t0 = Date.now(), dl = o.ms ? 0 : reqLang.getStore()?.dl, big = model === BIG || model === SMART, ms = Math.min((o.ms ?? AI_MS[model] ?? 6e4) * TSCALE, dl ? dl - t0 - (big ? GEMMA_KEEP * TSCALE : 0) : Infinity);
  const slow = () => oops(L('AI가 느려요. 잠시 뒤에 다시 해 주세요', 'The AI is slow right now. Please try again in a moment'), 504), timedOut = e => /Timeout|Abort/.test(e?.name);
  if (ms < 1500 * TSCALE) throw big && dl ? skip('no time left for the big model') : slow(); // 큰 모델 몫이 없으면 504 가 아니라 건너뛰고 Gemma 로
  const headers = { 'content-type': 'application/json', 'x-session-affinity': `lumi-${os.hostname()}` };
  if (!AI_DEV) { if (!glink) throw new Error(L('AI를 쓰려면 설정에서 구글을 연결해 주세요', 'To use AI, connect Google in Settings')); headers.authorization = 'Bearer ' + glink.token; }
  if (AI_URL === LOGIN.replace(/\/$/, '')) Object.assign(headers, await osHeader()); // 라이선스 토큰은 로그인 게이트웨이에만(다른 주소의 서버엔 안 보낸다)
  let r, j; try { r = await fetch(AI_URL + '/api/lumi/run', { method: 'POST', headers, body: JSON.stringify({ model, input }), signal: AbortSignal.timeout(ms) }); j = await r.json().catch(e => { if (timedOut(e)) throw e; return {}; }); } catch (e) { throw timedOut(e) ? slow() : e; }
  if (r.status === 403 && (j.code === 'license' || j.error === 'license')) { licFail(); throw new Error(licMsg()); } // 라이선스 토큰이 없거나 거절됨
  if (r.status === 401) throw new Error(L('구글 연결이 풀렸어요. 설정에서 다시 연결해 주세요', 'Your Google connection was lost. Please reconnect it in Settings'));
  if (r.status === 429) throw new Error(loc(j.error, "You have used up this month's AI allowance") || L('이번 달 AI 사용량을 다 썼어요', "You have used up this month's AI allowance"));
  if (r.status === 503 && j.code === 'novoice') throw Object.assign(new Error(L('이 말을 읽어 줄 목소리가 아직 없어요', 'There is no voice for this yet')), { http: 503, novoice: true }); // 게이트웨이에 그 언어 목소리가 없음: 다시 해 보지 않는다
  if (!r.ok || j.result === undefined) throw Object.assign(new Error(loc(j.error, `AI error (HTTP ${r.status})`) || `AI HTTP ${r.status}`), { http: r.status });
  if (process.env.LUMI_DEBUG) console.log('ai', model.split('/').pop(), JSON.stringify(j.result?.usage), Date.now() - t0, 'ms'); if (process.env.LUMI_DEBUG === '2') console.log('ai>', JSON.stringify(String(j.result?.response ?? j.result?.choices?.[0]?.message?.content ?? '').slice(0, 300)));
  return j.result;
}

// 설정 › AI: 이번 달 사용량(어벤파 계정 하나의 한도)·부스터. 게이트웨이 GET /api/lumi/meter(구글 연결 토큰으로). 1분 캐시
// 답: {state, plan:'free', used, limit, boosted, canBoost, month} · 못 읽으면 {state, error}. state: blocked·dev·login·avenpa(위 aiState)
let meter = null, meterAt = 0;
async function aiUsage(fresh = false) {
  const state = aiState(); if (state !== 'avenpa') return { state };
  if (!fresh && meter && Date.now() - meterAt < 6e4) return { state, ...meter };
  try {
    const headers = { authorization: 'Bearer ' + glink.token }; if (AI_URL === LOGIN.replace(/\/$/, '')) Object.assign(headers, await osHeader());
    const r = await fetch(AI_URL + '/api/lumi/meter', { headers, signal: AbortSignal.timeout(8000) }), j = await r.json().catch(() => ({}));
    if (r.status === 401) return { state: 'login', error: 'login' };
    if (!r.ok || !(Number(j.limit) > 0)) return { state, error: 'unavailable' };
    meter = { plan: 'free', used: Math.max(0, Math.round(+j.used || 0)), limit: Math.round(+j.limit), boosted: !!j.boosted, canBoost: !!j.canBoost, month: String(j.month || '').slice(0, 7) }; meterAt = Date.now();
    return { state, ...meter };
  } catch { return { state, error: 'unavailable' }; }
}

export { AI_DEADLINE, TSCALE, run, aiState, aiUsage };
