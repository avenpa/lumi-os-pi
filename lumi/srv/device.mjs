import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { createConnection } from 'node:net';
import { sh, VAR, oops, L, read, DATA, put } from './core.mjs';
import { aiState } from './gateway.mjs';
import { sys } from './system.mjs';

let nmAsk; // Can nmcli take the password via --ask? Unknown (undefined) | yes (true) | no (false = use arguments)
const nm = async (...a) =>
  (await sh('nmcli', ['-t', ...a]))
    .split('\n')
    .filter(Boolean)
    .map(l => l.split(/(?<!\\):/).map(f => f.replace(/\\(.)/g, '$1'))); // -t: split on ":", and "\:" is a literal character
async function net() {
  const devs = await nm('-f', 'DEVICE,TYPE,STATE,CONNECTION', 'dev').catch(() => null);
  if (!devs) return { nm: false };
  const wifi = devs.some(d => d[1] === 'wifi'),
    on = devs.find(d => d[2] === 'connected'),
    seen = new Map();
  for (const [use, ssid, sig, sec] of wifi
    ? await nm('-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'dev', 'wifi', 'list').catch(() => [])
    : [])
    if (ssid && !seen.has(ssid)) seen.set(ssid, { ssid, signal: +sig, secure: !!sec && sec !== '--', on: use === '*' }); // For the same name keep the strongest signal (nmcli lists the strongest first)
  return {
    nm: true,
    wifi,
    conn: on ? { type: on[1] === 'wifi' ? 'wifi' : 'wired', name: on[3] } : null,
    list: [...seen.values()],
  };
}
// SSH: turning it on and the keys are handled by the root helper (sshon/sshoff/sshstat on the admin password socket). The server holds only the public key to insert, briefly (VAR/ssh-key.pub, which sshd does not read).
// The server used to write ~/.ssh/authorized_keys and enable ssh via polkit, which let any process with lumi privileges insert a key and turn it on.
const KEYS = path.join(os.homedir(), '.ssh', 'authorized_keys'),
  PEND = () => path.join(VAR, 'ssh-key.pub');
const KEY_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp\d+) [A-Za-z0-9+/=]{40,}( [^\r\n\t]{0,100})?$/;
async function dev(j) {
  // Developer mode: SSH on/off (public key only). Turning it on requires the admin password.
  if (j.key !== undefined) {
    const k = String(j.key).trim();
    if (k && !KEY_RE.test(k)) throw oops(L('공개키 형식이 아니에요', 'That does not look like a public key'), 400);
    if (k) put(PEND(), k + '\n', 0o600);
    else fs.rmSync(PEND(), { force: true });
  }
  if (j.ssh === false) await passwd('sshoff');
  if (j.ssh === true) {
    const pw = String(j.pw || '');
    if (/[\t\r\n]/.test(pw)) throw oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403);
    const r = await passwd(`sshon ${pw}\t${(read(PEND()) || '').trim()}`);
    if (r === 'none')
      throw oops(
        L(
          'SSH는 관리자 비밀번호가 있어야 켤 수 있어요. SD 카드 lumi.conf에 ADMIN_HASH를 적어 주세요',
          'SSH needs an admin password. Put ADMIN_HASH in lumi.conf on the SD card'
        ),
        409
      );
    if (r === 'wrong') throw oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403);
    if (r === 'busy')
      throw oops(
        L(
          '여러 번 틀렸어요. 잠시 뒤에 다시 해 주세요(틀릴수록 더 오래 기다려요)',
          'Too many tries. Try again later (each wrong try makes the wait longer)'
        ),
        429
      );
    if (r === 'nokey') throw oops(L('공개키를 먼저 넣어 주세요', 'Please add a public key first'), 400);
    if (r === 'badkey') throw oops(L('공개키 형식이 아니에요', 'That does not look like a public key'), 400);
    if (r !== 'ok') throw oops(L('SSH를 켜지 못했어요', 'I could not turn on SSH'), 500);
    fs.rmSync(PEND(), { force: true });
  }
  return devInfo();
}
const devInfo = async () => {
  const [st, t] = (await passwd('sshstat').catch(() => 'off -')).split(' '),
    pend = (read(PEND()) || '').split(' ')[0]; // key: the inserted (not yet enabled) key first, otherwise the type of the key root installed
  return { ssh: st === 'on', key: pend || (t && t !== '-' ? t : ''), ai: aiState(), ip: sys().ip };
};
async function factory() {
  // Factory reset: wipe data, keys, screen history and Wi-Fi, then restart (the app version stays)
  const pst = await passwd('status').catch(() => (fs.existsSync(PASSWD) ? 'down' : null)); // If the helper socket exists but does not answer (dead, timeout), do not treat it as having no password
  if (pst === 'down')
    throw oops(
      L(
        '관리자 비밀번호를 확인하지 못했어요. 잠시 뒤 다시 해 주세요',
        'I could not check the admin password. Try again in a moment'
      ),
      503
    );
  if (pst === 'set')
    throw oops(
      L(
        '관리자 비밀번호가 아직 있어요. 설정에서 비밀번호를 먼저 지워 주세요',
        'The admin password is still set. Remove it in Settings first'
      ),
      409
    ); // The screen calls /api/admin/clear first, but the server checks too (a device without the helper proceeds)
  for (const [name, type] of await nm('-f', 'NAME,TYPE', 'con', 'show').catch(() => []))
    if (type === '802-11-wireless') await sh('nmcli', ['con', 'delete', 'id', name]).catch(() => {});
  for (const n of fs.readdirSync(VAR)) if (n !== 'bad') fs.rmSync(path.join(VAR, n), { recursive: true, force: true });
  fs.rmSync(KEYS, { force: true });
  await passwd('sshreset').catch(() => {});
  for (const d of [DATA, path.join(VAR, 'music'), path.join(VAR, 'photos')]) fs.mkdirSync(d, { recursive: true }); // Keep empty music and photo folders, as on a fresh device (os/customize.sh)
  setTimeout(() => sh('systemctl', ['reboot']).catch(e => console.error('reboot', e.message)), 500);
  return {};
}
// Admin (sudo) password: send one line to the root helper (os/, only lumi can connect) and read one line. "status" -> set|none, "set <pw>" -> ok|exists|bad. The password is never logged.
const PASSWD = process.env.LUMI_PASSWD || '/run/lumi-passwd.sock';
const passwd = (line, ms = 10000) =>
  new Promise((ok, no) => {
    // ms: wait time (set waits for the screen to be held, so 30 s)
    let out = '',
      gone = false;
    const s = createConnection(PASSWD, () => s.write(line + '\n')).setTimeout(ms, () => s.destroy());
    s.on('data', d => {
      out += d;
      if (out.includes('\n')) s.destroy();
    })
      .on('error', e => {
        gone = e.code === 'ENOENT';
      })
      // No socket means this OS has no helper (501). If it closes without answering or times out (load, just starting), it is a brief failure (503): the screen asks again instead of settling on "cannot set".
      .on('close', () =>
        out
          ? ok(out.split('\n')[0].trim())
          : no(
              gone
                ? oops(L('관리자 비밀번호 도우미가 없어요', 'The admin password helper is missing'), 501)
                : oops(
                    L(
                      '지금은 확인하지 못했어요. 잠시 뒤 다시 해 주세요',
                      'Could not check right now. Please try again in a moment'
                    ),
                    503
                  )
            )
      );
  });

// Wi-Fi connect {ssid, pass}. The password goes through stdin (nmcli --ask), not as a command argument: arguments are visible to other programs on the device via ps and /proc/*/cmdline while connecting.
// An nmcli that cannot read input with --ask gives the same error as "wrong password", so the two cannot be told apart. Retrying with arguments is therefore off by default (only on devices with LUMI_WIFI_ARGV=1: once if --ask has never worked, and never after it has).
// hidden: a Wi-Fi that does not broadcast its name (not in the list): take the name directly and nmcli finds and joins it by that name (hidden yes)
async function wifiJoin(j) {
  const ssid = String(j.ssid || ''),
    pass = String(j.pass || ''),
    hid = j.hidden === true ? ['hidden', 'yes'] : [];
  if (!ssid.trim()) throw oops(L('Wi‑Fi 이름을 넣어 주세요', 'Please enter the Wi-Fi name'), 400);
  if (Buffer.byteLength(ssid) > 32 || pass.length > 63)
    throw oops(L('이름이나 비밀번호가 너무 길어요', 'The name or password is too long'), 400);
  if (/[\r\n]/.test(pass + ssid)) throw oops(L('줄바꿈은 쓸 수 없어요', 'Line breaks are not allowed'), 400);
  const viaArg = () => sh('nmcli', ['dev', 'wifi', 'connect', ssid, 'password', pass, ...hid], 45000),
    viaAsk = () => sh('nmcli', ['--ask', 'dev', 'wifi', 'connect', ssid, ...hid], 45000, pass ? pass + '\n' : '');
  const badPass = e => /secrets|password|802-1x/i.test(e.message);
  await (
    !pass || nmAsk !== false
      ? viaAsk().then(
          () => {
            if (pass) nmAsk = true;
          },
          e => {
            if (!pass || nmAsk || !badPass(e) || process.env.LUMI_WIFI_ARGV !== '1') throw e;
            return viaArg().then(() => {
              nmAsk = false;
            });
          }
        )
      : viaArg()
  ) // Retrying with arguments only when LUMI_WIFI_ARGV=1 (a truly wrong password gives the same error, so they cannot be told apart, and each wrong password would be left in ps)
    .catch(e => {
      throw oops(
        badPass(e)
          ? L('비밀번호가 맞지 않아요', 'The password is not correct')
          : /No network/i.test(e.message)
            ? hid.length
              ? L(
                  '그 이름의 Wi‑Fi를 못 찾았어요. 이름을 다시 봐 주세요(대소문자도)',
                  'I could not find a Wi-Fi with that name. Check the name (capitals too)'
                )
              : L('그 Wi‑Fi가 안 보여요', 'I cannot see that Wi-Fi network')
            : L('연결하지 못했어요', 'I could not connect')
      );
    });
  return net();
}
// Real screen brightness (backlight). If absent or not writable, 501 -> the screen darkens by painting instead.
const backlight = () => {
  const dir = fs.existsSync('/sys/class/backlight') && fs.readdirSync('/sys/class/backlight')[0];
  return dir ? `/sys/class/backlight/${dir}/` : null;
};
function briSet(text) {
  const b = backlight(),
    no = () => oops(L('밝기를 바꿀 수 없어요', 'I cannot change the brightness'), 501);
  if (!b) throw no();
  try {
    const v = Math.min(100, Math.max(5, +JSON.parse(text).v || 100));
    fs.writeFileSync(b + 'brightness', String(Math.round((+read(b + 'max_brightness') * v) / 100)));
  } catch {
    throw no();
  }
  return {};
}
// First-time admin password: the root helper sets it only after checking via /dev/input that a person is holding the screen (so a compromised server cannot set it). If one exists it cannot be changed.
async function adminSet(pw) {
  if (typeof pw !== 'string' || pw.length < 6 || pw.length > 64 || /[\x00-\x1f\x7f]/.test(pw))
    throw oops(L('비밀번호는 6~64자로 해 주세요', 'The password must be 6 to 64 characters'), 400);
  const r = await passwd('set ' + pw, 45000); // The helper waits up to 25 s for the press, plus start-up time (a few seconds when busy): 30 s was not enough and showed "no helper". No socket is 501, no answer is 503.
  if (r === 'ok') return { ok: true };
  if (r === 'exists') throw oops(L('이미 정해져 있어요', 'It is already set'), 409);
  if (r === 'notouch')
    throw oops(
      L('화면을 누르고 있지 않아서 정하지 않았어요', 'I did not set it because the screen was not being held'),
      408
    );
  if (r === 'busy')
    throw oops(
      L('지금 다른 일을 하고 있어요. 잠시 뒤 다시 해 주세요', 'Busy right now. Please try again in a moment'),
      429
    );
  if (r === 'limit')
    throw oops(
      L('오늘은 더 해 볼 수 없어요. 내일 다시 해 주세요', 'No more tries today. Please try again tomorrow'),
      429
    ); // 5 per day (helper)
  throw oops(L('이 기기에서는 정할 수 없어요', 'This device cannot set it'), 501); // bad: length and characters were already filtered above, so this is an unknown command (old OS: *) bad) or a hash that could not be made
}
async function adminClear(pw) {
  if (typeof pw !== 'string' || pw.length < 4 || pw.length > 64 || /[\x00-\x1f\x7f]/.test(pw))
    throw oops(L('비밀번호는 4~64자로 해 주세요', 'The password must be 4 to 64 characters'), 400);
  const r = await passwd('clear ' + pw);
  if (r === 'busy')
    throw oops(
      L(
        '여러 번 틀려서 잠깐 막혔어요. 몇 분 뒤에 다시 해 주세요',
        'Too many wrong tries, so it is blocked for a moment. Please try again in a few minutes'
      ),
      429
    ); // The helper is blocking after too many wrong attempts
  if (r === 'ok' || r === 'none') return { ok: true }; // none: there never was one
  throw r === 'wrong'
    ? oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403)
    : oops(L('관리자 비밀번호를 못 지웠어요', 'I could not remove the admin password'), 501);
}
async function adminCheck(pw) {
  // Settings lock: only checks that the admin password matches (does not delete anything). The helper limits wrong attempts.
  const no = () => oops(L('비밀번호가 맞지 않아요', 'The password is not correct'), 403);
  if (typeof pw !== 'string' || !pw || pw.length > 64 || /[\x00-\x1f\x7f]/.test(pw)) throw no();
  const r = await passwd('check ' + pw);
  if (r === 'ok') return { ok: true };
  if (r === 'none') return { ok: true, none: true }; // The password is gone: the screen unlocks
  if (r === 'busy')
    throw oops(
      L(
        '여러 번 틀려서 잠깐 막혔어요. 몇 분 뒤에 다시 해 주세요',
        'Too many wrong tries, so it is blocked for a moment. Please try again in a few minutes'
      ),
      429
    );
  if (r === 'wrong') throw no();
  throw oops(L('이 OS 버전에서는 확인할 수 없어요', 'This OS version cannot check it'), 501); // bad: old helper (does not know check)
}
const adminInfo = async () => ({ set: (await passwd('status')) === 'set' });

export { net, wifiJoin, backlight, briSet, adminSet, adminClear, adminCheck, adminInfo, dev, devInfo, factory };
