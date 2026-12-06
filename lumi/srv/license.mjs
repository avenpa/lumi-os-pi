import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DATA, read, L, oops, put } from './core.mjs';

// ---- License (paid OS): the robot never holds a key. When the phone enters a key during the Google-link QR, the server registers this device and tells it only the instance (DATA/license.json).
// The device proves "I am a device of that instance" with its device key (ed25519, DATA/device.key), receives a 1-hour token (os.<exp>.<ent>.<inst>.<sig>), and attaches it to updates (Authorization), AI and Google (x-lumi-os).
// The private key never leaves this file (API responses, /api/sys, sync, backup). The real lock is on the server (token issue, update download); the check on the device screen can be bypassed.
const OSAPI = (process.env.LUMI_OS_API || 'https://lumi.avenpa.com').replace(/\/$/, ''); // PUBLIC may sit behind Access, so this is separate (default: the intro site Worker, same as the update address)
const DKF = () => path.join(DATA, 'device.key'),
  LICF = () => path.join(DATA, 'license.json');
const LIC = { tok: null, p: null, retry: 0, bad: null, need: false }; // tok: {token, inst, exp(ms)}, p: in-flight request, retry: do not ask again until then, bad: reason the server refused (invalid|device), need: the phone must enter a key again
let DEV = null;
function hwFp() {
  // device-unique string (machine-id + CPU serial + first MAC), first 32 chars of the hash. Unreadable parts are empty
  const nics = os.networkInterfaces(),
    mac =
      Object.keys(nics)
        .sort()
        .filter(n => !/^(lo|docker|veth|br-|virbr|tun|tap|enx|usb)/.test(n))
        .map(n => nics[n].find(a => !a.internal && a.mac && a.mac !== '00:00:00:00:00:00')?.mac)
        .find(Boolean) || '';
  const serial = /^Serial\s*:\s*(\S+)/m.exec(read('/proc/cpuinfo') || '')?.[1] || '';
  return crypto
    .createHash('sha256')
    .update([read('/etc/machine-id') || '', serial, mac].join('\n'))
    .digest('hex')
    .slice(0, 32);
}
function device() {
  // {key (private key object), pub (raw 32 bytes, base64url), fp}. Created and saved with mode 0600 on first use
  if (DEV) return DEV;
  let key;
  try {
    key = crypto.createPrivateKey(fs.readFileSync(DKF(), 'utf8'));
    fs.chmodSync(DKF(), 0o600);
  } catch {}
  if (!key) {
    key = crypto.generateKeyPairSync('ed25519').privateKey;
    try {
      put(DKF(), key.export({ type: 'pkcs8', format: 'pem' }), 0o600);
    } catch (e) {
      console.error('device key not saved:', e.code || 'error');
    } // if it cannot be saved, it is still used for this run
  }
  return (DEV = {
    key,
    pub: crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64url'),
    fp: hwFp(),
  });
}
const LINST = /^[0-9a-f-]{8,64}$/i,
  LENT = /^os-[1-9]\d?$/;
function licRead() {
  try {
    const j = JSON.parse(read(LICF()) || 'null');
    return j && LINST.test(j.instance) && LENT.test(j.ent) ? { instance: j.instance, ent: j.ent } : null;
  } catch {
    return null;
  }
}
function licSave(instance, ent) {
  // the registration result from the relay. Does nothing if absent (the relay does not ask for licenses yet)
  if (!LINST.test(instance) || !LENT.test(ent)) return false;
  put(LICF(), JSON.stringify({ instance, ent }), 0o600);
  Object.assign(LIC, { tok: null, retry: 0, bad: null, need: false });
  return true;
}
const licInfo = () => {
  const l = licRead();
  return {
    ok: !!l && !LIC.bad,
    ent: l?.ent || null,
    instance8: l ? l.instance.slice(0, 8) : null,
    ...(LIC.bad ? { bad: LIC.bad } : {}),
  };
}; // never expose the key, device key or fp
const licMsg = code =>
  code === 'generation'
    ? L('큰 업데이트는 새로 구매해야 해요', 'A major update has to be purchased again')
    : code === 'invalid'
      ? L(
          '라이선스를 쓸 수 없어요(해지·환불됐거나 잘못된 키). 폰으로 구글 연결 QR을 다시 열어 키를 입력해 주세요.',
          'This license cannot be used (cancelled, refunded or wrong key). Open the Google-connect QR on your phone again and enter your key.'
        )
      : code === 'device'
        ? L(
            '이 기기는 라이선스에 등록된 기기와 달라요. 폰으로 구글 연결 QR을 다시 열어 키를 입력해 주세요.',
            'This device does not match the one registered for the license. Open the Google-connect QR on your phone again and enter your key.'
          )
        : L(
            '라이선스 확인이 필요해요. 설정 › 구글 계정에서 QR을 열고, 폰에서 구매한 키를 넣어 주세요.',
            'A license check is needed. Open the QR in Settings › Google account and enter your purchase key on your phone.'
          );
const osHeader = async () => {
  const t = await osToken();
  return t ? { 'x-lumi-os': t } : {};
}; // header to attach when a license token exists (the relay's /api/dev/* and the login gateway check it when opening the sealed Google token)
const licFail = () => {
  LIC.tok = null;
  LIC.need = true;
}; // the server refused the token: fetch a new one on the next call, and show the QR again so a key can be entered
const tokExp = (token, expires) => {
  // exp inside the token (s) > response expires (absolute s or seconds left) > 1 hour
  const sec = x => (x > 1e11 ? x : x * 1000),
    e = +String(token).split('.')[1];
  return e > 1e9 ? sec(e) : expires > 1e9 ? sec(+expires) : Date.now() + (expires > 0 ? +expires : 3600) * 1000;
};
async function osToken(fresh) {
  // license token (null if none). Cached until 5 minutes before expiry; if it cannot be fetched (network), a still-valid old token; fresh = after a 401
  const l = licRead();
  if (!l) return null;
  const c = LIC.tok?.inst === l.instance && LIC.tok.exp > Date.now() ? LIC.tok : null;
  if (!fresh && c && c.exp - 3e5 > Date.now()) return c.token;
  if (!fresh && Date.now() < LIC.retry) return c?.token || null; // just failed: pause briefly (do not hit the server on every AI call)
  return (LIC.p ||= (async () => {
    try {
      const d = device(),
        ts = Math.floor(Date.now() / 1000),
        proof = crypto
          .sign(null, Buffer.from(`lumi-os-token\n${l.instance}\n${ts}\n${d.fp}`), d.key)
          .toString('base64');
      const r = await fetch(OSAPI + '/api/os/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ instance: l.instance, ts, fp: d.fp, proof }),
        signal: AbortSignal.timeout(10000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && /^os\.[\w.-]+$/.test(String(j.token))) {
        LIC.tok = { token: j.token, inst: l.instance, exp: tokExp(j.token, j.expires) };
        LIC.bad = null;
        LIC.retry = 0;
        return j.token;
      }
      if (r.status === 403 && (j.code === 'invalid' || j.code === 'device')) {
        LIC.bad = j.code;
        LIC.tok = null;
        LIC.need = true;
        LIC.retry = Date.now() + 5 * 60e3;
        return null;
      }
    } catch {} // network error: use the old token if it is still valid
    LIC.retry = Date.now() + 30e3;
    return c?.token || null;
  })().finally(() => (LIC.p = null)));
}
async function osFetch(url, ms, auth = true) {
  // one update-server request: attach the license token, and on 401 (missing or expired) retry exactly once with a new token
  for (let i = 0; ; i++) {
    const t = auth ? await osToken(i > 0) : null;
    const r = await fetch(url, { headers: t ? { authorization: 'Bearer ' + t } : {}, signal: AbortSignal.timeout(ms) });
    if (r.status === 401 && !i && auth && licRead()) continue;
    return r;
  }
}
async function licReject(r) {
  // if the update server refused for license reasons (401/403 {code}), turn the reason into an error; otherwise null
  const j = await r
    .clone()
    .json()
    .catch(() => ({}));
  if (r.status === 401 || (r.status === 403 && j.code)) {
    if (j.code === 'invalid' || j.code === 'device') LIC.need = true;
    return oops(licMsg(j.code), 403);
  }
  return null;
}

export { osHeader, licFail, licMsg, LIC, licSave, licInfo, osFetch, licReject, device };
