// Pet robot app: eyes (face) + AI assistant + panels (app drawer -> terminal, info, browser, music; the other apps live in apps.js). Opening a panel merges the two eyes into one rounded square, which grows to fill the screen and shows the content.
// Input (text/mic): short, clear commands (FAST) are handled directly; everything else goes to the AI with the chat history and screen state. The [emotion] tag in the AI reply sets the eye expression; the <action> tag drives search, terminal, panels and music.
const $ = s => document.querySelector(s),
  $$ = s => document.querySelectorAll(s);
const el = (t, s = '') => Object.assign(document.createElement(t), { textContent: s });
const fmt = s => (
  (s = Math.max(0, s | 0)),
  (s >= 3600 ? `${(s / 3600) | 0}:${String(((s / 60) % 60) | 0).padStart(2, '0')}` : (s / 60) | 0) +
    ':' +
    String(s % 60).padStart(2, '0')
); // seconds -> 1:02:05 / 2:31
const follow = (cur, tgt, up, down, dt) => cur + (tgt - cur) * Math.min(1, dt * (tgt > cur ? up : down)); // smooth follow with different speeds for rising and falling
const c = $('#c'),
  ctx = c.getContext('2d'),
  eyes = new Eyes(240, 160),
  brain = new Brain(eyes),
  scr = $('#screen'),
  TTS = window.speechSynthesis;
if (location.hash === '#kiosk' || localStorage.kiosk) {
  localStorage.kiosk = 1;
  document.documentElement.classList.add('kiosk');
} // robot screen (the kiosk launcher opens it with #kiosk)
const DEVICE = fetch('/api/sys').then(
  r => r.ok,
  () => false
); // on a device server (server.mjs) the terminal and device info are enabled

async function post(url, body, type = 'application/json') {
  const r = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': type, 'x-lumi': '1', 'x-lang': I18N.lang },
    body,
    signal: AbortSignal.timeout(60000),
  });
  if (r.type === 'opaqueredirect') {
    location.reload();
    throw new Error(L('로그인이 끝나서 다시 열게요.', 'Your session ended. Reopening.'));
  } // Cloudflare Access session expired -> reload to the login page
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || L(`서버 오류 ${r.status}`, `Server error ${r.status}`));
  return j;
}
const rawErr =
  /error|exception|undefined|null|json|fetch|econn|etimedout|enotfound|socket|stack|abort|\bat \S+:\d+|[{}<>]|^\W*$/i; // English: show only errors the server wrote in plain language (technical error text is hidden, except our own 'Server error 500', which is shown as in Korean)
const friendly = e =>
  e.name === 'TimeoutError'
    ? L('생각이 너무 오래 걸려요. 다시 물어봐 줄래요?', 'That is taking too long. Could you ask again?')
    : e instanceof TypeError
      ? (console.warn(e),
        L('연결이 잠깐 끊겼어요. 다시 해 줄래요?', 'The connection dropped for a moment. Could you try again?'))
      : (
            I18N.lang === 'en'
              ? !/[가-힣]/.test(e.message) &&
                e.message.length <= 200 &&
                /\s/.test(e.message) &&
                (!rawErr.test(e.message) || /^Server error \d+$/.test(e.message))
              : /[가-힣]/.test(e.message)
          )
        ? e.message
        : (console.warn(e), L('지금은 대답하기 어려워요.', 'I cannot answer right now.'));

// ---- Face: when a panel opens (k -> 1) the eyes merge (merge) and the square grows into the panel area (grow). Once fully grown, the panel content appears
let dpr = 1,
  vw = 0,
  vh = 0,
  k = 0,
  kv = 0,
  card = null,
  shown = null,
  shutAt = -1e9,
  talking = false,
  box = { x: 0, y: 0, w: 1, h: 1 };
const clamp01 = x => Math.max(0, Math.min(1, x)),
  ease = x => x * x * (3 - 2 * x);
function fit() {
  dpr = Math.min(devicePixelRatio || 1, 2);
  const r = c.getBoundingClientRect();
  vw = r.width;
  vh = r.height;
  c.width = (vw * dpr) | 0;
  c.height = (vh * dpr) | 0;
  const e = $('.card');
  box = { x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight }; // panel area (the same for every panel)
}
new ResizeObserver(fit).observe(c);
brain.boot();
let last = performance.now();
requestAnimationFrame(function frame(now) {
  // start via rAF so the let/const declarations below (music etc.) are initialized first
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const want = card || now - shutAt < 180 ? 1 : 0; // when closing, the content disappears first, then the panel shrinks
  kv += (36 * (want - k) - 12 * kv) * dt;
  k += kv * dt; // critically damped spring (omega = 6): no overshoot, ~0.8 s
  const q = clamp01(k),
    settled = q > 0.999 && Math.abs(kv) < 0.01;
  eyes.merge = ease(clamp01(q / 0.4));
  eyes.grow = ease(clamp01((q - 0.3) / 0.7));
  const on = card && q > 0.97 ? card : null;
  if (on !== shown) {
    shown = on;
    for (const s of $$('.card')) s.classList.toggle('on', s.id === on);
    if (on === 'term') termFocus();
  }
  eyes.talk = follow(eyes.talk, sylStep(dt), 30, 30, dt);
  eyes.swell = follow(eyes.swell, earStep(dt), 20, 9, dt);
  music(dt, now);
  brain.update(dt);
  eyes.update(dt);
  if (!(settled && shown)) {
    // skip drawing while a panel is fully open (saves CPU on the robot)
    const s = Math.min((vw * 0.78) / 148, (vh * 0.32) / 76),
      ox = vw / 2 - 120 * s,
      oy = vh / 2 - 80 * s;
    eyes.panel = { x: (box.x - ox) / s, y: (box.y - oy) / s, w: box.w / s, h: box.h / s, r: 18 / s }; // panel area in eye coordinates
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr);
    eyes.draw(ctx);
  }
  requestAnimationFrame(frame);
});

// ---- Finger/mouse: tap = pet, 3 quick left-right moves = shake, long press = listen (sent on release). The gaze does not follow the pointer; it wanders on its own
let down = null,
  dir = 0,
  rev = 0,
  revT = 0,
  lastX = 0,
  maxD = 0,
  pttT = 0;
c.addEventListener('pointerdown', e => {
  down = { x: e.clientX, y: e.clientY, t: performance.now() };
  maxD = 0;
  lastX = e.clientX;
  dir = 0;
  rev = 0;
  brain.idle = 0;
  c.setPointerCapture?.(e.pointerId);
  pttT = setTimeout(() => {
    if (down && maxD < 14) {
      down.ptt = true;
      recStart(false);
    }
  }, 550);
});
c.addEventListener('pointermove', e => {
  if (!down) return;
  const d = Math.sign(e.clientX - lastX);
  if (d && d !== dir) {
    dir = d;
    const t = performance.now();
    if (t - revT < 220) rev++;
    revT = t;
    if (rev >= 3) {
      rev = 0;
      brain.event('shake');
    }
  }
  maxD = Math.max(maxD, Math.hypot(e.clientX - down.x, e.clientY - down.y));
  lastX = e.clientX;
});
const up = () => {
  if (!down) return;
  clearTimeout(pttT);
  if (down.ptt) recStop();
  else if (performance.now() - down.t < 400 && maxD < 14) brain.event('pet'); // if asleep, Brain wakes up
  down = null;
};
c.addEventListener('pointerup', up);
c.addEventListener('pointercancel', up);
let shT = 0; // shaking the phone makes it dizzy
addEventListener('devicemotion', e => {
  const a = e.accelerationIncludingGravity;
  if (!a) return;
  if (Math.hypot(a.x || 0, a.y || 0, a.z || 0) > 22 && performance.now() - shT > 1500) {
    shT = performance.now();
    brain.event('shake');
  }
});
const prime = () => {
  // iOS: motion-sensor permission and the first speech must be unlocked inside a user gesture
  window.DeviceMotionEvent?.requestPermission?.().catch(() => {});
  TTS?.speak(new SpeechSynthesisUtterance(''));
};
addEventListener('pointerdown', prime, { once: true });
addEventListener('keydown', prime, { once: true });
addEventListener('keydown', e => {
  brain.idle = 0;
  if (e.key === 'Escape' && !e.target.closest('#termbox')) return open(null);
  if (
    (e.key.length === 1 || e.key === 'Process') &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.altKey &&
    !e.target.closest('input,button,audio,#termbox')
  )
    $('#q').focus(); // typing anywhere focuses the input box
});
TTS?.getVoices(); // Chrome fills the voice list late

// ---- Speaking: caption + voice. The eyes flatten and recover on each syllable (speech beat)
const hold = e => (brain.play({ dur: 1e9, steps: [{ t: 0, e }] }), brain.clip); // holds this expression until brain.clip = null; the returned clip tells whether it is still ours
let subT = 0,
  utt = null,
  syl = { s: '', i: 0, t: 0, dur: 1, amp: 0, go: false };
const voice = Object.assign(new Audio(), { preservesPitch: false, defaultPlaybackRate: 1.1 }),
  vbuf = new Float32Array(1024);
let vAn = null; // server voice: slightly higher and faster (small robot)
const hush = () => {
  TTS?.cancel();
  voice.pause();
};
function sylStep(dt) {
  // flatness of the syllable being read (0..1); word boundaries from the voice (onboundary) re-sync the reading position
  if (!talking) return 0;
  if (vAn && !voice.paused) {
    vAn.getFloatTimeDomainData(vbuf);
    let s = 0;
    for (const x of vbuf) s += x * x;
    return Math.min(1, Math.sqrt(s / vbuf.length) * 3.5);
  } // the server voice follows its actual loudness
  if (!syl.go) return 0;
  if ((syl.t -= dt) <= 0) {
    const ch = syl.s[syl.i++];
    syl.dur = syl.t =
      ch === undefined ? 0.2 : /\s/.test(ch) ? 0.06 : /[.,!?…~]/.test(ch) ? 0.3 : 0.12 + Math.random() * 0.05;
    syl.amp = /[가-힣A-Za-z0-9]/.test(ch || '') ? 0.55 + Math.random() * 0.45 : 0;
  }
  return syl.amp * Math.sin(Math.PI * (1 - syl.t / syl.dur));
}
function sub(me, mo) {
  clearTimeout(subT);
  if (me != null) $('#me').textContent = me;
  $('#mo').textContent = mo;
  $('#say').classList.add('show');
}
function say(text, emo = 'neutral', then) {
  const held = hold(EXPR[emo] ? emo : 'neutral');
  sub(null, text);
  talking = true;
  hush();
  const v = TTS?.getVoices().find(v => v.lang.slice(0, 2).toLowerCase() === I18N.lang),
    u = (utt = TTS ? new SpeechSynthesisUtterance(text) : {}); // keep a reference, otherwise Chrome may drop onend
  syl = { s: text, i: 0, t: 0, dur: 1, amp: 0, go: false }; // the syllable beat starts when speech actually starts
  const end = () => {
    if (u.done || utt !== u) return;
    u.done = true;
    talking = false;
    if (brain.clip === held) brain.clip = null;
    subT = setTimeout(() => $('#say').classList.remove('show'), 4000);
    then?.();
  };
  if (v) {
    setTimeout(end, 4000 + text.length * 200); // release even if onend never fires
    u.voice = v;
    u.lang = v.lang;
    u.pitch = 1.5;
    u.rate = 1.05;
    u.onend = u.onerror = end;
    u.onstart = () => (syl.go = true);
    u.onboundary = e => {
      syl.i = e.charIndex;
      syl.t = 0;
    };
    return TTS.speak(u);
  }
  // Browsers with no voice for this language (e.g. Chromium on the device) use the server voice; if that fails, caption + syllable beat on the eyes only
  setTimeout(end, 15000 + text.length * 300);
  post('/api/tts', JSON.stringify({ text, lang: I18N.lang }))
    .then(({ audio }) => {
      if (utt !== u) return; // another utterance started meanwhile
      if (!vAn) {
        const ac = new AudioContext();
        vAn = ac.createAnalyser();
        vAn.fftSize = 1024;
        ac.createMediaElementSource(voice).connect(vAn).connect(ac.destination);
        vAn.ac = ac;
      }
      vAn.ac.resume();
      voice.src = 'data:audio/wav;base64,' + audio;
      voice.onpause = voice.onended = voice.onerror = end;
      return voice.play();
    })
    .catch(() => {
      if (utt === u) {
        syl.go = true;
        setTimeout(end, 1500 + text.length * 130);
      }
    });
}

// Chat history: search and terminal results are kept so follow-ups like "that one" or "earlier" make sense. Survives a reload within 30 minutes
const hist = (() => {
  try {
    const h = JSON.parse(localStorage.lumi || '{}');
    return Date.now() - h.at < 18e5 ? h.m : [];
  } catch {
    return [];
  }
})();
const remember = (role, content) => {
  hist.push({ role, content });
  if (hist.length > 18) hist.splice(0, 6);
  try {
    localStorage.lumi = JSON.stringify({ at: Date.now(), m: hist });
  } catch {}
  self.onTalk?.(role, content);
}; // onTalk: chat panel (apps.js)
const ui = () => ({
  lang: I18N.lang,
  card,
  ...(webUrl ? { page: webLabel, url: webUrl } : {}),
  track: ti >= 0 ? tracks[ti].name : '',
  playing: !aud.paused,
  tracks: tracks.length,
  weather: wxNow,
  ...appState(),
});
const CARDS = [...$$('.card')].map(s => s.id);
const DO = {
  // actions tagged by the AI -> screen. A returned function runs after the speech ends (timers, todos and events are added by apps.js)
  open: n => open(CARDS.includes(n) ? n : null),
  close: () => open(null),
  music: c => {
    if (c === 'pause') return aud.pause();
    open('music');
    c === 'next' ? playAt(ti + 1) : c === 'prev' ? playAt(ti - 1) : ti < 0 ? playAt(0) : aud.play().catch(() => {});
  },
  sleep: () => (open(null), () => (brain.idle = 1e4)),
};
async function ask(q, byVoice, quiet) {
  // byVoice: spoken by mic, so when the robot asks back it listens again right away. quiet: a prompt the robot asks on its own (e.g. daily to-dos), not shown in the caption
  q = q.trim().slice(0, 300);
  if (!q) return;
  if (!quiet) sub(q, '');
  hold('think');
  remember('user', q);
  try {
    const hit = FAST.find(([re]) => re.test(q));
    const [text, emo, then] = hit ? hit[1](q) : await think(q);
    remember('assistant', text);
    say(text, emo, () => {
      then?.();
      if (byVoice && /\?\s*$/.test(text)) recStart(true, true);
    });
  } catch (e) {
    hist.pop();
    say(friendly(e), 'sad');
  } // drop the failed question from history so it does not mix with the next one
}
const JOBS = {
  search: ['/api/search', q => browse(q)],
  run: ['/api/do', () => open('term')],
  read: ['/api/read', () => open('web')],
  mail: ['/api/mail', () => open('mail')],
  pc: ['/api/pc'],
  look: ['/api/look'],
}; // jobs that wait for a result and then speak again (pc: Lumi on the user's computer via ai.avenpa.com)
async function think(q) {
  const r = await post('/api/chat', JSON.stringify({ messages: hist, ui: ui(), lang: I18N.lang })),
    a = r.act;
  if (typeof r.mood === 'string') brain.base = r.mood; // face between utterances
  const job = JOBS[a?.type];
  if (!job) return [r.text, r.emo, a && DO[a.type]?.(a.arg)];
  let wait = true;
  say(r.text, r.emo, () => wait && hold('think'));
  job[1]?.(a.arg); // say the "let me look" line first, then wait for the result with the page up and thinking eyes
  const s = await post(job[0], JSON.stringify({ q: a.arg, messages: hist, ui: ui() })).finally(() => (wait = false));
  job[2]?.(s); // what the screen does with the result (reading a document: next paragraph)
  return [s.text, s.emo];
}
$('#ask').onsubmit = e => {
  e.preventDefault();
  ask($('#q').value);
  $('#q').value = '';
};

// ---- Listening: the mic button detects the end of speech and sends by itself; a long press on the face sends on release. While listening, the eyes swell with the voice level
let mic = 'off',
  rec = null,
  ear = null; // mic: off -> wait (asking permission) -> rec. ear: sound analysis while recording
function earStep(dt) {
  if (!ear) return 0;
  ear.an.getFloatTimeDomainData(ear.buf);
  let s = 0;
  for (const x of ear.buf) s += x * x;
  const rms = Math.sqrt(s / ear.buf.length);
  ear.floor = Math.min(ear.floor * (1 + dt * 0.3), Math.max(rms, 0.002)); // ambient noise floor: drops at once when it gets quiet, rises slowly
  if (rms > Math.max(0.01, ear.floor * 3)) {
    ear.heard += dt;
    ear.quiet = 0;
  } else ear.quiet += dt;
  ear.age += dt;
  if (ear.auto && ear.r.state === 'recording') {
    if (ear.heard > 0.25 && ear.quiet > 1.1)
      ear.r.stop(); // speech ended -> send
    else if (ear.heard < 0.25 && ear.age > 6) {
      ear.r.nothing = true;
      ear.r.stop();
    } // no speech for 6 s
  }
  return Math.min(1, rms * 5);
}
async function recStart(auto, quiet) {
  // quiet: listening after the robot asked back; end silently if nothing is said
  if (mic !== 'off') return;
  mic = 'wait';
  hush();
  hold('listen');
  $('#mic').classList.add('rec');
  const done = () => {
    mic = 'off';
    ear?.ac.close();
    ear = null;
    $('#mic').classList.remove('rec');
  };
  let st;
  try {
    st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    done();
    return say(L('마이크를 쓸 수 없어요.', 'I cannot use the microphone.'), 'sad');
  }
  if (mic !== 'wait') {
    st.getTracks().forEach(t => t.stop());
    brain.clip = null;
    return;
  } // released while the permission prompt was showing
  const r = (rec = new MediaRecorder(st)),
    parts = [],
    ac = new AudioContext(),
    an = ac.createAnalyser();
  mic = 'rec';
  an.fftSize = 1024;
  ac.createMediaStreamSource(st).connect(an);
  ac.resume();
  ear = { ac, an, r, auto, buf: new Float32Array(1024), floor: 0.01, heard: 0, quiet: 0, age: 0 };
  r.ondataavailable = e => parts.push(e.data);
  r.onstop = async () => {
    st.getTracks().forEach(t => t.stop());
    done();
    if (r.nothing)
      return quiet
        ? (brain.clip = null)
        : say(L('잘 못 들었어요. 다시 말해 줄래요?', 'I did not catch that. Could you say it again?'), 'curious');
    const b = new Blob(parts, { type: r.mimeType });
    if (b.size < 1500) return (brain.clip = null); // too short
    hold('think');
    try {
      const { text } = await post('/api/stt?lang=' + I18N.lang, b, b.type || 'audio/webm');
      text
        ? ask(text, true)
        : say(L('잘 못 들었어요. 다시 말해 줄래요?', 'I did not catch that. Could you say it again?'), 'curious');
    } catch (e) {
      say(friendly(e), 'sad');
    }
  };
  r.start();
  setTimeout(() => r.state === 'recording' && r.stop(), 15000);
}
function recStop() {
  if (mic === 'wait') {
    mic = 'off';
    $('#mic').classList.remove('rec');
  } else if (rec?.state === 'recording') rec.stop();
}
$('#mic').onclick = () => (mic === 'off' ? recStart(true) : recStop());

// Short commands handled directly: only when the whole sentence is the command (skips the AI, so it is fast). Conversational requests like "recommend a song" are left to the AI
const wakeRe = () => {
  let b = '';
  try {
    b = setup.v?.bot || '';
  } catch {}
  return b ? `(?:${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${I18N.lang === 'en' ? '' : '[야아]?'}[,\\s]*)?` : '';
}; // the wake name is chosen during first-time setup
// cmd(Korean pattern, English pattern): only the pattern for the current language is used (with no English pattern, it never matches in English)
const cmd = (re, en) => ({
  test: q =>
    new RegExp(
      I18N.lang === 'en'
        ? en
          ? `^${wakeRe()}(?:(?:hey|ok|okay|please|can you|could you|will you)[,\\s]+)*(?:${en})\\s*(?:for me)?\\s*(?:please)?[.!?~\\s]*$`
          : '^(?!)'
        : `^${wakeRe()}(?:${re})\\s*(?:줘|줄래|주세요|줘요)?[.!?~\\s]*$`,
      'i'
    ).test(q),
});
const NAMES_EN = {
  term: 'terminal|command\\s*line',
  info: 'info|clock',
  web: 'browser|internet',
  music: 'music',
  timer: 'timers?|stopwatch',
  alarm: 'alarms?',
  memo: 'notes?|memos?',
  todo: 'to-?do(?:s|\\s*list)?|tasks?',
  photo: 'photos?|pictures?|photo\\s*frame',
  cal: 'calendar|schedule|events',
  mail: 'e-?mail|mail|inbox',
  drive: 'drive|files',
  setup: 'settings',
  robot: 'robot\\s*body|robot\\s*controls?',
  apps: 'apps',
};
const NAMES = {
  term: '터미널|명령\\s*창',
  info: '정보|시계',
  web: '브라우저|인터넷',
  music: '음악|노래',
  timer: '타이머|스톱워치',
  alarm: '알람',
  memo: '메모',
  todo: '할\\s*일',
  photo: '사진|액자',
  cal: '달력|일정|캘린더',
  mail: '메일|편지',
  drive: '드라이브|파일',
  setup: '설정',
  robot: '로봇\\s*몸|로봇\\s*조종|조종',
  apps: '앱',
};
const FAST = [
  [
    cmd(
      '(?:음악|노래)\\s*(?:좀\\s*)?(?:틀어|켜|재생해)',
      '(?:play|start|resume)\\s+(?:the\\s+|some\\s+|my\\s+)?(?:music|songs?)|music\\s+on'
    ),
    () =>
      tracks.length
        ? (DO.music('play'), [L('음악 틀게요!', 'Playing music.'), 'happy'])
        : [
            L('음악 파일이 없어요. 파일 열기로 골라 주세요.', 'No music files yet. Choose some with Open files.'),
            'curious',
          ],
  ],
  [
    cmd(
      '(?:음악|노래)\\s*(?:좀\\s*)?(?:꺼|멈춰|정지|그만)|멈춰|정지',
      '(?:stop|pause|turn\\s+off)(?:\\s+the)?(?:\\s+(?:music|songs?))?|music\\s+off'
    ),
    () => {
      const song = !aud.paused;
      aud.pause();
      fetch('/api/robot/cmd', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-lumi': '1' },
        body: '{"t":"stop"}',
      }).catch(() => {});
      return [song ? L('음악을 멈췄어요.', 'Music stopped.') : L('멈췄어요.', 'Stopped.'), 'neutral'];
    },
  ], // the stop command also stops a moving robot, not just the music (the server ignores it if there is no body)
  [
    cmd('다음\\s*(?:곡|노래)', 'next\\s+(?:track|song)|skip(?:\\s+(?:this\\s+)?(?:track|song))?'),
    () => (DO.music('next'), [L('다음 곡이에요.', 'Next track.'), 'happy']),
  ],
  [
    cmd('이전\\s*(?:곡|노래)', '(?:previous|last)\\s+(?:track|song)|go\\s+back'),
    () => (DO.music('prev'), [L('이전 곡이에요.', 'Previous track.'), 'happy']),
  ],
  [
    cmd(
      '(?:화면\\s*)?(?:닫아|치워)|얼굴\\s*보여',
      '(?:close|hide)(?:\\s+(?:this|the))?(?:\\s+(?:screen|panel))?|show\\s+(?:me\\s+)?(?:your\\s+)?face'
    ),
    () => (open(null), [L('네!', 'Sure.'), 'happy']),
  ],
  [
    cmd(
      '(?:처음|초기)\\s*설정\\s*(?:다시\\s*)?(?:해|열어|보여)?',
      '(?:redo|restart|reset)\\s+(?:the\\s+)?(?:first[-\\s]?time\\s+)?setup|set\\s*up\\s+again'
    ),
    () => (wgo(0), open('welcome'), [L('처음 설정을 다시 할게요.', 'Okay, let us redo the setup.'), 'happy']),
  ],
  [
    cmd(
      '설정\\s*(?:다시\\s*)?(?:해|열어|보여)?|구글\\s*(?:다시\\s*)?(?:연결|로그인)(?:\\s*해)?',
      '(?:open\\s+)?settings|(?:re)?connect\\s+google(?:\\s+again)?|sign\\s*in\\s+to\\s+google'
    ),
    () => (open('setup'), [L('설정을 열게요.', 'Opening settings.'), 'happy']),
  ], // e.g. "settings again", "reconnect Google"
  [
    cmd(
      `(?:${Object.values(NAMES).join('|')})\\s*(?:앱\\s*)?(?:좀\\s*)?(?:열어|켜|보여)`,
      `(?:open|show|launch|start)\\s+(?:the\\s+|my\\s+)?(?:${Object.values(NAMES_EN).join('|')})(?:\\s*app)?`
    ),
    q => {
      const N = I18N.lang === 'en' ? NAMES_EN : NAMES;
      return (open(Object.keys(N).find(k => new RegExp(N[k], 'i').test(q))), [L('네!', 'Sure.'), 'happy']);
    },
  ], // e.g. "open calendar", "show my to-dos"
];

// ---- Panels: frame() opens and closes them in sync with the eyes
// A closed panel leaves nothing on the face. The page, terminal and music keep running, so reopening from the app drawer resumes them
const OPEN = { term: () => termOpen(), info: () => infoTick() }; // run when a panel opens (apps.js adds more)
function open(name) {
  // null = close and show only the face
  if (card && !name) shutAt = performance.now();
  card = name || null;
  if (!card) {
    shown = null;
    for (const s of $$('.card')) s.classList.remove('on');
  } // content disappears first
  scr.classList.toggle('carded', !!card);
  for (const b of $$('[data-card]')) b.classList.toggle('on', b.dataset.card === card);
  OPEN[card]?.();
}
for (const b of $$('[data-card]')) b.onclick = () => open(card === b.dataset.card ? null : b.dataset.card);
for (const x of $$('.card .x:not([id])')) x.onclick = () => open(null);
for (const b of $$('.card .bk')) b.onclick = () => open('apps');

// Browser: a page fetched by the server (/api/web) shown inside the panel. The page is sandboxed so it cannot touch the robot UI; links and search boxes are passed here via postMessage
const page = $('#page'),
  isUrl = s => /^https?:\/\//i.test(s) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s);
let webLabel = '',
  webUrl = '',
  liveT = 0;
function browse(s, typing) {
  // typing: the user is typing in the address box (leave the box as is)
  s = s.trim();
  if (!s) return;
  const url = !isUrl(s)
    ? 'https://m.search.naver.com/search.naver?query=' + encodeURIComponent(s)
    : /^https?:/i.test(s)
      ? s
      : 'https://' + s;
  const u = new URL(url);
  webLabel = u.searchParams.get('query') || u.hostname;
  webUrl = url;
  if (!typing)
    try {
      $('#url').value = isUrl(s) ? decodeURI(url) : s;
    } catch {
      $('#url').value = url;
    }
  page.src = '/api/web?u=' + encodeURIComponent(url);
  open('web');
}
$('#go').onsubmit = e => {
  e.preventDefault();
  clearTimeout(liveT);
  browse($('#url').value);
  $('#url').blur();
};
$('#url').oninput = () => {
  clearTimeout(liveT);
  const v = $('#url').value.trim();
  if (v.length > 1 && !isUrl(v)) liveT = setTimeout(browse, 500, v, true);
}; // live search while typing (addresses need Enter)
addEventListener(
  'message',
  e => e.source === page.contentWindow && typeof e.data?.go === 'string' && browse(e.data.go)
);

// Terminal: shell on the device server. Output over SSE (base64), input via POST
let term = null,
  termP = null,
  es = null,
  pend = '',
  busy = false;
const load = src =>
  new Promise((ok, no) =>
    document.head.append(Object.assign(document.createElement('script'), { src, onload: ok, onerror: no }))
  );
const termInit = () =>
  (termP ||= (async () => {
    document.head.append(
      Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'vendor/xterm.css' })
    );
    await load('vendor/xterm.js');
    await load('vendor/addon-fit.js');
    term = new Terminal({
      fontSize: 13,
      fontFamily: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      cursorBlink: true,
      theme: {
        background: '#b4b9bf',
        foreground: '#15181b',
        cursor: '#15181b',
        cursorAccent: '#b4b9bf',
        selectionBackground: '#8f969d',
        white: '#3d4349',
        brightWhite: '#15181b',
        yellow: '#735600',
        brightYellow: '#664c00',
        green: '#1c6628',
        brightGreen: '#17561f',
        cyan: '#005e69',
        brightCyan: '#00525c',
      },
    }); // panel color (--panel); the panel is light, so white and yellow text is darkened
    term.fitter = new FitAddon.FitAddon();
    term.loadAddon(term.fitter);
    term.open($('#termbox'));
    term.onData(send);
    term.onResize(({ cols, rows }) => es && post(`/api/term/size?cols=${cols}&rows=${rows}`, '').catch(() => {}));
    new ResizeObserver(() => card === 'term' && term.fitter.fit()).observe($('#termbox'));
  })());
async function termOpen() {
  const dev = await DEVICE;
  $('#termmsg').hidden = dev;
  $('#termbox').hidden = !dev;
  if (!dev) return;
  await termInit();
  term.fitter.fit();
  termFocus();
  if (es) return;
  es = new EventSource(`/api/term?cols=${term.cols}&rows=${term.rows}`);
  es.addEventListener('reset', () => term.reset()); // on reconnect the server resends from the buffer start
  es.onmessage = e => term.write(Uint8Array.from(atob(e.data), ch => ch.charCodeAt(0)));
  es.addEventListener('exit', () => {
    es.close();
    es = null;
    term.write(
      `\r\n\x1b[90m[${L('셸이 끝났어요. 터미널을 다시 열면 새로 시작해요', 'The shell has ended. Reopen the terminal to start a new one')}]\x1b[0m\r\n`
    );
  });
}
function termFocus() {
  if (term && shown === 'term') {
    term.fitter.fit();
    term.focus();
  }
} // fit only after the panel has fully grown, otherwise the row count is wrong
function send(d) {
  // one request at a time so keystrokes stay in order; queued input is batched
  pend += d;
  if (busy || !pend) return;
  busy = true;
  const x = pend;
  pend = '';
  post('/api/term', x, 'text/plain')
    .catch(() => {})
    .finally(() => {
      busy = false;
      send('');
    });
}

// Info: clock + weather (open-meteo, no key) + device status
const LOC = { name: '서울', lat: 37.57, lon: 126.98 },
  place = () => (LOC.name === '서울' ? L('서울', 'Seoul') : LOC.name);
setTimeout(weather);
setInterval(weather, 6e5); // the weather is passed to the AI as state; the location is picked in the settings panel (apps.js)
const WX = [
  [0, '맑음', 'clear'],
  [1, '대체로 맑음', 'mostly clear'],
  [2, '구름 조금', 'partly cloudy'],
  [3, '흐림', 'overcast'],
  [45, '안개', 'fog'],
  [51, '이슬비', 'drizzle'],
  [61, '비', 'rain'],
  [71, '눈', 'snow'],
  [80, '소나기', 'showers'],
  [85, '눈', 'snow showers'],
  [95, '뇌우', 'thunderstorms'],
]; // WMO code ranges
let wxP = null,
  wxAt = 0,
  infoT = 0,
  wxNow = '';
function weather() {
  if (wxP && Date.now() - wxAt < 6e5) return wxP;
  wxAt = Date.now();
  wxP = fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${LOC.lat}&longitude=${LOC.lon}&current=temperature_2m,weather_code,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`,
    { signal: AbortSignal.timeout(8000) }
  )
    .then(r => r.json())
    .then(j => ({
      t: Math.round(j.current.temperature_2m),
      hum: j.current.relative_humidity_2m,
      d: (x => L(x[1], x[2]))(WX.findLast(([n]) => j.current.weather_code >= n)),
      hi: Math.round(j.daily.temperature_2m_max[0]),
      lo: Math.round(j.daily.temperature_2m_min[0]),
    }));
  wxP.then(
    w =>
      (wxNow = L(
        `지금 ${w.t}° ${w.d}, 오늘 최고 ${w.hi}° 최저 ${w.lo}°, 습도 ${w.hum}%`,
        `now ${w.t}° ${w.d}, today high ${w.hi}° low ${w.lo}°, humidity ${w.hum}%`
      )),
    () => (wxAt = Date.now() - 5.7e5)
  ); // on failure, retry in 30 s
  return wxP;
}
async function infoTick() {
  clearTimeout(infoT);
  if (card !== 'info') return;
  infoT = setTimeout(infoTick, 2000);
  const d = new Date();
  $('#hm').textContent = I18N.time(d);
  $('#ymd').textContent = I18N.date(d, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  weather().then(
    w =>
      ($('#wx').textContent = L(
        `${place()} ${w.t}° ${w.d} · 최고 ${w.hi}° 최저 ${w.lo}° · 습도 ${w.hum}%`,
        `${place()} ${w.t}° ${w.d} · high ${w.hi}° low ${w.lo}° · humidity ${w.hum}%`
      )),
    () => ($('#wx').textContent = L('날씨를 못 불러왔어요', 'Could not load the weather'))
  );
  if (!(await DEVICE))
    return $('#sys').replaceChildren(
      el(
        'p',
        L(
          '배터리·온도 같은 기기 정보는 로봇 기기에서 보여요',
          'Device info such as battery and temperature shows on the robot device'
        )
      )
    );
  const s = await fetch('/api/sys')
    .then(r => r.json())
    .catch(() => null);
  if (!s) return;
  const hr = s.uptime / 3600,
    na = (x, f) => (x == null ? '—' : f(x));
  $('#sys').replaceChildren(
    ...[
      [L('배터리', 'Battery'), na(s.battery, x => x + '%')],
      [L('CPU 온도', 'CPU temp'), na(s.temp, x => x.toFixed(1) + '°C')],
      [L('부하', 'Load'), `${s.load.toFixed(2)} / ${s.cpus}${L('코어', ' cores')}`],
      [L('메모리', 'Memory'), na(s.mem, x => Math.round(x * 100) + '%')],
      [L('켜진 시간', 'Uptime'), hr < 24 ? hr.toFixed(1) + L('시간', ' h') : (hr / 24).toFixed(1) + L('일', ' d')],
      [L('이름', 'Name'), s.host],
      ['IP', s.ip || '—'],
    ].map(([a, b]) => {
      const d = el('div');
      d.append(el('dt', a), el('dd', b));
      return d;
    })
  );
}

// Music: the device's music/ folder + files the user picks. Bobs up with the bass and sways left and right on each beat
const aud = $('#aud'),
  tracks = [];
let ti = -1,
  an = null,
  abuf = null,
  beatAvg = 0,
  beatT = 0,
  swayDir = 1;
fetch('/api/music')
  .then(r => (r.ok ? r.json() : []))
  .then(
    l => {
      tracks.push(...l.map(n => ({ name: n, url: 'music/' + encodeURIComponent(n) })));
      list();
    },
    () => {}
  );
$('#open').onclick = () => $('#pick').click();
$('#pick').onchange = e => {
  const n = tracks.length;
  for (const f of e.target.files) tracks.push({ name: f.name, url: URL.createObjectURL(f) });
  e.target.value = '';
  if (tracks.length > n) playAt(n);
};
function playAt(i) {
  if (!tracks.length) return;
  ti = (i + tracks.length) % tracks.length;
  aud.src = tracks[ti].url;
  aud.play().catch(() => {});
  list();
}
function list() {
  $('#now').textContent =
    ti >= 0
      ? tracks[ti].name.replace(/\.\w+$/, '')
      : tracks.length
        ? L(`${tracks.length}곡 · 골라서 재생`, `${tracks.length} tracks · pick one to play`)
        : L('음악이 없어요. 파일 열기로 골라 주세요.', 'No music yet. Choose files with Open files.');
  $('#list').replaceChildren(
    ...tracks.map((t, i) =>
      Object.assign(el('li', t.name.replace(/\.\w+$/, '')), {
        className: i === ti ? 'on' : '',
        onclick: () => playAt(i),
      })
    )
  );
}
list();
$('#prev').onclick = () => playAt(ti - 1);
$('#next').onclick = () => playAt(ti + 1);
aud.onended = () => playAt(ti + 1);
$('#play').onclick = () => (aud.paused ? (ti < 0 ? playAt(0) : aud.play().catch(() => {})) : aud.pause());
$('#seek').oninput = e => aud.duration && (aud.currentTime = (e.target.value / 1000) * aud.duration);
aud.ontimeupdate = () => {
  $('#seek').value = (aud.currentTime / aud.duration) * 1000 || 0;
  $('#tcur').textContent = fmt(aud.currentTime);
  $('#tdur').textContent = fmt(aud.duration || 0);
};
aud.onpause = () => $('#music').classList.remove('playing');
aud.onplay = () => {
  $('#music').classList.add('playing');
  if (!an) {
    const ac = new AudioContext();
    an = ac.createAnalyser();
    an.fftSize = 1024;
    an.smoothingTimeConstant = 0.5;
    ac.createMediaElementSource(aud).connect(an);
    an.connect(ac.destination);
    abuf = new Uint8Array(an.frequencyBinCount);
    an.ac = ac;
  }
  an.ac.resume();
};
function level() {
  if (!an || aud.paused) return -1;
  an.getByteFrequencyData(abuf);
  let s = 0;
  for (let i = 1; i < 6; i++) s += abuf[i];
  return s / (5 * 255);
} // ~47-280 Hz
function music(dt, now) {
  const lv = level();
  if (lv >= 0) {
    brain.idle = 0;
    brain.v = Math.max(brain.v, 0.6); // no drowsiness while music plays; it gets excited
    beatAvg += (lv - beatAvg) * Math.min(1, dt * 1.5);
    if (lv > beatAvg * 1.2 && lv > 0.15 && now - beatT > 320) {
      beatT = now;
      swayDir = -swayDir;
    } // on each beat (a sudden bass peak), sway the other way
  }
  eyes.bob = follow(eyes.bob, lv > 0 ? lv * lv * 10 : 0, 12, 5, dt);
  eyes.sway = follow(eyes.sway, lv >= 0 ? swayDir * 6 : 0, 4, 3, dt);
}

addEventListener('lumi-lang', () => {
  wxAt = 0;
  weather();
  list();
  if (card === 'info') infoTick();
}); // on language change, redo the weather text, music hint and info panel
