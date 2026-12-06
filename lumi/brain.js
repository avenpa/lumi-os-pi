// Brain: events -> mood (v = mood, e = energy, both -1..1) changes + clip playback. With no clip playing, picks an expression from mood and idle time.
// eyes: set(expression); io: motor(l,r,ms), sound(name). No DOM, so it ports to C++ as is.
const IDLE_SLEEPY = 120,
  IDLE_SLEEP = 300; // seconds of idle before drowsy / asleep
const clamp = x => Math.max(-1, Math.min(1, x));
class Brain {
  constructor(eyes, io = {}, hour = () => new Date().getHours()) {
    this.eyes = eyes;
    this.io = io;
    this.hour = hour;
    this.spontT = 8 + Math.random() * 12;
    this.v = 0;
    this.e = 0.2;
    this.idle = 0;
    this.cur = '';
    this.clip = null;
    this.ct = 0;
    this.si = 0;
  }
  boot() {
    this.eyes.set('boot');
    this.eyes.snap?.();
    this.cur = 'boot';
    this.play(CLIPS.boot);
  } // screen on: one merged eye splits into two
  asleep() {
    return this.cur === 'sleep';
  }
  play(clip) {
    this.clip = clip;
    this.ct = 0;
    this.si = 0;
    this.idle = 0;
  }
  event(name) {
    const ev = EVENTS[name];
    if (!ev) return;
    if (this.asleep()) {
      this.e = clamp(this.e + 0.4);
      this.play(CLIPS.wake);
      return;
    } // waking from sleep plays the wake clip instead of the event
    this.v = clamp(this.v + ev.dv);
    this.e = clamp(this.e + ev.de);
    this.play(CLIPS[ev.clip]);
  }
  mood() {
    const { v, e } = this;
    if (v < -0.55 && e > -0.3) return 'angry';
    if (e < -0.5) return 'sleepy';
    if (this.base && Math.abs(v) < 0.5) return this.base; // current mood from the server (sent as `mood` with each reply; mirrors face/eyes.cpp)
    if (v > 0.5) return 'happy';
    if (v < -0.5) return 'sad';
    if (v < -0.2 && e < 0) return 'bored';
    return 'neutral';
  }
  show(n) {
    if (n !== this.cur) {
      this.cur = n;
      this.eyes.set(n);
    }
  }
  update(dt) {
    const h = this.hour(),
      night = h >= 22 || h < 6;
    this.v -= this.v * Math.min(1, dt * 0.05); // mood decays slowly toward calm
    this.e += ((night ? -0.6 : 0.2) - this.e) * Math.min(1, dt * 0.03); // energy drifts lower at night
    this.idle += dt;
    if (this.clip) {
      this.ct += dt;
      const s = this.clip.steps;
      while (this.si < s.length && s[this.si].t <= this.ct) {
        const st = s[this.si++];
        if (st.e) this.show(st.e);
        if (st.motor) this.io.motor?.(...st.motor);
        if (st.snd) this.io.sound?.(st.snd);
      }
      if (this.ct >= this.clip.dur) this.clip = null;
      return;
    }
    if ((this.spontT -= dt) < 0) {
      // idle fidgets (until it falls asleep)
      this.spontT = 14 + Math.random() * 20;
      if (this.idle < 6) {
        this.clip = { dur: 1.8, steps: [{ t: 0, e: SPONT[Math.floor(Math.random() * SPONT.length)] }] };
        this.ct = 0;
        this.si = 0;
        return;
      }
    }
    this.show(this.idle > IDLE_SLEEP ? 'sleep' : this.idle > IDLE_SLEEPY ? 'sleepy' : this.mood());
  }
}
