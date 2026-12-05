import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { DATA, read, L, oops, put } from './core.mjs';

// ---- 라이선스(OS 유료): 로봇은 키를 갖지 않는다. 폰이 구글 연결 QR 중에 키를 넣으면 서버가 이 기기를 등록하고 instance 만 알려 준다(DATA/license.json).
// 기기는 기기 키(ed25519, DATA/device.key)로 "나는 그 instance 의 기기"임을 증명해 1시간짜리 토큰(os.<exp>.<ent>.<inst>.<sig>)을 받고, 업데이트(Authorization)·AI·구글(x-lumi-os)에 붙인다.
// 개인키는 이 파일 밖으로(API 응답·/api/sys·동기화·백업) 나가지 않는다. 진짜 잠금은 서버(토큰 발급·업데이트 내려받기)고, 기기 화면의 확인은 우회될 수 있다.
const OSAPI = (process.env.LUMI_OS_API || 'https://lumi.avenpa.com').replace(/\/$/, ''); // PUBLIC 은 Access 뒤일 수 있어 따로(기본은 소개 사이트 Worker = 업데이트 주소와 같은 곳)
const DKF = () => path.join(DATA, 'device.key'), LICF = () => path.join(DATA, 'license.json');
const LIC = { tok: null, p: null, retry: 0, bad: null, need: false }; // tok: {token, inst, exp(ms)}, p: 받는 중, retry: 이 때까지 다시 안 묻는다, bad: 서버가 거절한 이유(invalid|device), need: 폰으로 키를 다시 넣어야 함
let DEV = null;
function hwFp() { // 기기 고유 문자열(machine-id + CPU 일련번호 + 첫 MAC) 해시 앞 32자. 읽을 수 없는 건 빈 글자
  const nics = os.networkInterfaces(), mac = Object.keys(nics).sort().filter(n => !/^(lo|docker|veth|br-|virbr|tun|tap|enx|usb)/.test(n)).map(n => nics[n].find(a => !a.internal && a.mac && a.mac !== '00:00:00:00:00:00')?.mac).find(Boolean) || '';
  const serial = /^Serial\s*:\s*(\S+)/m.exec(read('/proc/cpuinfo') || '')?.[1] || '';
  return crypto.createHash('sha256').update([read('/etc/machine-id') || '', serial, mac].join('\n')).digest('hex').slice(0, 32);
}
function device() { // {key(개인키 객체), pub(원본 32바이트 base64url), fp}. 처음이면 만들어 0600 으로 저장
  if (DEV) return DEV;
  let key; try { key = crypto.createPrivateKey(fs.readFileSync(DKF(), 'utf8')); fs.chmodSync(DKF(), 0o600); } catch {}
  if (!key) {
    key = crypto.generateKeyPairSync('ed25519').privateKey;
    try { put(DKF(), key.export({ type: 'pkcs8', format: 'pem' }), 0o600); } catch (e) { console.error('device key not saved:', e.code || 'error'); } // 못 써도 이번 실행 동안은 쓴다
  }
  return DEV = { key, pub: crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64url'), fp: hwFp() };
}
const LINST = /^[0-9a-f-]{8,64}$/i, LENT = /^os-[1-9]\d?$/;
function licRead() { try { const j = JSON.parse(read(LICF()) || 'null'); return j && LINST.test(j.instance) && LENT.test(j.ent) ? { instance: j.instance, ent: j.ent } : null; } catch { return null; } }
function licSave(instance, ent) { // 중계가 알려 준 등록 결과. 없으면(중계가 아직 라이선스를 안 물을 때) 아무것도 안 한다
  if (!LINST.test(instance) || !LENT.test(ent)) return false;
  put(LICF(), JSON.stringify({ instance, ent }), 0o600);
  Object.assign(LIC, { tok: null, retry: 0, bad: null, need: false }); return true;
}
const licInfo = () => { const l = licRead(); return { ok: !!l && !LIC.bad, ent: l?.ent || null, instance8: l ? l.instance.slice(0, 8) : null, ...(LIC.bad ? { bad: LIC.bad } : {}) }; }; // 키·기기 키·fp 는 내보내지 않는다
const licMsg = code => code === 'generation' ? L('큰 업데이트는 새로 구매해야 해요', 'A major update has to be purchased again')
  : code === 'invalid' ? L('라이선스를 쓸 수 없어요(해지·환불됐거나 잘못된 키). 폰으로 구글 연결 QR을 다시 열어 키를 입력해 주세요.', 'This license cannot be used (cancelled, refunded or wrong key). Open the Google-connect QR on your phone again and enter your key.')
  : code === 'device' ? L('이 기기는 라이선스에 등록된 기기와 달라요. 폰으로 구글 연결 QR을 다시 열어 키를 입력해 주세요.', 'This device does not match the one registered for the license. Open the Google-connect QR on your phone again and enter your key.')
  : L('라이선스 확인이 필요해요. 설정 › 구글 계정에서 QR을 열고, 폰에서 구매한 키를 넣어 주세요.', 'A license check is needed. Open the QR in Settings › Google account and enter your purchase key on your phone.');
const osHeader = async () => { const t = await osToken(); return t ? { 'x-lumi-os': t } : {}; }; // 라이선스 토큰이 있으면 붙일 헤더(릴레이 /api/dev/*·로그인 게이트웨이가 봉인 구글 토큰을 풀 때 확인)
const licFail = () => { LIC.tok = null; LIC.need = true; }; // 서버가 토큰을 거절: 다음 호출에서 새로 받아 본다 + QR 을 다시 띄워 키를 넣을 수 있게
const tokExp = (token, expires) => { // 토큰 안 exp(초) > 응답 expires(절대 초 또는 남은 초) > 1시간
  const sec = x => x > 1e11 ? x : x * 1000, e = +String(token).split('.')[1];
  return e > 1e9 ? sec(e) : expires > 1e9 ? sec(+expires) : Date.now() + (expires > 0 ? +expires : 3600) * 1000;
};
async function osToken(fresh) { // 라이선스 토큰(없으면 null). 만료 5분 전까지 캐시, 못 받으면(네트워크) 아직 유효한 옛 토큰, fresh = 401 뒤 새로
  const l = licRead(); if (!l) return null;
  const c = LIC.tok?.inst === l.instance && LIC.tok.exp > Date.now() ? LIC.tok : null;
  if (!fresh && c && c.exp - 3e5 > Date.now()) return c.token;
  if (!fresh && Date.now() < LIC.retry) return c?.token || null; // 방금 실패했으면 잠깐 쉰다(AI 한 번마다 서버를 두드리지 않게)
  return (LIC.p ||= (async () => {
    try {
      const d = device(), ts = Math.floor(Date.now() / 1000), proof = crypto.sign(null, Buffer.from(`lumi-os-token\n${l.instance}\n${ts}\n${d.fp}`), d.key).toString('base64');
      const r = await fetch(OSAPI + '/api/os/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ instance: l.instance, ts, fp: d.fp, proof }), signal: AbortSignal.timeout(10000) });
      const j = await r.json().catch(() => ({}));
      if (r.ok && /^os\.[\w.-]+$/.test(String(j.token))) { LIC.tok = { token: j.token, inst: l.instance, exp: tokExp(j.token, j.expires) }; LIC.bad = null; LIC.retry = 0; return j.token; }
      if (r.status === 403 && (j.code === 'invalid' || j.code === 'device')) { LIC.bad = j.code; LIC.tok = null; LIC.need = true; LIC.retry = Date.now() + 5 * 60e3; return null; }
    } catch {} // 네트워크: 옛 토큰이 아직 유효하면 그걸로
    LIC.retry = Date.now() + 30e3; return c?.token || null;
  })().finally(() => LIC.p = null));
}
async function osFetch(url, ms, auth = true) { // 업데이트 서버 요청 한 번: 라이선스 토큰을 붙이고, 401(없음·만료)이면 새 토큰으로 딱 한 번 더
  for (let i = 0; ; i++) {
    const t = auth ? await osToken(i > 0) : null;
    const r = await fetch(url, { headers: t ? { authorization: 'Bearer ' + t } : {}, signal: AbortSignal.timeout(ms) });
    if (r.status === 401 && !i && auth && licRead()) continue;
    return r;
  }
}
async function licReject(r) { // 업데이트 서버가 라이선스로 거절(401·403 {code})했으면 그 사유를 오류로. 아니면 null
  const j = await r.clone().json().catch(() => ({}));
  if (r.status === 401 || (r.status === 403 && j.code)) { if (j.code === 'invalid' || j.code === 'device') LIC.need = true; return oops(licMsg(j.code), 403); }
  return null;
}

export { osHeader, licFail, licMsg, LIC, licSave, licInfo, osFetch, licReject, device };
