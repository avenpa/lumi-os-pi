import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DATA, read, VERSION, used } from './core.mjs';
import { MEDIA } from './files.mjs';
import { night } from './update.mjs';
import { CAMOK, HW } from './parts.mjs';
import { licInfo } from './license.mjs';

const dirSize = (d, depth = 0) => { let n = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); n += e.isDirectory() ? (depth < 4 ? dirSize(f, depth + 1) : 0) : e.isFile() ? fs.statSync(f).size : 0; } } catch {} return n; };
let duAt = 0, du = null; // 폴더 크기는 30초에 한 번만 센다: /api/sys 는 감시(10초마다, 3초 안에 답이 없으면 죽은 걸로 본다)와 화면이 계속 부르는데, 음악·사진이 수천 개면 느린 SD 카드에서 파일마다 stat 하다 늦는다
function disk() { // 저장공간: 기기 전체(바이트) + 루미가 쓰는 곳(음악·사진·기억/메모 data)
  try { const s = fs.statfsSync(DATA), total = s.blocks * s.bsize; if (!du || Date.now() - duAt > 30000) { du = { music: dirSize(path.join(MEDIA(), 'music')), photos: dirSize(path.join(MEDIA(), 'photos')), data: dirSize(DATA) }; duAt = Date.now(); } return { total, free: s.bavail * s.bsize, ...du }; } catch { return null; }
}
function sys() {
  const mem = Object.fromEntries((read('/proc/meminfo') || '').split('\n').map(l => [l.split(':')[0], parseInt(l.split(':')[1])]));
  const bat = fs.existsSync('/sys/class/power_supply') ? fs.readdirSync('/sys/class/power_supply').map(d => read(`/sys/class/power_supply/${d}/capacity`)).find(Boolean) : null;
  const temp = read('/sys/class/thermal/thermal_zone0/temp');
  const ip = Object.values(os.networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal)?.address;
  return { version: VERSION, host: os.hostname(), ip: ip || null, load: os.loadavg()[0], cpus: os.cpus().length, uptime: os.uptime(),
    mem: mem.MemTotal ? 1 - mem.MemAvailable / mem.MemTotal : null, memTotal: mem.MemTotal ? mem.MemTotal * 1024 : null, disk: disk(), temp: temp ? temp / 1000 : null, battery: bat ? +bat : null,
    idle: Math.round((Date.now() - used) / 1000), night: night(), hw: (h => ({ mic: h.mic, speaker: h.speaker, camera: CAMOK(h), battery: h.battery, body: h.body }))(HW()), license: licInfo() }; // idle·night: 감시·보안 업데이트가 다시 켤 때를 고른다
}

export { sys };
