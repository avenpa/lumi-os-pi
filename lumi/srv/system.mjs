import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DATA, read, VERSION, used } from './core.mjs';
import { MEDIA } from './files.mjs';
import { night } from './update.mjs';
import { CAMOK, HW } from './parts.mjs';
import { licInfo } from './license.mjs';

const dirSize = (d, depth = 0) => {
  let n = 0;
  try {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      n += e.isDirectory() ? (depth < 4 ? dirSize(f, depth + 1) : 0) : e.isFile() ? fs.statSync(f).size : 0;
    }
  } catch {}
  return n;
};
let duAt = 0,
  du = null; // folder sizes are counted at most once per 30 s: /api/sys is called constantly by the watchdog (every 10 s, a device that does not answer within 3 s is treated as dead) and by the screen, and with thousands of music/photo files a slow SD card would stat every file and answer late
function disk() {
  // storage: whole device (bytes) + what Lumi uses (music, photos, memory/memo data)
  try {
    const s = fs.statfsSync(DATA),
      total = s.blocks * s.bsize;
    if (!du || Date.now() - duAt > 30000) {
      du = {
        music: dirSize(path.join(MEDIA(), 'music')),
        photos: dirSize(path.join(MEDIA(), 'photos')),
        data: dirSize(DATA),
      };
      duAt = Date.now();
    }
    return { total, free: s.bavail * s.bsize, ...du };
  } catch {
    return null;
  }
}
function sys() {
  const mem = Object.fromEntries(
    (read('/proc/meminfo') || '').split('\n').map(l => [l.split(':')[0], parseInt(l.split(':')[1])])
  );
  const bat = fs.existsSync('/sys/class/power_supply')
    ? fs
        .readdirSync('/sys/class/power_supply')
        .map(d => read(`/sys/class/power_supply/${d}/capacity`))
        .find(Boolean)
    : null;
  const temp = read('/sys/class/thermal/thermal_zone0/temp');
  const ip = Object.values(os.networkInterfaces())
    .flat()
    .find(a => a.family === 'IPv4' && !a.internal)?.address;
  return {
    version: VERSION,
    host: os.hostname(),
    ip: ip || null,
    load: os.loadavg()[0],
    cpus: os.cpus().length,
    uptime: os.uptime(),
    mem: mem.MemTotal ? 1 - mem.MemAvailable / mem.MemTotal : null,
    memTotal: mem.MemTotal ? mem.MemTotal * 1024 : null,
    disk: disk(),
    temp: temp ? temp / 1000 : null,
    battery: bat ? +bat : null,
    idle: Math.round((Date.now() - used) / 1000),
    night: night(),
    hw: (h => ({ mic: h.mic, speaker: h.speaker, camera: CAMOK(h), battery: h.battery, body: h.body }))(HW()),
    license: licInfo(),
  }; // idle and night: used by the watchdog and the security update to pick when to turn back on
}

export { sys };
