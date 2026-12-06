// Eye engine: state (numbers) -> spring interpolation -> layers (gaze / blink / breathing) -> drawing.
// Drawing uses only rounded rects, polygons, ellipses and lines, so it maps 1:1 when porting to C++/ESP32.
// Values set from outside (default 0): bob = bounce up, sway = side to side, talk = speech beat (0..1, flattens), swell = listening (0..1, puffs up), merge = two eyes -> one rounded square (0..1)
// grow: merged square -> screen panel (panel = {x, y, w, h, r} in eye coordinates), 0..1. Once fully grown, a terminal, info etc. is shown inside it.
const BG = '#000',
  FG = '#b4b9bf',
  FGA = a => `rgba(180,185,191,${a})`,
  SQ = 72; // SQ: side length of the merged eye
const SHAPE = new Set(['dizzy']); // shapes drawn instead of eyes: shrink on change, then grow into the new shape
const lerp = (a, b, m) => a + (b - a) * m;
const spring = (o, key, tgt, v, k, dt) => {
  // critically damped spring: no overshoot
  const a = k * (tgt - o[key]) - 2 * Math.sqrt(k) * v[key];
  v[key] += a * dt;
  o[key] += v[key] * dt;
};
class Eyes {
  constructor(W, H) {
    this.W = W;
    this.H = H;
    this.p = { ...DEF };
    this.v = {};
    for (const k in DEF) this.v[k] = 0;
    this.tgt = { ...DEF };
    this.g = { x: 0, y: 0, tx: 0, ty: 0 };
    this.gv = { x: 0, y: 0 };
    this.blink = 0;
    this.nextBlink = 2;
    this.nextGaze = 1;
    this.t = 0;
    this.blinkT = -1;
    this.fx = '';
    this.pop = 1;
    this.popShape = false; // fx currently drawn and its size while switching (0..1)
    this.bob = 0;
    this.sway = 0;
    this.talk = 0;
    this.swell = 0;
    this.merge = 0;
    this.grow = 0;
    this.panel = { x: 0, y: 0, w: 240, h: 160, r: 8 };
  }
  set(e) {
    this.tgt = { ...DEF, ...(typeof e === 'string' ? EXPR[e] : e) };
  }
  snap() {
    Object.assign(this.p, this.tgt);
    this.fx = this.tgt.fx;
    this.pop = 1;
  } // apply immediately, no interpolation
  update(dt) {
    dt = Math.min(dt, 0.05);
    this.t += dt;
    const P = this.p,
      T = this.tgt,
      g = this.g,
      asleep = T.fx === 'zzz';
    if (T.fx !== this.fx) {
      // when the shape changes (heart, swirl...), shrink the current one (0.16 s), swap, then grow (0.22 s)
      this.popShape ||= SHAPE.has(this.fx) || SHAPE.has(T.fx);
      if ((this.pop -= dt / 0.16) <= 0) {
        this.pop = 0;
        this.fx = T.fx;
      }
    } else if ((this.pop += dt / 0.22) >= 1) {
      this.pop = 1;
      this.popShape = false;
    }
    // Gaze: wanders on its own every 2-5 s. While thinking it looks up and rolls slowly; asleep it looks at the center.
    if (T.roll) {
      this.rolled = true;
      g.tx = Math.sin(this.t * 0.8) * 0.5;
      g.ty = -0.85;
    } else if (asleep) g.tx = g.ty = 0;
    else if (this.rolled) {
      this.rolled = false;
      g.tx = g.ty = 0;
      this.nextGaze = 1.5;
    } else if ((this.nextGaze -= dt) < 0) {
      this.nextGaze = 2 + Math.random() * 3;
      const home = Math.random() < 0.4;
      g.tx = home ? 0 : (Math.random() * 2 - 1) * 0.8;
      g.ty = home ? 0 : (Math.random() * 2 - 1) * 0.5;
    }
    for (let n = Math.ceil(dt / 0.008), i = 0; i < n; i++) {
      // small sub-steps keep the motion the same under uneven frame times
      for (const k in DEF) if (k !== 'fx') spring(P, k, T[k], this.v, 110, dt / n); // expression: ~0.5 s
      spring(g, 'x', g.tx, this.gv, 70, dt / n);
      spring(g, 'y', g.ty, this.gv, 70, dt / n); // gaze: ~0.6 s
    }
    // Blink: close 0.09 s, open 0.16 s, every 3-7 s, sometimes twice in a row
    if (!asleep && this.blinkT < 0 && (this.nextBlink -= dt) < 0) {
      this.blinkT = 0;
      this.double = Math.random() < 0.1;
    }
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const c = 0.09,
        o = 0.16,
        u = this.blinkT < c ? this.blinkT / c : Math.max(0, 1 - (this.blinkT - c) / o);
      this.blink = u * u * (3 - 2 * u);
      if (this.blinkT > c + o) {
        this.blinkT = -1;
        this.blink = 0;
        this.nextBlink = this.double ? 0.12 : 3 + Math.random() * 4;
        this.double = false;
      }
    }
  }
  draw(ctx) {
    const { W, H, p, t, g } = this,
      m = this.merge,
      G = this.grow,
      F = 1 - G,
      P = this.panel; // F: how face-like it is; motion and eyelids fade out as it grows into a panel
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, H);
    const breathe = 1 + Math.sin(t * 1.4) * 0.02 * F; // breathing
    const dx = (Math.sin(t * 0.3) * 1.5 + this.sway) * F,
      dy = (Math.cos(t * 0.23) * 1.5 - this.bob) * F; // tiny drift against burn-in + music sway/bob
    const sh = p.shake ? [Math.sin(t * 60) * p.shake * F, Math.cos(t * 47) * p.shake * F] : [0, 0];
    const ps = this.pop * this.pop * (3 - 2 * this.pop),
      shp = this.popShape ? lerp(ps, 1, G) : 1;
    const eyes = [-1, 1].map(side => {
      // the more merged (m): gap 0, size and corners approach one rounded square; the more grown (G): panel size and position
      const s = lerp(side < 0 ? p.sL : p.sR, 1, m) * (1 + 0.12 * this.swell * F) * shp;
      const w = lerp(lerp(p.w, SQ, m) * s * (1 + 0.06 * this.talk * F), P.w, G),
        h = lerp(lerp(p.h, SQ, m) * s * breathe * (1 - 0.3 * this.talk * F), P.h, G);
      const cx = lerp(W / 2 + ((side * p.gap) / 2) * (1 - m) + g.x * lerp(14, 6, m) + dx + sh[0], P.x + P.w / 2, G);
      const cy = lerp(H / 2 + p.y + g.y * lerp(10, 5, m) + dy + sh[1], P.y + P.h / 2, G);
      return { side, w, h, cx, cy, x0: cx - w / 2, y0: cy - h / 2, wink: side > 0 ? p.winkR * F : 0 };
    });
    if (SHAPE.has(this.fx) && G === 0)
      for (const e of eyes) spiral(ctx, e.cx, e.cy, Math.min(e.w, e.h) * 0.5, t * 6 * e.side);
    else {
      const tilt = p.tilt * (1 - m),
        lidBot = p.lidBot * (1 - 0.45 * m) * F,
        base = Math.max(p.lidTop, p.shut) * F; // keep a merged square from turning into a half shape when smiling
      ctx.fillStyle = FG;
      for (const e of eyes) {
        e.top = Math.min(1, base + (1 - base) * Math.max(this.blink * F, e.wink));
        const rad = lerp((lerp(p.r, 0.6, m) * Math.min(e.w, e.h)) / 2, P.r, G);
        if (e.top < 0.999) {
          path(ctx, e.x0, e.y0, e.w, e.h, rad);
          ctx.fill();
        }
      }
      ctx.fillStyle = BG; // Eyelids are painted black over both eyes after they are drawn (no clip: no seams, and a merged eye closes as one piece)
      for (const e of eyes) {
        if (e.top <= 0 && lidBot <= 0) continue;
        const yo = e.y0 + e.top * e.h,
          yi = e.y0 + Math.max(0, e.top + tilt) * e.h; // outer / inner eyelid line
        const xl = e.x0 - 2,
          xr = e.x0 + e.w + 2,
          inner = -e.side; // inner +1: the inner side is on the right
        ctx.beginPath();
        ctx.moveTo(xl, e.y0 - 2);
        ctx.lineTo(xr, e.y0 - 2);
        ctx.lineTo(xr, inner > 0 ? yi : yo);
        ctx.lineTo(xl, inner > 0 ? yo : yi);
        ctx.fill();
        if (lidBot > 0) {
          const R = e.w * 3;
          ctx.beginPath();
          ctx.ellipse(e.cx, e.y0 + e.h - lidBot * e.h + R, R, R, 0, 0, 7);
          ctx.fill();
        } // lower eyelid -> ^ shape
      }
      for (const e of eyes) {
        // a fully closed eye is a single line: wink is ‿, gentle closing is ^
        const a = (Math.max(e.wink, p.shut * F) - 0.75) / 0.25;
        if (a <= 0) continue;
        const dir = p.shut > e.wink ? -1 : 1;
        ctx.strokeStyle = FGA(Math.min(1, a));
        ctx.lineWidth = e.h * 0.16;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(e.cx - e.w * 0.3, e.cy - dir * e.h * 0.05);
        ctx.quadraticCurveTo(e.cx, e.cy + dir * e.h * 0.14, e.cx + e.w * 0.3, e.cy - dir * e.h * 0.05);
        ctx.stroke();
      }
    }
    if (G > 0) return; // no overlays on a panel
    // Overlays (z, ?, dots) fade out and in when they change. They move aside when the eyes are merged.
    if (this.fx === 'zzz')
      for (let i = 0; i < 3; i++) {
        const u = (t * 0.35 + i / 3) % 1;
        ctx.fillStyle = FGA((1 - u) * ps);
        ctx.font = `bold ${10 + u * 12}px sans-serif`;
        ctx.fillText('z', W * 0.72 + u * 20, H * 0.35 + m * 16 - u * 40);
      }
    if (this.fx === 'q') {
      ctx.fillStyle = FGA(ps);
      ctx.font = 'bold 26px sans-serif';
      ctx.fillText('?', W * 0.82 - m * 12, H * 0.22 + m * 40 + Math.sin(t * 4) * 3);
    }
    if (this.fx === 'dots')
      for (let i = 0; i < 3; i++) {
        // thinking: 3 dots light up in turn
        ctx.fillStyle = FGA(ps * (0.25 + 0.75 * Math.max(0, Math.sin(t * 4 - i * 0.9))));
        ctx.beginPath();
        ctx.arc(W / 2 - 14 + m * 62 + i * 14, H / 2 + 58 * (1 - m), 3.5, 0, 7);
        ctx.fill();
      }
  }
}
function path(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, r));
}
function spiral(ctx, cx, cy, R, rot) {
  ctx.save();
  ctx.strokeStyle = FG;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let a = 0; a < 6 * Math.PI; a += 0.2) {
    const r = (R * a) / (6 * Math.PI),
      x = cx + Math.cos(a + rot) * r,
      y = cy + Math.sin(a + rot) * r;
    a ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}
