// 두뇌: 이벤트 -> 감정(v 기분, e 에너지: -1..1) 변화 + 클립 재생. 클립이 없으면 감정/방치 시간에 맞는 표정을 고른다.
// eyes: set(표정), io: motor(l,r,ms), sound(name). DOM 없음 -> 그대로 C++로 옮길 수 있다.
const IDLE_SLEEPY = 120, IDLE_SLEEP = 300; // 초: 혼자 두면 2분 뒤 졸고 5분 뒤 잠
const clamp = x => Math.max(-1, Math.min(1, x));
class Brain {
  constructor(eyes, io = {}, hour = () => new Date().getHours()) {
    this.eyes = eyes; this.io = io; this.hour = hour;
    this.spontT = 8 + Math.random() * 12;
    this.v = 0; this.e = 0.2; this.idle = 0; this.cur = ''; this.clip = null; this.ct = 0; this.si = 0;
  }
  boot() { this.eyes.set('boot'); this.eyes.snap?.(); this.cur = 'boot'; this.play(CLIPS.boot); } // 화면 켜짐: 하나로 합쳐진 눈 -> 둘로 갈라짐
  asleep() { return this.cur === 'sleep'; }
  play(clip) { this.clip = clip; this.ct = 0; this.si = 0; this.idle = 0; }
  event(name) {
    const ev = EVENTS[name]; if (!ev) return;
    if (this.asleep()) { this.e = clamp(this.e + 0.4); this.play(CLIPS.wake); return; } // 자다 깨면 이벤트 대신 기상
    this.v = clamp(this.v + ev.dv); this.e = clamp(this.e + ev.de); this.play(CLIPS[ev.clip]);
  }
  mood() {
    const { v, e } = this;
    if (v < -0.55 && e > -0.3) return 'angry';
    if (e < -0.5) return 'sleepy';
    if (this.base && Math.abs(v) < 0.5) return this.base; // 루미의 지금 기분(서버가 답마다 mood 로 준다: face/eyes.cpp 와 같게)
    if (v > 0.5) return 'happy';
    if (v < -0.5) return 'sad';
    if (v < -0.2 && e < 0) return 'bored';
    return 'neutral';
  }
  show(n) { if (n !== this.cur) { this.cur = n; this.eyes.set(n); } }
  update(dt) {
    const h = this.hour(), night = h >= 22 || h < 6;
    this.v -= this.v * Math.min(1, dt * 0.05);                              // 기분은 서서히 평온으로
    this.e += ((night ? -0.6 : 0.2) - this.e) * Math.min(1, dt * 0.03);      // 에너지는 밤엔 낮은 쪽으로
    this.idle += dt;
    if (this.clip) {
      this.ct += dt; const s = this.clip.steps;
      while (this.si < s.length && s[this.si].t <= this.ct) {
        const st = s[this.si++]; if (st.e) this.show(st.e);
        if (st.motor) this.io.motor?.(...st.motor); if (st.snd) this.io.sound?.(st.snd);
      }
      if (this.ct >= this.clip.dur) this.clip = null;
      return;
    }
    if ((this.spontT -= dt) < 0) { // 혼자 하는 잔동작(잠들기 전까지)
      this.spontT = 14 + Math.random() * 20;
      if (this.idle < 6) { this.clip = { dur: 1.8, steps: [{ t: 0, e: SPONT[Math.floor(Math.random() * SPONT.length)] }] }; this.ct = 0; this.si = 0; return; }
    }
    this.show(this.idle > IDLE_SLEEP ? 'sleep' : this.idle > IDLE_SLEEPY ? 'sleepy' : this.mood());
  }
}
