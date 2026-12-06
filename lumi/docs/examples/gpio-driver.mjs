// Example file driver: drives a PWM motor driver on a Linux board (Pi etc.) with commands such as gpioset/pinctrl. Not verified on hardware; it only shows the structure.
// Save as data/drivers/gpio.mjs and configure {"driver":"file","path":"gpio.mjs","pins":{"left":18,"right":19}}
import { execFile } from 'node:child_process';
export default o => ({
  name: 'gpio',
  caps: { drive: true },
  open(emit) {
    emit({ connected: true });
  },
  send(m) {
    if (m.t !== 'drive') return;
    const l = Math.max(-1, Math.min(1, m.lin - m.ang)),
      r = Math.max(-1, Math.min(1, m.lin + m.ang));
    // Call your motor driver here (PWM duty = |l|, |r|; direction pin = sign). Example: execFile('pinctrl', ['set', String(o.pins.left), 'op', l > 0 ? 'dh' : 'dl'])
    void [l, r, execFile];
  },
  close() {},
});
