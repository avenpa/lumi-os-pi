// Server side of the web Lumi (lumi.avenpa.com/app): per logged-in account it keeps conversation, memory and app data in D1, and AI runs through the login server (monthly limit per account).
// A reduced port of the device server's chat routing (srv/chat.mjs). No terminal, device, mail, Drive, music, photo or body (those tags are dropped, and if asked it says the robot can do it).
// webApi(req, env, email, run) -> Response | null (not my route). run(model, input) = login server /api/lumi/web-run
import {
  chat,
  stt,
  tts,
  report,
  htmlText,
  plainOf,
  langOf,
  X,
  fence,
  clip,
  stateLines,
  weatherLine,
  saidOk,
  oneShot,
  notInRoutine,
  stepVol,
  lastOpen,
} from './ai.mjs';
// Language (i18n): lang = value sent by the request (lang in the /api/chat body | ui.lang | query ?lang= | x-lang header) > account setting (setup.lang) > 'ko'. 'ko' (default) | 'en'. The functions below take lang as an argument (no global state, since this also runs in a Worker).

export const SCHEMA = `CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, at INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, nudge INTEGER NOT NULL DEFAULT 0, src TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS msgs_email_at ON msgs (email, at);
CREATE TABLE IF NOT EXISTS data (email TEXT NOT NULL, name TEXT NOT NULL, json TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (email, name));`;
const DATA = /^(todo|cal|timers|setup|alarms|memo|meds)$/,
  MAXDATA = 64e3; // Screen app data (same names as the device's data/*.json)
const ACTS = new Set([
  'open',
  'close',
  'sleep',
  'timer',
  'alarm',
  'routine',
  'med',
  'set',
  'todo',
  'event',
  'memo',
  'remember',
  'forget',
  'feel',
  'search',
  'pc',
]);
const NOCARD = /^(term|info|web|music|photo|mail|drive|robot|calc)$/,
  DEVICE = /^(run|make|task|read|mail|drive|doc|save|recall|send|reply|move|music)$/; // Panels and jobs that the web does not have
const NAVER = 'https://m.search.naver.com/search.naver?query=',
  DDG = 'https://html.duckduckgo.com/html/?q='; // English search uses the DuckDuckGo text version
const json = (o, status = 200) => Response.json(o, { status, headers: { 'cache-control': 'no-store' } });

// ---- Storage: conversation (msgs) | app data and memory (data: names starting with _ are server-only). The robot (src 'dev') and the Lumi on ai.avenpa.com (src 'pc') write to the same table:
// it is one Lumi, so conversation, memory and name are the same everywhere. role 'see' is a device report read only by the ai.avenpa.com Lumi, so it is left out here, and that side's tags are stripped before showing.
const getData = async (db, email, name) => {
  const r = await db.prepare('SELECT json FROM data WHERE email = ?1 AND name = ?2').bind(email, name).first();
  try {
    return r ? JSON.parse(r.json) : null;
  } catch {
    return null;
  }
};
const putData = (db, email, name, v) =>
  db
    .prepare(
      'INSERT INTO data (email, name, json, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email, name) DO UPDATE SET json = ?3, at = ?4'
    )
    .bind(email, name, typeof v === 'string' ? v : JSON.stringify(v), Date.now())
    .run();
const logAdd = (db, email, role, content, nudge, src = '', at = Date.now()) => {
  content = String(content || '')
    .trim()
    .slice(0, 600);
  return content
    ? db
        .prepare('INSERT INTO msgs (email, at, role, content, nudge, src) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
        .bind(email, at, role, content, nudge ? 1 : 0, src)
        .run()
    : null;
};
async function history(db, email, before = Infinity, n = 50) {
  // oldest first
  const { results } = await db
    .prepare(
      "SELECT at, role, content, nudge FROM msgs WHERE email = ?1 AND at < ?2 AND role IN ('user', 'assistant') ORDER BY at DESC, id DESC LIMIT ?3"
    )
    .bind(email, Number.isFinite(before) ? before : 9e15, n)
    .all();
  return results.reverse().flatMap(m => {
    const content = plainOf(m.content);
    return content ? [{ at: m.at, role: m.role, content, ...(m.nudge ? { nudge: 1 } : {}) }] : [];
  });
}
const recent = async (db, email) =>
  (await history(db, email, Infinity, 11))
    .filter(m => Date.now() - m.at < 864e5)
    .map(({ role, content }) => ({ role, content })); // earlier conversation within the day

// ---- Memory: long-lived facts the user said (_mem) | recent mood (_feel, 3 days). _mem is a three-tier memory shared with the Lumi on ai.avenpa.com
// ([{t, at, k}], k: s short | m medium | l long, long is last): what is written here is long-term, and lines are not trimmed (that side balances the line count per tier).
// Forgetting removes only lines containing all the clue words; if more than five lines match it is too broad and nothing is deleted. Deleted lines are kept in _memgone so robot sync does not revive them.
export const MEM_KEEP = 300,
  FORGET_MAX = 5;
const memWords = s =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2)
    .map(w => (/^[a-z]{4,}$/.test(w) && /[^s]s$/.test(w) ? w.slice(0, -1) : w)); // Strip the English plural s ("cucumbers" ~ "cucumber")
export function memForget(l, q) {
  const w = memWords(q);
  if (!w.length) return [];
  const hit = l.filter(m => w.every(x => m.t.toLowerCase().includes(x)));
  return hit.length > FORGET_MAX ? [] : hit;
}
async function gone(db, email, lines) {
  if (!lines.length) return;
  const now = Date.now(),
    g = (await getData(db, email, '_memgone')) || [];
  await putData(
    db,
    email,
    '_memgone',
    [
      ...(Array.isArray(g) ? g : []).filter(x => now - x.at < 60 * 864e5 && !lines.includes(x.t)),
      ...lines.map(t => ({ t, at: now })),
    ].slice(-200)
  );
}
async function memDo(db, email, acts) {
  const rm = acts.filter(a => a.type === 'remember' || a.type === 'forget'),
    fl = acts.filter(a => a.type === 'feel');
  if (!rm.length && !fl.length) return;
  if (rm.length) {
    let l = (await getData(db, email, '_mem')) || [],
      out = [];
    for (const a of rm) {
      const t = a.arg.trim().slice(0, 120);
      if (!t) continue;
      if (a.type === 'remember') {
        if (!l.some(m => m.t === t)) l.push({ t, at: Date.now(), k: 'l' });
      } else {
        const hit = memForget(l, t);
        out.push(...hit.map(m => m.t));
        l = l.filter(m => !hit.includes(m));
      }
    }
    await putData(db, email, '_mem', l.slice(-MEM_KEEP));
    await gone(db, email, out);
  }
  if (fl.length)
    await putData(
      db,
      email,
      '_feel',
      [
        ...((await getData(db, email, '_feel')) || []).filter(f => Date.now() - f.at < 3 * 864e5),
        ...fl.map(a => ({ t: a.arg.slice(0, 80), at: Date.now() })),
      ].slice(-5)
    );
}
// Memory put into the prompt: all long-term and short-term, and medium-term from the newest up to MEM_MID lines (the ai.avenpa.com side balances long-term to 60 lines)
const MEM_MID = 15;
export const memText = l => {
  const a = Array.isArray(l) ? l : [],
    long = a.filter(m => !m.k || m.k === 'l').slice(-60),
    short = a.filter(m => m.k === 's'),
    mid = a.filter(m => m.k === 'm').slice(-MEM_MID);
  return [...long, ...mid, ...short].map(m => '- ' + m.t).join('\n');
};

// State reported by the screen -> <참고> for the AI
const WEB_STATE = ['name', 'speech', 'timers', 'alarm', 'memo', 'todo', 'cal', 'meds']; // The web has no mail, Drive or Google account lines
function ctx(ui, q, feel, lang) {
  const o = ui && typeof ui === 'object' ? ui : {},
    en = lang === 'en'; // State lines are the same as on the device (ai.mjs stateLines and weatherLine: < > in text written by others are replaced)
  const l = [
    en
      ? 'This is the web screen (a browser): there is no terminal, device info, mail, Drive, music, photos or body movement (those work on the robot device). For such requests, add no tag and briefly say so.'
      : '여기는 웹 화면(브라우저)이야: 터미널·기기 정보·메일·드라이브·음악·사진·몸 움직이기는 없어(로봇 기기에서 돼). 그런 부탁엔 태그 없이 짧게 그렇다고 말해.',
  ];
  if (o.card) l.push(`${en ? 'Open panel' : '열린 판'}: ${clip(o.card)}`);
  if (o.weather) l.push(weatherLine(o, q, lang));
  l.push(...stateLines(o, lang, WEB_STATE));
  const f = (feel || [])
    .filter(x => Date.now() - x.at < 3 * 864e5)
    .map(x => x.t)
    .join(', ');
  if (f) l.push((en ? 'Recent user mood and health: ' : '최근 사용자 기분·몸 상태: ') + f);
  return (en ? 'Current state:\n' : '지금 상태:\n') + l.map(x => '- ' + x).join('\n');
}

// Cleaning the reply's actions (a reduced version of the device srv/chat.mjs finish): drop actions the web lacks, drop ones the user did not ask for, and do memory here
function finish(r, q, lang) {
  let acts = oneShot(r.acts, q, lang)
    .map(a => (a.type === 'memo' && !a.arg.includes('|') ? { type: 'note', arg: a.arg } : a)) // Web memos go to the screen's notepad (on the device a "문서|..." memo goes to Drive)
    .filter(
      a =>
        (ACTS.has(a.type) || a.type === 'note') &&
        !(a.type === 'open' && NOCARD.test(a.arg)) &&
        saidOk(a, q, lang, a.type === 'note' ? 'memo' : a.type)
    );
  acts = lastOpen(stepVol(notInRoutine(acts, q, lang), q, lang));
  const WAIT = a => a.type === 'search' || a.type === 'pc',
    job = acts.find(WAIT);
  acts = [...acts.filter(a => !WAIT(a)), ...(job ? [job] : [])]; // Only one waiting job (search, computer job), at the very end
  const shown = acts.filter(a => !['remember', 'forget', 'feel'].includes(a.type));
  return {
    text: r.text,
    emo: r.emo,
    ...(r.emos ? { emos: r.emos } : {}),
    act: shown.find(a => a.type === 'search' || a.type === 'pc') || shown[0] || null,
    acts: shown,
    mem: acts,
  };
}

async function talk(db, email, q, ui, run, reqLang) {
  // reqLang: language sent by the request (else the account setting -> 'ko')
  const [past, mem, feel, setup] = await Promise.all([
    recent(db, email),
    getData(db, email, '_mem'),
    getData(db, email, '_feel'),
    getData(db, email, 'setup'),
  ]);
  const lang = langOf(reqLang, setup?.lang),
    x = X(lang),
    en = lang === 'en';
  const messages = [...past, { role: 'user', content: q }],
    base = ctx(ui, q, feel, lang);
  const ai = extra =>
    chat(run, messages, extra, {
      mem: memText(mem),
      bot: setup?.bot,
      lang,
      smart: x.HARD.test(
        messages
          .filter(m => m.role === 'user')
          .slice(-2)
          .map(m => m.content)
          .join('\n')
      ),
    });
  let r = await ai(base);
  if (!r.acts.length && x.PROMISE.test(r.text))
    r = await ai(
      `${base}\n\n${en ? '(Important: if you say you will look something up yourself, you must attach <search>query</search> at the end of the reply.)' : '(중요: 직접 찾겠다고 말할 거면 답 끝에 <search>검색어</search> 를 꼭 붙여.)'}`
    );
  else if (!r.acts.length && x.DOSAY.test(r.text) && !/[?？]\s*$/.test(r.text))
    r = await ai(
      `${base}\n\n${en ? `(Important: if you say you will do something like "${r.text.slice(0, 80)}", you must attach that job as the right tag at the end of the reply. Nothing happens without a tag.)` : `(중요: "${r.text.slice(0, 80)}"처럼 한다고 말할 거면 그 일을 알맞은 태그로 답 끝에 꼭 붙여. 태그 없이는 아무 일도 안 돼.)`}`
    );
  const prev = past.findLast(m => m.role === 'assistant')?.content || ''; // If the robot asked "want me to tell you...?" and the user says yes, turn that job into a tag
  const yes = x.offer.test(prev) && q.length < 20 && x.agree.test(q.trim());
  if (yes && !r.acts.length)
    r = await ai(
      `${base}\n\n${en ? `(Important: the user said yes to your suggestion "${prev.slice(-120)}". Do that job now with the right tag.)` : `(중요: 사용자가 네 제안 "${prev.slice(-120)}" 에 좋다고 했어. 그 일을 알맞은 태그로 지금 해.)`}`
    );
  if (x.whatCan.test(q)) r = { ...r, acts: [] }; // "What can you do?" is answered in words only
  const out = finish(r, yes ? q + ' ' + prev.slice(-200) : q, lang);
  if (!out.acts.length && r.acts.some(a => DEVICE.test(a.type)))
    Object.assign(out, {
      text: en
        ? 'That only works on the robot device. Here I can help with chat, to-dos, events, reminders and search.'
        : '그건 로봇 기기에서만 할 수 있어요. 여기서는 대화, 할 일, 일정, 알림, 검색을 도와 드릴게요.',
      emo: 'sad',
      act: null,
    }); // So it does not end after only saying "I'll check"
  await memDo(db, email, out.mem);
  delete out.mem;
  return out;
}

async function search(db, email, q, ui, run, reqLang) {
  // Spoken search: the start of the Naver result text (DuckDuckGo text version for English) -> the AI summarizes it in 1-2 sentences
  const setup = await getData(db, email, 'setup'),
    lang = langOf(reqLang, setup?.lang),
    en = lang === 'en';
  q = String(q || '').slice(0, 100);
  if (!q) throw new Error(en ? 'Tell me what to search for' : '무엇을 찾을지 말해 주세요');
  const h = await fetch((en ? DDG : NAVER) + encodeURIComponent(q), {
    headers: {
      'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36',
      'accept-language': en ? 'en-US,en;q=0.9' : 'ko',
    },
    signal: AbortSignal.timeout(8000),
  })
    .then(r => r.text())
    .catch(() => '');
  const txt = htmlText(h, 2200, lang),
    [past, mem] = await Promise.all([recent(db, email), getData(db, email, '_mem')]);
  const r = await chat(
    run,
    report(
      past,
      en ? `Search for ${q}` : `${q} 검색해 줘`,
      en ? 'Let me look that up.' : '찾아볼게요.',
      en
        ? 'Answer my message using the search results (inside <context>). Leave out ads.'
        : '검색 결과(<참고> 안)로 내 말에 답해 줘. 광고는 빼고.',
      lang
    ),
    `${ctx(ui, null, null, lang)}\n\n${en ? `You just searched "${q}" on DuckDuckGo. Results text (beginning):\n${txt ? fence(txt, lang) : '(could not fetch)'}` : `방금 "${q}" 를 네이버에서 검색했어. 결과 글(앞부분):\n${txt ? fence(txt, lang) : '(못 가져옴)'}`}\n${X(lang).MORE}`,
    { mem: memText(mem), bot: setup?.bot, lang }
  );
  const out = finish(r, q, lang);
  delete out.mem;
  out.acts = out.acts.filter(a => a.type !== 'search');
  out.act = out.acts[0] || null;
  return out;
}

// ---- Computer job (<pc>): hand it to the Lumi on ai.avenpa.com (env.PC = service binding, its LumiPC) and wait until it finishes (up to 80 s).
// That side records what it said in the conversation; only the lines made here (not connected etc.) are recorded here. from: 'web' | 'dev' (robot)
const PCERR_EN = {
  'no account':
    'Open Lumi once at ai.avenpa.com and connect Bot Link on your computer, and I can do computer jobs too.',
  'no computer': 'No computer is connected right now. Please turn on Bot Link on your computer.',
  'a task is running': 'Another job is running on the computer. Please tell me again when it is done.',
  'monthly limit': "You have used up this month's AI allowance.",
};
const PCERR = {
  'no account': 'ai.avenpa.com 에서 Lumi 를 한 번 열고 컴퓨터에 Bot Link 를 연결하면 컴퓨터 일도 할 수 있어요.',
  'no computer': '지금 연결된 컴퓨터가 없어요. 컴퓨터에서 Bot Link 를 켜 주세요.',
  'a task is running': '컴퓨터에서 다른 일을 하는 중이에요. 끝나면 다시 말해 주세요.',
  'monthly limit': '이번 달 AI 사용량을 다 썼어요.',
};
export async function pcJob(env, email, q, from = 'web', reqLang) {
  // reqLang: language sent by the request (else the account setting -> 'ko')
  const lang = langOf(reqLang, reqLang ? null : (await getData(env.DB, email, 'setup'))?.lang),
    en = lang === 'en';
  q = String(q || '')
    .trim()
    .slice(0, 600);
  if (!q) throw Object.assign(new Error(en ? 'Tell me what to do' : '무엇을 할지 말해 주세요'), { status: 400 });
  if (!env.PC) return { text: en ? 'Computer jobs are not ready yet.' : '컴퓨터 일은 아직 준비 중이에요.', emo: 'sad' };
  const say = async (text, emo) => {
    await logAdd(env.DB, email, 'assistant', text);
    return { text, emo };
  };
  const t = await env.PC.task(email, q, from);
  if (t.error)
    return say(
      (en ? PCERR_EN : PCERR)[t.error] ||
        (en
          ? 'I could not hand the job to your computer. Please try again in a moment.'
          : '컴퓨터에 일을 넘기지 못했어요. 잠시 뒤에 다시 해 주세요.'),
      'sad'
    );
  const w = await env.PC.wait(email, t.id, 80e3);
  if (w.status === 'wait_ok')
    return say(
      en
        ? `Please check in Lumi at ai.avenpa.com whether I may do "${String(w.ask || '').slice(0, 80)}" on your computer.`
        : `컴퓨터에서 "${String(w.ask || '').slice(0, 80)}" 해도 될지 ai.avenpa.com 의 Lumi 에서 확인해 주세요.`,
      'curious'
    );
  if (w.status === 'done')
    return w.text
      ? { text: w.text.slice(0, 600), emo: 'happy' }
      : say(en ? 'All done on your computer.' : '컴퓨터에서 다 했어요.', 'happy');
  if (['running', 'wait_dev'].includes(w.status))
    return say(
      en
        ? 'Still working on it on your computer. I will leave a note in our chat when it is done.'
        : '컴퓨터에서 아직 하고 있어요. 끝나면 대화에 남겨 둘게요.',
      'determined'
    );
  return w.text
    ? { text: w.text.slice(0, 600), emo: 'sad' }
    : say(en ? 'I could not finish the computer job.' : '컴퓨터 일을 끝내지 못했어요.', 'sad');
}

// ---- Robot sync (/api/dev/sync, every 30 s from the robot): insert the conversation the robot sent, and return conversation made elsewhere since the robot last received.
// App data and memory (_mem): per name, the side changed later wins. The robot sends {at: file modified time, json?: contents if changed}, and takes the server's if it is newer.
const SYNCED = /^(todo|cal|timers|setup|alarms|memo|meds|_mem|_reset|_persona)$/; // _persona: this user's own Lumi (state shared by the robot's srv/heart.mjs and the ai.avenpa.com worker persona.js; the side changed later wins)
// Memory (_mem) is merged line by line. Robot list R, server list S, base = the server time the robot last synced to (absent for old robots),
// gone = lines deleted on the server (_memgone), reset = when the user started over. From S, lines not in R are kept only if created after base (the robot deleted the rest),
// and from R, lines not in S are added only if the server never deleted them and they were created after the reset. Without base, S is left as is and only additions are made.
export function mergeMem(S, R, base, gone, reset = 0) {
  const s = (Array.isArray(S) ? S : []).filter(m => m?.t),
    r = (Array.isArray(R) ? R : []).filter(m => m?.t),
    inR = new Set(r.map(m => m.t)),
    inS = new Set(s.map(m => m.t));
  const g = new Map((Array.isArray(gone) ? gone : []).map(x => [x.t, x.at]));
  const keep = s.filter(m => inR.has(m.t) || !base || +m.at > base),
    add = r
      .filter(m => !inS.has(m.t) && !(g.get(m.t) >= +m.at) && +m.at > reset)
      .map(m => ({ t: String(m.t).slice(0, 120), at: +m.at || Date.now(), k: m.k || 'l' }));
  return { list: [...keep, ...add], dropped: s.filter(m => !keep.includes(m)).map(m => m.t) };
}
export async function devSync(db, email, b) {
  const since = Math.max(0, +b?.since || 0),
    mine = (Array.isArray(b?.msgs) ? b.msgs : []).slice(-50);
  for (const m of mine)
    if ((m?.role === 'user' || m?.role === 'assistant') && Number.isFinite(+m.at))
      await logAdd(db, email, m.role, m.content, m.nudge, 'dev', Math.min(+m.at, Date.now()));
  const out = {};
  for (const [name, v] of Object.entries(b?.data && typeof b.data === 'object' ? b.data : {})) {
    if (!SYNCED.test(name)) continue;
    const at = Math.min(+v?.at || 0, Date.now()),
      row = await db.prepare('SELECT json, at FROM data WHERE email = ?1 AND name = ?2').bind(email, name).first();
    if (name === '_reset') {
      if (row && row.at > at) out[name] = { at: row.at, json: row.json };
      continue;
    } // The robot only receives: if the user started over, the robot also clears conversation and memory
    if (name === '_mem' && typeof v?.json === 'string' && v.json.length <= MAXDATA) {
      // Merged line by line so both sides get the same list
      let R;
      try {
        R = JSON.parse(v.json);
      } catch {
        continue;
      }
      const [g, rs] = await Promise.all([getData(db, email, '_memgone'), getData(db, email, '_reset')]),
        S = row ? JSON.parse(row.json) : [];
      const m = mergeMem(S, R, Math.min(+v.base || 0, Date.now()), g, rs?.at || 0),
        now = Date.now();
      await putData(db, email, '_mem', m.list);
      await gone(db, email, m.dropped);
      out[name] = {
        at:
          (await db.prepare('SELECT at FROM data WHERE email = ?1 AND name = ?2').bind(email, name).first())?.at || now,
        json: JSON.stringify(m.list),
      };
      continue;
    }
    if (typeof v?.json === 'string' && v.json.length <= MAXDATA && at > (row?.at || 0)) {
      try {
        JSON.parse(v.json);
        await db
          .prepare(
            'INSERT INTO data (email, name, json, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email, name) DO UPDATE SET json = ?3, at = ?4'
          )
          .bind(email, name, v.json, at)
          .run();
        continue;
      } catch {}
    }
    if (row && row.at > at) out[name] = { at: row.at, json: row.json };
  }
  const top = (await db.prepare('SELECT MAX(id) AS id FROM msgs WHERE email = ?1').bind(email).first())?.id || 0;
  const { results } = await db
    .prepare(
      `SELECT id, at, role, content, nudge, src FROM msgs WHERE email = ?1 AND id > ?2 AND src != 'dev' AND role IN ('user', 'assistant') ORDER BY id DESC LIMIT ?3`
    )
    .bind(email, since, since ? 200 : 30)
    .all(); // On the first sync, only the latest 30
  const msgs = results.reverse().flatMap(m => {
    const content = plainOf(m.content);
    return content ? [{ at: m.at, role: m.role, content, ...(m.nudge ? { nudge: 1 } : {}), src: m.src || 'web' }] : [];
  });
  return { last: top, msgs, data: out };
}

export async function webApi(req, env, email, run) {
  const u = new URL(req.url),
    p = u.pathname,
    db = env.DB,
    post = req.method === 'POST';
  const hl = [u.searchParams.get('lang'), req.headers.get('x-lang'), req.headers.get('x-lumi-lang')].find(
    v => v === 'en' || v === 'ko'
  ); // Language sent by the query or header (undefined if none)
  const body = async (max = 32e3) => {
    const t = await req.text();
    if (t.length > max) throw Object.assign(new Error(hl === 'en' ? 'Too big' : '너무 커요'), { status: 413 });
    return t;
  };
  try {
    if (p === '/api/history' && !post) return json(await history(db, email, +u.searchParams.get('before') || Infinity));
    const d = /^\/api\/data\/(\w+)$/.exec(p);
    if (d) {
      if (!DATA.test(d[1])) return json({ error: 'not found' }, 404);
      if (!post) {
        const v = await getData(db, email, d[1]);
        return v == null ? json({}, 404) : json(v);
      }
      const t = await body(MAXDATA);
      try {
        JSON.parse(t);
      } catch {
        return json({ error: 'json' }, 400);
      }
      await putData(db, email, d[1], t);
      return json({ ok: true });
    }
    if (p === '/api/chat' && post) {
      const j = JSON.parse(await body()),
        m = Array.isArray(j.messages) ? j.messages : [],
        q = String(m.at(-1)?.role === 'user' ? m.at(-1).content : '')
          .trim()
          .slice(0, 300);
      const rl = [j.lang, j.ui?.lang, hl].find(v => v === 'en' || v === 'ko');
      if (!q) return json({ error: rl === 'en' ? 'No question' : '질문이 없어요' }, 400);
      const r = await talk(db, email, q, j.ui, run, rl);
      await logAdd(db, email, 'user', q);
      await logAdd(db, email, 'assistant', r.text);
      return json(r);
    }
    if (p === '/api/pc' && post) {
      const j = JSON.parse(await body());
      return json(
        await pcJob(
          env,
          email,
          j.q,
          'web',
          [j.lang, j.ui?.lang, hl].find(v => v === 'en' || v === 'ko')
        )
      );
    }
    if (p === '/api/search' && post) {
      const j = JSON.parse(await body()),
        r = await search(
          db,
          email,
          j.q,
          j.ui,
          run,
          [j.lang, j.ui?.lang, hl].find(v => v === 'en' || v === 'ko')
        );
      await logAdd(db, email, 'assistant', r.text);
      return json(r);
    }
    if (p === '/api/stt' && post) {
      const b = new Uint8Array(await req.arrayBuffer());
      if (b.length > 4e6) return json({ error: hl === 'en' ? 'Too long' : '너무 길어요' }, 413);
      return json(await stt(run, b, hl ?? langOf((await getData(db, email, 'setup'))?.lang)));
    }
    if (p === '/api/tts' && post) {
      const j = JSON.parse(await body(4e3));
      return json(
        await tts(
          run,
          String(j.text || '').slice(0, 300),
          langOf(j.lang, hl, (await getData(db, email, 'setup'))?.lang)
        )
      );
    }
    if (p === '/api/think' && post) return json({}); // Self-directed thinking is device-only for now (the web only notifies for events, medicines and daily tasks)
  } catch (e) {
    const m = String(e.message || e);
    return json(
      {
        error:
          !e.status &&
          /D1_|SQLITE|no such (?:table|column)|constraint|binding|is not a function|Cannot read|undefined/i.test(m)
            ? hl === 'en'
              ? 'Please try again in a moment'
              : '잠시 뒤에 다시 해 주세요'
            : m.slice(0, 200),
      },
      e.status || 500
    );
  } // Database and runtime error text is not shown outside (guidance text such as usage limits is shown as is)
  return null;
}
