// Hardware auto-detection: the goal is for this OS to run on any Raspberry-Pi-class robot. Whether a mic, speaker, camera, battery, backlight, sensor, radio or body (wheels) is attached is read from sysfs/procfs only (no AI, no child processes, a few ms).
// If a source is missing, blocked or odd, only that part becomes false/null and nothing throws. Tests and unusual builds override with LUMI_HW='{"mic":false}'. See docs/HARDWARE.md
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const ls = d => {
    try {
      return fs.readdirSync(d).sort();
    } catch {
      return [];
    }
  },
  rd = f => {
    try {
      return fs.readFileSync(f, 'utf8').replace(/\0/g, '').trim();
    } catch {
      return null;
    }
  },
  has = f => {
    try {
      fs.accessSync(f);
      return true;
    } catch {
      return false;
    }
  };
const CAM_SKIP =
  /^(?:bcm2835-(?:codec|isp)|pispbe|rpivid|hevc|rpi-hevc)|(?:^|[-_ ])(?:dec|enc|decoder|encoder)(?:$|[-_ ])|m2m|^unicam-image-meta|metadata/i; // codec, ISP, decoder and metadata nodes are not cameras
export const CAM_TOOLS = ['rpicam-still', 'libcamera-still', 'fswebcam', 'ffmpeg']; // capture programs in priority order; a new one also needs args in shotArgs (srv/camera.mjs)
export function which(names, PATH = process.env.PATH || '') {
  // scans the PATH folders with fs (no child process)
  for (const n of names)
    for (const d of PATH.split(':')) {
      if (!d) continue;
      const f = path.join(d, n);
      try {
        fs.accessSync(f, fs.constants.X_OK);
        if (fs.statSync(f).isFile()) return n;
      } catch {}
    }
  return null;
}
export function detect(root = process.env.LUMI_SYSROOT || '/') {
  // starts from '/': the device server runs in /var/lib/lumi (lumi.service WorkingDirectory), so an empty root would look for proc/... under it and find no mic, speaker or camera
  const R = (...p) => path.join(root, ...p),
    t = (f, d) => {
      try {
        return f();
      } catch {
        return d;
      }
    };
  const pcm = t(() => (rd(R('proc/asound/pcm')) || '').split('\n'), []); // 00-00: bcm2835 HDMI 1 : … : playback 1 : capture 1
  const mic = pcm.some(l => /:\s*capture\s+\d+/.test(l)),
    speaker = pcm.some(l => /:\s*playback\s+\d+/.test(l)); // HDMI playback counts as a speaker (whether the monitor has sound is unknowable)
  const cams = t(
    () =>
      ls(R('sys/class/video4linux'))
        .filter(n => /^video\d+$/.test(n))
        .map(n => rd(R('sys/class/video4linux', n, 'name')) || '')
        .filter(n => n && !CAM_SKIP.test(n)),
    []
  );
  const cameraTool = t(() => which(CAM_TOOLS), null);
  const battery = t(
    () =>
      ls(R('sys/class/power_supply')).some(
        n =>
          /^battery$/i.test(rd(R('sys/class/power_supply', n, 'type')) || '') &&
          rd(R('sys/class/power_supply', n, 'capacity')) != null
      ),
    false
  );
  const sensors = t(
    () =>
      ls(R('sys/bus/iio/devices'))
        .filter(n => /^iio:device\d+$/.test(n))
        .map(n => rd(R('sys/bus/iio/devices', n, 'name')))
        .filter(Boolean)
        .slice(0, 16),
    []
  );
  const devs = t(() => ls(R('dev')), []);
  const model = t(() => rd(R('proc/device-tree/model')) || null, null);
  const h = {
    mic,
    speaker,
    camera: cams.length > 0,
    cameraTool,
    cameras: cams.slice(0, 4),
    battery,
    backlight: t(() => ls(R('sys/class/backlight')).length > 0, false),
    imu: sensors.length > 0,
    sensors,
    wifi: t(() => ls(R('sys/class/net')).some(n => /^wl/.test(n)), false),
    bt: t(() => ls(R('sys/class/bluetooth')).some(n => /^hci\d/.test(n)), false),
    gpio: t(() => has(R('sys/class/gpio')) || has(R('dev/gpiochip0')), false),
    i2c: devs.some(n => /^i2c-\d+$/.test(n)),
    serial: devs.filter(n => /^(?:ttyAMA0|ttyS\d+|ttyUSB\d+|ttyACM\d+)$/.test(n)).slice(0, 8),
    model,
    ramMB: t(() => Math.round(os.totalmem() / 1048576), 0),
    cores: t(() => os.cpus().length, 0),
  };
  try {
    const o = process.env.LUMI_HW ? JSON.parse(process.env.LUMI_HW) : null;
    if (o && typeof o === 'object' && !Array.isArray(o))
      for (const k of Object.keys(o)) if (k !== '__proto__') h[k] = o[k];
  } catch {} // override for tests and unusual builds
  return h;
}
let cache = null,
  at = 0;
export const hw = (now = Date.now()) => {
  if (!cache || now - at > 15e3) {
    cache = detect();
    at = now;
  }
  return cache;
}; // re-scanned at most once per 15s, and only when a request comes (USB mic or webcam plugged in or out). No timer
