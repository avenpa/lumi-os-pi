// Apps: timer and stopwatch, alarms, memos, to-dos, photo frame, calendar and events, mail, drive, settings. Loaded after app.js and shares its open, say, post, DO, OPEN, JOBS, FAST, el, fmt, LOC and weather.
// To-dos, events, timers and settings are stored in the device server's data/*.json, so they survive a reload and anything added from a phone stays on the device.
// With Google connected, Google Calendar is the source of truth for events and Google Tasks for to-dos (the device server attaches the token and proxies the call: /api/g/<Google API path>). Mail (Gmail inbox) is read-only.
// Shortcut: changes made on another screen are fetched when the panel is reopened (no live sync). If several screens are used at once, notify them over SSE.
const store = (name, v) => {
  let p = Promise.resolve(),
    n = 0; // Writes are serialized (a late old value must not overwrite a newer one) and reads wait for pending writes. If the data changed again while reading, the read result is discarded.
  const s = {
    v,
    save: () => {
      const b = JSON.stringify(s.v);
      n++;
      return (p = p.then(() => post('/api/data/' + name, b)).catch(() => {}));
    },
    load: () => {
      const at = n;
      return p
        .then(() => fetch('/api/data/' + name))
        .then(r => (r.ok ? r.json() : null))
        .then(
          x => {
            if (x && at === n) s.v = x;
          },
          () => {}
        );
    },
  };
  s.ready = s.load();
  return s;
};
const ymd = d =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const clock = at => I18N.time(at);
const pad = n => String(n).padStart(2, '0'),
  hhmm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const kt = t => {
  const [h, m] = t.split(':').map(Number);
  return I18N.lang === 'en'
    ? `${h % 12 || 12}${m ? ':' + pad(m) : ''} ${h < 12 ? 'AM' : 'PM'}`
    : `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
}; // 15:30 -> 오후 3시 30분 / 3:30 PM (easy to read aloud)
const td = t =>
  !t || I18N.lang !== 'en'
    ? t
    : (([h, m]) => `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`)(t.split(':').map(Number)); // Time shown in lists: Korean keeps 24-hour time, English uses 3:05 PM
const hon = (n, tail = ', ') => (n ? L(`${n}님${tail}`, `${n}${tail}`) : ''); // Addressing the user: Korean adds a suffix, English uses the name as is
const plural = (n, one, many) => (n === 1 ? one : many);
const TONES = {
  // [frequency, start (s), length (s), waveform]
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
    [523, 0, 0.5, 'sine'],
    [659, 0.3, 0.5],
    [784, 0.6, 0.8],
  ],
};
function chime() {
  const ac = new AudioContext(),
    t0 = ac.currentTime + 0.05,
    l = TONES[setup.v?.tone] || TONES.beep;
  for (const [f, s, d] of l) {
    const o = ac.createOscillator(),
      g = ac.createGain(),
      t = t0 + s;
    o.frequency.value = f;
    g.gain.setValueAtTime(0.25 * vol() + 1e-4, t);
    g.gain.exponentialRampToValueAtTime(1e-3, t + d);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + d + 0.02);
  }
  setTimeout(() => ac.close(), 2500);
}
const sayNew = (t, e) => {
  $('#me').textContent = '';
  say(t, e);
}; // Robot-initiated speech: remove what the user said earlier from the caption
const ring = msg => {
  chime();
  setTimeout(sayNew, 900, msg, 'surprised');
}; // Timer, event time, new mail: beeps + speech
// List motion (subtle): new rows (first-seen key) slide in, just-finished items get a check pop, and a row being deleted slides out before it is removed
const seen = new WeakMap();
function anim(ul) {
  const was = seen.get(ul),
    now = new Map();
  for (const li of ul.children)
    if (li.dataset.k) {
      const k = li.dataset.k,
        d = li.classList.contains('done');
      now.set(k, d);
      if (was && !was.has(k)) li.classList.add('new');
      else if (was && d && was.get(k) === false) li.classList.add('pop');
    }
  seen.set(ul, now);
}
const out = (e, f) => {
  e.stopPropagation();
  e.target.closest('li')?.classList.add('out');
  setTimeout(f, 180);
};

// ---- Google: G = the connected account (email) or null. Paths are the Google API paths as is ('calendar/v3/...'); reads use GET, changes use POST + x-m (PATCH, DELETE)
let G = null,
  GI = {},
  gN = 0,
  gReady = false; // GI: {url: the device's public address (for the QR code), login: login server}
async function google(p, m = 'GET', body) {
  const r = await fetch(
    '/api/g/' + p,
    m === 'GET'
      ? {}
      : {
          method: 'POST',
          headers: { 'x-lumi': '1', 'x-m': m, 'content-type': 'application/json' },
          body: body ? JSON.stringify(body) : '',
        }
  );
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || L(`구글 오류 ${r.status}`, `Google error ${r.status}`));
  return j;
}
async function gstat() {
  // Connection state. Connects/disconnects made from another screen (phone) are noticed here too
  const j = await fetch('/api/google')
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);
  if (!j) return;
  GI = j;
  const was = G;
  G = j.email || null;
  if (G !== was) gchanged();
  else if (/^(setup|welcome)$/.test(card)) drawSetup();
}
setInterval(() => (/^(setup|welcome)$/.test(card) || ++gN % 20 === 0) && gstat(), 3000); // every 3 s while settings or first-time setup (QR) is shown, otherwise every minute
function gchanged() {
  gsoon = [];
  gmon = { k: '', l: [] };
  grung = null;
  gtasks = null;
  terr = '';
  mails = [];
  mailSeen = null;
  dfiles = null;
  dqs = '';
  reading = null;
  drawSetup();
  OPEN[card]?.();
  tqPh();
  if (!G) return;
  calSync();
  taskLoad().catch(() => {});
  mailPoll();
  if (gReady && /^(setup|welcome)$/.test(card)) say(L(`구글 연결됐어요! ${G}`, `Google is connected. ${G}`), 'happy'); // when the robot's QR code was scanned with a phone and connected
}

// ---- Timer: the AI sets it with <timer>seconds|HH:MM text</timer> (0 = clear all). The nearest timer is shown small over the face
// Shortcut: rings once. Repeat until touched if it becomes a morning alarm
const timers = new Set(),
  tstore = store('timers', []);
function arm(at, msg) {
  const t = { at, msg };
  t.id = setTimeout(() => {
    timers.delete(t);
    saveTimers();
    ring(msg);
  }, at - Date.now());
  timers.add(t);
}
function saveTimers() {
  tstore.v = [...timers].map(({ at, msg }) => ({ at, msg }));
  tstore.save();
  drawTimers();
}
tstore.ready.then(() => {
  for (const t of tstore.v) if (t.at > Date.now() && ![...timers].some(x => x.at === t.at)) arm(t.at, t.msg);
  drawTimers();
});
function timer(arg) {
  const m = /^(?:(\d+)(?![\d:])|(\d{1,2}):(\d{2}))\s*(.*)$/.exec(arg.trim());
  if (!m) return; // (?!:) so that '15:30' is a clock time, not 15 seconds
  if (m[1] === '0') {
    for (const t of timers) clearTimeout(t.id);
    timers.clear();
    return saveTimers();
  }
  let at = m[1] ? Date.now() + Math.min(+m[1], 2e6) * 1000 : new Date().setHours(+m[2], +m[3], 0, 0); // setTimeout supports about 24 days
  if (at <= Date.now()) at += 864e5; // a time already past means tomorrow
  arm(at, m[4] || L('시간 됐어요!', "Time's up."));
  saveTimers();
}
function drawTimers() {
  const l = [...timers].sort((a, b) => a.at - b.at);
  $('#tlist').replaceChildren(
    ...l.map(t => {
      const li = el('li');
      li.t = t;
      li.dataset.k = t.at;
      li.append(
        el('b'),
        el('span', t.msg),
        Object.assign(el('button', '×'), {
          className: 'x',
          ariaLabel: L('끄기', 'Turn off'),
          onclick: e =>
            out(e, () => {
              clearTimeout(t.id);
              timers.delete(t);
              saveTimers();
            }),
        })
      );
      return li;
    }),
    ...(l.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              L(
                '타이머가 없어요. 아래에서 고르거나 "3분 타이머"라고 말해 주세요.',
                'No timers. Pick one below or say "3 minute timer".'
              )
            ),
            { className: 'empty' }
          ),
        ])
  );
  anim($('#tlist'));
  tick();
}
for (const b of $$('#presets button'))
  b.onclick = () => timer(`${b.dataset.s} ${L(`${b.textContent} 됐어요!`, `${b.textContent} timer is up.`)}`);
// stopwatch
let sw = { t0: 0, acc: 0, run: false };
const swBtns = () => {
  $('#swgo').textContent = sw.run ? L('멈춤', 'Stop') : L('시작', 'Start');
  $('#swre').textContent = sw.run ? L('랩', 'Lap') : L('초기화', 'Reset');
};
const swMs = () => sw.acc + (sw.run ? performance.now() - sw.t0 : 0);
const swf = ms => `${pad((ms / 6e4) | 0)}:${pad(((ms / 1e3) % 60) | 0)}.${((ms / 100) % 10) | 0}`;
$('#swgo').onclick = () => {
  if (sw.run) sw.acc = swMs();
  else sw.t0 = performance.now();
  sw.run = !sw.run;
  swBtns();
  tick();
};
$('#swre').onclick = () => {
  // while running: lap (that lap's time); when stopped: reset
  if (sw.run) {
    const ms = swMs(),
      li = el('li');
    li.className = 'new';
    li.append(
      el('span', L(`랩 ${$('#swl').children.length + 1}`, `Lap ${$('#swl').children.length + 1}`)),
      el('b', swf(ms - (sw.lap || 0)))
    );
    $('#swl').prepend(li);
    sw.lap = ms;
    return;
  }
  sw = { t0: 0, acc: 0, run: false };
  $('#swl').replaceChildren();
  tick();
};
function tick() {
  // timer chip over the face + (if the timer panel is open) remaining time and stopwatch
  const now = Date.now(),
    next = [...timers].sort((a, b) => a.at - b.at)[0];
  $('#tchip').hidden = !next;
  if (next) $('#tchip span').textContent = `${fmt(Math.ceil((next.at - now) / 1000))} · ${next.msg}`;
  if (card !== 'timer') return;
  for (const li of $('#tlist').children) if (li.t) li.firstChild.textContent = fmt(Math.ceil((li.t.at - now) / 1000));
  $('#sw').textContent = swf(swMs());
}
setInterval(tick, 250);
$('#tchip').onclick = () => open('timer');

// ---- Alarm: every day (weekdays/weekends) at that time, beeps + speech. Touching the screen or 1 minute stops it (one-off alarms are set as timers with a clock time)
// {ai:true} in the same list = a task the robot does by itself (briefing etc.: at that time it asks the AI as if requested) / {med:true} = medication (rings, asks whether it was taken, and records in meds)
const alarms = store('alarms', []),
  DAYS = {
    get wd() {
      return L('평일', 'Weekdays');
    },
    get we() {
      return L('주말', 'Weekends');
    },
  },
  EVERY = () => L('매일', 'Every day'),
  ymdOf = d =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
  dayOk = (a, d) =>
    !(a.skip || []).includes(ymdOf(d)) &&
    (a.d
      ? a.d === ymdOf(d)
      : !a.days ||
        (a.days === 'wd'
          ? d.getDay() % 6 !== 0
          : a.days === 'we'
            ? d.getDay() % 6 === 0
            : a.days.includes(String(d.getDay())))); // A weekday string like '135' and a one-off date (d) are also accepted (set by Lumi on the web). It does not ring on the dates in skip (e.g. "turn off tomorrow's alarm only")
alarms.ready.then(drawAlarms);
function drawAlarms() {
  const l = [...alarms.v].sort((a, b) => (a.t < b.t ? -1 : 1));
  $('#al').replaceChildren(
    ...l.map(a => {
      const li = el('li');
      li.dataset.k = a.t + a.msg;
      li.className = a.on ? '' : 'off';
      const sw = Object.assign(el('input'), {
        type: 'checkbox',
        className: 'sw',
        checked: a.on,
        ariaLabel: L(`${a.t} 알람 켜기`, `Turn alarm ${td(a.t)} on`),
      });
      sw.onchange = () => {
        a.on = sw.checked;
        alarms.save();
        drawAlarms();
      };
      li.append(
        el('b', td(a.t)),
        el(
          'span',
          (a.med ? L('약 · ', 'Meds · ') : a.ai ? L('로봇이 할 일 · ', 'Robot task · ') : '') +
            (a.msg ? a.msg + ' · ' : '') +
            (DAYS[a.days] || EVERY()) +
            ((a.skip || []).filter(x => x >= ymdOf(new Date())).length
              ? L(' · 쉼 ', ' · off ') +
                a.skip
                  .filter(x => x >= ymdOf(new Date()))
                  .slice(0, 3)
                  .map(x => `${+x.slice(5, 7)}/${+x.slice(8)}`)
                  .join(', ')
              : '')
        ),
        sw,
        Object.assign(el('button', '×'), {
          className: 'x',
          ariaLabel: L('지우기', 'Delete'),
          onclick: e =>
            out(e, () => {
              alarms.v = alarms.v.filter(x => x !== a);
              alarms.save();
              drawAlarms();
            }),
        })
      );
      return li;
    }),
    ...(l.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              L(
                '시각을 고르고 추가하면 매일 그 시간에 울려요.',
                'Pick a time and add it, and it rings at that time every day.'
              )
            ),
            { className: 'empty' }
          ),
        ])
  );
  anim($('#al'));
}
const hm = s => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s || '');
  return m && +m[1] < 24 && +m[2] < 60 ? `${pad(+m[1])}:${m[2]}` : '';
};
const alarmAdd = arg => {
  // AI: "07:00 wake up"; "0" = clear all (robot tasks and meds are kept)
  if (arg.trim() === '0') alarms.v = alarms.v.filter(a => a.ai || a.med);
  else {
    const m = /^(\S+)\s*(.*)$/.exec(arg.trim()),
      t = hm(m?.[1]);
    if (!t) return;
    if (!alarms.v.some(a => !a.ai && !a.med && a.t === t && a.msg === m[2]))
      alarms.v = [...alarms.v, { t, msg: m[2].slice(0, 30), on: true }];
  }
  alarms.save();
  drawAlarms();
};
// Robot tasks and meds: "08:00 tell me the weather", "weekdays 07:30 ...", "weekends ...", "-hint" (delete; if the hint does not match but there is only one, that one), "0" (clear all)
const listDo = (kind, max) => arg => {
  let a = arg.trim();
  const mine = x => !!x[kind],
    d = /^(평일|주말|매일|weekdays?|weekends?|every\s*day|daily)\s+/i.exec(a)?.[1];
  if (d) a = a.slice(d.length).trim(); // English input is accepted too (when the AI is answering in English)
  if (a === '0') alarms.v = alarms.v.filter(x => !mine(x));
  else if (a[0] === '-') {
    const k = a.slice(1).trim(),
      l = alarms.v.filter(mine),
      hit = l.filter(x => k && x.msg.includes(k));
    const del = new Set(hit.length ? hit : l.length === 1 ? l : []);
    alarms.v = alarms.v.filter(x => !del.has(x));
  } else {
    const p = a.split(/\s+/);
    if (!hm(p[0]) && hm(p[1])) p.shift(); // drop a leading word like "Sunday 08:00 ..." and treat it as daily
    const t = hm(p[0]),
      msg = p.slice(1).join(' ').slice(0, max),
      days = /^(평일|weekdays?)$/i.test(d || '') ? 'wd' : /^(주말|weekends?)$/i.test(d || '') ? 'we' : '';
    if (!t || !msg) return;
    const same = alarms.v.find(
      x => mine(x) && x.t === t && (x.days || '') === days && (kind === 'ai' || x.msg === msg)
    ); // the same time replaces the entry (meds only when it is the same medication: two can be taken at 8:00)
    if (same) Object.assign(same, { msg, on: true });
    else alarms.v = [...alarms.v, { t, msg, on: true, [kind]: true, ...(days ? { days } : {}) }];
  }
  alarms.save();
  drawAlarms();
};
const routineDo = listDo('ai', 200),
  medDo = listDo('med', 30);
$('#aadd').onsubmit = e => {
  e.preventDefault();
  const t = $('#alt').value;
  if (!t) return $('#alt').focus();
  alarms.v = [
    ...alarms.v,
    {
      t,
      msg: $('#alq').value.trim() || ($('#almed').checked ? L('약', 'Meds') : ''),
      on: true,
      ...($('#almed').checked ? { med: true } : {}),
    },
  ];
  alarms.save();
  $('#alq').value = '';
  drawAlarms();
};
setInterval(() => {
  const d = new Date(),
    t = hhmm(d),
    day = ymd(d);
  for (const a of alarms.v)
    if (a.on && a.t === t && a.last !== day && dayOk(a, d)) {
      a.last = day;
      alarms.save();
      brain.event('pet'); // wake up if asleep
      if (a.ai) {
        setTimeout(
          ask,
          200,
          L(
            `(${DAYS[a.days] || EVERY()} ${a.t}에 하기로 한 일) ${a.msg}`,
            `(task set for ${DAYS[a.days] || EVERY()} at ${a.t}) ${a.msg}`
          ),
          false,
          true
        );
        continue;
      } // the AI acts as if the user had asked
      if (a.med) {
        medAsk({ d: day, t: a.t, msg: a.msg });
        continue;
      }
      const nm = setup.v?.name;
      ring(
        L(
          `${nm ? nm + '님, ' : ''}알람이에요. ${kt(a.t)}${a.msg ? ', ' + a.msg : ''}.`,
          `${nm ? nm + ', your' : 'Your'} alarm is going off. It is ${kt(a.t)}${a.msg ? ', ' + a.msg : ''}.`
        )
      );
      let n = 0;
      const iv = setInterval(() => (++n > 11 ? stop() : chime()), 5000),
        stop = () => {
          clearInterval(iv);
          removeEventListener('pointerdown', stop, true);
        };
      addEventListener('pointerdown', stop, true);
    }
  medTick();
}, 5000);

// ---- Meds: at the time it says "time to take your blood-pressure pill" with two big buttons (taken / not yet). Saying "I took it" also works. Meds due at the same time are asked together
// With no answer or "not yet" it asks again after 15 minutes (up to three times), then records it as missed. The log (meds) keeps 60 days
const meds = store('meds', []);
let medQ = null; // medQ: the question being asked {l: [{d, t, msg}], n (attempt number), next (when to ask again)}
function medLog(l, ok) {
  const old = ymd(new Date(Date.now() - 60 * 864e5)),
    k = m => m.d + m.t + m.msg,
    ks = new Set(l.map(k));
  meds.v = [
    ...meds.v.filter(m => m.d >= old && !ks.has(k(m))),
    ...l.map(m => ({ d: m.d, t: m.t, msg: m.msg, ok, at: Date.now() })),
  ];
  meds.save();
}
const medNames = l => [...new Set(l.map(m => m.msg))].join(', ');
function medAsk(m) {
  // m: newly due med (none = re-ask)
  if (m) {
    medLog([m], null);
    medQ = { l: [...(medQ?.l || []), m], n: 0 };
  } // if more meds ring together, restart the question from the beginning
  medQ.n++;
  medQ.next = Date.now() + 9e5;
  const nm = hon(setup.v?.name),
    w = medNames(medQ.l);
  $('#medq b').textContent = L(`${w} 드셨어요?`, `Did you take ${w}?`);
  $('#medq').hidden = false;
  chime();
  setTimeout(
    sayNew,
    900,
    medQ.n > 1
      ? L(`${nm}${w} 아직 안 드셨으면 지금 드세요.`, `${nm}if you have not taken ${w} yet, please take it now.`)
      : L(
          `${nm}${w} 드실 시간이에요. 드시면 알려 주세요.`,
          `${nm}it is time for ${w}. Let me know once you have taken it.`
        ),
    medQ.n > 1 ? 'worried' : 'surprised'
  );
}
function medAns(ok) {
  // taken -> record and praise; not yet -> ask again in 15 minutes
  const q = medQ || medLate();
  if (!q) return [L('오늘 드실 약은 다 챙기셨어요.', "You have taken all of today's meds."), 'happy'];
  $('#medq').hidden = true;
  if (ok) {
    medQ = null;
    medLog(q.l, true);
    return [
      L(
        ['잘하셨어요! 적어 둘게요.', '잘 드셨어요. 고마워요!', '좋아요, 드신 걸로 적었어요.'],
        ['Well done. I will note it down.', 'Great, thank you for taking it.', 'Good, I marked it as taken.']
      )[(Math.random() * 3) | 0],
      'proud',
    ];
  }
  medQ = { ...q, next: Date.now() + 9e5 };
  return [L('알겠어요. 15분 뒤에 다시 알려 드릴게요.', 'Okay. I will remind you again in 15 minutes.'), 'neutral'];
}
function medTick() {
  if (!medQ || Date.now() < medQ.next) return;
  if (medQ.n >= 3) {
    medLog(medQ.l, false);
    medQ = null;
    $('#medq').hidden = true;
  } else medAsk();
}
const medLate = () => {
  const today = ymd(new Date()),
    l = meds.v.filter(x => x.d === today && x.ok !== true);
  return l.length ? { l: [l.at(-1)], n: 3 } : null;
}; // even with no question pending, "I took my pill" = the ones not yet taken today
$('#medy').onclick = () => say(...medAns(true));
$('#medn').onclick = () => say(...medAns(false));
const medYes = q => {
  const s = q.trim();
  if (I18N.lang === 'en') {
    if (/\b(?:not yet|haven'?t|have not|didn'?t|did not|no|nope|later|not now)\b|\?\s*$/i.test(s)) return false; // questions like "did I take my pill?" go to the AI
    return medQ
      ? /\b(?:took|taken|already|swallowed)\b|^(?:yes|yeah|yep|yup|ok|okay|sure|done)(?:[\s!.,~]|$)|\bi (?:have|did) (?:take|taken)|\bi had (?:it|them)/i.test(
          s
        )
      : /\b(?:meds?|pills?|medicine|medication)\b/i.test(s) && /\b(?:took|taken|had)\b/i.test(s) && !!medLate();
  }
  if (/안\s*먹|못\s*먹|아직|\?\s*$/.test(s)) return false; // questions like "did I take my pill?" go to the AI
  return medQ
    ? /먹었|드셨|복용|먹음|^(?:응|네|예|어|그래|ㅇㅇ)(?:[\s!.~]|$)/.test(s)
    : /약/.test(s) && /먹었|복용했|먹음/.test(s) && !!medLate();
};
FAST.unshift(
  [{ test: medYes }, () => medAns(true)],
  [
    {
      test: q =>
        !!medQ &&
        (I18N.lang === 'en'
          ? /\b(?:not yet|later|in a (?:bit|while|minute)|remind me|haven'?t|have not|didn'?t|not now)\b|^(?:no|nope)(?:[\s!.,~]|$)/i.test(
              q
            )
          : /아직|이따|나중에|좀\s*있다|안\s*먹|못\s*먹/.test(q)),
    },
    () => medAns(false),
  ]
);
const medToday = () => {
  const d = new Date(),
    today = ymd(d),
    t = hhmm(d);
  return alarms.v
    .filter(a => a.med && a.on && dayOk(a, d))
    .sort((a, b) => (a.t < b.t ? -1 : 1))
    .map(a => {
      const m = meds.v.find(x => x.d === today && x.t === a.t && x.msg === a.msg);
      return `${a.t} ${a.msg}(${m?.ok ? L('드심', 'taken') : m?.ok === false ? L('못 드심', 'missed') : medQ?.l.some(x => x.t === a.t && x.msg === a.msg) ? L('묻는 중', 'asking now') : a.t <= t ? L('확인 못 함', 'not confirmed') : L('아직 시간 전', 'not yet time')})`;
    })
    .join(', ');
};

// ---- Memo: short notes stored on the device. Saying "take a memo ..." also saves here (the server turns <memo> into a note; "doc|..." goes to a Drive document)
const memos = store('memo', []);
function drawMemo() {
  $('#nsub').textContent = memos.v.length || '';
  $('#nl').replaceChildren(
    ...memos.v.map(m => {
      const li = el('li');
      li.dataset.k = m.at;
      li.append(
        el('span', m.t),
        el('small', when(m.at) + (m.d ? L(' · 드라이브', ' · Drive') : '')),
        ...(G && !m.d
          ? [
              Object.assign(el('button', L('드라이브', 'Drive')), {
                className: 'b',
                style: 'height:30px;padding:0 12px;font-size:13px',
                onclick: () =>
                  post('/api/memo', JSON.stringify({ q: m.t })).then(
                    () => {
                      m.d = true;
                      memos.save();
                      drawMemo();
                      say(L('드라이브 메모에 적었어요.', 'Saved to your Drive notes.'), 'happy');
                    },
                    e => say(friendly(e), 'sad')
                  ),
              }),
            ]
          : []),
        Object.assign(el('button', '×'), {
          className: 'x',
          ariaLabel: L('지우기', 'Delete'),
          onclick: e =>
            out(e, () => {
              memos.v = memos.v.filter(x => x !== m);
              memos.save();
              drawMemo();
            }),
        })
      );
      return li;
    }),
    ...(memos.v.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              L('적어 두거나 "메모해 줘, 우유 사기"라고 말해 주세요.', 'Write one down, or say "note: buy milk".')
            ),
            { className: 'empty' }
          ),
        ])
  );
  anim($('#nl'));
}
const memoAdd = t => {
  t = String(t).trim().slice(0, 500);
  if (!t) return;
  memos.v = [{ t, at: Date.now() }, ...memos.v];
  memos.save();
  if (card === 'memo') drawMemo();
};
$('#nadd').onsubmit = e => {
  e.preventDefault();
  memoAdd($('#nq').value);
  $('#nq').value = '';
  drawMemo();
};

// ---- To-do: the AI uses <todo>+buy milk; -homework</todo> (+ add, - done). With Google connected, Google Tasks (default list) is the source of truth
const todo = store('todo', []),
  TL = 'tasks/v1/lists/@default/tasks';
let gtasks = null,
  terr = '';
const tl = () => (G ? gtasks || [] : todo.v),
  tqPh = () =>
    ($('#tq').placeholder = G ? L('Google Tasks에 추가', 'Add to Google Tasks') : L('새 할 일', 'New to-do'));
const taskLoad = async () => {
  // finished items stay visible until "clear finished" (Google: hidden)
  try {
    gtasks = ((await google(TL + '?showCompleted=true&maxResults=100')).items || [])
      .filter(x => x.title)
      .map(x => ({ id: x.id, t: x.title, done: x.status === 'completed' }));
    terr = '';
  } catch (e) {
    terr = friendly(e);
    throw e;
  }
};
async function tdo(op, it, t) {
  // op: add·done·undo·del·clean
  try {
    if (!G) {
      if (op === 'add') todo.v.push({ t, done: false });
      else if (op === 'del') todo.v = todo.v.filter(x => x !== it);
      else if (op === 'clean') todo.v = todo.v.filter(x => !x.done);
      else it.done = op === 'done';
      todo.save();
    } else {
      if (op === 'add') await google(TL, 'POST', { title: t });
      else if (op === 'del') await google(`${TL}/${it.id}`, 'DELETE');
      else if (op === 'clean') await google('tasks/v1/lists/@default/clear', 'POST');
      else
        await google(
          `${TL}/${it.id}`,
          'PATCH',
          op === 'done' ? { status: 'completed' } : { status: 'needsAction', completed: null }
        );
      await taskLoad();
    }
  } catch (e) {
    say(friendly(e), 'sad');
  }
  drawTodo();
}
function drawTodo() {
  const l = tl();
  $('#tl').replaceChildren(
    ...l.map(it => {
      const li = el('li');
      li.className = it.done ? 'done' : '';
      li.dataset.k = it.id || it.t;
      li.append(
        Object.assign(el('button'), {
          className: 'chk',
          ariaLabel: it.done ? L('안 끝냄', 'Mark not done') : L('끝냄', 'Mark done'),
          innerHTML: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
          onclick: () => tdo(it.done ? 'undo' : 'done', it),
        }),
        el('span', it.t),
        Object.assign(el('button', '×'), {
          className: 'x',
          ariaLabel: L('지우기', 'Delete'),
          onclick: e => out(e, () => tdo('del', it)),
        })
      );
      return li;
    }),
    ...(l.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              G && !gtasks
                ? terr || L('Google Tasks 불러오는 중…', 'Loading Google Tasks…')
                : L(
                    '비어 있어요. "우유 사기 적어 줘"처럼 말해도 돼요.',
                    'Nothing here. You can also say "add milk to my list".'
                  )
            ),
            { className: 'empty' }
          ),
        ])
  );
  anim($('#tl'));
  $('#tclean').hidden = !l.some(x => x.done);
  $('#tsub').textContent = l.length
    ? L(`${l.filter(x => !x.done).length}개 남음`, `${l.filter(x => !x.done).length} left`)
    : '';
}
$('#tadd').onsubmit = e => {
  e.preventDefault();
  const v = $('#tq').value.trim();
  $('#tq').value = '';
  if (v) tdo('add', null, v.slice(0, 200));
};
$('#tclean').onclick = () => tdo('clean');
async function todoDo(arg) {
  open('todo');
  for (let x of arg.split(';')) {
    x = x.trim();
    const t = x.replace(/^[+-]\s*/, '');
    if (!t) continue;
    if (x[0] !== '-') {
      await tdo('add', null, t.slice(0, 200));
      continue;
    }
    const it = tl().find(i => !i.done && (i.t.includes(t) || t.includes(i.t)));
    if (it) await tdo('done', it);
  }
}

// ---- Photo frame: the device's photos/ folder (including picks from Google Photos) + photos chosen by hand, next every 8 s. Tap the left third for previous, the rest for next
const photos = [];
let pi = -1,
  pT = 0,
  autoPhoto = false;
const loadPhotos = () =>
  fetch('/api/photos')
    .then(r => (r.ok ? r.json() : []))
    .then(
      l => {
        for (const n of l) {
          const u = 'photos/' + encodeURIComponent(n);
          if (!photos.includes(u)) photos.push(u);
        }
      },
      () => {}
    );
loadPhotos();
function show(i) {
  clearTimeout(pT);
  $('#pmsg').hidden = photos.length > 0;
  if (card !== 'photo' || !photos.length) return;
  const im = $('#ph'),
    n = (i + photos.length) % photos.length;
  pT = setTimeout(show, 8000, n + 1);
  if (n === pi && im.classList.contains('on')) return;
  pi = n;
  im.classList.remove('on');
  setTimeout(() => (im.src = photos[n]), im.getAttribute('src') ? 400 : 0); // swap after the fade-out
}
$('#ph').onload = e => e.target.classList.add('on');
$('#frame').onclick = e => show(pi + (e.offsetX < e.currentTarget.clientWidth / 3 ? -1 : 1));
$('#popen').onclick = () => $('#ppick').click();
$('#ppick').onchange = e => {
  const n = photos.length;
  for (const f of e.target.files) photos.push(URL.createObjectURL(f));
  e.target.value = '';
  if (photos.length > n) show(n);
};
// After idling (2 minutes, only while awake) it becomes a photo frame. Touch or a key press returns to the face
setInterval(() => {
  const h = new Date().getHours(),
    day = setup.v?.sleep && setup.v?.wake ? !night() : h >= 7 && h < 22;
  if (!card && day && photos.length && brain.idle > 120 && !talking && mic === 'off') {
    open('photo');
    autoPhoto = true;
  } else if (autoPhoto && card === 'photo' && !day) open(null);
}, 5000);
const wake = () => {
  if (autoPhoto && card === 'photo') open(null);
  autoPhoto = false;
  brain.idle = 0;
};
addEventListener('pointerdown', wake, true);
addEventListener('keydown', wake, true);
// Google Photos: on the robot screen (the device's own address) show a QR code to pick on the phone; on a phone/PC open the Google Photos window directly. Picked photos are stored on the device (Google policy does not allow syncing a whole album)
const LOCAL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
$('#pgoo').onclick = () =>
  !G
    ? (open('setup'), say(L('먼저 구글을 연결해 주세요.', 'Please connect Google first.'), 'curious'))
    : LOCAL
      ? pqr()
      : gpick();
$('#pqrb').onclick = e => {
  e.stopPropagation();
  $('#pqrb').hidden = true;
};
function pqr() {
  $('#pqr').innerHTML = qrSvg(GI.url + '/?photos');
  $('#pqrb').hidden = false;
  const n = photos.length;
  const t = setInterval(async () => {
    // once picked on the phone, they appear in the device's photos/
    if ($('#pqrb').hidden || card !== 'photo') return clearInterval(t);
    await loadPhotos();
    if (photos.length > n) {
      clearInterval(t);
      $('#pqrb').hidden = true;
      show(n);
      say(
        L(
          `사진 ${photos.length - n}장 왔어요!`,
          `${photos.length - n} ${plural(photos.length - n, 'photo', 'photos')} arrived.`
        ),
        'happy'
      );
    }
  }, 4000);
}
async function gpick() {
  const w = winOpen('', '_blank'); // must open on the click itself or the popup is blocked
  if (!w)
    return say(
      L('새 창이 막혔어요. 팝업을 허용해 주세요.', 'The new window was blocked. Please allow pop-ups.'),
      'sad'
    );
  try {
    const s = await google('photos/v1/sessions', 'POST', {});
    w.location = s.pickerUri + '/autoclose';
    const every = (parseFloat(s.pollingConfig?.pollInterval) || 3) * 1000,
      end = Date.now() + (parseFloat(s.pollingConfig?.timeoutIn) || 1800) * 1000;
    for (let shut = 0; ;) {
      await new Promise(r => setTimeout(r, every));
      if ((await google('photos/v1/sessions/' + s.id)).mediaItemsSet) break;
      if ((w.closed && ++shut > 2) || Date.now() > end)
        return say(L('사진을 안 고르셨어요.', 'No photos were picked.'), 'curious'); // the window was simply closed
    }
    say(L('사진 받는 중이에요…', 'Getting your photos…'), 'think');
    const { n } = await post('/api/g/save', JSON.stringify({ id: s.id })),
      k = photos.length;
    await loadPhotos();
    open('photo');
    show(k);
    say(
      n
        ? L(`사진 ${n}장 가져왔어요!`, `Got ${n} ${plural(n, 'photo', 'photos')}.`)
        : L(
            '사진을 못 가져왔어요. 동영상은 빼고 사진만 돼요.',
            'I could not get any photos. Only photos work, not videos.'
          ),
      n ? 'happy' : 'sad'
    );
  } catch (e) {
    w.close();
    say(friendly(e), 'sad');
  }
}

// ---- Calendar and events: the AI uses <event>2026-11-05 14:00 dentist</event> (no time = all day), and <event>-dentist</event> deletes the nearest match. It notifies when the time comes
// With Google connected, Google Calendar is the source of truth: all calendars visible in Google are shown and new events go to the default calendar
const cal = store('cal', []);
let cmon = new Date(),
  csel = ymd(new Date()),
  gsoon = [],
  gmon = { k: '', l: [] },
  grung = null,
  cerr = '',
  calN = 0;
const key = e => e.d + (e.t || ''),
  byKey = (a, b) => (key(a) < key(b) ? -1 : 1);
const mkey = () => `${cmon.getFullYear()}-${cmon.getMonth()}`;
const evs = () => (G ? (gmon.k === mkey() ? gmon.l : []) : cal.v);
const gev = (e, c, ro) => {
  const s = e.start?.dateTime && new Date(e.start.dateTime);
  return {
    id: e.id,
    cal: c,
    ro,
    title: e.summary || L('(제목 없음)', '(No title)'),
    d: s ? ymd(s) : e.start?.date,
    t: s ? hhmm(s) : '',
    end: e.end?.date,
  };
};
async function gcalGet(from, to) {
  // all visible calendars -> [{d, t, title, id, cal, ro}]; multi-day all-day events are split per day
  const cals = ((await google('calendar/v3/users/me/calendarList?maxResults=50')).items || []).filter(
      c => c.selected || c.primary
    ),
    out = [];
  await Promise.all(
    cals.map(async c => {
      const j = await google(
        `calendar/v3/calendars/${encodeURIComponent(c.id)}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(from.toISOString())}&timeMax=${encodeURIComponent(to.toISOString())}`
      );
      for (const e of j.items || []) {
        if (e.status === 'cancelled') continue;
        const x = gev(e, c.id, !/owner|writer/.test(c.accessRole));
        if (x.t || !x.end) {
          out.push(x);
          continue;
        }
        for (const d = new Date(x.d + 'T00:00'); ymd(d) < x.end; d.setDate(d.getDate() + 1))
          if (d >= from && d < to) out.push({ ...x, d: ymd(d) });
      }
    })
  );
  return out.sort(byKey);
}
async function calSync() {
  // Google: the viewed month + the next 15 days (for notifications and the AI). Device: data/cal.json
  const n = ++calN,
    y = cmon.getFullYear(),
    m = cmon.getMonth(),
    t = new Date();
  t.setHours(0, 0, 0, 0);
  let err = '';
  if (G)
    try {
      const [ml, sl] = await Promise.all([
        gcalGet(new Date(y, m, 1), new Date(y, m + 1, 1)),
        gcalGet(t, new Date(+t + 15 * 864e5)),
      ]);
      if (n !== calN) return; // another fetch started meanwhile
      gmon = { k: `${y}-${m}`, l: ml };
      gsoon = sl;
      grung ||= new Set(sl.filter(e => e.t && new Date(`${e.d}T${e.t}`) <= Date.now()).map(e => e.id + e.d)); // things already past on the first fetch do not ring
    } catch (e) {
      err = friendly(e);
    }
  else await cal.load();
  if (n === calN) {
    cerr = err;
    drawCal();
  }
}
function drawCal() {
  const y = cmon.getFullYear(),
    m = cmon.getMonth(),
    today = ymd(new Date()),
    all = evs(),
    has = new Set(all.map(e => e.d));
  $('#cm').textContent = L(`${y}년 ${m + 1}월`, I18N.date(new Date(y, m, 1), { month: 'long', year: 'numeric' }));
  $('#cgrid').replaceChildren(
    ...L([...'일월화수목금토'], ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']).map(w => el('i', w)),
    ...Array.from({ length: new Date(y, m, 1).getDay() }, () => el('span')),
    ...Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => {
      const d = ymd(new Date(y, m, i + 1));
      return Object.assign(el('button', String(i + 1)), {
        className: [d === today && 'today', d === csel && 'sel', has.has(d) && 'ev'].filter(Boolean).join(' '),
        onclick: () => {
          csel = d;
          drawCal();
        },
      });
    })
  );
  $('#cday').textContent = I18N.date(csel + 'T00:00', { month: 'long', day: 'numeric', weekday: 'long' });
  const l = all.filter(e => e.d === csel).sort(byKey);
  $('#cl').replaceChildren(
    ...l.map(e => {
      const li = el('li');
      li.dataset.k = (e.id || '') + key(e) + e.title;
      li.append(
        el('b', td(e.t) || L('하루 종일', 'All day')),
        el('span', e.title),
        ...(e.ro
          ? []
          : [
              Object.assign(el('button', '×'), {
                className: 'x',
                ariaLabel: L('지우기', 'Delete'),
                onclick: ev => out(ev, () => evDo(() => evDel(e))),
              }),
            ])
      );
      return li;
    }),
    ...(l.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              cerr ||
                (G && gmon.k !== mkey()
                  ? L('구글 캘린더 불러오는 중…', 'Loading Google Calendar…')
                  : L('일정이 없어요', 'No events'))
            ),
            { className: 'empty' }
          ),
        ])
  );
  anim($('#cl'));
}
const month = d => {
  cmon = new Date(cmon.getFullYear(), cmon.getMonth() + d, 1);
  drawCal();
  if (G) calSync();
};
$('#cprev').onclick = () => month(-1);
$('#cnext').onclick = () => month(1);
async function evAdd(d, t, title) {
  if (!G) {
    cal.v.push({ d, t, title });
    return cal.save();
  }
  const s = new Date(`${d}T${t || '00:00'}`),
    e = t ? new Date(+s + 36e5) : new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1); // 1 hour if it has a time, otherwise all day
  await google(
    'calendar/v3/calendars/primary/events',
    'POST',
    t
      ? {
          summary: title,
          start: { dateTime: `${d}T${t}:00`, timeZone: TZ },
          end: { dateTime: `${ymd(e)}T${hhmm(e)}:00`, timeZone: TZ },
        }
      : { summary: title, start: { date: d }, end: { date: ymd(e) } }
  );
}
async function evDel(e) {
  if (!G) {
    cal.v = cal.v.filter(x => x !== e);
    return cal.save();
  }
  await google(`calendar/v3/calendars/${encodeURIComponent(e.cal)}/events/${encodeURIComponent(e.id)}`, 'DELETE');
}
const evDo = async f => {
  try {
    await f();
  } catch (e) {
    say(friendly(e), 'sad');
  }
  G ? await calSync() : drawCal();
};
$('#cadd').onsubmit = e => {
  e.preventDefault();
  const v = $('#cq').value.trim(),
    t = $('#ct').value;
  if (!v) return;
  $('#cq').value = $('#ct').value = '';
  evDo(() => evAdd(csel, t, v.slice(0, 200)));
};
async function calDo(arg) {
  const del = /^-/.test(arg),
    m = /^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}):(\d{2}))?\s*(.*)$/.exec(arg.replace(/^-\s*/, '').trim());
  let op;
  if (del) {
    const t = (m ? m[4] : arg.slice(1)).trim(),
      hit = e => !e.ro && (!m || e.d === m[1]) && t && (e.title.includes(t) || t.includes(e.title));
    let l = (G ? [...gsoon, ...gmon.l] : cal.v).filter(hit);
    if (G && !l.length)
      l = (
        (
          await google(
            `calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=5&q=${encodeURIComponent(t)}&timeMin=${encodeURIComponent(new Date(Date.now() - 864e5).toISOString())}`
          ).catch(() => ({}))
        ).items || []
      )
        .map(e => gev(e, 'primary', false))
        .filter(hit); // if outside the viewed month and the next 15 days, look it up in Google
    const e = l.sort(byKey).find(e => e.d >= ymd(new Date())) || l[0];
    if (!e) return;
    csel = e.d;
    op = () => evDel(e);
  } else if (m) {
    csel = m[1];
    op = () => evAdd(m[1], m[2] ? `${m[2].padStart(2, '0')}:${m[3]}` : '', (m[4] || L('일정', 'Event')).slice(0, 200));
  } else return;
  cmon = new Date(csel + 'T00:00');
  open('cal');
  await evDo(op);
}
const rung10 = new Set();
setInterval(() => {
  // Notify at the event time (more than 10 minutes late is skipped quietly: the device was off) + 10 minutes before (if less than 5 minutes remained at power-on, only at the event time)
  const now = Date.now();
  if (!G || grung)
    for (const e of G ? gsoon : cal.v) {
      if (!e.t) continue;
      const at = new Date(`${e.d}T${e.t}`).getTime(),
        k = (e.id || '') + e.d + e.t + e.title;
      if (at > now && at - now <= 6e5 && !rung10.has(k)) {
        rung10.add(k);
        if (at - now > 3e5) ring(L(`10분 뒤에 ${e.title} 일정이 있어요.`, `${e.title} starts in 10 minutes.`));
      }
    }
  if (G) {
    if (grung)
      for (const e of gsoon) {
        const k = e.id + e.d,
          at = new Date(`${e.d}T${e.t}`).getTime();
        if (!e.t || grung.has(k) || at > now) continue;
        grung.add(k);
        if (now - at < 6e5) ring(L(`${e.title} 시간이에요!`, `It is time for ${e.title}.`));
      }
    return;
  }
  for (const e of cal.v) {
    if (!e.t || e.rung) continue;
    const at = new Date(`${e.d}T${e.t}`).getTime();
    if (at > now) continue;
    e.rung = true;
    cal.save();
    if (now - at < 6e5) ring(L(`${e.title} 시간이에요!`, `It is time for ${e.title}.`));
  }
}, 15000);
setInterval(() => G && calSync(), 3e5); // events added from the phone are picked up within 5 minutes

// ---- Mail (Gmail inbox, read-only): checked every 2 minutes; new mail is announced by voice (collected during sleep and read in the morning). "What does that mail say?" or tapping makes the device server (/api/mail) read the body for the AI to summarize
let mails = [],
  mailSeen = null,
  nightMail = 0,
  merr = '',
  mailN = 0; // mails: the latest 10; mailN: total unread in the inbox (Google estimate)
const hdr = (m, n) => m.payload?.headers?.find(h => h.name.toLowerCase() === n)?.value || '';
const who = f => (/^\s*"?([^"<]*?)"?\s*</.exec(f)?.[1] || f.replace(/^\s*<?([^@<\s]+)@.*$/, '$1')).trim() || f; // "Name" <a@b.com> -> Name
const when = at =>
  ymd(new Date(at)) === ymd(new Date())
    ? clock(at)
    : I18N.date(at, I18N.lang === 'en' ? { month: 'short', day: 'numeric' } : { month: 'numeric', day: 'numeric' });
async function mailPoll() {
  if (!G) return;
  try {
    const j = await google(
        'gmail/v1/users/me/messages?maxResults=10&q=' + encodeURIComponent('is:unread category:primary')
      ),
      l = j.messages || [],
      had = new Map(mails.map(m => [m.id, m]));
    const next = await Promise.all(
      l.map(
        ({ id }) =>
          had.get(id) ||
          google(`gmail/v1/users/me/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`).then(
            m => ({
              id,
              from: hdr(m, 'from'),
              subject: hdr(m, 'subject') || L('(제목 없음)', '(No subject)'),
              at: +m.internalDate,
            })
          )
      )
    );
    const fresh = mailSeen ? next.filter(m => !mailSeen.has(m.id)) : []; // mail that already existed on the first look is not announced
    if (fresh.length && !night() && (talking || mic !== 'off')) return; // if speaking, next time
    mails = next;
    mailN = Math.max(j.resultSizeEstimate || 0, next.length);
    mailSeen = new Set(next.map(m => m.id));
    merr = '';
    if (fresh.length && !night()) thinkWhy = `새 메일 ${fresh.length}통: 급하거나 챙길 게 있는지`;
    if (fresh.length)
      night()
        ? (nightMail += fresh.length)
        : ring(
            fresh.length > 1
              ? L(
                  `새 메일이 ${fresh.length}통 왔어요. ${who(fresh[0].from)}님 메일 "${fresh[0].subject}" 외 ${fresh.length - 1}통이에요.`,
                  `${fresh.length} new emails. One from ${who(fresh[0].from)}, "${fresh[0].subject}", and ${fresh.length - 1} more.`
                )
              : L(
                  `${who(fresh[0].from)}님한테서 메일이 왔어요. "${fresh[0].subject}"`,
                  `New email from ${who(fresh[0].from)}: "${fresh[0].subject}"`
                )
          );
  } catch (e) {
    merr = friendly(e);
  }
  if (card === 'mail') drawMail();
}
setInterval(mailPoll, 12e4);
function drawMail() {
  $('#msub').textContent = G
    ? L(`Gmail 기본함${mails.length ? ` · ${mailN}통` : ''}`, `Gmail Primary${mails.length ? ` · ${mailN}` : ''}`)
    : '';
  $('#ml').replaceChildren(
    ...mails.map(m => {
      const li = el('li');
      li.append(el('b', who(m.from)), el('span', m.subject), el('time', when(m.at)));
      li.onclick = () => mailRead(m);
      return li;
    }),
    ...(mails.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              !G
                ? L(
                    '설정에서 구글을 연결하면 Gmail 기본함의 새 메일을 알려 드려요.',
                    'Connect Google in Settings and I will tell you about new mail in your Gmail Primary inbox.'
                  )
                : merr || L('안 읽은 메일이 없어요.', 'No unread mail.')
            ),
            { className: 'empty' }
          ),
        ])
  );
}
async function mailRead(m) {
  // tapping makes the robot read and summarize the body
  const q = L(`${who(m.from)}님의 "${m.subject}" 메일 읽어 줘`, `Read me the email "${m.subject}" from ${who(m.from)}`);
  sub(q, '');
  hold('think');
  remember('user', q);
  try {
    const r = await post('/api/mail', JSON.stringify({ q: m.id, messages: hist, ui: ui() }));
    remember('assistant', r.text);
    say(r.text, r.emo);
  } catch (e) {
    hist.pop();
    say(friendly(e), 'sad');
  }
}

// ---- Drive: recent files + search. Tapping offers summarize, read, open, delete (to trash, with one more confirmation on screen). By voice: <drive>search text</drive>, <drive>-file</drive> (delete),
// <doc>hint</doc> (the device server extracts the text to summarize it or read it one paragraph at a time; say "continue" for the next one), <memo>...</memo>, <save>title</save>
const DKIND = {
    document: ['문서', 'Doc'],
    spreadsheet: ['시트', 'Sheet'],
    presentation: ['슬라이드', 'Slides'],
    form: ['설문', 'Form'],
    pdf: ['PDF', 'PDF'],
  },
  DKIND2 = { image: ['사진', 'Photo'], audio: ['소리', 'Audio'], video: ['동영상', 'Video'], text: ['글', 'Text'] };
let dfiles = null,
  dqs = '',
  dsel = null,
  dconf = null,
  derr = '',
  dN = 0,
  dP = Promise.resolve([]),
  reading = null; // dfiles: null = loading
const dkind = m => {
  const k = DKIND[/[./-]([\w]+)$/.exec(m)?.[1]] || DKIND2[m.split('/')[0]] || ['파일', 'File'];
  return L(k[0], k[1]);
};
async function driveLoad(s) {
  // without s: recent files. With s: files whose name or content contains s (content search has no ordering, so by relevance)
  const n = ++dN,
    e = s.replace(/[\\']/g, '\\$&');
  dqs = s;
  dsel = dconf = null;
  derr = '';
  if (!G) dfiles = [];
  else {
    dfiles = null;
    drawDrive();
    try {
      const l =
        (
          await google(
            `drive/v3/files?pageSize=20&fields=${encodeURIComponent('files(id,name,mimeType,modifiedTime,webViewLink)')}&q=${encodeURIComponent(`trashed=false and mimeType!='application/vnd.google-apps.folder'${s ? ` and (name contains '${e}' or fullText contains '${e}')` : ''}`)}${s ? '' : '&orderBy=' + encodeURIComponent('recency desc')}`
          )
        ).files || [];
      if (n === dN) dfiles = l;
    } catch (x) {
      if (n === dN) {
        dfiles = [];
        derr = friendly(x);
      }
    }
  }
  if (n === dN) drawDrive();
  return dfiles || [];
}
const acts = (...l) => {
  const d = el('div');
  d.className = 'acts';
  d.append(
    ...l.map(([t, f, c]) =>
      typeof f !== 'function'
        ? el('span', t)
        : Object.assign(el('button', t), {
            className: 'b' + (c ? ' pri' : ''),
            onclick: e => {
              e.stopPropagation();
              f();
            },
          })
    )
  );
  return d;
};
function drawDrive() {
  const l = dfiles || [];
  if (document.activeElement !== $('#dq')) $('#dq').value = dqs; // if the user is typing, leave it
  $('#dsub').textContent = !G
    ? ''
    : dqs
      ? `"${dqs}" ${dfiles ? l.length + L('개', ' found') : L('찾는 중', 'searching')}`
      : L('최근 파일', 'Recent files');
  $('#dl').replaceChildren(
    ...l.map(f => {
      const li = el('li');
      li.dataset.k = f.id;
      li.className = dsel === f.id ? 'sel' : '';
      li.append(el('b', f.name), el('small', `${dkind(f.mimeType)} · ${when(Date.parse(f.modifiedTime))}`));
      li.onclick = () => {
        dsel = dsel === f.id ? null : f.id;
        dconf = null;
        drawDrive();
      };
      if (dsel === f.id)
        li.append(
          dconf === f.id
            ? acts(
                [
                  L(
                    '휴지통으로 옮길까요? 30일 안에는 드라이브에서 되살릴 수 있어요.',
                    'Move it to the trash? You can restore it from Drive within 30 days.'
                  ),
                ],
                [L('휴지통으로', 'Move to trash'), () => dtrash(f), 1],
                [
                  L('취소', 'Cancel'),
                  () => {
                    dconf = null;
                    drawDrive();
                  },
                ]
              )
            : acts(
                [L('요약', 'Summarize'), () => dread(f, false)],
                [L('읽기', 'Read aloud'), () => dread(f, true)],
                [LOCAL ? L('폰으로 열기', 'Open on phone') : L('열기', 'Open'), () => dopen(f)],
                [
                  L('지우기', 'Delete'),
                  () => {
                    dconf = f.id;
                    drawDrive();
                  },
                ]
              )
        );
      return li;
    }),
    ...(l.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              !G
                ? L(
                    '설정에서 구글을 연결하면 드라이브 파일을 찾고 읽어 드려요.',
                    'Connect Google in Settings and I can find and read your Drive files.'
                  )
                : !dfiles
                  ? L('불러오는 중…', 'Loading…')
                  : derr ||
                    (dqs
                      ? L('못 찾았어요. 다른 말로 찾아 주세요.', 'Nothing found. Try different words.')
                      : L('파일이 없어요.', 'No files.'))
            ),
            { className: 'empty' }
          ),
        ])
  );
  anim($('#dl'));
}
$('#dfind').onsubmit = e => {
  e.preventDefault();
  $('#dq').blur();
  dP = driveLoad($('#dq').value.trim().slice(0, 100));
};
$('#dqr').onclick = () => ($('#dqr').hidden = true);
async function dread(f, read) {
  // summarize (false) or read one paragraph at a time (true). Kept in the chat as if asked by voice (so a follow-up like "when is the date in that document?" works)
  const q = L(`"${f.name}" ${read ? '읽어 줘' : '요약해 줘'}`, `${read ? 'Read' : 'Summarize'} "${f.name}"`);
  sub(q, '');
  hold('think');
  remember('user', q);
  try {
    const r = await post('/api/doc', JSON.stringify({ id: f.id, read, messages: hist, ui: ui() }));
    if (r.read) reading = r.read;
    remember('assistant', r.text);
    say(r.text, r.emo);
  } catch (e) {
    hist.pop();
    say(friendly(e), 'sad');
  }
}
function dopen(f) {
  // phone/PC: new window. Robot screen: QR code for the phone
  const u = String(f.webViewLink || '').replace(/\?.*$/, '');
  if (!u) return say(L('열 수 있는 주소가 없어요.', 'There is no link to open.'), 'sad');
  if (!LOCAL) return winOpen(u, '_blank');
  try {
    $('#dqrc').innerHTML = qrSvg(u);
    $('#dqr').hidden = false;
  } catch {
    say(
      L(
        '주소가 길어서 QR 로 못 보여 드려요. 폰의 드라이브에서 열어 주세요.',
        'The link is too long for a QR code. Please open it from Drive on your phone.'
      ),
      'sad'
    );
  }
}
async function dtrash(f) {
  // never delete permanently (the device server also blocks it)
  try {
    await google(`drive/v3/files/${f.id}`, 'PATCH', { trashed: true });
    say(L(`"${f.name}" 파일을 휴지통으로 옮겼어요.`, `Moved "${f.name}" to the trash.`), 'neutral');
  } catch (e) {
    say(friendly(e), 'sad');
  }
  dP = driveLoad(dqs);
}
function driveDo(a) {
  // <drive>search text</drive> and <drive>-file</drive>: find and show; for delete, open the confirm button on the top file
  const del = a[0] === '-',
    s = a.replace(/^-\s*/, '').trim().slice(0, 100);
  dqs = s;
  open('drive');
  const p = dP.then(l => {
    if (del && l[0]) {
      dsel = dconf = l[0].id;
      drawDrive();
    }
    return l;
  });
  return () =>
    p.then(l =>
      say(
        !l.length
          ? derr ||
              L(`드라이브에서 "${s}"에 맞는 파일을 못 찾았어요.`, `I could not find a file matching "${s}" in Drive.`)
          : del
            ? L(
                `"${l[0].name}" 파일을 휴지통으로 옮길까요? 화면에서 눌러 주세요.`,
                `Move "${l[0].name}" to the trash? Please confirm on the screen.`
              )
            : L(
                `${l.length}개 찾았어요. 맨 위는 "${l[0].name}" 파일이에요.`,
                `Found ${l.length}. The top one is "${l[0].name}".`
              ),
        l.length && !del ? 'happy' : 'curious'
      )
    );
}
// Reading aloud: each time the user says "continue", one paragraph handed out by the device server
FAST.unshift([
  {
    test: q =>
      !!reading &&
      cmd(
        '(?:계속|이어서|다음)(?:\\s*(?:읽어|해))?',
        '(?:continue|go on|keep going|next|read on|read more)(?:\\s+reading)?'
      ).test(q),
  },
  () => {
    const r = reading,
      t = r.paras[r.i++];
    if (r.i >= r.paras.length) reading = null;
    return [reading ? t : t + L(' … 끝까지 읽었어요.', ' … That is the end.'), 'neutral'];
  },
]);

// ---- Settings: grouped list like phone settings, changes save immediately. Reset at the bottom clears name, region and sleep time and reruns first-time setup (#welcome)
// The name and sleep-time fields (data-k) exist once in the settings panel and once in first-time setup, and share the same value
const setup = store('setup', null),
  LOC0 = { ...LOC };
const botLabel = () => {
  const b = setup.v?.bot;
  $('#q').placeholder = b ? L(`${b}에게 말 걸기…`, `Talk to ${b}…`) : L('말 걸기…', 'Say something…');
  document.title = b || L('펫 로봇', 'Pet Robot');
}; // the user chooses the robot's name in first-time setup
const sset = o => {
  setup.v = { ...setup.v, ...o };
  setup.save();
  botLabel();
};
setup.ready.then(async () => {
  const sl = setup.v?.lang; // The language stored in settings wins. Devices that finished setup earlier (no lang) stay Korean (not switched to English by guessing from the browser language)
  if (sl) I18N.set(sl);
  else if (setup.v?.done && !I18N.explicit) I18N.set('ko');
  botLabel();
  if (setup.v?.loc) {
    Object.assign(LOC, setup.v.loc);
    wxAt = 0;
    weather();
  }
  drawSetup();
  if (!setup.v?.done && (self.WEB || (await DEVICE)) && !card) open('welcome');
});
function drawSetup() {
  const s = setup.v || {},
    qr = !G && GI.url && LOCAL ? qrSvg(GI.url + '/?google') : ''; // QR: robot screen only (phone/PC connect directly)
  for (const i of $$('[data-k]'))
    if (i !== document.activeElement) i.value = s[i.dataset.k] ?? i.dataset.d ?? i.defaultValue ?? 'beep';
  $('#slang').value = I18N.lang;
  $('#stalk').textContent = L(
    {
      need: '일정이 다가오거나 중요한 메일, 맡긴 일이 끝났을 때 먼저 말해요.',
      often: '가끔 안부도 묻고 도움이 될 만한 걸 먼저 제안해요.',
      rare: '알람·브리핑·맡긴 일 결과만 알려 드려요.',
    },
    {
      need: 'I speak first when an event is coming up, an important email arrives or a task you gave me is done.',
      often: 'I also check in now and then and suggest things that might help.',
      rare: 'I only tell you about alarms, briefings and results of tasks you gave me.',
    }
  )[s.talk || 'need'];
  $('#ssub').checked = s.sub !== false;
  prefs();
  $('#sloc').textContent = place();
  $('#gst').textContent = G || L('연결 안 됨', 'Not connected');
  $('#gon').textContent = G ? L('다시 연결', 'Reconnect') : L('연결하기', 'Connect');
  $('#goffr').hidden = !G; // Reconnect: to grant new permissions (Drive etc.) or use another account
  $('#gqr').innerHTML = $('#wgqr').innerHTML = qr;
  $('#gqrb').hidden = $('#wgqr').hidden = !qr;
  $('#wgst').textContent = G
    ? L(`${G} 연결됨`, `${G} connected`)
    : qr
      ? L('폰 카메라로 찍으면 연결 화면이 열려요.', 'Scan with your phone camera to open the sign-in screen.')
      : '';
  $('#wgst').classList.toggle('ok', !!G);
  $('#wgon').hidden = !!G;
  wdraw();
}
for (const i of $$('[data-k]'))
  i.onchange = () => {
    sset({ [i.dataset.k]: i.value.trim().slice(0, 20) });
    drawSetup();
    if (i.dataset.k === 'tone') chime();
  }; // choosing a sound plays it
for (const i of $$('.rng[data-k]'))
  i.oninput = () => {
    setup.v = { ...setup.v, [i.dataset.k]: i.value };
    prefs();
  }; // audible and visible while dragging (saved on release)
const vol = () => (setup.v?.vol ?? 100) / 100;
$('#ssub').onchange = () => {
  sset({ sub: $('#ssub').checked });
  prefs();
};
let bri = null; // with a backlight on the device, real brightness; otherwise dim the screen with an overlay
const briHw = LOCAL
  ? fetch('/api/bri')
      .then(r => r.json())
      .then(
        j => j.ok,
        () => false
      )
  : Promise.resolve(false);
const briSet = async () => {
  const v = setup.v?.bri ?? 100;
  if (
    (await briHw) &&
    (await post('/api/bri', JSON.stringify({ v })).then(
      () => true,
      () => false
    ))
  )
    bri = true;
  else bri = false;
  prefs();
};
for (const i of $$('.rng[data-k=bri]')) i.addEventListener('change', briSet);
setup.ready.then(() => setup.v?.bri && briSet());
function prefs() {
  $('#say').classList.toggle('off', setup.v?.sub === false);
  voice.volume = aud.volume = vol();
  if (LOCAL) $('#screen').style.opacity = bri ? 1 : (setup.v?.bri ?? 100) / 100; // brightness is for the robot screen only (phones keep theirs)
}
async function findPlace(q, ul, picked) {
  // Place search: OSM Nominatim (Korean names are found well). Choosing one points the weather there
  const l = await fetch(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&accept-language=${I18N.lang}&limit=5&q=${encodeURIComponent(q)}`,
    { signal: AbortSignal.timeout(8000) }
  )
    .then(r => r.json())
    .catch(() => null);
  ul.replaceChildren(
    ...(l || []).map(p => {
      const a = p.address || {},
        li = el('li'),
        name = p.name || q;
      li.append(
        el('span', name),
        el(
          'small',
          [...new Set([a.city || a.town || a.county || a.borough, a.state || a.province, a.country])]
            .filter(x => x && x !== name)
            .join(', ')
        )
      );
      li.onclick = () => {
        Object.assign(LOC, { name, lat: +(+p.lat).toFixed(3), lon: +(+p.lon).toFixed(3) });
        sset({ loc: { ...LOC } });
        wxAt = 0;
        weather();
        ul.replaceChildren();
        picked();
        drawSetup();
      };
      return li;
    }),
    ...(l?.length
      ? []
      : [
          Object.assign(
            el(
              'li',
              l
                ? L('못 찾았어요. 다른 이름으로 찾아 주세요.', 'Nothing found. Try another name.')
                : L('찾기에 실패했어요. 잠시 뒤에 다시 해 주세요.', 'The search failed. Please try again in a moment.')
            ),
            { className: 'empty' }
          ),
        ])
  );
}
$('#slocr').onclick = () => {
  $('#slf').hidden = !$('#slf').hidden;
  $('#sll').replaceChildren();
  if (!$('#slf').hidden) $('#slq').focus();
};
$('#slf').onsubmit = e => {
  e.preventDefault();
  const q = $('#slq').value.trim();
  if (q)
    findPlace(q, $('#sll'), () => {
      $('#slq').value = '';
      $('#slf').hidden = true;
    });
};
$('#wlf').onsubmit = e => {
  e.preventDefault();
  $('#wlq').blur();
  const q = $('#wlq').value.trim();
  if (q) findPlace(q, $('#wll'), () => ($('#wlq').value = ''));
};
$('#gon').onclick = $('#wgon').onclick = () =>
  (location.href = `${GI.login}/google/connect?returnTo=${encodeURIComponent(location.origin + '/')}`);
$('#goff').onclick = async () => {
  if (
    !confirm(
      L(
        '구글 연결을 끊을까요? 일정·할 일·메일은 구글에 그대로 남아요.',
        'Disconnect Google? Your events, tasks and mail stay in Google.'
      )
    )
  )
    return;
  try {
    await post('/api/google/off', '');
    await gstat();
    say(L('구글 연결을 끊었어요.', 'Google is disconnected.'), 'neutral');
  } catch (e) {
    say(friendly(e), 'sad');
  }
};
const resetAsk = on => {
  $('#sresetq').hidden = !on;
  $('#sreset').parentElement.hidden = on;
};
$('#sreset').onclick = () => resetAsk(true);
$('#sresetno').onclick = () => resetAsk(false);
$('#sresetok').onclick = () => {
  resetAsk(false);
  setup.v = { lang: I18N.lang };
  setup.save();
  Object.assign(LOC, LOC0);
  botLabel();
  wxAt = 0;
  weather();
  wgo(0);
  open('welcome');
};
const fAsk = on => {
  $('#fresetq').hidden = !on;
  $('#freset').parentElement.hidden = on;
};
$('#freset').onclick = () => fAsk(true);
$('#fresetno').onclick = () => fAsk(false);
$('#fresetok').onclick = async () => {
  fAsk(false);
  try {
    await post('/api/factory', '');
    localStorage.clear();
    say(L('모두 지웠어요. 다시 켤게요.', 'Everything is erased. Restarting.'), 'sleepy');
  } catch (e) {
    say(friendly(e), 'sad');
  }
};

// ---- Settings tabs: list on the left, content on the right. Wi-Fi, update, developer and factory reset exist only on robot OS devices (otherwise the server answers 501 + a notice)
const STAB = { net: () => wifi(), up: () => upDraw(), dev: () => devDraw() };
const stab = t => {
  $('#setup').dataset.t = t;
  for (const e of $$('#stab li, .spanes>div')) e.classList.toggle('on', e.dataset.t === t);
  $('#stab li.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  STAB[t]?.();
}; // phone: keep the chosen tab visible in the horizontal tab row
for (const li of $$('#stab li')) li.onclick = () => stab(li.dataset.t);
const getj = u =>
  fetch(u)
    .then(r => r.json())
    .catch(() => ({ error: L('기기에 닿지 못했어요', 'Could not reach the device') }));
// Wi-Fi: one block each in the settings tab and in first-time setup (same .wifi markup). Tapping a locked network opens the password field
const SIG = s => (s >= 67 ? L('강함', 'Strong') : s >= 34 ? L('보통', 'Fair') : L('약함', 'Weak'));
async function wifi() {
  const j = await getj('/api/net');
  $('#snet').textContent = j.conn ? (j.conn.type === 'wifi' ? j.conn.name : L('유선', 'Wired')) : '';
  for (const w of $$('.wifi')) {
    const pw = w.querySelector('.pw'),
      pin = pw.querySelector('input');
    w.querySelector('.v').textContent =
      j.error ||
      (j.conn
        ? j.conn.type === 'wifi'
          ? j.conn.name
          : L('유선으로 연결됨', 'Connected by cable')
        : j.wifi
          ? L('연결 안 됨', 'Not connected')
          : L('Wi‑Fi 장치 없음', 'No Wi‑Fi device'));
    w.querySelector('.nets').replaceChildren(
      ...(j.list || []).map(n => {
        const li = el('li');
        li.className = 'go';
        li.append(
          el('span', n.ssid),
          el('small', n.on ? L('연결됨', 'Connected') : (n.secure ? L('잠김 · ', 'Locked · ') : '') + SIG(n.signal))
        );
        li.onclick = () =>
          n.on
            ? 0
            : !n.secure
              ? join(n.ssid, '', pw)
              : ((pw.hidden = false),
                (pw.dataset.ssid = n.ssid),
                (pin.placeholder = L(`${n.ssid} 비밀번호`, `${n.ssid} password`)),
                pin.focus());
        return li;
      })
    );
  }
}
async function join(ssid, pass, pw) {
  pw.hidden = true;
  say(L(`${ssid}에 연결하고 있어요.`, `Connecting to ${ssid}.`), 'neutral');
  try {
    await post('/api/net', JSON.stringify({ ssid, pass }));
    say(L(`${ssid}에 연결됐어요!`, `Connected to ${ssid}.`), 'happy');
  } catch (e) {
    say(friendly(e), 'sad');
    pw.hidden = false;
  }
  wifi();
}
for (const pw of $$('.wifi .pw'))
  pw.onsubmit = e => {
    e.preventDefault();
    const i = pw.querySelector('input');
    join(pw.dataset.ssid, i.value, pw);
    i.value = '';
  };
// Update: check -> install. When the server comes back, reload into the new version (if it does not, the watchdog rolled back to the previous version)
let upNew = null;
async function upDraw() {
  const j = await getj('/api/update'),
    l = j.latest || {};
  upNew = l.version && l.version !== j.version && !l.bad ? l.version : null;
  $('#uver').textContent = j.version || j.error;
  $('#unew').textContent = j.error
    ? ''
    : l.error ||
      upNew ||
      (l.bad
        ? L(`${l.version} (켜지지 않아 건너뜀)`, `${l.version} (skipped, it did not start)`)
        : L('최신이에요', 'Up to date'));
  $('#ugo').textContent = upNew ? L(`${upNew} 깔기`, `Install ${upNew}`) : L('다시 확인', 'Check again');
}
$('#ugo').onclick = async () => {
  const want = upNew;
  if (!want) return upDraw();
  $('#ugo').textContent = L('까는 중…', 'Installing…');
  try {
    await post('/api/update', '');
  } catch (e) {
    say(friendly(e), 'sad');
    return upDraw();
  }
  say(
    L('새 버전을 깔았어요. 다시 켜질 때까지 잠깐만요.', 'The new version is installed. Please wait while I restart.'),
    'happy'
  );
  for (let i = 0; i < 45; i++) {
    await new Promise(r => setTimeout(r, 2000));
    if ((await getj('/api/sys')).version === want) return location.reload();
  }
  location.reload();
};
// Developer: SSH (public keys only). The AI does not take keys, it only shows status (Avenpa AI = Google connection)
async function devDraw() {
  const j = await getj('/api/dev');
  $('#xssh').checked = !!j.ssh;
  $('#xssh').disabled = !!j.error;
  $('#xip').textContent = j.error || (j.ip ? `lumi@${j.ip}` : L('네트워크 없음', 'No network'));
  $('#xkey').placeholder = j.key
    ? L(`${j.key} 키 있음 · 바꾸려면 새 키`, `${j.key} key set · enter a new key to replace`)
    : L('공개키 (ssh-ed25519 …)', 'Public key (ssh-ed25519 …)');
  $('#xai').textContent =
    j.error ||
    L(
      {
        avenpa: '어벤파 AI',
        dev: '시험용 게이트웨이',
        login: '구글을 연결해 주세요',
        blocked: '주소가 허용되지 않아요',
      },
      { avenpa: 'Avenpa AI', dev: 'Test gateway', login: 'Please connect Google', blocked: 'Address not allowed' }
    )[j.ai] ||
    L('알 수 없음', 'Unknown');
}
const devPost = async (o, ok) => {
  try {
    await post('/api/dev', JSON.stringify(o));
    say(ok, 'happy');
  } catch (e) {
    say(friendly(e), 'sad');
  }
  devDraw();
};
$('#xssh').onchange = () =>
  devPost(
    { ssh: $('#xssh').checked },
    $('#xssh').checked ? L('SSH를 켰어요.', 'SSH is on.') : L('SSH를 껐어요.', 'SSH is off.')
  );
$('#xkf').onsubmit = e => {
  e.preventDefault();
  devPost({ key: $('#xkey').value }, L('공개키를 저장했어요.', 'Public key saved.'));
  $('#xkey').value = '';
};

// ---- First-time setup: one card at a time like a new phone (greeting -> Wi-Fi -> name -> place -> sleep time -> Google -> done). Choices are saved as they are made and can be skipped
// Web Lumi (self.WEB) skips the Wi-Fi and Google cards (the browser is already online, and the Google connection is device-only). The cards stay in place and are only left out of the list (the settings view uses the fields inside them)
const steps = [...$$('#welcome .step')].filter(s => !(self.WEB && /^(wifi|google)$/.test(s.dataset.s))),
  GSTEP = steps.findIndex(s => s.dataset.s === 'google');
let wi = 0;
function wgo(i) {
  wi = Math.max(0, Math.min(steps.length - 1, i));
  steps.forEach((s, j) => {
    s.classList.toggle('on', j === wi);
    s.classList.toggle('past', j < wi);
    s.inert = j !== wi;
  });
  $('#welcome').dataset.step = wi;
  $('#welcome').style.setProperty('--p', wi / (steps.length - 1));
  if (steps[wi].dataset.s === 'wifi') wifi();
  if (steps[wi].dataset.s === 'sleep' && !setup.v?.sleep && !setup.v?.wake) {
    sset({ sleep: '23:00', wake: '07:00' });
    drawSetup();
  } // prefill common values, like a phone's first-time setup, to be edited
  wdraw();
}
function wdraw() {
  $('#wnext').textContent =
    wi === 0
      ? L('시작하기', 'Get started')
      : wi === steps.length - 1
        ? L('시작하기', 'Get started')
        : wi === GSTEP && !G
          ? L('건너뛰기', 'Skip')
          : L('다음', 'Next');
  $('#wloc').textContent = setup.v?.loc
    ? L(`${LOC.name} 날씨를 알려 드릴게요.`, `I will tell you the weather for ${LOC.name}.`)
    : '';
  $('#wend').textContent = setup.v?.name
    ? L(`${setup.v.name}님, 준비됐어요`, `${setup.v.name}, you are all set`)
    : L('준비됐어요', 'All set');
}
$('#wback').onclick = () => wgo(wi - 1);
$('#wnext').onclick = () => {
  if (wi < steps.length - 1) return wgo(wi + 1);
  sset({ done: true });
  open(null);
  say(
    L(
      `${setup.v.name ? setup.v.name + '님, ' : ''}${setup.v.bot ? `저는 ${setup.v.bot}예요. ` : ''}잘 부탁해요!`,
      `${setup.v.name ? setup.v.name + ', ' : ''}${setup.v.bot ? `I am ${setup.v.bot}. ` : ''}Nice to meet you.`
    ),
    'happy'
  );
};
const setLang = l => {
  I18N.set(l);
  sset({ lang: l });
}; // Language choice: the screen changes at once and it is saved in settings
for (const b of $$('.langs [data-lang]'))
  b.onclick = () => {
    setLang(b.dataset.lang);
    wgo(1);
  };
$('#slang').onchange = () => setLang($('#slang').value);
for (const i of $$('#welcome input[data-k]'))
  i.addEventListener('keydown', e => e.key === 'Enter' && (i.blur(), $('#wnext').click()));
wgo(0);
// Sleep: sleeps and wakes at the configured times. Mail that arrives while asleep is collected and read at the morning greeting
const night = () => {
  const s = setup.v?.sleep,
    w = setup.v?.wake,
    t = hhmm(new Date());
  return !!(s && w && s !== w) && (s < w ? t >= s && t < w : t >= s || t < w);
};
let wasNight = null;
setInterval(() => {
  const n = night(),
    first = wasNight === null;
  if (n === wasNight) return;
  wasNight = n;
  if (first) return; // when turned on, only remember the current state
  if (n) {
    say(
      L(
        `${setup.v.name ? setup.v.name + '님, ' : ''}잘 자요!`,
        `${setup.v.name ? setup.v.name + ', ' : ''}Good night.`
      ),
      'sleepy',
      () => DO.sleep()()
    );
    post('/api/think', JSON.stringify({ why: 'night' })).catch(() => {});
  } // at sleep time: daily wrap-up (pick memories + thinking diary)
  else morning();
}, 15000);
// ---- Thinking on its own: asks the server every 10 minutes (1.5 minutes after something happens). The server decides what to do or say (setting 'speak first': sometimes / when needed / often)
// Triggers: 2 minutes after a conversation ends, tomorrow's prep in the evening (8:00, or 2 hours before sleep time if that is earlier), new mail. Not done while a panel is up, while speaking or listening, or at sleep time
// If left alone, it gets sleepy eyes after 5 minutes but keeps thinking (the server uses still to see whether someone is nearby). It wakes up to speak
let touchAt = Date.now(),
  thinkAt = Date.now(),
  thinkBusy = false,
  thinkWhy = '',
  talkLast = hist.at(-1)?.content || '',
  talkAt = 0,
  prepDay = '';
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => (touchAt = Date.now()), true);
setInterval(async () => {
  const now = Date.now(),
    d = new Date(),
    m = d.getHours() * 60 + d.getMinutes(),
    sl = setup.v?.sleep || '23:00',
    pm = Math.min(1200, (+sl.slice(0, 2) * 60 + +sl.slice(3) + 1320) % 1440);
  if (prepDay !== ymd(d) && m >= pm && m < pm + 60) {
    prepDay = ymd(d);
    thinkWhy = '내일 준비: 내일 일정·날씨를 보고 챙길 게 있는지';
  }
  const l = hist.at(-1)?.content || '';
  if (l !== talkLast) {
    talkLast = l;
    talkAt = now;
  }
  if (talkAt && now - talkAt > 12e4 && !talking && mic === 'off') {
    talkAt = 0;
    thinkWhy ||= '대화가 끝남';
  }
  if (
    !setup.v?.done ||
    night() ||
    (card && card !== 'photo') ||
    talking ||
    mic !== 'off' ||
    medQ ||
    thinkBusy ||
    now - thinkAt < (thinkWhy ? 9e4 : 6e5)
  )
    return;
  thinkAt = now;
  thinkBusy = true;
  const why = thinkWhy;
  thinkWhy = '';
  try {
    const r = await post(
      '/api/think',
      JSON.stringify({
        ui: ui(),
        lang: I18N.lang,
        still: ((now - touchAt) / 1000) | 0,
        why,
        talk: setup.v?.talk || 'need',
      })
    );
    for (const a of r.acts || []) DO[a.type]?.(a.arg);
    if (r.text && !talking) {
      remember('assistant', r.text);
      brain.event('pet');
      sayNew(r.text, r.emo || 'neutral');
    }
  } catch {
  } finally {
    thinkBusy = false;
  }
}, 5000);
async function morning() {
  // Morning greeting: name + weather + today's events + mail overnight
  brain.event('pet'); // wake up if asleep
  const w = await weather().catch(() => null);
  if (G) await calSync();
  const today = (G ? gsoon : cal.v).filter(e => e.d === ymd(new Date())).sort(byKey),
    nm = setup.v?.name,
    l = [L(`좋은 아침이에요${nm ? `, ${nm}님` : ''}!`, `Good morning${nm ? `, ${nm}` : ''}.`)];
  if (w)
    l.push(
      L(`오늘 ${LOC.name} 날씨는 ${w.d}, 최고 ${w.hi}도예요.`, `Today in ${place()}: ${w.d}, high of ${w.hi} degrees.`)
    );
  l.push(
    today.length
      ? L(
          `오늘 일정은 ${today.length}개 있어요. ${today
            .slice(0, 3)
            .map(e => (e.t ? kt(e.t) + ' ' : '') + e.title)
            .join(', ')}${today.length > 3 ? ' 등' : ''}.`,
          `You have ${today.length} ${plural(today.length, 'event', 'events')} today: ${today
            .slice(0, 3)
            .map(e => (e.t ? kt(e.t) + ' ' : '') + e.title)
            .join(', ')}${today.length > 3 ? ' and more' : ''}.`
        )
      : L('오늘은 일정이 없어요.', 'You have no events today.')
  );
  const md = alarms.v.filter(a => a.med && a.on && dayOk(a, new Date())).sort((a, b) => (a.t < b.t ? -1 : 1));
  if (md.length)
    l.push(
      L(
        `오늘 드실 약은 ${md.map(a => kt(a.t) + ' ' + a.msg).join(', ')}이에요.`,
        `Today's meds: ${md.map(a => kt(a.t) + ' ' + a.msg).join(', ')}.`
      )
    );
  if (nightMail)
    l.push(
      L(
        `밤사이 메일이 ${nightMail}통 왔어요.`,
        `${nightMail} ${plural(nightMail, 'email', 'emails')} came in overnight.`
      )
    );
  nightMail = 0;
  setTimeout(say, 1500, l.join(' '), 'happy');
}

// ---- Google connect: when the login server returns, it puts a sealed token (google=...) after # in the address. ?google = robot QR scanned with a phone, ?photos = Google Photos picker
async function migrate() {
  // Before connecting, events kept on the device (from today) and unfinished to-dos are moved to Google, and only the moved ones are removed from the device. Items already in Google (g = Google id, added by web Lumi) are not uploaded again (that would duplicate them)
  await Promise.all([cal.ready, todo.ready]);
  const moved = new Set(),
    today = ymd(new Date());
  for (const e of cal.v)
    if (e.d >= today && !e.g)
      await evAdd(e.d, e.t, e.title).then(
        () => moved.add(e),
        () => {}
      );
  for (const it of todo.v)
    if (!it.done && !it.g)
      await google(TL, 'POST', { title: it.t }).then(
        () => moved.add(it),
        () => {}
      );
  if (moved.size) {
    cal.v = cal.v.filter(e => !moved.has(e));
    todo.v = todo.v.filter(i => !moved.has(i));
    cal.save();
    todo.save();
    calSync();
    taskLoad().then(drawTodo, () => {});
  }
  return moved.size;
}
(async () => {
  const h = new URLSearchParams(location.hash.slice(1)),
    q = new URLSearchParams(location.search);
  if (location.search || h.has('google') || h.has('google_error')) history.replaceState(null, '', location.pathname); // remove the token from the address bar and history
  await gstat();
  gReady = true;
  if (q.has('google') && GI.login)
    return location.replace(`${GI.login}/google/connect?returnTo=${encodeURIComponent(location.origin + '/')}`);
  await setup.ready;
  const first = !setup.v?.done,
    back = () => {
      if (first) wgo(GSTEP);
      open(first ? 'welcome' : 'setup');
    }; // if first-time setup was in progress, return to the Google card
  if (h.has('google')) {
    back();
    gReady = false;
    try {
      await post('/api/google', JSON.stringify({ token: h.get('google') }));
      await gstat();
      const n = await migrate();
      say(
        L(
          `구글 연결됐어요!${n ? ` 기기에 있던 일정·할 일 ${n}개를 구글로 옮겼어요.` : ''}`,
          `Google is connected.${n ? ` I moved ${n} ${plural(n, 'event or to-do', 'events and to-dos')} from this device to Google.` : ''}`
        ),
        'happy'
      );
    } catch (e) {
      say(friendly(e), 'sad');
    }
    gReady = true;
  } else if (h.has('google_error')) {
    back();
    say(
      L(
        { denied: '구글 연결을 취소했어요.', state: '시간이 너무 지났어요. 다시 연결해 주세요.' },
        { denied: 'Google connection was cancelled.', state: 'That took too long. Please connect again.' }
      )[h.get('google_error')] ||
        L('구글 연결에 실패했어요. 다시 해 주세요.', 'Connecting Google failed. Please try again.'),
      'sad'
    );
  }
  if (q.has('photos')) {
    open('photo');
    say(
      G
        ? L('구글 포토 버튼을 눌러 사진을 골라 주세요.', 'Press the Google Photos button to pick photos.')
        : L('먼저 설정에서 구글을 연결해 주세요.', 'Please connect Google in Settings first.'),
      'happy'
    );
  }
})();

// ---- Chat panel: past conversation as bubbles (scrolling to the top loads more). The history lives on the server (device: the chat log in data; web: the account),
// so it continues after a restart or on another screen (phone/PC). On open, the last day of conversation is passed to the AI as earlier context ("that thing from before")
let chatAll = [],
  chatEnd = false,
  chatBusy = false;
const chatGet = b =>
  fetch('/api/history' + (b ? '?before=' + b : ''))
    .then(r => (r.ok ? r.json() : []))
    .then(
      l => (Array.isArray(l) ? l : []),
      () => []
    );
const chatReady = chatGet().then(l => {
  chatAll = l;
  chatEnd = l.length < 50;
  if (!hist.length)
    hist.push(
      ...l
        .filter(m => Date.now() - m.at < 864e5 && (m.role === 'user' || m.role === 'assistant'))
        .slice(-12)
        .map(({ role, content }) => ({ role, content }))
    );
});
function drawChat(keep) {
  // keep: preserve the scroll position when prepending older messages
  const c = $('#chat'),
    h0 = c.scrollHeight,
    top = c.scrollTop,
    li = [],
    day = at => I18N.date(at, { month: 'long', day: 'numeric', weekday: 'short' });
  let last = '';
  for (const m of chatAll) {
    const d = day(m.at);
    if (d !== last) {
      last = d;
      li.push(Object.assign(el('li', d), { className: 'day' }));
    }
    const x = el('li', m.content);
    x.className = (m.role === 'user' ? 'me' : 'bot') + (m.nudge ? ' nudge' : '') + (m.fresh ? ' new' : '');
    x.title = clock(m.at);
    delete m.fresh;
    li.push(x);
  }
  $('#chl').replaceChildren(
    ...(li.length
      ? li
      : [
          Object.assign(
            el(
              'li',
              L('아직 나눈 대화가 없어요. 아래에 말을 걸어 보세요.', 'No conversations yet. Say something below.')
            ),
            { className: 'empty' }
          ),
        ])
  );
  c.scrollTop = keep ? top + c.scrollHeight - h0 : c.scrollHeight;
}
$('#chat').addEventListener('scroll', async e => {
  const c = e.currentTarget;
  if (c.scrollTop > 40 || chatEnd || chatBusy || !chatAll.length) return;
  chatBusy = true;
  const l = await chatGet(chatAll[0].at);
  chatEnd = l.length < 50;
  chatAll = [...l, ...chatAll];
  chatBusy = false;
  if (l.length) drawChat(true);
});
self.onTalk = (role, content) => {
  chatAll.push({ at: Date.now(), role, content, fresh: true });
  if (card === 'chat') drawChat();
};

// ---- Hook into app.js: opening panels, AI actions, state reported to the AI
Object.assign(OPEN, {
  chat: () => {
    drawChat();
    chatReady.then(() => card === 'chat' && drawChat());
  },
  timer: drawTimers,
  alarm: drawAlarms,
  memo: () => {
    drawMemo();
    memos.load().then(drawMemo);
  },
  todo: () => {
    drawTodo();
    (G ? taskLoad() : todo.load()).then(drawTodo, drawTodo);
  },
  photo: () => {
    show(Math.max(pi, 0));
    loadPhotos().then(() => pi < 0 && show(0));
  },
  cal: () => {
    drawCal();
    calSync();
  },
  mail: () => {
    drawMail();
    mailPoll();
  },
  drive: () => {
    drawDrive();
    dP = driveLoad(dqs);
  },
  setup: () => {
    resetAsk(false);
    fAsk(false);
    stab($('#setup').dataset.t);
    $('#slf').hidden = true;
    $('#sll').replaceChildren();
    drawSetup();
    gstat();
  },
  welcome: () => {
    drawSetup();
    gstat();
  },
});
FAST.unshift([
  cmd(
    '타이머\\s*(?:다\\s*)?(?:꺼|끄기|취소|멈춰|그만|지워)',
    '(?:cancel|stop|clear|delete|turn\\s+off)\\s+(?:the\\s+|my\\s+|all\\s+(?:the\\s+|my\\s+)?)?timers?'
  ),
  () =>
    timers.size
      ? (timer('0'), [L('타이머를 껐어요.', 'Timer turned off.'), 'neutral'])
      : [L('켜 둔 타이머가 없어요.', 'There are no timers running.'), 'neutral'],
]); // handled directly without the AI (so it always works even if wording varies)
Object.assign(DO, {
  timer: a => void timer(a),
  alarm: a => void alarmAdd(a),
  routine: a => void routineDo(a),
  med: a => void medDo(a),
  set: a => void setDo(a),
  note: a => void memoAdd(a),
  todo: a => void todoDo(a),
  event: a => void calDo(a),
  drive: driveDo,
});
// Settings by voice: "vol 30" "vol -20" "bri +20" "place Busan" "name Jisu" "bot Kongi" "sleep 23:00" "wake 07:00"
async function setDo(a) {
  const m = /^(\w+)\s+(.+)$/.exec(a.trim());
  if (!m) return;
  const [, k, v] = m,
    num = (cur, lo, hi) => Math.max(lo, Math.min(hi, /^[+-]/.test(v) ? +cur + parseInt(v) : parseInt(v)));
  if (k === 'vol' && /^(?:back|restore|unmute)$/i.test(v))
    sset({ vol: setup.v?.volPrev > 0 ? setup.v.volPrev : 60 }); // unmute: restore the volume from before muting (60 if none)
  else if ((k === 'vol' || k === 'bri') && /^[+-]?\d/.test(v)) {
    const was = setup.v?.vol ?? 100,
      nv = k === 'vol' ? num(was, 0, 100) : num(setup.v?.bri ?? 100, 20, 100);
    sset({ [k]: nv, ...(k === 'vol' && nv === 0 && was > 0 ? { volPrev: was } : {}) });
    if (k === 'bri') briSet();
  } else if (k === 'name' || k === 'bot') sset({ [k]: v.slice(0, 20) });
  else if (k === 'speech')
    sset({ speech: v === 'casual' ? 'casual' : 'polite' }); // the speaking style is decided by the server (srv/heart.mjs)
  else if (k === 'sleep' || k === 'wake') {
    const t = v === '24:00' ? '00:00' : hm(v),
      o = k === 'sleep' ? 'wake' : 'sleep';
    if (!t) return;
    sset({ [k]: t, ...(setup.v?.[o] ? {} : { [o]: o === 'wake' ? '07:00' : '23:00' }) });
  } // both are needed to fall asleep
  else if (k === 'place') {
    // place name -> first match (queries the same service as the settings place search)
    const p = (
      await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=${I18N.lang}&limit=1&q=${encodeURIComponent(v)}`,
        { signal: AbortSignal.timeout(8000) }
      )
        .then(r => r.json())
        .catch(() => null)
    )?.[0];
    if (!p)
      return say(
        L(`'${v}' 지역을 못 찾았어요. 설정에서 골라 주세요.`, `I could not find "${v}". Please pick it in Settings.`),
        'sad'
      );
    Object.assign(LOC, { name: p.name || v, lat: +(+p.lat).toFixed(3), lon: +(+p.lon).toFixed(3) });
    sset({ loc: { ...LOC } });
    wxAt = 0;
    weather();
  } else return;
  prefs();
  drawSetup();
}
const dagain = () => card === 'drive' && (dP = driveLoad(dqs)); // after a memo or save, refresh the Drive panel if it is open
Object.assign(JOBS, {
  doc: [
    '/api/doc',
    null,
    s => {
      if (s.read) reading = s.read;
    },
  ],
  memo: ['/api/memo', null, dagain],
  save: ['/api/save', null, dagain],
});
function appState() {
  const today = ymd(new Date()),
    end = ymd(new Date(Date.now() + 14 * 864e5));
  return {
    timers: [...timers]
      .map(t =>
        L(
          `${clock(t.at)}에 "${t.msg}" (${(n => `${(n / 60) | 0}분 ${n % 60}초`)(Math.round((t.at - Date.now()) / 1000))} 남음)`,
          `"${t.msg}" at ${clock(t.at)} (${(n => `${(n / 60) | 0} min ${n % 60} s`)(Math.round((t.at - Date.now()) / 1000))} left)`
        )
      )
      .join(', '),
    alarm: alarms.v
      .filter(a => a.on && !a.med)
      .map(
        a =>
          `${DAYS[a.days] || EVERY()} ${a.t}${a.ai ? L(' [로봇이 할 일]', ' [robot task]') : ''}${a.msg ? ' ' + a.msg : ''}`
      )
      .join(', '),
    meds: medToday(),
    memo: memos.v
      .slice(0, 5)
      .map(m => m.t)
      .join(' / '),
    todo: tl()
      .map(i => (i.done ? L('(끝남) ', '(done) ') : '') + i.t)
      .join(', '),
    cal: (G ? gsoon : cal.v)
      .filter(e => e.d >= today && e.d <= end)
      .sort(byKey)
      .map(e => `${e.d.slice(5)}(${I18N.date(e.d + 'T00:00', { weekday: 'short' })})${e.t ? ' ' + e.t : ''} ${e.title}`)
      .join(', '),
    ...(G
      ? {
          mail: mails.length
            ? L(`${mailN}통 — 최근 `, `${mailN} unread — latest: `) +
              mails
                .slice(0, 5)
                .map(m => `${who(m.from)} "${m.subject}" (${when(m.at)})`)
                .join(', ')
            : L('없음', 'none'),
        }
      : GI.url
        ? {
            mail: L(
              '모름 — 구글이 연결 안 됨(설정에서 연결)',
              'unknown — Google is not connected (connect it in Settings)'
            ),
          }
        : {}), // without a row the AI would say "no mail"
    drive: [
      dfiles?.length &&
        `${dqs ? L(`"${dqs}" 찾은 것`, `found for "${dqs}"`) : L('최근 파일', 'recent files')}: ` +
          dfiles
            .slice(0, 5)
            .map((f, i) => `${i + 1}. ${f.name}(${dkind(f.mimeType)})`)
            .join(', '),
      reading &&
        L(
          `"${reading.name}" 소리 내어 읽는 중(${reading.i}/${reading.paras.length}단락)`,
          `reading "${reading.name}" aloud (paragraph ${reading.i}/${reading.paras.length})`
        ),
    ]
      .filter(Boolean)
      .join(' / '),
    google: G
      ? G + L(' 연결됨', ' connected')
      : GI.url
        ? L('연결 안 됨(설정에서 연결)', 'not connected (connect it in Settings)')
        : '',
    name: setup.v?.name || '',
    bot: setup.v?.bot || '',
    place: LOC.name,
    speech: setup.v?.speech === 'casual' ? L('반말로, 친한 친구처럼', 'casual, like a close friend') : '', // the speaking style is set in the web Lumi settings (same setup)
  };
}

// ---- Language switch (I18N.set): i18n.js has swapped the static text; here the text drawn by JS is redrawn
addEventListener('lumi-lang', () => {
  botLabel();
  tqPh();
  swBtns();
  drawSetup();
  wdraw();
  drawTimers();
  if (card) OPEN[card]?.();
});

// ---- Terms of service and privacy policy consent (srv/legal.mjs): required before use, on first run or when they change.
// Same consent as the robot screen: when the server returns need, the whole screen is covered and [Agree] records the version shown. Not shown during first-time setup. Web Lumi (account) has no /api/terms (404), so it never appears
let TS = null;
async function terms() {
  const j = await fetch('/api/terms')
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);
  TS = j;
  const box = $('#tg'),
    on = !!(j && j.need && setup.v?.done && card !== 'setup');
  box.hidden = !on;
  if (!on) return;
  $('#tgt').textContent = j.first
    ? L('이용약관·개인정보처리방침', 'Terms and Privacy Policy')
    : L('이용약관·개인정보처리방침이 바뀌었어요', 'The Terms and Privacy Policy have changed');
  $('#tgd').textContent = j.date ? L('시행일 ', 'Effective ') + j.date : '';
  Object.assign($('#tga'), { href: j.terms, textContent: L('이용약관', 'Terms') });
  Object.assign($('#tgp'), { href: j.privacy, textContent: L('개인정보처리방침', 'Privacy Policy') });
  $('#tgs').textContent = j.first
    ? L(
        '만 18세 이상이며 이용약관·개인정보처리방침에 동의해요',
        'I am 18 or older and agree to the Terms and Privacy Policy'
      )
    : L(
        '만 18세 이상이며 바뀐 이용약관·개인정보처리방침에 동의해요',
        'I am 18 or older and agree to the changed Terms and Privacy Policy'
      );
  $('#tgset').textContent = L('설정', 'Settings');
  $('#tgok').textContent = L('동의', 'Agree');
}
$('#tgset').onclick = () => {
  $('#tg').hidden = true;
  open('setup');
}; // Wi-Fi and language: allowed even before consent. If settings is closed, it shows again at the next check (1 minute)
$('#tgok').onclick = async () => {
  try {
    const r = await fetch('/api/terms', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-lumi': '1', 'x-lang': I18N.lang },
        body: JSON.stringify({ agree: TS?.version || '' }),
      }),
      j = await r.json().catch(() => ({}));
    if (r.ok) {
      if (setup.v) Object.assign(setup.v, { terms: true, termsV: j.termsV, termsAt: j.termsAt });
      $('#tg').hidden = true;
    } else {
      say(j.error || L('동의를 남기지 못했어요.', "Couldn't save that."), 'curious');
    }
  } catch {
    say(L('기기 서버에 닿지 못했어요.', "Couldn't reach the robot."), 'sad');
  }
  terms();
};
setup.ready.then(terms);
setInterval(terms, 60e3);
