import { spawn } from 'node:child_process';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { oops, L, DATA, rpt } from './core.mjs';
import { HW, CAMOK } from './parts.mjs';
import { MEDIA } from './files.mjs';
import { upTmp, RESERVE } from './share.mjs';
import { ai, ctx } from './chat.mjs';

// ---- 카메라: 사진 한 장(찍는 프로그램은 hw.mjs 가 PATH 에서 찾은 것). 한 번에 하나, 10초 안에 안 끝나면 죽이고, JPEG 2MB 넘으면 버린다. 사진 폴더에 cam-날짜-시각.jpg 로 두면 사진 판이 그대로 본다
const CAMDEV = () => process.env.LUMI_CAM_DEV || '/dev/video0';
const shotArgs = (tool, f, small) => { const [w, h, q] = small ? ['640', '480', '60'] : ['1640', '1232', '85'], pi = ['-n', '-t', small ? '500' : '800', '--width', w, '--height', h, '-q', q, '-o', f]; // small: AI 가 볼 작은 사진(640x480, 30~60KB = 사용량·시간을 아낀다)
  return ({ 'rpicam-still': pi, 'libcamera-still': pi, fswebcam: ['-q', '--no-banner', '-S', '3', '-r', small ? '640x480' : '1280x720', '--jpeg', q, f],
    ffmpeg: ['-y', '-loglevel', 'error', '-f', 'v4l2', '-i', CAMDEV(), '-frames:v', '1', ...(small ? ['-vf', 'scale=640:-2'] : []), '-q:v', small ? '7' : '3', f] })[tool]; };
const camRun = (tool, f, small) => new Promise((ok, no) => { // 프로그램이 낳은 자식까지 죽이려고 프로세스 묶음(detached)으로 띄우고 10초에 묶음째 SIGKILL
  const c = spawn(tool, shotArgs(tool, f, small), { stdio: 'ignore', detached: true }); let to = false;
  const tm = setTimeout(() => { to = true; try { process.kill(-c.pid, 'SIGKILL'); } catch { c.kill('SIGKILL'); } }, 10000);
  c.on('error', () => { clearTimeout(tm); no(oops(L('사진을 못 찍었어요', 'Could not take the photo'), 500)); });
  c.on('exit', code => { clearTimeout(tm); to ? no(oops(L('사진을 찍다가 시간이 넘었어요', 'Taking the photo timed out'), 504)) : code ? no(oops(L('사진을 못 찍었어요', 'Could not take the photo'), 500)) : ok(); }); });
let shooting = false;
async function shoot() {
  const h = HW(); if (!h.camera) throw oops(L('이 로봇에는 카메라가 없어요', 'This robot has no camera'), 501);
  const args = h.cameraTool && shotArgs(h.cameraTool, ''); if (!args) throw oops(L('사진을 찍는 프로그램이 없어요(rpicam-still·fswebcam·ffmpeg)', 'No program to take photos (rpicam-still, fswebcam or ffmpeg)'), 501);
  if (shooting) throw oops(L('지금 사진을 찍고 있어요', 'A photo is already being taken'), 409);
  shooting = true; const dir = path.join(MEDIA(), 'photos'), tmp = path.join(dir, `.up-cam-${crypto.randomBytes(6).toString('hex')}.jpg`); upTmp.add(tmp);
  try {
    fs.mkdirSync(dir, { recursive: true }); const st = fs.statfsSync(dir); if (st.bavail * st.bsize < RESERVE) throw oops(L('기기 저장 공간이 모자라요', 'The device is out of storage space'), 507);
    await camRun(h.cameraTool, tmp);
    const sz = fs.statSync(tmp).size; if (!sz) throw oops(L('사진을 못 찍었어요', 'Could not take the photo'), 500); if (sz > 2e6) throw oops(L('사진이 너무 커요(2MB 넘음)', 'The photo is too large (over 2MB)'), 500);
    const d = new Date(), z = n => String(n).padStart(2, '0'), stem = `cam-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`; let name = stem + '.jpg';
    for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${stem}-${i}.jpg`;
    fs.renameSync(tmp, path.join(dir, name)); return { name };
  } finally { shooting = false; upTmp.delete(tmp); fs.rmSync(tmp, { force: true }); }
}
// 카메라로 보기(<look>): 작은 사진 한 장을 찍어 그 사진과 같이 묻는다. 사진은 저장하지 않고 바로 지운다(사진 판에 안 남는다). AI 한 번(사진 크기만큼 사용량이 더 든다: 640x480 한 장이면 보통 대화의 2~3배)
async function look(q, messages, ui) {
  const h = HW(); if (!CAMOK(h)) throw oops(L('카메라가 없어서 볼 수 없어요', 'I have no camera, so I cannot see'), 501);
  if (shooting) throw oops(L('지금 사진을 찍고 있어요', 'A photo is already being taken'), 409);
  shooting = true; const tmp = path.join(DATA, `.look-${crypto.randomBytes(6).toString('hex')}.jpg`); let image;
  try { await camRun(h.cameraTool, tmp, true); const b = fs.readFileSync(tmp); if (!b.length) throw oops(L('사진을 못 찍었어요', 'Could not take the photo'), 500);
    if (b.length > 200e3) throw oops(L('사진이 너무 커서 볼 수 없어요', 'The photo is too large to look at'), 500); image = b.toString('base64'); // 게이트웨이의 글 입력 상한(약 360KB) 안쪽으로
  } finally { shooting = false; fs.rmSync(tmp, { force: true }); }
  q = String(q || '').slice(0, 200) || L('앞에 뭐가 보여?', 'What do you see?');
  return ai(rpt(messages, [q, '볼게요.', '방금 카메라로 찍은 사진(붙임)을 보고 내 말에 답해 줘. 사진에 안 보이는 건 지어내지 말고, 흐리거나 어두워 잘 안 보이면 그렇다고 말해. 사람 얼굴로 누구인지 맞히려 하지 마.'],
    [q, 'Let me look.', 'Look at the photo I just took with the camera (attached) and answer my message. Do not make up things that are not in it; if it is blurry or too dark to tell, say so. Do not try to identify who a person is from their face.']), ctx(ui, false), { image });
}

export { shoot, look };
