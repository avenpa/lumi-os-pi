// Consent to the terms of service and privacy policy. The only network call is one version file on www; no AI.
// A version is "YYYY-MM-DD" (effective date), or "YYYY-MM-DD.N" from the second one on the same day. The current version is the newer of this file's LEGAL_VERSION (shipped with an update) and the one fetched from www (DATA/legal.json).
// Consent is termsV (agreed version) and termsAt (seconds) in setup.json. An old consent (setup.terms = true, no version) has no version, so it is asked once more.
// Enforced only on the device (LUMI_HOME): before consent, AI (gateway.mjs run1), speech and voice routes (server.mjs) refuse, and the screen (lumi-face, web UI) shows the consent panel.
// This file imports only core.mjs (google, gateway, files and server use this one).
import path from 'node:path';
import { DATA, HOME, L, lang, fcached, put, setupJ } from './core.mjs';

export const LEGAL_VERSION = '2026-11-21'; // keep equal to the version in the www legal source (a www change is first known to the device through the fetched value; bump this on the next update)
const LEGAL_URL = process.env.LUMI_LEGAL_URL ?? 'https://www.avenpa.com/legal/version.json'; // set LUMI_LEGAL_URL= (empty) to disable in tests and development
export const TERMS_URL = { ko: 'https://www.avenpa.com/terms/', en: 'https://www.avenpa.com/en/terms/' },
  PRIVACY_URL = { ko: 'https://www.avenpa.com/privacy/account/', en: 'https://www.avenpa.com/en/privacy/account/' }; // the address inside a fetched text is not used (the QR always uses these)

const V_RE = /^(\d{4}-\d{2}-\d{2})(?:\.(\d{1,3}))?$/;
const parts = v => {
  const m = V_RE.exec(String(v ?? ''));
  return m ? [m[1], m[2] ? +m[2] : 1] : null;
};
export const validV = v => !!parts(v);
/** Compare versions: date first, then .N (1 if absent). A malformed value counts as the oldest */
export function cmpV(a, b) {
  const x = parts(a),
    y = parts(b);
  if (!x || !y) return !x && !y ? 0 : !x ? -1 : 1;
  return x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : x[1] - y[1];
}
const FILE = () => path.join(DATA, 'legal.json');
const fetched = () =>
  fcached(FILE(), t => {
    try {
      const j = JSON.parse(t || '{}');
      return validV(j.version) ? j.version : '';
    } catch {
      return '';
    }
  });
/** The version in force: the newer of the one on the device and the fetched one */
export const legalNow = () => {
  const f = fetched();
  return f && cmpV(f, LEGAL_VERSION) > 0 ? f : LEGAL_VERSION;
};
/** Whether consent is needed: on a device, when no version was agreed or it is older than the current one */
export const needTerms = (s = setupJ()) => !!HOME && !(validV(s.termsV) && cmpV(s.termsV, legalNow()) >= 0);
const dateOf = v => {
  const [d] = parts(v) || [''];
  const [y, m, day] = d.split('-').map(Number);
  return !y
    ? ''
    : L(
        `${y}년 ${m}월 ${day}일`,
        `${day} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`
      );
};
export const termsMsg = () =>
  L(
    '이용약관·개인정보처리방침에 동의해야 쓸 수 있어요. 로봇 화면에서 동의해 주세요.',
    'Please agree to the Terms and Privacy Policy on the robot screen first.'
  );
/** Error that blocks before consent (server.mjs answers 403 {error, terms:true}) */
export const termsErr = () => Object.assign(new Error(termsMsg()), { code: 403, terms: true });

/** GET /api/terms: whether the UI should show the consent panel, and the text. first = never agreed before (first consent) */
export function termsStatus() {
  const s = setupJ(),
    v = legalNow(),
    en = lang() === 'en';
  return {
    need: needTerms(s),
    version: v,
    date: dateOf(v),
    agreed: validV(s.termsV) ? s.termsV : null,
    first: !s.terms && !validV(s.termsV),
    terms: TERMS_URL[en ? 'en' : 'ko'],
    privacy: PRIVACY_URL[en ? 'en' : 'ko'],
  };
}
/** POST /api/terms {agree: version}: recorded only if it is the version the UI showed (= the current one). If it changed meanwhile, 409 with the new state */
export function termsAgree(v, now = Date.now()) {
  if (!validV(v) || cmpV(v, legalNow()) !== 0)
    return {
      code: 409,
      o: {
        error: L(
          '그 사이 약관이 또 바뀌었어요. 다시 확인해 주세요.',
          'The terms changed again. Please check them once more.'
        ),
        ...termsStatus(),
      },
    };
  const f = path.join(DATA, 'setup.json'),
    s = { ...setupJ(), terms: true, termsV: v, termsAt: Math.floor(now / 1000) };
  put(f, JSON.stringify(s));
  return { code: 200, o: { ok: true, ...termsStatus(), termsV: s.termsV, termsAt: s.termsAt } };
}
/** When the UI rewrites all of setup.json (files.mjs dataPut): even if the old setup it read has no consent, never erase an existing consent or roll it back to an older version */
export function keepTerms(incoming, cur = setupJ()) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) return incoming;
  if (validV(cur.termsV) && !(validV(incoming.termsV) && cmpV(incoming.termsV, cur.termsV) >= 0)) {
    incoming.termsV = cur.termsV;
    incoming.termsAt = cur.termsAt;
  }
  if (cur.terms && !incoming.terms) incoming.terms = true;
  return incoming;
}

/** Fetch the www version file (90s after boot, then every 6 hours). If it fails, keep the fetched or on-device one. Malformed or older versions are ignored */
export async function legalCheck() {
  if (!HOME || !LEGAL_URL) return null;
  try {
    const r = await fetch(LEGAL_URL, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
    if (!r.ok) return null;
    const v = String((await r.json().catch(() => ({}))).version || '');
    if (!validV(v)) return null;
    if (v !== fetched()) put(FILE(), JSON.stringify({ version: v, at: Date.now() }));
    return v;
  } catch {
    return null;
  }
}
export function startLegal() {
  if (!HOME || !LEGAL_URL) return;
  setTimeout(legalCheck, 90e3).unref();
  setInterval(legalCheck, 6 * 3600e3).unref();
}
