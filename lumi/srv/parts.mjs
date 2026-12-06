import { createHome } from './home.mjs';
import { hw } from './hw.mjs';
import path from 'node:path';
import { createRobot } from '../robot.mjs';
import { langOf } from '../ai.mjs';
import { DATA, L, read, setupJ } from './core.mjs';

const HA = createHome({ dataDir: DATA }); // smart home (does nothing when not connected)
// Parts: the screen is always there. One line says what exists and what does not (wheeled body and AI motion are decided by ROBOT). Speech blocked (no speaker) and motion blocked are filtered once more by finish() with the same criteria
const HW = () => ({ ...hw(), body: !!ROBOT }),
  CAMOK = h => !!(h.camera && h.cameraTool);
function partsLine(h = HW()) {
  const P = [
    [true, '화면', 'screen'],
    [h.mic, '마이크', 'microphone'],
    [h.speaker, '스피커', 'speaker'],
    [CAMOK(h), '카메라', 'camera'],
    [h.body, '몸(바퀴)', 'body (wheels)'],
    [h.battery, '배터리', 'battery'],
  ];
  const f = (on, i) =>
    P.filter(x => !!x[0] === on)
      .map(x => x[i])
      .join('·');
  return L(
    `이 로봇의 부품: ${f(true, 1)} 있음${P.some(x => !x[0]) ? ` / ${f(false, 1)} 없음(없는 부품이 필요한 일은 못 한다고 말해)` : ''}`,
    `This robot's parts: ${f(true, 2)} present${P.some(x => !x[0]) ? ` / ${f(false, 2)} missing (say you cannot do things that need a missing part)` : ''}`
  );
}
// Robot body (optional): data/robot.json or LUMI_ROBOT='{"driver":"sim"}'. Without it the device has only the screen and AI. See docs/ROBOT-SDK.md
let ROBOT = null;
async function initRobot() {
  // called once when server.mjs starts. If the config is wrong or the body does not open within 10s (e.g. a stuck serial port), the server still starts without a body; otherwise the watchdog would see a server that never comes up and roll back
  let t;
  try {
    const c = process.env.LUMI_ROBOT
      ? JSON.parse(process.env.LUMI_ROBOT)
      : JSON.parse(read(path.join(DATA, 'robot.json')) || 'null');
    const p = createRobot(c, { dataDir: DATA, log: console.error, lang: langOf(setupJ().lang) });
    ROBOT = await Promise.race([
      p,
      new Promise((_, no) => {
        t = setTimeout(() => {
          p.then(
            r => r?.close(),
            () => {}
          );
          no(new Error('10초 안에 안 열림'));
        }, 1e4);
      }),
    ]); // a body that opens late is closed (so it does not hold the serial port)
  } catch (e) {
    console.error('robot 설정 오류:', e.message);
  } finally {
    clearTimeout(t);
  }
}

export { partsLine, HW, ROBOT, CAMOK, HA, initRobot };
