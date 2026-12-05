// 이용약관·개인정보처리방침 동의. 네트워크는 www 의 버전 글 하나만, AI 는 안 부른다.
// 버전 = "YYYY-MM-DD"(시행일) 또는 같은 날 두 번째부터 "YYYY-MM-DD.N". 지금 버전 = 이 파일의 LEGAL_VERSION(업데이트가 가져온 것)과 www 에서 받아 둔 것(DATA/legal.json) 중 새것.
// 동의 = setup.json 의 termsV(동의한 버전)·termsAt(초). 옛 동의(49c34bb 의 setup.terms = true, 버전 없음)는 버전이 없으니 한 번 더 묻는다.
// 기기(LUMI_HOME)에서만 막는다: 동의 전엔 AI(gateway.mjs run1)·말·목소리 길(server.mjs)이 거절하고, 화면(lumi-face·웹 화면)이 동의 판을 띄운다.
// 이 파일은 core.mjs 만 import 한다(google·gateway·files·server 가 이걸 쓴다).
import path from 'node:path';
import { DATA, HOME, L, lang, fcached, put, setupJ } from './core.mjs';

export const LEGAL_VERSION = '2026-11-21'; // www src/lib/legal.ts 의 version 과 같게(www 를 바꾸면 기기는 받아 온 값으로 먼저 알고, 다음 업데이트에서 여기를 올린다)
const LEGAL_URL = process.env.LUMI_LEGAL_URL ?? 'https://www.avenpa.com/legal/version.json'; // 시험·개발은 LUMI_LEGAL_URL= (빈 값) 으로 끈다
export const TERMS_URL = { ko: 'https://www.avenpa.com/terms/', en: 'https://www.avenpa.com/en/terms/' }, PRIVACY_URL = { ko: 'https://www.avenpa.com/privacy/account/', en: 'https://www.avenpa.com/en/privacy/account/' }; // 받아 온 글의 주소는 안 쓴다(QR 에는 늘 이 주소)

const V_RE = /^(\d{4}-\d{2}-\d{2})(?:\.(\d{1,3}))?$/;
const parts = v => { const m = V_RE.exec(String(v ?? '')); return m ? [m[1], m[2] ? +m[2] : 1] : null; };
export const validV = v => !!parts(v);
/** 버전 비교: 날짜 먼저, 그다음 .N(없으면 1). 형식이 틀린 값은 가장 오래된 것 */
export function cmpV(a, b) {
  const x = parts(a), y = parts(b);
  if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
  return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1];
}
const FILE = () => path.join(DATA, 'legal.json');
const fetched = () => fcached(FILE(), t => { try { const j = JSON.parse(t || '{}'); return validV(j.version) ? j.version : ''; } catch { return ''; } });
/** 지금 시행 중인 버전: 기기에 든 것과 받아 둔 것 중 새것 */
export const legalNow = () => { const f = fetched(); return f && cmpV(f, LEGAL_VERSION) > 0 ? f : LEGAL_VERSION; };
/** 동의가 필요한가: 기기에서, 동의한 버전이 없거나 지금 것보다 옛것이면 */
export const needTerms = (s = setupJ()) => !!HOME && !(validV(s.termsV) && cmpV(s.termsV, legalNow()) >= 0);
const dateOf = v => { const [d] = parts(v) || ['']; const [y, m, day] = d.split('-').map(Number); return !y ? '' : L(`${y}년 ${m}월 ${day}일`, `${day} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`); };
export const termsMsg = () => L('이용약관·개인정보처리방침에 동의해야 쓸 수 있어요. 로봇 화면에서 동의해 주세요.', 'Please agree to the Terms and Privacy Policy on the robot screen first.');
/** 동의 전에 막는 오류(server.mjs 는 403 {error, terms:true} 로 답한다) */
export const termsErr = () => Object.assign(new Error(termsMsg()), { code: 403, terms: true });

/** GET /api/terms: 화면이 동의 판을 띄울지와 그 글. first = 한 번도 동의한 적 없음(처음 동의) */
export function termsStatus() {
  const s = setupJ(), v = legalNow(), en = lang() === 'en';
  return { need: needTerms(s), version: v, date: dateOf(v), agreed: validV(s.termsV) ? s.termsV : null, first: !s.terms && !validV(s.termsV), terms: TERMS_URL[en ? 'en' : 'ko'], privacy: PRIVACY_URL[en ? 'en' : 'ko'] };
}
/** POST /api/terms {agree: 버전}: 화면에 보인 그 버전(= 지금 것)일 때만 남긴다. 그 사이 또 바뀌었으면 409 와 새 상태 */
export function termsAgree(v, now = Date.now()) {
  if (!validV(v) || cmpV(v, legalNow()) !== 0) return { code: 409, o: { error: L('그 사이 약관이 또 바뀌었어요. 다시 확인해 주세요.', 'The terms changed again. Please check them once more.'), ...termsStatus() } };
  const f = path.join(DATA, 'setup.json'), s = { ...setupJ(), terms: true, termsV: v, termsAt: Math.floor(now / 1000) };
  put(f, JSON.stringify(s));
  return { code: 200, o: { ok: true, ...termsStatus(), termsV: s.termsV, termsAt: s.termsAt } };
}
/** 화면(face·웹)이 setup.json 을 통째로 다시 쓸 때(files.mjs dataPut): 읽어 둔 옛 setup 에 동의가 없어도 이미 남은 동의를 지우거나 옛 버전으로 되돌리지 않는다 */
export function keepTerms(incoming, cur = setupJ()) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return incoming;
  if (validV(cur.termsV) && !(validV(incoming.termsV) && cmpV(incoming.termsV, cur.termsV) >= 0)) { incoming.termsV = cur.termsV; incoming.termsAt = cur.termsAt; }
  if (cur.terms && !incoming.terms) incoming.terms = true;
  return incoming;
}

/** www 의 버전 글을 받아 둔다(켠 뒤 90초, 그 뒤 6시간마다). 못 받으면 받아 둔 것·기기에 든 것 그대로. 형식이 틀리거나 옛 버전이면 무시 */
export async function legalCheck() {
  if (!HOME || !LEGAL_URL) return null;
  try {
    const r = await fetch(LEGAL_URL, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const v = String((await r.json().catch(() => ({}))).version || '');
    if (!validV(v)) return null;
    if (v !== fetched()) put(FILE(), JSON.stringify({ version: v, at: Date.now() }));
    return v;
  } catch { return null; }
}
export function startLegal() {
  if (!HOME || !LEGAL_URL) return;
  setTimeout(legalCheck, 90e3).unref(); setInterval(legalCheck, 6 * 3600e3).unref();
}
