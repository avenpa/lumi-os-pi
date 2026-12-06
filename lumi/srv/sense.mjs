// Robot body scan (scan) and current state (stats).
// The web and AI (the one-body channel srv/link.mjs: self.robot.scan, self.system.get_stats) learn what this robot is made of (board, screen, sound, camera, input, USB, I2C, sensors, body)
// and how busy it is now (per-core CPU %, clock, temperature, throttling, power, fan, memory, storage, top programs).
// Reads only sysfs/procfs and never throws (missing values are null or empty lists). Only power uses vcgencmd pmic_read_adc on a Raspberry Pi 5, asked within 1.5s (null if absent; never invented).
// Serial numbers, MACs and IPs are not included (they would end up in the web UI and model text). Tests use LUMI_SYSROOT=/fake/root (same as hw.mjs)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { which, detect } from './hw.mjs';

const root = () => process.env.LUMI_SYSROOT || '/';
const P = (...p) => path.join(root(), ...p);
const ls = d => {
  try {
    return fs.readdirSync(P(d)).sort();
  } catch {
    return [];
  }
};
const rd = f => {
  try {
    return fs.readFileSync(P(f), 'utf8').replace(/\0/g, '').trim();
  } catch {
    return null;
  }
};
const num = f => {
  const v = rd(f);
  return v != null && /^-?\d+(\.\d+)?$/.test(v) ? +v : null;
};
const r1 = x => (x == null ? null : Math.round(x * 10) / 10);
const cut = (s, n = 60) =>
  String(s ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, n);
const t = (f, d) => {
  try {
    return f();
  } catch {
    return d;
  }
};

// ---- Scan: what the body is made of (mostly things that do not change)
export function scan(o = {}) {
  const osr = Object.fromEntries(
    (rd('etc/os-release') || '')
      .split('\n')
      .map(l => /^([A-Z_]+)="?(.*?)"?$/.exec(l))
      .filter(Boolean)
      .map(m => [m[1], m[2]])
  );
  const cpus = t(() => os.cpus(), []);
  const maxMHz = ls('sys/devices/system/cpu')
    .filter(n => /^cpu\d+$/.test(n))
    .map(n => num(`sys/devices/system/cpu/${n}/cpufreq/cpuinfo_max_freq`))
    .filter(x => x != null);
  const display = ls('sys/class/drm')
    .filter(n => /^card\d+-/.test(n))
    .map(n => ({
      port: n.replace(/^card\d+-/, ''),
      connected: rd(`sys/class/drm/${n}/status`) === 'connected',
      mode: (rd(`sys/class/drm/${n}/modes`) || '').split('\n')[0] || null,
    }))
    .filter(d => d.connected || d.mode)
    .slice(0, 6);
  const pcm = (rd('proc/asound/pcm') || '').split('\n').filter(Boolean);
  const sound = {
    cards: (rd('proc/asound/cards') || '')
      .split('\n')
      .map(l => /^\s*\d+\s+\[[^\]]*\]:\s*(.+)$/.exec(l)?.[1])
      .filter(Boolean)
      .map(s => cut(s.replace(/\s+-\s+/, ' - '), 60))
      .slice(0, 6),
    playback: pcm.some(l => /:\s*playback\s+\d+/.test(l)),
    capture: pcm.some(l => /:\s*capture\s+\d+/.test(l)),
  };
  const cams = ls('sys/class/video4linux')
    .filter(n => /^video\d+$/.test(n))
    .map(n => rd(`sys/class/video4linux/${n}/name`))
    .filter(Boolean);
  const input = [...(rd('proc/bus/input/devices') || '').matchAll(/^N: Name="([^"]*)"/gm)]
    .map(m => cut(m[1], 50))
    .filter((n, i, a) => n && a.indexOf(n) === i)
    .slice(0, 12);
  const usb = ls('sys/bus/usb/devices')
    .filter(n => /^\d+-[\d.]+$/.test(n))
    .map(n => {
      const d = `sys/bus/usb/devices/${n}`;
      return rd(`${d}/bDeviceClass`) === '09'
        ? null
        : {
            name: cut([rd(`${d}/manufacturer`), rd(`${d}/product`)].filter(Boolean).join(' ') || 'USB device', 60),
            id: `${rd(`${d}/idVendor`) || '?'}:${rd(`${d}/idProduct`) || '?'}`,
          };
    })
    .filter(Boolean)
    .slice(0, 16);
  const i2c = {
    buses: ls('dev').filter(n => /^i2c-\d+$/.test(n)),
    devices: ls('sys/bus/i2c/devices')
      .filter(n => /^\d+-[0-9a-f]{4}$/.test(n))
      .map(n => ({ at: n, name: cut(rd(`sys/bus/i2c/devices/${n}/name`), 30) }))
      .slice(0, 24),
  }; // only what the kernel attached (the buses are not probed: probing can hang some parts)
  const sensors = ls('sys/bus/iio/devices')
    .filter(n => /^iio:device\d+$/.test(n))
    .map(n => cut(rd(`sys/bus/iio/devices/${n}/name`), 30))
    .filter(Boolean)
    .slice(0, 16);
  const hwmon = ls('sys/class/hwmon')
    .map(n => cut(rd(`sys/class/hwmon/${n}/name`), 30))
    .filter(Boolean)
    .slice(0, 16);
  const thermal = ls('sys/class/thermal')
    .filter(n => /^thermal_zone\d+$/.test(n))
    .map(n => cut(rd(`sys/class/thermal/${n}/type`), 30))
    .filter(Boolean)
    .slice(0, 12);
  const power = ls('sys/class/power_supply')
    .map(n => ({ name: cut(n, 30), type: rd(`sys/class/power_supply/${n}/type`) }))
    .slice(0, 8);
  const backlight = ls('sys/class/backlight')
    .map(n => ({ name: cut(n, 30), max: num(`sys/class/backlight/${n}/max_brightness`) }))
    .slice(0, 4);
  const net = ls('sys/class/net')
    .filter(n => n !== 'lo')
    .map(n => ({
      name: n,
      kind:
        ls(`sys/class/net/${n}`).includes('wireless') || /^wl/.test(n)
          ? 'wifi'
          : /^(?:e|en)/.test(n)
            ? 'ethernet'
            : 'other',
      up: rd(`sys/class/net/${n}/operstate`) === 'up',
    }))
    .slice(0, 8);
  const st = t(() => fs.statfsSync(root()), null);
  const body = t(
    () =>
      o.robot?.()
        ? (({ driver, caps, maxSpeed, estop, ai, state }) => ({
            driver,
            caps,
            maxSpeed,
            estop,
            ai_may_move: ai,
            connected: state?.connected !== false,
          }))(o.robot().info())
        : null,
    null
  );
  return {
    board: cut(rd('proc/device-tree/model'), 80) || null,
    soc:
      t(
        () =>
          fs
            .readFileSync(P('proc/device-tree/compatible'), 'latin1')
            .split('\0')
            .filter(Boolean)
            .slice(-1)[0]
            .split(',')
            .pop(),
        null
      ) || null, // "raspberrypi,5-model-b\0brcm,bcm2712" -> bcm2712
    cpu: {
      cores: cpus.length,
      model: cut(cpus[0]?.model, 60) || null,
      arch: os.arch(),
      max_mhz: maxMHz.length ? Math.round(Math.max(...maxMHz) / 1000) : null,
    },
    ram_mb: Math.round(os.totalmem() / 1048576),
    storage_gb: st ? r1((st.blocks * st.bsize) / 1e9) : null,
    os: cut(osr.PRETTY_NAME, 60) || null,
    kernel: cut(os.release(), 40),
    display,
    backlight,
    sound,
    cameras: cams.slice(0, 6),
    camera_app: t(() => which(['rpicam-still', 'libcamera-still', 'fswebcam', 'ffmpeg']), null),
    input,
    usb,
    i2c,
    sensors,
    hwmon,
    thermal,
    power,
    network: net,
    bluetooth: ls('sys/class/bluetooth').some(n => /^hci\d/.test(n)),
    gpio: ls('dev').some(n => /^gpiochip\d+$/.test(n)),
    serial: ls('dev')
      .filter(n => /^(?:ttyAMA\d+|ttyS\d+|ttyUSB\d+|ttyACM\d+)$/.test(n))
      .slice(0, 8),
    parts: t(
      () =>
        (h => ({
          microphone: h.mic,
          speaker: h.speaker,
          camera: !!(h.camera && h.cameraTool),
          battery: h.battery,
          motion_sensor: h.imu,
          body: !!body,
        }))(detect(root())),
      null
    ), // one-line summary (same criteria as partsLine in srv/parts.mjs)
    body, // wheel/joint/LED body (data/robot.json); null = a screen-only robot
  };
}

// ---- Current state: CPU is read twice, ms apart, for the share in between (same computation as htop)
const cpuTimes = () =>
  (rd('proc/stat') || '')
    .split('\n')
    .filter(l => /^cpu\d*\s/.test(l))
    .map(l => {
      const v = l.trim().split(/\s+/).slice(1).map(Number);
      const idle = (v[3] || 0) + (v[4] || 0);
      return { n: l.split(/\s/)[0], all: v.slice(0, 8).reduce((a, b) => a + (b || 0), 0), idle };
    });
const procTimes = () => {
  const m = new Map();
  for (const p of ls('proc')) {
    if (!/^\d+$/.test(p)) continue;
    const s = rd(`proc/${p}/stat`);
    if (!s) continue;
    const e = s.lastIndexOf(')');
    if (e < 0) continue;
    const f = s.slice(e + 2).split(' ');
    m.set(p, {
      name: cut(s.slice(s.indexOf('(') + 1, e), 24),
      cpu: (+f[11] || 0) + (+f[12] || 0),
      rss: (+f[21] || 0) * 4096,
    });
  }
  return m;
}; // utime+stime (ticks), rss (4KiB pages)
const pmic = () =>
  new Promise(res => {
    // Raspberry Pi 5: the power chip measures current and voltage per rail -> whole-board W (approximate: USB peripherals are excluded)
    const v = t(() => which(['vcgencmd']), null);
    if (!v || o_noExec()) return res(null);
    execFile(v, ['pmic_read_adc'], { timeout: 1500 }, (e, out) => {
      if (e) return res(null);
      const A = {},
        V = {};
      for (const m of String(out).matchAll(/^\s*(\S+?)_([AV])\s+\S+=([\d.]+)[AV]\s*$/gm))
        (m[2] === 'A' ? A : V)[m[1]] = +m[3];
      const w = Object.keys(A)
        .filter(k => k in V)
        .reduce((s, k) => s + A[k] * V[k], 0);
      res(w > 0 ? r1(w) : null);
    });
  });
const o_noExec = () => process.env.LUMI_SENSE_NOEXEC === '1'; // tests: without child processes
const THR = [
  [0, 'under-voltage now'],
  [1, 'CPU clock capped now'],
  [2, 'throttled now'],
  [3, 'soft temperature limit now'],
  [16, 'under-voltage since boot'],
  [17, 'clock capped since boot'],
  [18, 'throttled since boot'],
  [19, 'soft temperature limit since boot'],
];

export async function stats({ ms = 500, top = 5 } = {}) {
  const c0 = cpuTimes(),
    p0 = procTimes(),
    at0 = Date.now(),
    watts = pmic();
  await new Promise(r => setTimeout(r, Math.max(100, Math.min(2000, ms))));
  const c1 = cpuTimes(),
    p1 = procTimes(),
    dt = (Date.now() - at0) / 1000,
    hz = 100; // USER_HZ (100 on almost every Linux)
  const pct = (a, b) =>
    b && a && b.all > a.all ? Math.round(1000 * (1 - (b.idle - a.idle) / (b.all - a.all))) / 10 : null;
  const by = Object.fromEntries(c0.map(x => [x.n, x])),
    cores = c1.filter(x => x.n !== 'cpu').map(x => pct(by[x.n], x));
  const procs = [...p1].map(([pid, b]) => {
    const a = p0.get(pid);
    return {
      name: b.name,
      cpu: a ? Math.round((1000 * (b.cpu - a.cpu)) / hz / dt) / 10 : 0,
      mem_mb: Math.round(b.rss / 1048576),
    };
  });
  const mem = Object.fromEntries(
    (rd('proc/meminfo') || '').split('\n').map(l => [l.split(':')[0], parseInt(l.split(':')[1]) * 1024])
  );
  const freq = ls('sys/devices/system/cpu/cpufreq')
    .filter(n => /^policy\d+$/.test(n))
    .map(n => ({
      mhz: r1((num(`sys/devices/system/cpu/cpufreq/${n}/scaling_cur_freq`) || 0) / 1000) || null,
      max_mhz: r1((num(`sys/devices/system/cpu/cpufreq/${n}/scaling_max_freq`) || 0) / 1000) || null,
      governor: rd(`sys/devices/system/cpu/cpufreq/${n}/scaling_governor`),
    }));
  const temps = ls('sys/class/thermal')
    .filter(n => /^thermal_zone\d+$/.test(n))
    .map(n => ({
      zone: cut(rd(`sys/class/thermal/${n}/type`), 30) || n,
      c: r1(num(`sys/class/thermal/${n}/temp`) / 1000),
    }))
    .filter(x => x.c != null && x.c > -60 && x.c < 150);
  const trip = ls('sys/class/thermal/thermal_zone0')
    .filter(n => /^trip_point_\d+_type$/.test(n))
    .map(n => ({
      type: rd(`sys/class/thermal/thermal_zone0/${n}`),
      c: r1(num(`sys/class/thermal/thermal_zone0/${n.replace('_type', '_temp')}`) / 1000),
    }))
    .filter(x => x.type === 'passive' || x.type === 'critical');
  const hw = { fans: [], power_w: [], volts: [] };
  for (const n of ls('sys/class/hwmon')) {
    const d = `sys/class/hwmon/${n}`,
      name = cut(rd(`${d}/name`), 30),
      f = ls(d);
    for (const k of f) {
      let m;
      if ((m = /^fan(\d+)_input$/.exec(k)))
        hw.fans.push({
          name,
          rpm: num(`${d}/${k}`),
          pwm_pct: f.includes(`pwm${m[1]}`) ? Math.round((100 * (num(`${d}/pwm${m[1]}`) || 0)) / 255) : null,
        });
      else if (/^power\d+_input$/.test(k)) {
        const w = num(`${d}/${k}`);
        if (w != null) hw.power_w.push({ name, w: r1(w / 1e6) });
      } else if (/^in\d+_lcrit_alarm$/.test(k) && name === 'rpi_volt') hw.undervolt = num(`${d}/${k}`) === 1;
    }
  }
  if (!hw.fans.length)
    for (const n of ls('sys/class/thermal').filter(n => /^cooling_device\d+$/.test(n)))
      if (/fan/i.test(rd(`sys/class/thermal/${n}/type`) || ''))
        hw.fans.push({
          name: 'fan',
          level: num(`sys/class/thermal/${n}/cur_state`),
          max_level: num(`sys/class/thermal/${n}/max_state`),
        });
  const thr = rd('sys/devices/platform/soc/soc:firmware/get_throttled'),
    tv = thr && /^(0x)?[0-9a-f]+$/i.test(thr) ? parseInt(thr, 16) : null;
  const bat =
    ls('sys/class/power_supply')
      .map(n => `sys/class/power_supply/${n}`)
      .filter(d => /^battery$/i.test(rd(`${d}/type`) || '') && num(`${d}/capacity`) != null)
      .map(d => ({
        pct: num(`${d}/capacity`),
        status: rd(`${d}/status`),
        w: num(`${d}/power_now`) != null ? r1(num(`${d}/power_now`) / 1e6) : null,
      }))[0] || null;
  const wl =
    (rd('proc/net/wireless') || '')
      .split('\n')
      .slice(2)
      .map(l => l.trim().split(/\s+/))
      .filter(f => f.length > 3)
      .map(f => ({ name: f[0].replace(/:$/, ''), signal_dbm: Math.round(parseFloat(f[3])) || null }))[0] || null;
  const st = t(() => fs.statfsSync(root()), null),
    up = t(() => os.uptime(), null),
    la = t(() => os.loadavg(), [0, 0, 0]);
  const w = await watts;
  return {
    cpu: {
      use_pct: pct(
        by.cpu,
        c1.find(x => x.n === 'cpu')
      ),
      cores_pct: cores,
      load: la.map(x => Math.round(x * 100) / 100),
      clock: freq.slice(0, 4),
    },
    temperature_c: temps,
    temp_limits_c: trip.slice(0, 3),
    throttled:
      tv == null
        ? hw.undervolt != null
          ? { undervoltage_now: hw.undervolt }
          : null
        : {
            flags: '0x' + tv.toString(16),
            now: THR.filter(([b]) => b < 16 && tv & (1 << b)).map(x => x[1]),
            since_boot: THR.filter(([b]) => b >= 16 && tv & (1 << b)).map(x => x[1]),
          },
    power_w: w ?? (hw.power_w.length ? r1(hw.power_w.reduce((s, x) => s + x.w, 0)) : null),
    power_note:
      w != null
        ? 'board power from the PMIC (Raspberry Pi 5), USB devices not included'
        : hw.power_w.length
          ? 'from power sensors: ' + hw.power_w.map(x => x.name).join(', ')
          : 'no power sensor on this board: watts cannot be measured (there is no TDP reading)',
    fans: hw.fans.slice(0, 4),
    battery: bat,
    memory: mem.MemTotal
      ? {
          used_mb: Math.round((mem.MemTotal - (mem.MemAvailable || 0)) / 1048576),
          total_mb: Math.round(mem.MemTotal / 1048576),
          swap_used_mb: mem.SwapTotal ? Math.round((mem.SwapTotal - (mem.SwapFree || 0)) / 1048576) : 0,
        }
      : null,
    storage: st
      ? { used_gb: r1(((st.blocks - st.bavail) * st.bsize) / 1e9), total_gb: r1((st.blocks * st.bsize) / 1e9) }
      : null,
    top: procs.sort((a, b) => b.cpu - a.cpu || b.mem_mb - a.mem_mb).slice(0, Math.max(0, Math.min(10, top))),
    processes: procs.length,
    wifi: wl,
    uptime_min: up == null ? null : Math.round(up / 60),
    sampled_ms: Math.round(dt * 1000),
  };
}
