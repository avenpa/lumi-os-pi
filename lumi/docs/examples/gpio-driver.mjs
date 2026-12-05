// 예제 file 드라이버: 리눅스 보드(Pi 등)의 PWM 모터 드라이버를 gpioset/pinctrl 같은 명령으로 직접 움직인다. 하드웨어에서는 검증 안 됨 — 구조만 보여 주는 예.
// data/drivers/gpio.mjs 로 넣고 {"driver":"file","path":"gpio.mjs","pins":{"left":18,"right":19}}
import { execFile } from 'node:child_process';
export default (o) => ({
  name: 'gpio', caps: { drive: true },
  open(emit) { emit({ connected: true }); },
  send(m) {
    if (m.t !== 'drive') return;
    const l = Math.max(-1, Math.min(1, m.lin - m.ang)), r = Math.max(-1, Math.min(1, m.lin + m.ang));
    // 여기서 내 모터 드라이버 제어(PWM 듀티 = |l|, |r|; 방향 핀 = 부호)를 호출. 예: execFile('pinctrl', ['set', String(o.pins.left), 'op', l > 0 ? 'dh' : 'dl'])
    void [l, r, execFile];
  },
  close() {},
});
