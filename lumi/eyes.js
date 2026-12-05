// 눈 엔진: 상태(숫자) -> 스프링 보간 -> 레이어(시선/깜빡임/숨쉬기) -> 그리기.
// 그리기는 둥근사각형·다각형·타원·선만 쓴다 -> C++/ESP32 포팅 시 1:1 대응.
// 바깥에서 넣는 값(0이 기본): bob 위로 튐 · sway 좌우 · talk 말소리 박자(0..1, 납작) · swell 들을 때(0..1, 부풂) · merge 두 눈 -> 둥근 네모 하나(0..1)
// grow: 합친 네모 -> 화면 판(panel = {x, y, w, h, r}, 눈 좌표)으로 커짐(0..1). 다 커지면 그 안에 터미널·정보 등이 뜬다
const BG = '#000', FG = '#b4b9bf', FGA = a => `rgba(180,185,191,${a})`, SQ = 72; // SQ: 합친 눈 한 변
const SHAPE = new Set(['dizzy']); // 눈 대신 그리는 모양: 바뀔 때 작아졌다가 새 모양으로 커진다
const lerp = (a, b, m) => a + (b - a) * m;
const spring = (o, key, tgt, v, k, dt) => { // 임계 감쇠 스프링: 넘치지 않고 스르륵
  const a = k * (tgt - o[key]) - 2 * Math.sqrt(k) * v[key];
  v[key] += a * dt; o[key] += v[key] * dt;
};
class Eyes {
  constructor(W, H) {
    this.W = W; this.H = H;
    this.p = { ...DEF }; this.v = {}; for (const k in DEF) this.v[k] = 0;
    this.tgt = { ...DEF }; this.g = { x: 0, y: 0, tx: 0, ty: 0 }; this.gv = { x: 0, y: 0 };
    this.blink = 0; this.nextBlink = 2; this.nextGaze = 1; this.t = 0; this.blinkT = -1;
    this.fx = ''; this.pop = 1; this.popShape = false; // 지금 그리는 fx 와 바뀌는 중 크기(0..1)
    this.bob = 0; this.sway = 0; this.talk = 0; this.swell = 0; this.merge = 0; this.grow = 0; this.panel = { x: 0, y: 0, w: 240, h: 160, r: 8 };
  }
  set(e) { this.tgt = { ...DEF, ...(typeof e === 'string' ? EXPR[e] : e) }; }
  snap() { Object.assign(this.p, this.tgt); this.fx = this.tgt.fx; this.pop = 1; } // 보간 없이 즉시 적용
  update(dt) {
    dt = Math.min(dt, 0.05); this.t += dt; const P = this.p, T = this.tgt, g = this.g, asleep = T.fx === 'zzz';
    if (T.fx !== this.fx) { // 하트·소용돌이처럼 모양이 바뀌면 지금 것을 줄이고(0.16초) 바꾼 뒤 키운다(0.22초)
      this.popShape ||= SHAPE.has(this.fx) || SHAPE.has(T.fx);
      if ((this.pop -= dt / 0.16) <= 0) { this.pop = 0; this.fx = T.fx; }
    } else if ((this.pop += dt / 0.22) >= 1) { this.pop = 1; this.popShape = false; }
    // 시선: 혼자 두리번(2~5초마다 스르륵). 생각 중엔 위를 보며 천천히 굴리고, 잘 땐 가운데
    if (T.roll) { this.rolled = true; g.tx = Math.sin(this.t * 0.8) * 0.5; g.ty = -0.85; }
    else if (asleep) g.tx = g.ty = 0;
    else if (this.rolled) { this.rolled = false; g.tx = g.ty = 0; this.nextGaze = 1.5; }
    else if ((this.nextGaze -= dt) < 0) {
      this.nextGaze = 2 + Math.random() * 3;
      const home = Math.random() < 0.4; g.tx = home ? 0 : (Math.random() * 2 - 1) * 0.8; g.ty = home ? 0 : (Math.random() * 2 - 1) * 0.5;
    }
    for (let n = Math.ceil(dt / 0.008), i = 0; i < n; i++) { // 작은 걸음으로 나눠서 프레임이 들쭉날쭉해도 같은 움직임
      for (const k in DEF) if (k !== 'fx') spring(P, k, T[k], this.v, 110, dt / n); // 표정: 약 0.5초
      spring(g, 'x', g.tx, this.gv, 70, dt / n); spring(g, 'y', g.ty, this.gv, 70, dt / n); // 시선: 약 0.6초
    }
    // 깜빡임: 감기 0.09초, 뜨기 0.16초, 3~7초마다, 가끔 연속 2회
    if (!asleep && this.blinkT < 0 && (this.nextBlink -= dt) < 0) { this.blinkT = 0; this.double = Math.random() < 0.1; }
    if (this.blinkT >= 0) {
      this.blinkT += dt; const c = 0.09, o = 0.16, u = this.blinkT < c ? this.blinkT / c : Math.max(0, 1 - (this.blinkT - c) / o);
      this.blink = u * u * (3 - 2 * u);
      if (this.blinkT > c + o) { this.blinkT = -1; this.blink = 0; this.nextBlink = this.double ? 0.12 : 3 + Math.random() * 4; this.double = false; }
    }
  }
  draw(ctx) {
    const { W, H, p, t, g } = this, m = this.merge, G = this.grow, F = 1 - G, P = this.panel; // F: 얼굴다움. 판으로 커질수록 움직임·눈꺼풀이 빠진다
    ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
    const breathe = 1 + Math.sin(t * 1.4) * 0.02 * F;                                                  // 숨쉬기
    const dx = (Math.sin(t * 0.3) * 1.5 + this.sway) * F, dy = (Math.cos(t * 0.23) * 1.5 - this.bob) * F; // 번인 방지 미세 이동 + 음악
    const sh = p.shake ? [Math.sin(t * 60) * p.shake * F, Math.cos(t * 47) * p.shake * F] : [0, 0];
    const ps = this.pop * this.pop * (3 - 2 * this.pop), shp = this.popShape ? lerp(ps, 1, G) : 1;
    const eyes = [-1, 1].map(side => { // 합칠수록(m) 간격 0, 크기·모서리는 둥근 네모로, 커질수록(G) 판 크기·자리로
      const s = lerp(side < 0 ? p.sL : p.sR, 1, m) * (1 + 0.12 * this.swell * F) * shp;
      const w = lerp(lerp(p.w, SQ, m) * s * (1 + 0.06 * this.talk * F), P.w, G), h = lerp(lerp(p.h, SQ, m) * s * breathe * (1 - 0.3 * this.talk * F), P.h, G);
      const cx = lerp(W / 2 + side * p.gap / 2 * (1 - m) + g.x * lerp(14, 6, m) + dx + sh[0], P.x + P.w / 2, G);
      const cy = lerp(H / 2 + p.y + g.y * lerp(10, 5, m) + dy + sh[1], P.y + P.h / 2, G);
      return { side, w, h, cx, cy, x0: cx - w / 2, y0: cy - h / 2, wink: side > 0 ? p.winkR * F : 0 };
    });
    if (SHAPE.has(this.fx) && G === 0) for (const e of eyes) spiral(ctx, e.cx, e.cy, Math.min(e.w, e.h) * 0.5, t * 6 * e.side);
    else {
      const tilt = p.tilt * (1 - m), lidBot = p.lidBot * (1 - 0.45 * m) * F, base = Math.max(p.lidTop, p.shut) * F; // 합친 네모는 웃어도 반쪽이 되지 않게
      ctx.fillStyle = FG;
      for (const e of eyes) {
        e.top = Math.min(1, base + (1 - base) * Math.max(this.blink * F, e.wink));
        const rad = lerp(lerp(p.r, 0.6, m) * Math.min(e.w, e.h) / 2, P.r, G);
        if (e.top < 0.999) { path(ctx, e.x0, e.y0, e.w, e.h, rad); ctx.fill(); }
      }
      ctx.fillStyle = BG; // 눈꺼풀은 두 눈을 다 칠한 뒤 검게 덮는다(clip 없이 -> 이음선 없음, 합쳐질 때도 한 덩어리로 감김)
      for (const e of eyes) {
        if (e.top <= 0 && lidBot <= 0) continue;
        const yo = e.y0 + e.top * e.h, yi = e.y0 + Math.max(0, e.top + tilt) * e.h; // 바깥/안쪽 눈꺼풀 선
        const xl = e.x0 - 2, xr = e.x0 + e.w + 2, inner = -e.side; // inner +1: 안쪽이 오른쪽
        ctx.beginPath(); ctx.moveTo(xl, e.y0 - 2); ctx.lineTo(xr, e.y0 - 2); ctx.lineTo(xr, inner > 0 ? yi : yo); ctx.lineTo(xl, inner > 0 ? yo : yi); ctx.fill();
        if (lidBot > 0) { const R = e.w * 3; ctx.beginPath(); ctx.ellipse(e.cx, e.y0 + e.h - lidBot * e.h + R, R, R, 0, 0, 7); ctx.fill(); } // 아래 눈꺼풀 -> ^ 모양
      }
      for (const e of eyes) { // 다 감은 눈은 선 하나: 윙크는 ‿, 지그시 감기는 ^
        const a = (Math.max(e.wink, p.shut * F) - 0.75) / 0.25; if (a <= 0) continue;
        const dir = p.shut > e.wink ? -1 : 1;
        ctx.strokeStyle = FGA(Math.min(1, a)); ctx.lineWidth = e.h * 0.16; ctx.lineCap = 'round'; ctx.beginPath();
        ctx.moveTo(e.cx - e.w * 0.3, e.cy - dir * e.h * 0.05); ctx.quadraticCurveTo(e.cx, e.cy + dir * e.h * 0.14, e.cx + e.w * 0.3, e.cy - dir * e.h * 0.05); ctx.stroke();
      }
    }
    if (G > 0) return; // 판 위엔 덧그림 없음
    // 덧그림(z·?·점)은 바뀔 때 흐려졌다 나타난다. 합친 눈일 땐 옆으로 비킨다
    if (this.fx === 'zzz') for (let i = 0; i < 3; i++) {
      const u = (t * 0.35 + i / 3) % 1; ctx.fillStyle = FGA((1 - u) * ps);
      ctx.font = `bold ${10 + u * 12}px sans-serif`; ctx.fillText('z', W * 0.72 + u * 20, H * 0.35 + m * 16 - u * 40);
    }
    if (this.fx === 'q') { ctx.fillStyle = FGA(ps); ctx.font = 'bold 26px sans-serif'; ctx.fillText('?', W * 0.82 - m * 12, H * 0.22 + m * 40 + Math.sin(t * 4) * 3); }
    if (this.fx === 'dots') for (let i = 0; i < 3; i++) { // 생각 중: 점 3개가 차례로 밝아짐
      ctx.fillStyle = FGA(ps * (0.25 + 0.75 * Math.max(0, Math.sin(t * 4 - i * 0.9))));
      ctx.beginPath(); ctx.arc(W / 2 - 14 + m * 62 + i * 14, H / 2 + 58 * (1 - m), 3.5, 0, 7); ctx.fill();
    }
  }
}
function path(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.max(0, r)); }
function spiral(ctx, cx, cy, R, rot) {
  ctx.save(); ctx.strokeStyle = FG; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.beginPath();
  for (let a = 0; a < 6 * Math.PI; a += 0.2) { const r = R * a / (6 * Math.PI), x = cx + Math.cos(a + rot) * r, y = cy + Math.sin(a + rot) * r; a ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke(); ctx.restore();
}
