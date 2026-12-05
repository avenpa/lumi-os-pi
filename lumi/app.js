// 펫 로봇 앱: 눈(얼굴) + AI 비서 + 판(앱 서랍 -> 터미널·정보·브라우저·음악, 나머지 앱은 apps.js). 판을 열면 두 눈이 둥근 네모 하나로 합쳐지고, 그 네모가 화면만큼 커져 그 안에 내용이 뜬다.
// 말 걸기(글/마이크) -> 짧고 분명한 명령(FAST)은 바로, 나머지는 대화 기록 + 화면 상태와 함께 AI 에게. AI 답의 [감정] 은 눈 표정, <할 일> 태그는 검색·터미널·판·음악을 움직인다.
const $ = s => document.querySelector(s), $$ = s => document.querySelectorAll(s);
const el = (t, s = '') => Object.assign(document.createElement(t), { textContent: s });
const fmt = s => (s = Math.max(0, s | 0), (s >= 3600 ? `${s / 3600 | 0}:${String(s / 60 % 60 | 0).padStart(2, '0')}` : s / 60 | 0) + ':' + String(s % 60).padStart(2, '0')); // 초 -> 1:02:05 / 2:31
const follow = (cur, tgt, up, down, dt) => cur + (tgt - cur) * Math.min(1, dt * (tgt > cur ? up : down)); // 오를 때·내릴 때 빠르기가 다른 부드러운 따라가기
const c = $('#c'), ctx = c.getContext('2d'), eyes = new Eyes(240, 160), brain = new Brain(eyes), scr = $('#screen'), TTS = window.speechSynthesis;
if (location.hash === '#kiosk' || localStorage.kiosk) { localStorage.kiosk = 1; document.documentElement.classList.add('kiosk'); } // 로봇 화면(os/files/usr/lib/lumi/kiosk 가 #kiosk 로 연다)
const DEVICE = fetch('/api/sys').then(r => r.ok, () => false); // 기기 서버(server.mjs)면 터미널·기기 정보가 켜진다

async function post(url, body, type = 'application/json') {
  const r = await fetch(url, { method: 'POST', redirect: 'manual', headers: { 'content-type': type, 'x-lumi': '1', 'x-lang': I18N.lang }, body, signal: AbortSignal.timeout(60000) });
  if (r.type === 'opaqueredirect') { location.reload(); throw new Error(L('로그인이 끝나서 다시 열게요.', 'Your session ended. Reopening.')); } // Cloudflare Access 세션 만료 -> 로그인 화면으로
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || L(`서버 오류 ${r.status}`, `Server error ${r.status}`));
  return j;
}
const rawErr = /error|exception|undefined|null|json|fetch|econn|etimedout|enotfound|socket|stack|abort|\bat \S+:\d+|[{}<>]|^\W*$/i; // 영어: 서버가 사람 말로 쓴 오류만 보여 준다(기술 오류 글은 숨김, 단 우리 'Server error 500'은 한국어 쪽과 같이 보임)
const friendly = e => e.name === 'TimeoutError' ? L('생각이 너무 오래 걸려요. 다시 물어봐 줄래요?', 'That is taking too long. Could you ask again?')
  : e instanceof TypeError ? (console.warn(e), L('연결이 잠깐 끊겼어요. 다시 해 줄래요?', 'The connection dropped for a moment. Could you try again?'))
  : (I18N.lang === 'en' ? !/[가-힣]/.test(e.message) && e.message.length <= 200 && /\s/.test(e.message) && (!rawErr.test(e.message) || /^Server error \d+$/.test(e.message)) : /[가-힣]/.test(e.message)) ? e.message : (console.warn(e), L('지금은 대답하기 어려워요.', 'I cannot answer right now.'));

// ---- 얼굴: 판이 열리면(k -> 1) 두 눈이 합쳐지고(merge) 그 네모가 판 자리로 커진다(grow). 다 커지면 판 내용이 뜬다
let dpr = 1, vw = 0, vh = 0, k = 0, kv = 0, card = null, shown = null, shutAt = -1e9, talking = false, box = { x: 0, y: 0, w: 1, h: 1 };
const clamp01 = x => Math.max(0, Math.min(1, x)), ease = x => x * x * (3 - 2 * x);
function fit() {
  dpr = Math.min(devicePixelRatio || 1, 2); const r = c.getBoundingClientRect(); vw = r.width; vh = r.height; c.width = vw * dpr | 0; c.height = vh * dpr | 0;
  const e = $('.card'); box = { x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight }; // 판 자리(모든 판이 같은 자리)
}
new ResizeObserver(fit).observe(c);
brain.boot(); let last = performance.now();
requestAnimationFrame(function frame(now) { // rAF 로 시작: 아래쪽 let/const(음악 등)가 먼저 준비되게
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const want = card || now - shutAt < 180 ? 1 : 0; // 닫을 땐 판 내용이 먼저 사라진 뒤 줄어든다
  kv += (36 * (want - k) - 12 * kv) * dt; k += kv * dt; // 임계 감쇠 스프링(ω=6): 넘치지 않고 약 0.8초
  const q = clamp01(k), settled = q > 0.999 && Math.abs(kv) < 0.01;
  eyes.merge = ease(clamp01(q / 0.4)); eyes.grow = ease(clamp01((q - 0.3) / 0.7));
  const on = card && q > 0.97 ? card : null;
  if (on !== shown) { shown = on; for (const s of $$('.card')) s.classList.toggle('on', s.id === on); if (on === 'term') termFocus(); }
  eyes.talk = follow(eyes.talk, sylStep(dt), 30, 30, dt); eyes.swell = follow(eyes.swell, earStep(dt), 20, 9, dt); music(dt, now);
  brain.update(dt); eyes.update(dt);
  if (!(settled && shown)) { // 판이 다 열려 있으면 안 그린다(로봇에서 CPU 아낌)
    const s = Math.min(vw * 0.78 / 148, vh * 0.32 / 76), ox = vw / 2 - 120 * s, oy = vh / 2 - 80 * s;
    eyes.panel = { x: (box.x - ox) / s, y: (box.y - oy) / s, w: box.w / s, h: box.h / s, r: 18 / s }; // 판 자리를 눈 좌표로
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr); eyes.draw(ctx);
  }
  requestAnimationFrame(frame);
});

// ---- 손가락/마우스: 톡 = 쓰다듬기, 좌우로 빠르게 3번 = 흔들기, 길게 누르기 = 듣기(놓으면 보냄). 시선은 따라가지 않고 혼자 두리번
let down = null, dir = 0, rev = 0, revT = 0, lastX = 0, maxD = 0, pttT = 0;
c.addEventListener('pointerdown', e => {
  down = { x: e.clientX, y: e.clientY, t: performance.now() }; maxD = 0; lastX = e.clientX; dir = 0; rev = 0; brain.idle = 0;
  c.setPointerCapture?.(e.pointerId);
  pttT = setTimeout(() => { if (down && maxD < 14) { down.ptt = true; recStart(false); } }, 550);
});
c.addEventListener('pointermove', e => {
  if (!down) return;
  const d = Math.sign(e.clientX - lastX);
  if (d && d !== dir) { dir = d; const t = performance.now(); if (t - revT < 220) rev++; revT = t; if (rev >= 3) { rev = 0; brain.event('shake'); } }
  maxD = Math.max(maxD, Math.hypot(e.clientX - down.x, e.clientY - down.y)); lastX = e.clientX;
});
const up = () => {
  if (!down) return; clearTimeout(pttT);
  if (down.ptt) recStop(); else if (performance.now() - down.t < 400 && maxD < 14) brain.event('pet'); // 자고 있으면 Brain 이 깨운다
  down = null;
};
c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
let shT = 0; // 폰을 흔들면 어지러움
addEventListener('devicemotion', e => { const a = e.accelerationIncludingGravity; if (!a) return;
  if (Math.hypot(a.x || 0, a.y || 0, a.z || 0) > 22 && performance.now() - shT > 1500) { shT = performance.now(); brain.event('shake'); } });
const prime = () => { // iOS: 흔들기 센서 권한과 첫 음성은 사용자 동작 안에서 풀어 둬야 한다
  window.DeviceMotionEvent?.requestPermission?.().catch(() => {});
  TTS?.speak(new SpeechSynthesisUtterance(''));
};
addEventListener('pointerdown', prime, { once: true }); addEventListener('keydown', prime, { once: true });
addEventListener('keydown', e => {
  brain.idle = 0;
  if (e.key === 'Escape' && !e.target.closest('#termbox')) return open(null);
  if ((e.key.length === 1 || e.key === 'Process') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest('input,button,audio,#termbox')) $('#q').focus(); // 아무 데서나 치면 말 걸기 칸으로
});
TTS?.getVoices(); // 크롬은 목소리 목록을 늦게 채운다

// ---- 말하기: 자막 + 목소리. 눈은 글자마다(말소리 박자) 납작해졌다 돌아온다
const hold = e => (brain.play({ dur: 1e9, steps: [{ t: 0, e }] }), brain.clip); // brain.clip = null 로 풀 때까지 이 표정. 돌려준 클립으로 내 것인지 안다
let subT = 0, utt = null, syl = { s: '', i: 0, t: 0, dur: 1, amp: 0, go: false };
const voice = Object.assign(new Audio(), { preservesPitch: false, defaultPlaybackRate: 1.1 }), vbuf = new Float32Array(1024); let vAn = null; // 서버 목소리: 조금 높고 빠르게(작은 로봇)
const hush = () => { TTS?.cancel(); voice.pause(); };
function sylStep(dt) { // 지금 읽는 글자의 납작함(0..1). 목소리가 단어 경계를 알려 주면(onboundary) 읽는 위치를 맞춘다
  if (!talking) return 0;
  if (vAn && !voice.paused) { vAn.getFloatTimeDomainData(vbuf); let s = 0; for (const x of vbuf) s += x * x; return Math.min(1, Math.sqrt(s / vbuf.length) * 3.5); } // 서버 목소리는 실제 소리 크기대로
  if (!syl.go) return 0;
  if ((syl.t -= dt) <= 0) {
    const ch = syl.s[syl.i++];
    syl.dur = syl.t = ch === undefined ? 0.2 : /\s/.test(ch) ? 0.06 : /[.,!?…~]/.test(ch) ? 0.3 : 0.12 + Math.random() * 0.05;
    syl.amp = /[가-힣A-Za-z0-9]/.test(ch || '') ? 0.55 + Math.random() * 0.45 : 0;
  }
  return syl.amp * Math.sin(Math.PI * (1 - syl.t / syl.dur));
}
function sub(me, mo) { clearTimeout(subT); if (me != null) $('#me').textContent = me; $('#mo').textContent = mo; $('#say').classList.add('show'); }
function say(text, emo = 'neutral', then) {
  const held = hold(EXPR[emo] ? emo : 'neutral'); sub(null, text); talking = true; hush();
  const v = TTS?.getVoices().find(v => v.lang.slice(0, 2).toLowerCase() === I18N.lang), u = utt = TTS ? new SpeechSynthesisUtterance(text) : {}; // 참조를 잡아 둬야 크롬이 onend 를 빼먹지 않는다
  syl = { s: text, i: 0, t: 0, dur: 1, amp: 0, go: false }; // 글자 박자는 실제로 말하기 시작할 때부터
  const end = () => { if (u.done || utt !== u) return; u.done = true; talking = false; if (brain.clip === held) brain.clip = null; subT = setTimeout(() => $('#say').classList.remove('show'), 4000); then?.(); };
  if (v) {
    setTimeout(end, 4000 + text.length * 200); // onend 가 안 와도 풀리게
    u.voice = v; u.lang = v.lang; u.pitch = 1.5; u.rate = 1.05; u.onend = u.onerror = end;
    u.onstart = () => syl.go = true; u.onboundary = e => { syl.i = e.charIndex; syl.t = 0; };
    return TTS.speak(u);
  }
  // 이 언어 목소리가 없는 브라우저(기기의 Chromium 등)는 서버 목소리. 그것도 안 되면 자막 + 글자 박자로 눈만
  setTimeout(end, 15000 + text.length * 300);
  post('/api/tts', JSON.stringify({ text, lang: I18N.lang })).then(({ audio }) => {
    if (utt !== u) return; // 그사이 다른 말을 시작했다
    if (!vAn) { const ac = new AudioContext(); vAn = ac.createAnalyser(); vAn.fftSize = 1024; ac.createMediaElementSource(voice).connect(vAn).connect(ac.destination); vAn.ac = ac; }
    vAn.ac.resume(); voice.src = 'data:audio/wav;base64,' + audio; voice.onpause = voice.onended = voice.onerror = end;
    return voice.play();
  }).catch(() => { if (utt === u) { syl.go = true; setTimeout(end, 1500 + text.length * 130); } });
}

// 대화 기록: 검색·터미널 결과까지 남겨야 "그거", "아까" 를 알아듣는다. 새로고침해도 30분 안이면 이어서
const hist = (() => { try { const h = JSON.parse(localStorage.lumi || '{}'); return Date.now() - h.at < 18e5 ? h.m : []; } catch { return []; } })();
const remember = (role, content) => { hist.push({ role, content }); if (hist.length > 18) hist.splice(0, 6); try { localStorage.lumi = JSON.stringify({ at: Date.now(), m: hist }); } catch {} self.onTalk?.(role, content); }; // onTalk: 대화 판(apps.js)
const ui = () => ({ lang: I18N.lang, card, ...(webUrl ? { page: webLabel, url: webUrl } : {}), track: ti >= 0 ? tracks[ti].name : '', playing: !aud.paused, tracks: tracks.length, weather: wxNow, ...appState() });
const CARDS = [...$$('.card')].map(s => s.id);
const DO = { // AI 가 붙인 할 일 -> 화면. 돌려주는 함수는 말이 끝난 뒤 실행 (타이머·할 일·일정은 apps.js 가 더한다)
  open: n => open(CARDS.includes(n) ? n : null),
  close: () => open(null),
  music: c => { if (c === 'pause') return aud.pause(); open('music'); c === 'next' ? playAt(ti + 1) : c === 'prev' ? playAt(ti - 1) : ti < 0 ? playAt(0) : aud.play().catch(() => {}); },
  sleep: () => (open(null), () => brain.idle = 1e4),
};
async function ask(q, byVoice, quiet) { // byVoice: 마이크로 말했으면, 로봇이 되물을 때 바로 다시 듣는다(대화가 이어지게) · quiet: 매일 할 일처럼 로봇이 스스로 묻는 말(자막에 안 띄움)
  q = q.trim().slice(0, 300); if (!q) return;
  if (!quiet) sub(q, ''); hold('think'); remember('user', q);
  try {
    const hit = FAST.find(([re]) => re.test(q));
    const [text, emo, then] = hit ? hit[1](q) : await think(q);
    remember('assistant', text);
    say(text, emo, () => { then?.(); if (byVoice && /\?\s*$/.test(text)) recStart(true, true); });
  } catch (e) { hist.pop(); say(friendly(e), 'sad'); } // 실패한 질문은 기록에서 뺀다(다음 질문과 섞이지 않게)
}
const JOBS = { search: ['/api/search', q => browse(q)], run: ['/api/do', () => open('term')], read: ['/api/read', () => open('web')], mail: ['/api/mail', () => open('mail')], pc: ['/api/pc'], look: ['/api/look'] }; // 결과를 기다려 다시 말하는 일(pc: 사용자 컴퓨터에서 ai.avenpa.com 의 Lumi 가)
async function think(q) {
  const r = await post('/api/chat', JSON.stringify({ messages: hist, ui: ui(), lang: I18N.lang })), a = r.act; if (typeof r.mood === 'string') brain.base = r.mood; // 말 사이 얼굴
  const job = JOBS[a?.type]; if (!job) return [r.text, r.emo, a && DO[a.type]?.(a.arg)];
  let wait = true; say(r.text, r.emo, () => wait && hold('think')); job[1]?.(a.arg); // "찾아볼게요" 를 먼저 말하고, 화면에 띄운 채 생각하는 눈으로 결과를 기다린다
  const s = await post(job[0], JSON.stringify({ q: a.arg, messages: hist, ui: ui() })).finally(() => wait = false);
  job[2]?.(s); // 결과를 받아 화면이 할 일(문서 읽기: 다음 단락)
  return [s.text, s.emo];
}
$('#ask').onsubmit = e => { e.preventDefault(); ask($('#q').value); $('#q').value = ''; };

// ---- 듣기: 마이크 버튼은 한 번 누르고 말하면 끝나는 걸 알아서 보냄, 얼굴 길게 누르기는 놓을 때 보냄. 듣는 동안 목소리 크기만큼 눈이 부푼다
let mic = 'off', rec = null, ear = null; // mic: off -> wait(권한 묻는 중) -> rec. ear: 녹음 중 소리 분석
function earStep(dt) {
  if (!ear) return 0;
  ear.an.getFloatTimeDomainData(ear.buf); let s = 0; for (const x of ear.buf) s += x * x;
  const rms = Math.sqrt(s / ear.buf.length);
  ear.floor = Math.min(ear.floor * (1 + dt * 0.3), Math.max(rms, 0.002)); // 주변 소음 바닥: 조용해지면 바로 내려가고 천천히 올라감
  if (rms > Math.max(0.01, ear.floor * 3)) { ear.heard += dt; ear.quiet = 0; } else ear.quiet += dt;
  ear.age += dt;
  if (ear.auto && ear.r.state === 'recording') {
    if (ear.heard > 0.25 && ear.quiet > 1.1) ear.r.stop();                          // 말이 끝났다 -> 보냄
    else if (ear.heard < 0.25 && ear.age > 6) { ear.r.nothing = true; ear.r.stop(); } // 6초 동안 아무 말이 없다
  }
  return Math.min(1, rms * 5);
}
async function recStart(auto, quiet) { // quiet: 되물은 뒤 듣기라 아무 말 없으면 조용히 끝
  if (mic !== 'off') return; mic = 'wait'; hush(); hold('listen'); $('#mic').classList.add('rec');
  const done = () => { mic = 'off'; ear?.ac.close(); ear = null; $('#mic').classList.remove('rec'); };
  let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { done(); return say(L('마이크를 쓸 수 없어요.', 'I cannot use the microphone.'), 'sad'); }
  if (mic !== 'wait') { st.getTracks().forEach(t => t.stop()); brain.clip = null; return; } // 권한 묻는 사이에 이미 손을 뗐다
  const r = rec = new MediaRecorder(st), parts = [], ac = new AudioContext(), an = ac.createAnalyser(); mic = 'rec';
  an.fftSize = 1024; ac.createMediaStreamSource(st).connect(an); ac.resume();
  ear = { ac, an, r, auto, buf: new Float32Array(1024), floor: 0.01, heard: 0, quiet: 0, age: 0 };
  r.ondataavailable = e => parts.push(e.data);
  r.onstop = async () => {
    st.getTracks().forEach(t => t.stop()); done();
    if (r.nothing) return quiet ? brain.clip = null : say(L('잘 못 들었어요. 다시 말해 줄래요?', 'I did not catch that. Could you say it again?'), 'curious');
    const b = new Blob(parts, { type: r.mimeType });
    if (b.size < 1500) return brain.clip = null; // 너무 짧다
    hold('think');
    try { const { text } = await post('/api/stt?lang=' + I18N.lang, b, b.type || 'audio/webm'); text ? ask(text, true) : say(L('잘 못 들었어요. 다시 말해 줄래요?', 'I did not catch that. Could you say it again?'), 'curious'); }
    catch (e) { say(friendly(e), 'sad'); }
  };
  r.start(); setTimeout(() => r.state === 'recording' && r.stop(), 15000);
}
function recStop() { if (mic === 'wait') { mic = 'off'; $('#mic').classList.remove('rec'); } else if (rec?.state === 'recording') rec.stop(); }
$('#mic').onclick = () => mic === 'off' ? recStart(true) : recStop();

// 바로 처리하는 짧은 명령: 문장 전체가 명령일 때만(AI 를 안 거쳐 빠름). "노래 추천해 줘" 같은 이야기는 AI 가 문맥으로 판단
const wakeRe = () => { let b = ''; try { b = setup.v?.bot || ''; } catch {} return b ? `(?:${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${I18N.lang === 'en' ? '' : '[야아]?'}[,\\s]*)?` : ''; }; // 부르는 이름은 처음 설정에서 정한다
// cmd(한국어 패턴, 영어 패턴): 지금 언어 쪽 패턴만 쓴다(영어 패턴이 없으면 영어에선 안 맞음)
const cmd = (re, en) => ({ test: q => new RegExp(I18N.lang === 'en' ? (en ? `^${wakeRe()}(?:(?:hey|ok|okay|please|can you|could you|will you)[,\\s]+)*(?:${en})\\s*(?:for me)?\\s*(?:please)?[.!?~\\s]*$` : '^(?!)') : `^${wakeRe()}(?:${re})\\s*(?:줘|줄래|주세요|줘요)?[.!?~\\s]*$`, 'i').test(q) });
const NAMES_EN = { term: 'terminal|command\\s*line', info: 'info|clock', web: 'browser|internet', music: 'music', timer: 'timers?|stopwatch', alarm: 'alarms?', memo: 'notes?|memos?', todo: 'to-?do(?:s|\\s*list)?|tasks?', photo: 'photos?|pictures?|photo\\s*frame', cal: 'calendar|schedule|events', mail: 'e-?mail|mail|inbox', drive: 'drive|files', setup: 'settings', robot: 'robot\\s*body|robot\\s*controls?', apps: 'apps' };
const NAMES = { term: '터미널|명령\\s*창', info: '정보|시계', web: '브라우저|인터넷', music: '음악|노래', timer: '타이머|스톱워치', alarm: '알람', memo: '메모', todo: '할\\s*일', photo: '사진|액자', cal: '달력|일정|캘린더', mail: '메일|편지', drive: '드라이브|파일', setup: '설정', robot: '로봇\\s*몸|로봇\\s*조종|조종', apps: '앱' };
const FAST = [
  [cmd('(?:음악|노래)\\s*(?:좀\\s*)?(?:틀어|켜|재생해)', '(?:play|start|resume)\\s+(?:the\\s+|some\\s+|my\\s+)?(?:music|songs?)|music\\s+on'), () => tracks.length ? (DO.music('play'), [L('음악 틀게요!', 'Playing music.'), 'happy']) : [L('음악 파일이 없어요. 파일 열기로 골라 주세요.', 'No music files yet. Choose some with Open files.'), 'curious']],
  [cmd('(?:음악|노래)\\s*(?:좀\\s*)?(?:꺼|멈춰|정지|그만)|멈춰|정지', '(?:stop|pause|turn\\s+off)(?:\\s+the)?(?:\\s+(?:music|songs?))?|music\\s+off'), () => { const song = !aud.paused; aud.pause(); fetch('/api/robot/cmd', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lumi': '1' }, body: '{"t":"stop"}' }).catch(() => {}); return [song ? L('음악을 멈췄어요.', 'Music stopped.') : L('멈췄어요.', 'Stopped.'), 'neutral']; }], // "멈춰"는 음악만이 아니라 움직이는 로봇도 세운다(몸이 없으면 서버가 무시)
  [cmd('다음\\s*(?:곡|노래)', 'next\\s+(?:track|song)|skip(?:\\s+(?:this\\s+)?(?:track|song))?'), () => (DO.music('next'), [L('다음 곡이에요.', 'Next track.'), 'happy'])],
  [cmd('이전\\s*(?:곡|노래)', '(?:previous|last)\\s+(?:track|song)|go\\s+back'), () => (DO.music('prev'), [L('이전 곡이에요.', 'Previous track.'), 'happy'])],
  [cmd('(?:화면\\s*)?(?:닫아|치워)|얼굴\\s*보여', '(?:close|hide)(?:\\s+(?:this|the))?(?:\\s+(?:screen|panel))?|show\\s+(?:me\\s+)?(?:your\\s+)?face'), () => (open(null), [L('네!', 'Sure.'), 'happy'])],
  [cmd('(?:처음|초기)\\s*설정\\s*(?:다시\\s*)?(?:해|열어|보여)?', '(?:redo|restart|reset)\\s+(?:the\\s+)?(?:first[-\\s]?time\\s+)?setup|set\\s*up\\s+again'), () => (wgo(0), open('welcome'), [L('처음 설정을 다시 할게요.', 'Okay, let us redo the setup.'), 'happy'])],
  [cmd('설정\\s*(?:다시\\s*)?(?:해|열어|보여)?|구글\\s*(?:다시\\s*)?(?:연결|로그인)(?:\\s*해)?', '(?:open\\s+)?settings|(?:re)?connect\\s+google(?:\\s+again)?|sign\\s*in\\s+to\\s+google'), () => (open('setup'), [L('설정을 열게요.', 'Opening settings.'), 'happy'])], // "설정 다시", "구글 다시 연결해 줘"
  [cmd(`(?:${Object.values(NAMES).join('|')})\\s*(?:앱\\s*)?(?:좀\\s*)?(?:열어|켜|보여)`, `(?:open|show|launch|start)\\s+(?:the\\s+|my\\s+)?(?:${Object.values(NAMES_EN).join('|')})(?:\\s*app)?`), q => { const N = I18N.lang === 'en' ? NAMES_EN : NAMES; return (open(Object.keys(N).find(k => new RegExp(N[k], 'i').test(q))), [L('네!', 'Sure.'), 'happy']); }], // "달력 열어", "할 일 보여 줘"
];

// ---- 판: 여닫기는 frame() 이 눈과 맞춰 한다
// 닫은 판은 얼굴에 아무것도 남기지 않는다. 페이지·터미널·음악은 살아 있어서 앱 서랍에서 다시 열면 그대로
const OPEN = { term: () => termOpen(), info: () => infoTick() }; // 판이 열릴 때 할 일 (apps.js 가 더한다)
function open(name) { // null = 닫고 얼굴만
  if (card && !name) shutAt = performance.now();
  card = name || null;
  if (!card) { shown = null; for (const s of $$('.card')) s.classList.remove('on'); } // 내용부터 사라짐
  scr.classList.toggle('carded', !!card);
  for (const b of $$('[data-card]')) b.classList.toggle('on', b.dataset.card === card);
  OPEN[card]?.();
}
for (const b of $$('[data-card]')) b.onclick = () => open(card === b.dataset.card ? null : b.dataset.card);
for (const x of $$('.card .x:not([id])')) x.onclick = () => open(null);
for (const b of $$('.card .bk')) b.onclick = () => open('apps');

// 브라우저: 서버가 대신 받아 온 페이지(/api/web)를 판 안에. 페이지는 sandbox 라 로봇 화면을 못 건드리고, 링크·검색창은 postMessage 로 여기 넘긴다
const page = $('#page'), isUrl = s => /^https?:\/\//i.test(s) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s);
let webLabel = '', webUrl = '', liveT = 0;
function browse(s, typing) { // typing: 주소 칸에 치는 중(칸은 그대로 둔다)
  s = s.trim(); if (!s) return;
  const url = !isUrl(s) ? 'https://m.search.naver.com/search.naver?query=' + encodeURIComponent(s) : /^https?:/i.test(s) ? s : 'https://' + s;
  const u = new URL(url); webLabel = u.searchParams.get('query') || u.hostname; webUrl = url;
  if (!typing) try { $('#url').value = isUrl(s) ? decodeURI(url) : s; } catch { $('#url').value = url; }
  page.src = '/api/web?u=' + encodeURIComponent(url); open('web');
}
$('#go').onsubmit = e => { e.preventDefault(); clearTimeout(liveT); browse($('#url').value); $('#url').blur(); };
$('#url').oninput = () => { clearTimeout(liveT); const v = $('#url').value.trim(); if (v.length > 1 && !isUrl(v)) liveT = setTimeout(browse, 500, v, true); }; // 치는 동안 실시간 검색(주소는 엔터)
addEventListener('message', e => e.source === page.contentWindow && typeof e.data?.go === 'string' && browse(e.data.go));

// 터미널: 기기 서버의 셸. 출력은 SSE(base64), 입력은 POST
let term = null, termP = null, es = null, pend = '', busy = false;
const load = src => new Promise((ok, no) => document.head.append(Object.assign(document.createElement('script'), { src, onload: ok, onerror: no })));
const termInit = () => termP ||= (async () => {
  document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'vendor/xterm.css' }));
  await load('vendor/xterm.js'); await load('vendor/addon-fit.js');
  term = new Terminal({ fontSize: 13, fontFamily: 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace', cursorBlink: true,
    theme: { background: '#b4b9bf', foreground: '#15181b', cursor: '#15181b', cursorAccent: '#b4b9bf', selectionBackground: '#8f969d', white: '#3d4349', brightWhite: '#15181b', yellow: '#735600', brightYellow: '#664c00', green: '#1c6628', brightGreen: '#17561f', cyan: '#005e69', brightCyan: '#00525c' } }); // 판 색(--panel). 밝은 판이라 흰·노랑 글자는 어둡게
  term.fitter = new FitAddon.FitAddon(); term.loadAddon(term.fitter); term.open($('#termbox'));
  term.onData(send); term.onResize(({ cols, rows }) => es && post(`/api/term/size?cols=${cols}&rows=${rows}`, '').catch(() => {}));
  new ResizeObserver(() => card === 'term' && term.fitter.fit()).observe($('#termbox'));
})();
async function termOpen() {
  const dev = await DEVICE; $('#termmsg').hidden = dev; $('#termbox').hidden = !dev; if (!dev) return;
  await termInit(); term.fitter.fit(); termFocus();
  if (es) return;
  es = new EventSource(`/api/term?cols=${term.cols}&rows=${term.rows}`);
  es.addEventListener('reset', () => term.reset()); // 다시 붙으면 서버가 버퍼부터 다시 보낸다
  es.onmessage = e => term.write(Uint8Array.from(atob(e.data), ch => ch.charCodeAt(0)));
  es.addEventListener('exit', () => { es.close(); es = null; term.write(`\r\n\x1b[90m[${L('셸이 끝났어요. 터미널을 다시 열면 새로 시작해요', 'The shell has ended. Reopen the terminal to start a new one')}]\x1b[0m\r\n`); });
}
function termFocus() { if (term && shown === 'term') { term.fitter.fit(); term.focus(); } } // 판이 다 커진 뒤에 맞춰야 줄 수가 맞다
function send(d) { // 키 순서가 섞이지 않게 한 번에 하나씩, 밀린 건 묶어서
  pend += d; if (busy || !pend) return; busy = true; const x = pend; pend = '';
  post('/api/term', x, 'text/plain').catch(() => {}).finally(() => { busy = false; send(''); });
}

// 정보: 시계 + 날씨(open-meteo, 키 없음) + 기기 상태
const LOC = { name: '서울', lat: 37.57, lon: 126.98 }, place = () => LOC.name === '서울' ? L('서울', 'Seoul') : LOC.name; setTimeout(weather); setInterval(weather, 6e5); // 날씨는 AI 에게 상태로 알려 준다. 위치는 설정 판에서 고른다(apps.js)
const WX = [[0, '맑음', 'clear'], [1, '대체로 맑음', 'mostly clear'], [2, '구름 조금', 'partly cloudy'], [3, '흐림', 'overcast'], [45, '안개', 'fog'], [51, '이슬비', 'drizzle'], [61, '비', 'rain'], [71, '눈', 'snow'], [80, '소나기', 'showers'], [85, '눈', 'snow showers'], [95, '뇌우', 'thunderstorms']]; // WMO 코드 구간
let wxP = null, wxAt = 0, infoT = 0, wxNow = '';
function weather() {
  if (wxP && Date.now() - wxAt < 6e5) return wxP;
  wxAt = Date.now();
  wxP = fetch(`https://api.open-meteo.com/v1/forecast?latitude=${LOC.lat}&longitude=${LOC.lon}&current=temperature_2m,weather_code,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1`, { signal: AbortSignal.timeout(8000) })
    .then(r => r.json()).then(j => ({ t: Math.round(j.current.temperature_2m), hum: j.current.relative_humidity_2m, d: (x => L(x[1], x[2]))(WX.findLast(([n]) => j.current.weather_code >= n)),
      hi: Math.round(j.daily.temperature_2m_max[0]), lo: Math.round(j.daily.temperature_2m_min[0]) }));
  wxP.then(w => wxNow = L(`지금 ${w.t}° ${w.d}, 오늘 최고 ${w.hi}° 최저 ${w.lo}°, 습도 ${w.hum}%`, `now ${w.t}° ${w.d}, today high ${w.hi}° low ${w.lo}°, humidity ${w.hum}%`), () => wxAt = Date.now() - 5.7e5); // 실패하면 30초 뒤 다시
  return wxP;
}
async function infoTick() {
  clearTimeout(infoT); if (card !== 'info') return; infoT = setTimeout(infoTick, 2000);
  const d = new Date();
  $('#hm').textContent = I18N.time(d);
  $('#ymd').textContent = I18N.date(d, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  weather().then(w => $('#wx').textContent = L(`${place()} ${w.t}° ${w.d} · 최고 ${w.hi}° 최저 ${w.lo}° · 습도 ${w.hum}%`, `${place()} ${w.t}° ${w.d} · high ${w.hi}° low ${w.lo}° · humidity ${w.hum}%`), () => $('#wx').textContent = L('날씨를 못 불러왔어요', 'Could not load the weather'));
  if (!(await DEVICE)) return $('#sys').replaceChildren(el('p', L('배터리·온도 같은 기기 정보는 로봇 기기에서 보여요', 'Device info such as battery and temperature shows on the robot device')));
  const s = await fetch('/api/sys').then(r => r.json()).catch(() => null); if (!s) return;
  const hr = s.uptime / 3600, na = (x, f) => x == null ? '—' : f(x);
  $('#sys').replaceChildren(...[[L('배터리', 'Battery'), na(s.battery, x => x + '%')], [L('CPU 온도', 'CPU temp'), na(s.temp, x => x.toFixed(1) + '°C')], [L('부하', 'Load'), `${s.load.toFixed(2)} / ${s.cpus}${L('코어', ' cores')}`],
    [L('메모리', 'Memory'), na(s.mem, x => Math.round(x * 100) + '%')], [L('켜진 시간', 'Uptime'), hr < 24 ? hr.toFixed(1) + L('시간', ' h') : (hr / 24).toFixed(1) + L('일', ' d')], [L('이름', 'Name'), s.host], ['IP', s.ip || '—']]
    .map(([a, b]) => { const d = el('div'); d.append(el('dt', a), el('dd', b)); return d; }));
}

// 음악: 기기의 music/ 폴더 + 직접 고른 파일. 저음에 맞춰 위로 살짝, 박자마다 좌우로 살랑
const aud = $('#aud'), tracks = []; let ti = -1, an = null, abuf = null, beatAvg = 0, beatT = 0, swayDir = 1;
fetch('/api/music').then(r => r.ok ? r.json() : []).then(l => { tracks.push(...l.map(n => ({ name: n, url: 'music/' + encodeURIComponent(n) }))); list(); }, () => {});
$('#open').onclick = () => $('#pick').click();
$('#pick').onchange = e => { const n = tracks.length; for (const f of e.target.files) tracks.push({ name: f.name, url: URL.createObjectURL(f) }); e.target.value = ''; if (tracks.length > n) playAt(n); };
function playAt(i) { if (!tracks.length) return; ti = (i + tracks.length) % tracks.length; aud.src = tracks[ti].url; aud.play().catch(() => {}); list(); }
function list() {
  $('#now').textContent = ti >= 0 ? tracks[ti].name.replace(/\.\w+$/, '') : tracks.length ? L(`${tracks.length}곡 · 골라서 재생`, `${tracks.length} tracks · pick one to play`) : L('음악이 없어요. 파일 열기로 골라 주세요.', 'No music yet. Choose files with Open files.');
  $('#list').replaceChildren(...tracks.map((t, i) => Object.assign(el('li', t.name.replace(/\.\w+$/, '')), { className: i === ti ? 'on' : '', onclick: () => playAt(i) })));
}
list();
$('#prev').onclick = () => playAt(ti - 1); $('#next').onclick = () => playAt(ti + 1); aud.onended = () => playAt(ti + 1);
$('#play').onclick = () => aud.paused ? (ti < 0 ? playAt(0) : aud.play().catch(() => {})) : aud.pause();
$('#seek').oninput = e => aud.duration && (aud.currentTime = e.target.value / 1000 * aud.duration);
aud.ontimeupdate = () => { $('#seek').value = aud.currentTime / aud.duration * 1000 || 0; $('#tcur').textContent = fmt(aud.currentTime); $('#tdur').textContent = fmt(aud.duration || 0); };
aud.onpause = () => $('#music').classList.remove('playing');
aud.onplay = () => {
  $('#music').classList.add('playing');
  if (!an) { const ac = new AudioContext(); an = ac.createAnalyser(); an.fftSize = 1024; an.smoothingTimeConstant = 0.5; ac.createMediaElementSource(aud).connect(an); an.connect(ac.destination); abuf = new Uint8Array(an.frequencyBinCount); an.ac = ac; }
  an.ac.resume();
};
function level() { if (!an || aud.paused) return -1; an.getByteFrequencyData(abuf); let s = 0; for (let i = 1; i < 6; i++) s += abuf[i]; return s / (5 * 255); } // 약 47~280Hz
function music(dt, now) {
  const lv = level();
  if (lv >= 0) {
    brain.idle = 0; brain.v = Math.max(brain.v, 0.6); // 음악 중엔 안 졸고 신남
    beatAvg += (lv - beatAvg) * Math.min(1, dt * 1.5);
    if (lv > beatAvg * 1.2 && lv > 0.15 && now - beatT > 320) { beatT = now; swayDir = -swayDir; } // 박자(저음이 확 커짐)마다 반대쪽으로
  }
  eyes.bob = follow(eyes.bob, lv > 0 ? lv * lv * 10 : 0, 12, 5, dt);
  eyes.sway = follow(eyes.sway, lv >= 0 ? swayDir * 6 : 0, 4, 3, dt);
}

addEventListener('lumi-lang', () => { wxAt = 0; weather(); list(); if (card === 'info') infoTick(); }); // 언어를 바꾸면 날씨 글·음악 안내·정보 판을 다시
