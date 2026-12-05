// 내부 설정(성능 모드·보드 불빛·화면 돌리기): root 도우미(os/files/usr/lib/lumi/tune, /run/lumi-tune.sock, lumi 만)에 한 줄 묻고 한 줄 받는다
// 도우미가 없는 기기(PC·옛 이미지에서 os-apply 전)는 tuneHas() = false: 그 도구들을 목록에서 뺀다. LUMI_TUNE: 시험이 가짜 소켓을 준다
import fs from 'node:fs';
import { createConnection } from 'node:net';
const SOCK = () => process.env.LUMI_TUNE || '/run/lumi-tune.sock';
export const POWER = ['performance', 'balanced', 'powersave'], ROTATE = ['auto', 'normal', '90', '180', '270'];
export const tuneHas = () => { try { return fs.statSync(SOCK()).isSocket(); } catch { return false; } };
export const tune = (line, ms = 8000) => new Promise((ok, no) => {
  let out = ''; const s = createConnection(SOCK(), () => s.write(line + '\n')).setTimeout(ms, () => s.destroy());
  s.on('data', d => { out += d; if (out.includes('\n')) s.destroy(); }).on('error', () => {}).on('close', () => out ? ok(out.split('\n')[0].trim()) : no(new Error('the settings helper did not answer')));
});
export async function tuneGet() { try { const j = JSON.parse(await tune('get')); return j && typeof j === 'object' ? j : null; } catch { return null; } }
