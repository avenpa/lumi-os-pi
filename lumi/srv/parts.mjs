import { createHome } from './home.mjs';
import { hw } from './hw.mjs';
import path from 'node:path';
import { createRobot } from '../robot.mjs';
import { langOf } from '../ai.mjs';
import { DATA, L, read, setupJ } from './core.mjs';

const HA = createHome({ dataDir: DATA }); // 스마트홈(연결 안 했으면 아무것도 안 한다)
// 부품: 화면은 늘 있다. 한 줄로 있는 것 / 없는 것(바퀴 몸·AI 움직임은 ROBOT 이 정한다). 말하기 막힘(speaker 없음)·움직임 막힘은 finish() 가 같은 기준으로 한 번 더 거른다
const HW = () => ({ ...hw(), body: !!ROBOT }), CAMOK = h => !!(h.camera && h.cameraTool);
function partsLine(h = HW()) {
  const P = [[true, '화면', 'screen'], [h.mic, '마이크', 'microphone'], [h.speaker, '스피커', 'speaker'], [CAMOK(h), '카메라', 'camera'], [h.body, '몸(바퀴)', 'body (wheels)'], [h.battery, '배터리', 'battery']];
  const f = (on, i) => P.filter(x => !!x[0] === on).map(x => x[i]).join('·');
  return L(`이 로봇의 부품: ${f(true, 1)} 있음${P.some(x => !x[0]) ? ` / ${f(false, 1)} 없음(없는 부품이 필요한 일은 못 한다고 말해)` : ''}`, `This robot's parts: ${f(true, 2)} present${P.some(x => !x[0]) ? ` / ${f(false, 2)} missing (say you cannot do things that need a missing part)` : ''}`);
}
// 로봇 몸(선택): data/robot.json 또는 LUMI_ROBOT='{"driver":"sim"}'. 없으면 화면·AI 만 있는 기기. 설명 docs/ROBOT-SDK.md
let ROBOT = null;
async function initRobot() { // server.mjs 가 켤 때 한 번. 설정이 틀리거나 몸이 10초 안에 안 열려도(시리얼이 멈춤 등) 서버는 몸 없이 뜬다: 안 그러면 감시가 안 뜨는 서버로 보고 되돌린다
  let t;
  try {
    const c = process.env.LUMI_ROBOT ? JSON.parse(process.env.LUMI_ROBOT) : JSON.parse(read(path.join(DATA, 'robot.json')) || 'null');
    const p = createRobot(c, { dataDir: DATA, log: console.error, lang: langOf(setupJ().lang) });
    ROBOT = await Promise.race([p, new Promise((_, no) => { t = setTimeout(() => { p.then(r => r?.close(), () => {}); no(new Error('10초 안에 안 열림')); }, 1e4); })]); // 늦게 열린 몸은 닫는다(시리얼 포트를 쥐고 있지 않게)
  } catch (e) { console.error('robot 설정 오류:', e.message); } finally { clearTimeout(t); }
}

export { partsLine, HW, ROBOT, CAMOK, HA, initRobot };
