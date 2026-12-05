// 부품 자동 감지: 이 OS 가 라즈베리파이급 어떤 로봇에서든 도는 것이 목표. 마이크·스피커·카메라·배터리·화면 밝기·센서·무선·몸(바퀴)이 붙어 있는지 sysfs/procfs 만 읽어 안다(AI·자식 프로세스 없음, 몇 ms).
// 읽는 곳이 없거나 막히거나 이상해도 그 부품만 false/null 이고 절대 던지지 않는다. 시험·특이한 빌드는 LUMI_HW='{"mic":false}' 로 덮는다. 설명 docs/HARDWARE.md
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
const ls = d => { try { return fs.readdirSync(d).sort(); } catch { return []; } }, rd = f => { try { return fs.readFileSync(f, 'utf8').replace(/\0/g, '').trim(); } catch { return null; } }, has = f => { try { fs.accessSync(f); return true; } catch { return false; } };
const CAM_SKIP = /^(?:bcm2835-(?:codec|isp)|pispbe|rpivid|hevc|rpi-hevc)|(?:^|[-_ ])(?:dec|enc|decoder|encoder)(?:$|[-_ ])|m2m|^unicam-image-meta|metadata/i; // 코덱·ISP·디코더·메타데이터 노드는 카메라가 아니다
export const CAM_TOOLS = ['rpicam-still', 'libcamera-still', 'fswebcam', 'ffmpeg']; // 찍는 프로그램 후보(앞이 우선). 새 프로그램은 srv/camera.mjs 의 shotArgs 에도 인자를 추가
export function which(names, PATH = process.env.PATH || '') { // PATH 폴더를 fs 로 훑는다(자식 프로세스 없음)
  for (const n of names) for (const d of PATH.split(':')) { if (!d) continue; const f = path.join(d, n); try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return n; } catch {} }
  return null;
}
export function detect(root = process.env.LUMI_SYSROOT || '/') { // '/' 부터: 기기 서버는 /var/lib/lumi 에서 돈다(lumi.service WorkingDirectory). 전엔 '' 라 proc/… 를 거기 아래에서 찾아 마이크·스피커·카메라가 다 없음으로 나왔다
  const R = (...p) => path.join(root, ...p), t = (f, d) => { try { return f(); } catch { return d; } };
  const pcm = t(() => (rd(R('proc/asound/pcm')) || '').split('\n'), []); // 00-00: bcm2835 HDMI 1 : … : playback 1 : capture 1
  const mic = pcm.some(l => /:\s*capture\s+\d+/.test(l)), speaker = pcm.some(l => /:\s*playback\s+\d+/.test(l)); // HDMI 재생도 스피커로 친다(모니터에 소리가 있는지는 알 수 없다)
  const cams = t(() => ls(R('sys/class/video4linux')).filter(n => /^video\d+$/.test(n)).map(n => rd(R('sys/class/video4linux', n, 'name')) || '').filter(n => n && !CAM_SKIP.test(n)), []);
  const cameraTool = t(() => which(CAM_TOOLS), null);
  const battery = t(() => ls(R('sys/class/power_supply')).some(n => /^battery$/i.test(rd(R('sys/class/power_supply', n, 'type')) || '') && rd(R('sys/class/power_supply', n, 'capacity')) != null), false);
  const sensors = t(() => ls(R('sys/bus/iio/devices')).filter(n => /^iio:device\d+$/.test(n)).map(n => rd(R('sys/bus/iio/devices', n, 'name'))).filter(Boolean).slice(0, 16), []);
  const devs = t(() => ls(R('dev')), []);
  const model = t(() => rd(R('proc/device-tree/model')) || null, null);
  const h = {
    mic, speaker, camera: cams.length > 0, cameraTool, cameras: cams.slice(0, 4), battery,
    backlight: t(() => ls(R('sys/class/backlight')).length > 0, false), imu: sensors.length > 0, sensors,
    wifi: t(() => ls(R('sys/class/net')).some(n => /^wl/.test(n)), false), bt: t(() => ls(R('sys/class/bluetooth')).some(n => /^hci\d/.test(n)), false),
    gpio: t(() => has(R('sys/class/gpio')) || has(R('dev/gpiochip0')), false), i2c: devs.some(n => /^i2c-\d+$/.test(n)),
    serial: devs.filter(n => /^(?:ttyAMA0|ttyS\d+|ttyUSB\d+|ttyACM\d+)$/.test(n)).slice(0, 8),
    model, ramMB: t(() => Math.round(os.totalmem() / 1048576), 0), cores: t(() => os.cpus().length, 0),
  };
  try { const o = process.env.LUMI_HW ? JSON.parse(process.env.LUMI_HW) : null; if (o && typeof o === 'object' && !Array.isArray(o)) for (const k of Object.keys(o)) if (k !== '__proto__') h[k] = o[k]; } catch {} // 시험·특이한 빌드용 덮어쓰기
  return h;
}
let cache = null, at = 0;
export const hw = (now = Date.now()) => { if (!cache || now - at > 15e3) { cache = detect(); at = now; } return cache; }; // 요청이 올 때만 15초에 한 번 다시 훑는다(USB 마이크·웹캠 꽂고 뽑기). 타이머 없음
