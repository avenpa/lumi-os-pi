// Internal settings (performance mode, board lights, screen rotation): asks the root helper (os/files/usr/lib/lumi/tune, /run/lumi-tune.sock, lumi user only) one line and reads one line back
// On a device without the helper (a PC, or an older image before os-apply) tuneHas() is false and those tools are left out of the list. LUMI_TUNE: tests point it at a fake socket
import fs from 'node:fs';
import { createConnection } from 'node:net';
const SOCK = () => process.env.LUMI_TUNE || '/run/lumi-tune.sock';
export const POWER = ['performance', 'balanced', 'powersave'],
  ROTATE = ['auto', 'normal', '90', '180', '270'];
export const tuneHas = () => {
  try {
    return fs.statSync(SOCK()).isSocket();
  } catch {
    return false;
  }
};
export const tune = (line, ms = 8000) =>
  new Promise((ok, no) => {
    let out = '';
    const s = createConnection(SOCK(), () => s.write(line + '\n')).setTimeout(ms, () => s.destroy());
    s.on('data', d => {
      out += d;
      if (out.includes('\n')) s.destroy();
    })
      .on('error', () => {})
      .on('close', () => (out ? ok(out.split('\n')[0].trim()) : no(new Error('the settings helper did not answer'))));
  });
export async function tuneGet() {
  try {
    const j = JSON.parse(await tune('get'));
    return j && typeof j === 'object' ? j : null;
  } catch {
    return null;
  }
}
