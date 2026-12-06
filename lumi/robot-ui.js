// Robot panel: shown in the app list only on devices with a robot body attached (server /api/robot). Direction buttons send a command every 0.2 s while held (a command lives 0.4 s) and stop on release, so the robot stops by itself if the screen freezes or the finger lifts.
(() => {
  const btn = $('[data-card=robot]'),
    cv = $('#rmap'),
    g = cv.getContext('2d');
  let info = null,
    tm = null,
    hold = null;
  const send = c => post('/api/robot/cmd', JSON.stringify(c)).catch(() => {});
  const poll = async () => {
    if (card !== 'robot') return (tm = null);
    try {
      info = await fetch('/api/robot').then(r => r.json());
    } catch {}
    draw();
    tm = setTimeout(poll, 250);
  };
  const draw = () => {
    const none = !info?.enabled;
    $('#rnone').hidden = !none;
    $('#rbox').hidden = none;
    $('#restop').hidden = none;
    if (none) return;
    const s = info.state,
      W = s.room_w || 4,
      H = s.room_h || 3;
    $('#rsub').textContent = `${info.driver}${s.connected ? '' : L(' · 연결 안 됨', ' · not connected')}`;
    $('#restop').textContent = info.estop
      ? L('비상정지 해제', 'Release emergency stop')
      : L('비상정지', 'Emergency stop');
    $('#restop').classList.toggle('on', info.estop);
    g.clearRect(0, 0, cv.width, cv.height);
    if (s.x != null) {
      // top-down room view: the robot is a triangle (pointed end = front)
      const k = Math.min((cv.width - 16) / W, (cv.height - 16) / H),
        ox = (cv.width - W * k) / 2,
        oy = (cv.height - H * k) / 2;
      g.strokeStyle = '#596067';
      g.lineWidth = 2;
      g.strokeRect(ox, oy, W * k, H * k);
      g.save();
      g.translate(ox + s.x * k, oy + (H - s.y) * k);
      g.rotate(-s.th);
      g.fillStyle = s.bump ? '#c4362a' : '#15181b';
      g.beginPath();
      g.moveTo(16, 0);
      g.lineTo(-11, -10);
      g.lineTo(-11, 10);
      g.closePath();
      g.fill();
      g.restore();
    } else {
      g.fillStyle = '#596067';
      g.font = '15px sans-serif';
      g.fillText(L('위치 정보가 없는 로봇이에요', 'This robot has no position data'), 14, 30);
    }
    const names = {
        distance_cm: L('앞 거리', 'Front distance'),
        battery: L('배터리', 'Battery'),
        bump: L('부딪힘', 'Bump'),
      },
      ul = $('#rsen');
    ul.replaceChildren();
    for (const [k, v] of Object.entries(s))
      if (!/^(x|y|th|v|w|room_[wh]|connected|hello|led|servo_.*)$/.test(k))
        ul.append(
          Object.assign(
            el(
              'li',
              `${names[k] || k}  ${typeof v === 'number' ? v : String(v)}${k === 'distance_cm' ? ' cm' : k === 'battery' ? ' %' : ''}`
            )
          )
        );
    $('#rled').hidden = !info.caps.led;
    const sv = $('#rservo'),
      ids = info.caps.servos || [];
    if (sv.children.length !== ids.length) {
      sv.replaceChildren();
      for (const id of ids) {
        const r = Object.assign(document.createElement('input'), {
          type: 'range',
          min: -100,
          max: 100,
          value: 0,
          ariaLabel: id,
        });
        r.oninput = () => send({ t: 'servo', id, pos: r.value / 100 });
        sv.append(el('h3', id), r);
      }
    }
  };
  const go = (lin, ang) => {
    stop();
    if (!lin && !ang) return send({ t: 'stop' });
    const tick = () => send({ t: 'drive', lin, ang, ms: 400 });
    tick();
    hold = setInterval(tick, 200);
  };
  const stop = () => {
    if (hold) {
      clearInterval(hold);
      hold = null;
      send({ t: 'stop' });
    }
  };
  for (const b of $$('#rpad .b')) {
    const [l, a] = b.dataset.m.split(',').map(Number);
    b.onpointerdown = e => {
      b.setPointerCapture(e.pointerId);
      go(l, a);
    };
    b.onpointerup = b.onpointercancel = b.onlostpointercapture = stop;
  }
  for (const b of $$('#rled .b')) b.onclick = () => send({ t: 'led', color: b.dataset.c });
  $('#restop').onclick = () => send({ t: info?.estop ? 'reset' : 'estop' }).then(poll);
  const KEYS = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, 1], ArrowRight: [0, -1] };
  let key = null;
  addEventListener('keydown', e => {
    if (card !== 'robot' || e.repeat || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
    if (e.key === ' ') {
      e.preventDefault();
      return go(0, 0);
    }
    const k = KEYS[e.key];
    if (k) {
      e.preventDefault();
      key = e.key;
      go(...k);
    }
  });
  addEventListener('keyup', e => {
    if (e.key === key) {
      key = null;
      stop();
    }
  });
  addEventListener('blur', stop);
  addEventListener('lumi-lang', () => info && draw()); // on language change, redraw the text only
  Object.assign(OPEN, {
    robot: () => {
      if (!tm) poll();
    },
  });
  fetch('/api/robot')
    .then(r => r.json())
    .then(
      j => {
        info = j;
        if (j.enabled) btn.hidden = false;
      },
      () => {}
    );
})();
