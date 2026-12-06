// Sound of the web lumi-face (window.LV): voice playback (TTS wav), listening (microphone -> 16kHz wav) and chimes. Called from Voice and chime in web.cpp (screen thread).
// Same rules as the device (talk.cpp, media.cpp): voice at 1.1x, mouth size = volume x 3.5, listening ends after 0.9 s of quiet following speech or 6 s without speech (15 s max).
(() => {
  let ac = null,
    cur = null,
    an = null,
    rec = null;
  const ctx = () => {
    if (!ac) {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return null;
      ac = new A();
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac;
  };
  const rms = a => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * a[i];
    return Math.sqrt(s / Math.max(1, a.length));
  };
  const done = (fn, ...a) => {
    try {
      const f = Module['_' + fn];
      if (f) f(...a);
    } catch (e) {
      console.warn(e);
    }
  };
  const LV = (window.LV = {
    // browsers only play sound after a user gesture: wake the audio on the page's first press
    unlock() {
      ctx();
    },
    play(bytes, gen, vol) {
      const c = ctx();
      if (!c) return 0;
      LV.stop();
      const my = { gen, src: null, stopped: false };
      cur = my;
      c.decodeAudioData(bytes.buffer.slice(0)).then(
        buf => {
          if (cur !== my || my.stopped) return done('webPlayDone', gen);
          const s = c.createBufferSource(),
            g = c.createGain();
          s.buffer = buf;
          s.playbackRate.value = 1.1;
          g.gain.value = Math.max(0, Math.min(1, vol));
          an = c.createAnalyser();
          an.fftSize = 1024;
          s.connect(an);
          an.connect(g);
          g.connect(c.destination);
          s.onended = () => {
            if (cur === my) {
              cur = null;
              an = null;
            }
            done('webPlayDone', gen);
          };
          my.src = s;
          s.start();
        },
        () => {
          if (cur === my) cur = null;
          done('webPlayDone', gen);
        }
      );
      return 1;
    },
    stop() {
      const p = cur;
      if (!p) return;
      p.stopped = true;
      cur = null;
      an = null;
      if (p.src)
        try {
          p.src.stop();
        } catch {}
    },
    level() {
      if (rec) return rec.lvl;
      if (!an) return 0;
      const a = LV._buf && LV._buf.length === an.fftSize ? LV._buf : (LV._buf = new Float32Array(an.fftSize));
      an.getFloatTimeDomainData(a);
      return Math.min(1, rms(a) * 3.5);
    },
    listen() {
      const md = navigator.mediaDevices;
      if (!md || !md.getUserMedia || rec) return 0;
      const c = ctx();
      if (!c) return 0;
      const R = {
        lvl: 0,
        stop: false,
        pcm: [],
        rate: c.sampleRate,
        floor: 0.01,
        heard: 0,
        quiet: 0,
        age: 0,
        fin: false,
      };
      rec = R;
      md.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      }).then(
        st => {
          if (rec !== R || R.stop) {
            st.getTracks().forEach(t => t.stop());
            return finish(R, null, st);
          }
          const src = c.createMediaStreamSource(st),
            sp = c.createScriptProcessor(2048, 1, 1),
            mute = c.createGain();
          mute.gain.value = 0;
          let left = new Float32Array(0);
          const step = Math.round(R.rate * 0.02),
            dt = 0.02;
          sp.onaudioprocess = e => {
            if (R.fin) return;
            const d = e.inputBuffer.getChannelData(0),
              a = new Float32Array(left.length + d.length);
            a.set(left);
            a.set(d, left.length);
            let i = 0;
            // same rule as the device (every 20 ms)
            for (; i + step <= a.length; i += step) {
              const ch = a.subarray(i, i + step),
                r = rms(ch);
              R.pcm.push(ch.slice());
              R.floor = Math.min(R.floor * (1 + dt * 0.3), Math.max(r, 0.002));
              if (r > Math.max(0.01, R.floor * 3)) {
                R.heard += dt;
                R.quiet = 0;
              } else R.quiet += dt;
              R.age += dt;
              R.lvl = Math.min(1, r * 5);
              if (R.stop || (R.heard > 0.25 && R.quiet > 0.9) || (R.heard < 0.25 && R.age > 6) || R.age >= 15) {
                finish(R, [src, sp, mute], st);
                return;
              }
            }
            left = a.slice(i);
          };
          // do not output sound (gain 0), only keep the processing running
          src.connect(sp);
          sp.connect(mute);
          mute.connect(c.destination);
          R.nodes = [src, sp, mute];
          R.st = st;
        },
        () => finish(R, null, null, 2)
      );
      return 1;
    },
    listenStop() {
      if (rec) rec.stop = true;
    },
    // chimes: same table as the device's media.cpp (sine, decaying exponentially from 0.25 to 1/1000)
    chime(tone, vol) {
      const c = ctx();
      if (!c) return;
      const T = {
        beep: [
          [1046, 0, 0.18],
          [1046, 0.25, 0.18],
          [1046, 0.5, 0.18],
        ],
        bell: [
          [880, 0, 1.2],
          [2430, 0, 0.5],
          [880, 0.7, 1.2],
          [2430, 0.7, 0.5],
        ],
        soft: [
          [523, 0, 0.5],
          [659, 0.3, 0.5],
          [784, 0.6, 0.8],
        ],
      };
      const g0 = 0.25 * Math.max(0, Math.min(1, vol)) + 1e-4,
        t0 = c.currentTime + 0.02;
      for (const [f, t, d] of T[tone] || T.beep) {
        const o = c.createOscillator(),
          g = c.createGain();
        o.frequency.value = f;
        g.gain.setValueAtTime(g0, t0 + t);
        g.gain.exponentialRampToValueAtTime(1e-3, t0 + t + d);
        o.connect(g);
        g.connect(c.destination);
        o.start(t0 + t);
        o.stop(t0 + t + d + 0.02);
      }
    },
  });
  function finish(R, nodes, st, code) {
    if (R.fin) return;
    R.fin = true;
    if (rec === R) rec = null;
    for (const n of nodes || R.nodes || [])
      try {
        n.disconnect();
      } catch {}
    // release the microphone at once (so the browser's recording indicator turns off)
    for (const t of (st || R.st)?.getTracks() || []) t.stop();
    const s = code ?? (R.heard > 0.25 ? 0 : 1);
    if (s) return done('webHeard', 0, 0, s);
    // downsample to 16kHz (averaging), 16-bit wav
    let n = 0;
    for (const p of R.pcm) n += p.length;
    const all = new Float32Array(n);
    let o = 0;
    for (const p of R.pcm) {
      all.set(p, o);
      o += p.length;
    }
    const k = R.rate / 16000,
      m = Math.floor(all.length / k),
      w = new DataView(new ArrayBuffer(44 + m * 2));
    const S = (p, t) => {
      for (let i = 0; i < t.length; i++) w.setUint8(p + i, t.charCodeAt(i));
    };
    S(0, 'RIFF');
    w.setUint32(4, 36 + m * 2, true);
    S(8, 'WAVEfmt ');
    w.setUint32(16, 16, true);
    w.setUint16(20, 1, true);
    w.setUint16(22, 1, true);
    w.setUint32(24, 16000, true);
    w.setUint32(28, 32000, true);
    w.setUint16(32, 2, true);
    w.setUint16(34, 16, true);
    S(36, 'data');
    w.setUint32(40, m * 2, true);
    for (let i = 0; i < m; i++) {
      const a = Math.floor(i * k),
        b = Math.max(a + 1, Math.floor((i + 1) * k));
      let v = 0;
      for (let j = a; j < b; j++) v += all[j];
      v /= b - a;
      w.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true);
    }
    const u = new Uint8Array(w.buffer),
      p = Module._malloc(u.length);
    Module.HEAPU8.set(u, p);
    done('webHeard', p, u.length, 0);
  }
})();
