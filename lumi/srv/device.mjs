import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { createConnection } from 'node:net';
import { sh, VAR, oops, L, read, DATA, put } from './core.mjs';
import { aiState } from './gateway.mjs';
import { sys } from './system.mjs';

let nmAsk; // nmcli --ask 로 비밀번호를 넣을 수 있나: 아직 모름(undefined) · 됨(true) · 안 됨(false = 인자로)
const nm = async (...a) => (await sh('nmcli', ['-t', ...a])).split('\n').filter(Boolean).map(l => l.split(/(?<!\\):/).map(f => f.replace(/\\(.)/g, '$1'))); // -t: ":" 로 나누고 "\:" 는 글자
async function net() {
  const devs = await nm('-f', 'DEVICE,TYPE,STATE,CONNECTION', 'dev').catch(() => null);
  if (!devs) return { nm: false };
  const wifi = devs.some(d => d[1] === 'wifi'), on = devs.find(d => d[2] === 'connected'), seen = new Map();
  for (const [use, ssid, sig, sec] of wifi ? await nm('-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'dev', 'wifi', 'list').catch(() => []) : [])
    if (ssid && !seen.has(ssid)) seen.set(ssid, { ssid, signal: +sig, secure: !!sec && sec !== '--', on: use === '*' }); // 같은 이름은 신호 센 것 하나(nmcli 가 센 순서로 준다)
  return { nm: true, wifi, conn: on ? { type: on[1] === 'wifi' ? 'wifi' : 'wired', name: on[3] } : null, list: [...seen.values()] };
}
// SSH: 켜기·키는 root 도우미(관리자 비밀번호 소켓의 sshon/sshoff/sshstat)가 맡는다. 서버는 넣을 공개키만 잠깐 들고 있다(VAR/ssh-key.pub, sshd 는 안 읽는다).
// 전에는 서버가 ~/.ssh/authorized_keys 를 쓰고 polkit 으로 ssh 를 켰다: lumi 권한의 아무 프로세스나 키를 넣고 켤 수 있었다(14차 보안)
const KEYS = path.join(os.homedir(), '.ssh', 'authorized_keys'), PEND = () => path.join(VAR, 'ssh-key.pub');
const KEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+) [A-Za-z0-9+/=]{40,}( [^\r\n\t]{0,100})?$/;
async function dev(j) { // 개발자: SSH(공개키만) 켜고 끄기. 켜기는 관리자 비밀번호가 있어야
  if (j.key !== undefined) {
    const k = String(j.key).trim();
    if (k && !KEY_RE.test(k)) throw oops(L('공개키 형식이 아니에요', 'That does not look like a public key'), 400);
    if (k) put(PEND(), k + '\n', 0o600); else fs.rmSync(PEND(), { force: true });
  }
  if (j.ssh === false) await passwd('sshoff');
  if (j.ssh === true) {
    const pw = String(j.pw || ''); if (/[\t\r\n]/.test(pw)) throw oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403);
    const r = await passwd(`sshon ${pw}\t${(read(PEND()) || '').trim()}`);
    if (r === 'none') throw oops(L('SSH는 관리자 비밀번호가 있어야 켤 수 있어요. SD 카드 lumi.conf에 ADMIN_HASH를 적어 주세요', 'SSH needs an admin password. Put ADMIN_HASH in lumi.conf on the SD card'), 409);
    if (r === 'wrong') throw oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403);
    if (r === 'busy') throw oops(L('여러 번 틀렸어요. 잠시 뒤에 다시 해 주세요(틀릴수록 더 오래 기다려요)', 'Too many tries. Try again later (each wrong try makes the wait longer)'), 429);
    if (r === 'nokey') throw oops(L('공개키를 먼저 넣어 주세요', 'Please add a public key first'), 400);
    if (r === 'badkey') throw oops(L('공개키 형식이 아니에요', 'That does not look like a public key'), 400);
    if (r !== 'ok') throw oops(L('SSH를 켜지 못했어요', 'I could not turn on SSH'), 500);
    fs.rmSync(PEND(), { force: true });
  }
  return devInfo();
}
const devInfo = async () => { const [st, t] = (await passwd('sshstat').catch(() => 'off -')).split(' '), pend = (read(PEND()) || '').split(' ')[0]; // key: 넣어 둔(아직 안 켠) 키가 먼저, 없으면 root 가 깐 키의 종류
  return { ssh: st === 'on', key: pend || (t && t !== '-' ? t : ''), ai: aiState(), ip: sys().ip }; };
async function factory() { // 공장 초기화: 데이터·키·화면 기록·Wi‑Fi 를 지우고 다시 켠다(앱 버전은 그대로)
  const pst = await passwd('status').catch(() => fs.existsSync(PASSWD) ? 'down' : null); // 도우미 소켓이 있는데 답이 없으면(죽음·시간 초과) 비밀번호가 없는 것으로 치지 않는다
  if (pst === 'down') throw oops(L('관리자 비밀번호를 확인하지 못했어요. 잠시 뒤 다시 해 주세요', 'I could not check the admin password. Try again in a moment'), 503);
  if (pst === 'set') throw oops(L('관리자 비밀번호가 아직 있어요. 설정에서 비밀번호를 먼저 지워 주세요', 'The admin password is still set. Remove it in Settings first'), 409); // 화면이 /api/admin/clear 를 먼저 부르지만 서버도 확인한다(도우미가 없는 기기는 그대로 진행)
  for (const [name, type] of await nm('-f', 'NAME,TYPE', 'con', 'show').catch(() => [])) if (type === '802-11-wireless') await sh('nmcli', ['con', 'delete', 'id', name]).catch(() => {});
  for (const n of fs.readdirSync(VAR)) if (n !== 'bad') fs.rmSync(path.join(VAR, n), { recursive: true, force: true });
  fs.rmSync(KEYS, { force: true }); await passwd('sshreset').catch(() => {}); for (const d of [DATA, path.join(VAR, 'music'), path.join(VAR, 'photos')]) fs.mkdirSync(d, { recursive: true }); // 처음 산 상태처럼 빈 음악·사진 폴더는 둔다(os/customize.sh)
  setTimeout(() => sh('systemctl', ['reboot']).catch(e => console.error('reboot', e.message)), 500);
  return {};
}
// 관리자(sudo) 비밀번호: root 도우미(os/, lumi 만 접속)에 한 줄 보내고 한 줄 받는다. "status" -> set|none, "set <pw>" -> ok|exists|bad. 비밀번호는 로그에 안 남긴다
const PASSWD = process.env.LUMI_PASSWD || '/run/lumi-passwd.sock';
const passwd = (line, ms = 10000) => new Promise((ok, no) => { // ms: 기다리는 시간(set 은 화면을 누르고 있는 것을 기다려서 30초)
  let out = '', gone = false; const s = createConnection(PASSWD, () => s.write(line + '\n')).setTimeout(ms, () => s.destroy());
  s.on('data', d => { out += d; if (out.includes('\n')) s.destroy(); }).on('error', e => { gone = e.code === 'ENOENT'; })
    // 소켓이 없으면 이 OS 엔 도우미가 없는 것(501). 답 없이 닫히거나 시간이 다 되면(부하·막 켜는 중) 잠깐 안 되는 것(503): 화면이 "정할 수 없어요"로 굳히지 않고 다시 묻는다
    .on('close', () => out ? ok(out.split('\n')[0].trim()) : no(gone ? oops(L('관리자 비밀번호 도우미가 없어요', 'The admin password helper is missing'), 501) : oops(L('지금은 확인하지 못했어요. 잠시 뒤 다시 해 주세요', 'Could not check right now. Please try again in a moment'), 503)));
});

// Wi‑Fi 연결 {ssid, pass}. 비밀번호는 명령 인자가 아니라 표준 입력으로(nmcli --ask): 인자는 연결하는 동안 ps·/proc/*/cmdline 으로 기기 안 다른 프로그램에 보인다.
// --ask 가 입력을 못 읽는 nmcli 는 '비밀번호가 틀림'과 같은 오류가 나서 둘을 가를 수 없다. 그래서 인자로 다시 해 보기는 기본으로 끈다(LUMI_WIFI_ARGV=1 로 켠 기기만: 한 번 --ask 로 된 적이 없을 때 한 번, 된 뒤론 안 씀)
// hidden: 이름을 안 알리는 Wi‑Fi(목록에 안 보임): 이름을 직접 받아 nmcli 가 그 이름으로 찾아 붙는다(hidden yes)
async function wifiJoin(j) {
  const ssid = String(j.ssid || ''), pass = String(j.pass || ''), hid = j.hidden === true ? ['hidden', 'yes'] : [];
  if (!ssid.trim()) throw oops(L('Wi‑Fi 이름을 넣어 주세요', 'Please enter the Wi-Fi name'), 400);
  if (Buffer.byteLength(ssid) > 32 || pass.length > 63) throw oops(L('이름이나 비밀번호가 너무 길어요', 'The name or password is too long'), 400);
  if (/[\r\n]/.test(pass + ssid)) throw oops(L('줄바꿈은 쓸 수 없어요', 'Line breaks are not allowed'), 400);
  const viaArg = () => sh('nmcli', ['dev', 'wifi', 'connect', ssid, 'password', pass, ...hid], 45000), viaAsk = () => sh('nmcli', ['--ask', 'dev', 'wifi', 'connect', ssid, ...hid], 45000, pass ? pass + '\n' : '');
  const badPass = e => /secrets|password|802-1x/i.test(e.message);
  await (!pass || nmAsk !== false ? viaAsk().then(() => { if (pass) nmAsk = true; }, e => { if (!pass || nmAsk || !badPass(e) || process.env.LUMI_WIFI_ARGV !== '1') throw e; return viaArg().then(() => { nmAsk = false; }); }) : viaArg()) // 인자로 다시 해 보기는 LUMI_WIFI_ARGV=1 일 때만(비밀번호가 진짜 틀린 때도 같은 오류라 구분이 안 돼, 틀린 비밀번호가 매번 ps 에 남았다)
    .catch(e => { throw oops(badPass(e) ? L('비밀번호가 맞지 않아요', 'The password is not correct') : /No network/i.test(e.message) ? (hid.length ? L('그 이름의 Wi‑Fi를 못 찾았어요. 이름을 다시 봐 주세요(대소문자도)', 'I could not find a Wi-Fi with that name. Check the name (capitals too)') : L('그 Wi‑Fi가 안 보여요', 'I cannot see that Wi-Fi network')) : L('연결하지 못했어요', 'I could not connect')); });
  return net();
}
// 진짜 화면 밝기(백라이트). 없거나 쓸 권한이 없으면 501 -> 화면에서 어둡게 칠하는 걸로 대신
const backlight = () => { const dir = fs.existsSync('/sys/class/backlight') && fs.readdirSync('/sys/class/backlight')[0]; return dir ? `/sys/class/backlight/${dir}/` : null; };
function briSet(text) {
  const b = backlight(), no = () => oops(L('밝기를 바꿀 수 없어요', 'I cannot change the brightness'), 501);
  if (!b) throw no();
  try { const v = Math.min(100, Math.max(5, +JSON.parse(text).v || 100)); fs.writeFileSync(b + 'brightness', String(Math.round(+read(b + 'max_brightness') * v / 100))); } catch { throw no(); }
  return {};
}
// 관리자 비밀번호 처음 정하기: root 도우미가 사람이 화면을 누르고 있는지 /dev/input 으로 직접 보고 나서야 정한다(서버가 뚫려도 못 정하게). 이미 있으면 못 바꾼다
async function adminSet(pw) {
  if (typeof pw !== 'string' || pw.length < 6 || pw.length > 64 || /[\x00-\x1f\x7f]/.test(pw)) throw oops(L('비밀번호는 6~64자로 해 주세요', 'The password must be 6 to 64 characters'), 400);
  const r = await passwd('set ' + pw, 45000); // 도우미는 25초까지 누름을 기다린다 + 켜는 데 걸리는 시간(바쁘면 몇 초): 30초로는 모자라 '도우미가 없어요'가 떴다. 소켓이 없으면 501, 답이 없으면 503
  if (r === 'ok') return { ok: true };
  if (r === 'exists') throw oops(L('이미 정해져 있어요', 'It is already set'), 409);
  if (r === 'notouch') throw oops(L('화면을 누르고 있지 않아서 정하지 않았어요', 'I did not set it because the screen was not being held'), 408);
  if (r === 'busy') throw oops(L('지금 다른 일을 하고 있어요. 잠시 뒤 다시 해 주세요', 'Busy right now. Please try again in a moment'), 429);
  if (r === 'limit') throw oops(L('오늘은 더 해 볼 수 없어요. 내일 다시 해 주세요', 'No more tries today. Please try again tomorrow'), 429); // 하루 5번(도우미)
  throw oops(L('이 기기에서는 정할 수 없어요', 'This device cannot set it'), 501); // bad: 위에서 길이·글자는 이미 거른 뒤라, 모르는 명령(옛 OS 는 *) bad)이거나 해시를 못 만든 것
}
async function adminClear(pw) {
  if (typeof pw !== 'string' || pw.length < 4 || pw.length > 64 || /[\x00-\x1f\x7f]/.test(pw)) throw oops(L('비밀번호는 4~64자로 해 주세요', 'The password must be 4 to 64 characters'), 400);
  const r = await passwd('clear ' + pw);
  if (r === 'busy') throw oops(L('여러 번 틀려서 잠깐 막혔어요. 몇 분 뒤에 다시 해 주세요', 'Too many wrong tries, so it is blocked for a moment. Please try again in a few minutes'), 429); // 도우미가 틀린 횟수로 막는 중
  if (r === 'ok' || r === 'none') return { ok: true }; // none: 원래 없음
  throw r === 'wrong' ? oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403) : oops(L('관리자 비밀번호를 못 지웠어요', 'I could not remove the admin password'), 501);
}
async function adminCheck(pw) { // 설정 잠금: 관리자 비밀번호가 맞는지만(지우지 않는다). 틀린 횟수 제한은 도우미가
  const no = () => oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403);
  if (typeof pw !== 'string' || !pw || pw.length > 64 || /[\x00-\x1f\x7f]/.test(pw)) throw no();
  const r = await passwd('check ' + pw);
  if (r === 'ok') return { ok: true };
  if (r === 'none') return { ok: true, none: true }; // 비밀번호가 없어졌다: 화면이 잠금을 푼다
  if (r === 'busy') throw oops(L('여러 번 틀려서 잠깐 막혔어요. 몇 분 뒤에 다시 해 주세요', 'Too many wrong tries, so it is blocked for a moment. Please try again in a few minutes'), 429);
  if (r === 'wrong') throw no();
  throw oops(L('이 OS 버전에서는 확인할 수 없어요', 'This OS version cannot check it'), 501); // bad: 옛 도우미(check 를 모름)
}
const adminInfo = async () => ({ set: await passwd('status') === 'set' });

export { net, wifiJoin, backlight, briSet, adminSet, adminClear, adminCheck, adminInfo, dev, devInfo, factory };
