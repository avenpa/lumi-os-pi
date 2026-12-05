// 웹 Lumi(lumi.avenpa.com/app)의 서버 쪽: 로그인한 계정마다 대화·기억·앱 데이터를 D1 에 두고, AI 는 로그인 서버(계정별 월 한도)로 돌린다.
// 기기 서버(srv/chat.mjs)의 대화 고르기를 줄여 옮긴 것. 터미널·기기·메일·드라이브·음악·사진·몸은 없다(그런 태그는 버리고, 부탁하면 로봇에서 된다고 말한다)
// webApi(req, env, email, run) -> Response | null(내 길이 아님). run(model, input) = 로그인 서버 /api/lumi/web-run
import { chat, stt, tts, report, htmlText, plainOf, langOf, X, fence, clip, stateLines, weatherLine, saidOk, oneShot, notInRoutine, stepVol, lastOpen } from './ai.mjs';
// 언어(i18n): lang = 요청이 보낸 값(/api/chat 본문의 lang · ui.lang · 쿼리 ?lang= · x-lang 헤더) > 계정 설정(setup.lang) > 'ko'. 'ko'(기본) | 'en'. 아래 함수들은 lang 을 인자로 받는다(Worker 에서도 돌아서 전역 상태를 안 쓴다)

export const SCHEMA = `CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, at INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, nudge INTEGER NOT NULL DEFAULT 0, src TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS msgs_email_at ON msgs (email, at);
CREATE TABLE IF NOT EXISTS data (email TEXT NOT NULL, name TEXT NOT NULL, json TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (email, name));`;
const DATA = /^(todo|cal|timers|setup|alarms|memo|meds)$/, MAXDATA = 64e3; // 화면 앱 데이터(기기의 data/*.json 과 같은 이름)
const ACTS = new Set(['open', 'close', 'sleep', 'timer', 'alarm', 'routine', 'med', 'set', 'todo', 'event', 'memo', 'remember', 'forget', 'feel', 'search', 'pc']);
const NOCARD = /^(term|info|web|music|photo|mail|drive|robot|calc)$/, DEVICE = /^(run|make|task|read|mail|drive|doc|save|recall|send|reply|move|music)$/; // 웹에 없는 판·일
const NAVER = 'https://m.search.naver.com/search.naver?query=', DDG = 'https://html.duckduckgo.com/html/?q='; // 영어 검색은 DuckDuckGo 글자 판
const json = (o, status = 200) => Response.json(o, { status, headers: { 'cache-control': 'no-store' } });

// ---- 저장: 대화(msgs) · 앱 데이터와 기억(data: 이름이 _ 로 시작하면 서버만 쓴다). 로봇(src 'dev')·ai.avenpa.com 의 Lumi(src 'pc')도 같은 표에 쓴다:
// 하나의 Lumi 라 대화·기억·이름이 어디서나 같다. role 'see' 는 ai.avenpa.com Lumi 만 읽는 기기 보고라 여기서는 빼고, 그쪽 태그는 지우고 보여 준다
const getData = async (db, email, name) => { const r = await db.prepare('SELECT json FROM data WHERE email = ?1 AND name = ?2').bind(email, name).first(); try { return r ? JSON.parse(r.json) : null; } catch { return null; } };
const putData = (db, email, name, v) => db.prepare('INSERT INTO data (email, name, json, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email, name) DO UPDATE SET json = ?3, at = ?4').bind(email, name, typeof v === 'string' ? v : JSON.stringify(v), Date.now()).run();
const logAdd = (db, email, role, content, nudge, src = '', at = Date.now()) => { content = String(content || '').trim().slice(0, 600); return content ? db.prepare('INSERT INTO msgs (email, at, role, content, nudge, src) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(email, at, role, content, nudge ? 1 : 0, src).run() : null; };
async function history(db, email, before = Infinity, n = 50) { // 오래된 것부터
  const { results } = await db.prepare("SELECT at, role, content, nudge FROM msgs WHERE email = ?1 AND at < ?2 AND role IN ('user', 'assistant') ORDER BY at DESC, id DESC LIMIT ?3").bind(email, Number.isFinite(before) ? before : 9e15, n).all();
  return results.reverse().flatMap(m => { const content = plainOf(m.content); return content ? [{ at: m.at, role: m.role, content, ...(m.nudge ? { nudge: 1 } : {}) }] : []; });
}
const recent = async (db, email) => (await history(db, email, Infinity, 11)).filter(m => Date.now() - m.at < 864e5).map(({ role, content }) => ({ role, content })); // 하루 안의 앞 대화

// ---- 기억: 사용자가 말한 오래 갈 사실(_mem) · 최근 기분(_feel, 3일). _mem 은 ai.avenpa.com 의 Lumi 와 같이 쓰는 세 칸 기억이다
// ([{t, at, k}], k: s 단기 · m 중기 · l 장기, 장기가 맨 뒤): 여기서 적는 건 장기, 줄을 잘라 내지 않는다(그쪽이 칸마다 줄 수를 맞춘다).
// 잊기는 단서 낱말이 다 든 줄만, 다섯 줄 넘게 걸리면 너무 넓어서 안 지운다. 지운 줄은 _memgone 에 남겨 로봇 맞추기가 되살리지 않게 한다
export const MEM_KEEP = 300, FORGET_MAX = 5;
const memWords = s => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(w => w.length >= 2).map(w => /^[a-z]{4,}$/.test(w) && /[^s]s$/.test(w) ? w.slice(0, -1) : w); // 영어 복수형 s 는 걷는다("cucumbers" ~ "cucumber")
export function memForget(l, q) { const w = memWords(q); if (!w.length) return []; const hit = l.filter(m => w.every(x => m.t.toLowerCase().includes(x))); return hit.length > FORGET_MAX ? [] : hit; }
async function gone(db, email, lines) {
  if (!lines.length) return; const now = Date.now(), g = (await getData(db, email, '_memgone')) || [];
  await putData(db, email, '_memgone', [...(Array.isArray(g) ? g : []).filter(x => now - x.at < 60 * 864e5 && !lines.includes(x.t)), ...lines.map(t => ({ t, at: now }))].slice(-200));
}
async function memDo(db, email, acts) {
  const rm = acts.filter(a => a.type === 'remember' || a.type === 'forget'), fl = acts.filter(a => a.type === 'feel'); if (!rm.length && !fl.length) return;
  if (rm.length) { let l = (await getData(db, email, '_mem')) || [], out = [];
    for (const a of rm) { const t = a.arg.trim().slice(0, 120); if (!t) continue; if (a.type === 'remember') { if (!l.some(m => m.t === t)) l.push({ t, at: Date.now(), k: 'l' }); } else { const hit = memForget(l, t); out.push(...hit.map(m => m.t)); l = l.filter(m => !hit.includes(m)); } }
    await putData(db, email, '_mem', l.slice(-MEM_KEEP)); await gone(db, email, out); }
  if (fl.length) await putData(db, email, '_feel', [...((await getData(db, email, '_feel')) || []).filter(f => Date.now() - f.at < 3 * 864e5), ...fl.map(a => ({ t: a.arg.slice(0, 80), at: Date.now() }))].slice(-5));
}
// 프롬프트에 넣는 기억: 장기 전부와 단기, 중기는 최근 것부터 MEM_MID 줄까지(장기는 ai.avenpa.com 쪽이 60줄로 맞춘다)
const MEM_MID = 15;
export const memText = l => { const a = Array.isArray(l) ? l : [], long = a.filter(m => !m.k || m.k === 'l').slice(-60), short = a.filter(m => m.k === 's'), mid = a.filter(m => m.k === 'm').slice(-MEM_MID);
  return [...long, ...mid, ...short].map(m => '- ' + m.t).join('\n'); };

// 화면이 알려 준 상태 -> AI 에게 줄 <참고>
const WEB_STATE = ['name', 'speech', 'timers', 'alarm', 'memo', 'todo', 'cal', 'meds']; // 웹엔 메일·드라이브·구글 계정 줄이 없다
function ctx(ui, q, feel, lang) {
  const o = ui && typeof ui === 'object' ? ui : {}, en = lang === 'en'; // 상태 줄은 기기와 같은 것(ai.mjs stateLines·weatherLine: 남이 쓴 글의 < > 는 바꾼다)
  const l = [en ? 'This is the web screen (a browser): there is no terminal, device info, mail, Drive, music, photos or body movement (those work on the robot device). For such requests, add no tag and briefly say so.' : '여기는 웹 화면(브라우저)이야: 터미널·기기 정보·메일·드라이브·음악·사진·몸 움직이기는 없어(로봇 기기에서 돼). 그런 부탁엔 태그 없이 짧게 그렇다고 말해.'];
  if (o.card) l.push(`${en ? 'Open panel' : '열린 판'}: ${clip(o.card)}`);
  if (o.weather) l.push(weatherLine(o, q, lang));
  l.push(...stateLines(o, lang, WEB_STATE));
  const f = (feel || []).filter(x => Date.now() - x.at < 3 * 864e5).map(x => x.t).join(', '); if (f) l.push((en ? 'Recent user mood and health: ' : '최근 사용자 기분·몸 상태: ') + f);
  return (en ? 'Current state:\n' : '지금 상태:\n') + l.map(x => '- ' + x).join('\n');
}

// 답의 할 일 정리(기기 srv/chat.mjs finish 를 줄인 것): 웹에 없는 일은 빼고, 그 말을 안 했으면 빼고, 기억은 여기서 한다
function finish(r, q, lang) {
  let acts = oneShot(r.acts, q, lang).map(a => a.type === 'memo' && !a.arg.includes('|') ? { type: 'note', arg: a.arg } : a) // 웹 메모는 화면 메모장에(기기는 "문서|…"면 드라이브)
    .filter(a => (ACTS.has(a.type) || a.type === 'note') && !(a.type === 'open' && NOCARD.test(a.arg)) && saidOk(a, q, lang, a.type === 'note' ? 'memo' : a.type));
  acts = lastOpen(stepVol(notInRoutine(acts, q, lang), q, lang));
  const WAIT = a => a.type === 'search' || a.type === 'pc', job = acts.find(WAIT); acts = [...acts.filter(a => !WAIT(a)), ...(job ? [job] : [])]; // 기다리는 일(검색·컴퓨터 일)은 하나만 맨 끝에
  const shown = acts.filter(a => !['remember', 'forget', 'feel'].includes(a.type));
  return { text: r.text, emo: r.emo, ...(r.emos ? { emos: r.emos } : {}), act: shown.find(a => a.type === 'search' || a.type === 'pc') || shown[0] || null, acts: shown, mem: acts };
}

async function talk(db, email, q, ui, run, reqLang) { // reqLang: 요청이 보낸 언어(없으면 계정 설정 -> 'ko')
  const [past, mem, feel, setup] = await Promise.all([recent(db, email), getData(db, email, '_mem'), getData(db, email, '_feel'), getData(db, email, 'setup')]);
  const lang = langOf(reqLang, setup?.lang), x = X(lang), en = lang === 'en';
  const messages = [...past, { role: 'user', content: q }], base = ctx(ui, q, feel, lang);
  const ai = extra => chat(run, messages, extra, { mem: memText(mem), bot: setup?.bot, lang, smart: x.HARD.test(messages.filter(m => m.role === 'user').slice(-2).map(m => m.content).join('\n')) });
  let r = await ai(base);
  if (!r.acts.length && x.PROMISE.test(r.text)) r = await ai(`${base}\n\n${en ? '(Important: if you say you will look something up yourself, you must attach <search>query</search> at the end of the reply.)' : '(중요: 직접 찾겠다고 말할 거면 답 끝에 <search>검색어</search> 를 꼭 붙여.)'}`);
  else if (!r.acts.length && x.DOSAY.test(r.text) && !/[?？]\s*$/.test(r.text)) r = await ai(`${base}\n\n${en ? `(Important: if you say you will do something like "${r.text.slice(0, 80)}", you must attach that job as the right tag at the end of the reply. Nothing happens without a tag.)` : `(중요: "${r.text.slice(0, 80)}"처럼 한다고 말할 거면 그 일을 알맞은 태그로 답 끝에 꼭 붙여. 태그 없이는 아무 일도 안 돼.)`}`);
  const prev = past.findLast(m => m.role === 'assistant')?.content || ''; // 로봇이 "…알려 드릴까요?" 하고 "응" 하면 그 일을 태그로
  const yes = x.offer.test(prev) && q.length < 20 && x.agree.test(q.trim());
  if (yes && !r.acts.length) r = await ai(`${base}\n\n${en ? `(Important: the user said yes to your suggestion "${prev.slice(-120)}". Do that job now with the right tag.)` : `(중요: 사용자가 네 제안 "${prev.slice(-120)}" 에 좋다고 했어. 그 일을 알맞은 태그로 지금 해.)`}`);
  if (x.whatCan.test(q)) r = { ...r, acts: [] }; // "뭐 할 수 있어?"는 말로만
  const out = finish(r, yes ? q + ' ' + prev.slice(-200) : q, lang);
  if (!out.acts.length && r.acts.some(a => DEVICE.test(a.type))) Object.assign(out, { text: en ? 'That only works on the robot device. Here I can help with chat, to-dos, events, reminders and search.' : '그건 로봇 기기에서만 할 수 있어요. 여기서는 대화, 할 일, 일정, 알림, 검색을 도와 드릴게요.', emo: 'sad', act: null }); // "확인해 볼게요"만 하고 끝나지 않게
  await memDo(db, email, out.mem); delete out.mem;
  return out;
}

async function search(db, email, q, ui, run, reqLang) { // 말로 한 검색: 네이버(영어는 DuckDuckGo 글자 판) 결과 글 앞부분 -> AI 가 1~2문장으로
  const setup = await getData(db, email, 'setup'), lang = langOf(reqLang, setup?.lang), en = lang === 'en';
  q = String(q || '').slice(0, 100); if (!q) throw new Error(en ? 'Tell me what to search for' : '무엇을 찾을지 말해 주세요');
  const h = await fetch((en ? DDG : NAVER) + encodeURIComponent(q), { headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36', 'accept-language': en ? 'en-US,en;q=0.9' : 'ko' }, signal: AbortSignal.timeout(8000) }).then(r => r.text()).catch(() => '');
  const txt = htmlText(h, 2200, lang), [past, mem] = await Promise.all([recent(db, email), getData(db, email, '_mem')]);
  const r = await chat(run, report(past, en ? `Search for ${q}` : `${q} 검색해 줘`, en ? 'Let me look that up.' : '찾아볼게요.', en ? 'Answer my message using the search results (inside <context>). Leave out ads.' : '검색 결과(<참고> 안)로 내 말에 답해 줘. 광고는 빼고.', lang),
    `${ctx(ui, null, null, lang)}\n\n${en ? `You just searched "${q}" on DuckDuckGo. Results text (beginning):\n${txt ? fence(txt, lang) : '(could not fetch)'}` : `방금 "${q}" 를 네이버에서 검색했어. 결과 글(앞부분):\n${txt ? fence(txt, lang) : '(못 가져옴)'}`}\n${X(lang).MORE}`, { mem: memText(mem), bot: setup?.bot, lang });
  const out = finish(r, q, lang); delete out.mem; out.acts = out.acts.filter(a => a.type !== 'search'); out.act = out.acts[0] || null; return out;
}

// ---- 컴퓨터 일(<pc>): ai.avenpa.com 의 Lumi 에게 넘기고(env.PC = 서비스 바인딩, 그쪽 LumiPC) 끝날 때까지(최대 80초) 기다린다.
// 그쪽이 한 말은 그쪽이 대화에 남긴다. 여기서 만든 말(연결 안 됨 등)만 여기서 남긴다. from: 'web' | 'dev'(로봇)
const PCERR_EN = { 'no account': 'Open Lumi once at ai.avenpa.com and connect Bot Link on your computer, and I can do computer jobs too.', 'no computer': 'No computer is connected right now. Please turn on Bot Link on your computer.',
  'a task is running': 'Another job is running on the computer. Please tell me again when it is done.', 'monthly limit': "You have used up this month's AI allowance." };
const PCERR = { 'no account': 'ai.avenpa.com 에서 Lumi 를 한 번 열고 컴퓨터에 Bot Link 를 연결하면 컴퓨터 일도 할 수 있어요.', 'no computer': '지금 연결된 컴퓨터가 없어요. 컴퓨터에서 Bot Link 를 켜 주세요.',
  'a task is running': '컴퓨터에서 다른 일을 하는 중이에요. 끝나면 다시 말해 주세요.', 'monthly limit': '이번 달 AI 사용량을 다 썼어요.' };
export async function pcJob(env, email, q, from = 'web', reqLang) { // reqLang: 요청이 보낸 언어(없으면 계정 설정 -> 'ko')
  const lang = langOf(reqLang, reqLang ? null : (await getData(env.DB, email, 'setup'))?.lang), en = lang === 'en';
  q = String(q || '').trim().slice(0, 600); if (!q) throw Object.assign(new Error(en ? 'Tell me what to do' : '무엇을 할지 말해 주세요'), { status: 400 });
  if (!env.PC) return { text: en ? 'Computer jobs are not ready yet.' : '컴퓨터 일은 아직 준비 중이에요.', emo: 'sad' };
  const say = async (text, emo) => { await logAdd(env.DB, email, 'assistant', text); return { text, emo }; };
  const t = await env.PC.task(email, q, from);
  if (t.error) return say((en ? PCERR_EN : PCERR)[t.error] || (en ? 'I could not hand the job to your computer. Please try again in a moment.' : '컴퓨터에 일을 넘기지 못했어요. 잠시 뒤에 다시 해 주세요.'), 'sad');
  const w = await env.PC.wait(email, t.id, 80e3);
  if (w.status === 'wait_ok') return say(en ? `Please check in Lumi at ai.avenpa.com whether I may do "${String(w.ask || '').slice(0, 80)}" on your computer.` : `컴퓨터에서 "${String(w.ask || '').slice(0, 80)}" 해도 될지 ai.avenpa.com 의 Lumi 에서 확인해 주세요.`, 'curious');
  if (w.status === 'done') return w.text ? { text: w.text.slice(0, 600), emo: 'happy' } : say(en ? 'All done on your computer.' : '컴퓨터에서 다 했어요.', 'happy');
  if (['running', 'wait_dev'].includes(w.status)) return say(en ? 'Still working on it on your computer. I will leave a note in our chat when it is done.' : '컴퓨터에서 아직 하고 있어요. 끝나면 대화에 남겨 둘게요.', 'determined');
  return w.text ? { text: w.text.slice(0, 600), emo: 'sad' } : say(en ? 'I could not finish the computer job.' : '컴퓨터 일을 끝내지 못했어요.', 'sad');
}

// ---- 로봇 맞추기(/api/dev/sync, 로봇이 30초마다): 로봇이 보낸 대화를 넣고, 로봇이 마지막으로 받은 뒤 다른 데서 생긴 대화를 돌려준다.
// 앱 데이터·기억(_mem)은 이름마다 나중에 바뀐 쪽이 이긴다: 로봇은 {at: 파일 바뀐 때, json?: 바뀌었으면 내용}을 보내고, 서버 것이 더 새로우면 받는다
const SYNCED = /^(todo|cal|timers|setup|alarms|memo|meds|_mem|_reset|_persona)$/; // _persona: 이 사용자만의 루미(로봇 srv/heart.mjs·ai.avenpa.com worker/persona.js 가 같이 쓰는 상태, 나중에 바뀐 쪽이 이긴다)
// 기억(_mem)은 줄 단위로 합친다. 로봇이 보낸 목록 R, 서버 목록 S, base = 로봇이 마지막으로 맞춘 서버 때(옛 로봇은 없음),
// gone = 서버 쪽에서 지운 줄(_memgone), reset = 사용자가 처음부터 다시 한 때. S 에서 R 에 없는 줄은 base 뒤에 생긴 것만 남기고(로봇이 지운 것),
// R 에서 S 에 없는 줄은 서버가 그 줄을 지운 적이 없고 다시 시작한 뒤에 생긴 것만 더한다. base 가 없으면 S 는 그대로 두고 더하기만 한다
export function mergeMem(S, R, base, gone, reset = 0) {
  const s = (Array.isArray(S) ? S : []).filter(m => m?.t), r = (Array.isArray(R) ? R : []).filter(m => m?.t), inR = new Set(r.map(m => m.t)), inS = new Set(s.map(m => m.t));
  const g = new Map((Array.isArray(gone) ? gone : []).map(x => [x.t, x.at]));
  const keep = s.filter(m => inR.has(m.t) || !base || +m.at > base), add = r.filter(m => !inS.has(m.t) && !(g.get(m.t) >= +m.at) && +m.at > reset).map(m => ({ t: String(m.t).slice(0, 120), at: +m.at || Date.now(), k: m.k || 'l' }));
  return { list: [...keep, ...add], dropped: s.filter(m => !keep.includes(m)).map(m => m.t) };
}
export async function devSync(db, email, b) {
  const since = Math.max(0, +b?.since || 0), mine = (Array.isArray(b?.msgs) ? b.msgs : []).slice(-50);
  for (const m of mine) if ((m?.role === 'user' || m?.role === 'assistant') && Number.isFinite(+m.at)) await logAdd(db, email, m.role, m.content, m.nudge, 'dev', Math.min(+m.at, Date.now()));
  const out = {};
  for (const [name, v] of Object.entries(b?.data && typeof b.data === 'object' ? b.data : {})) {
    if (!SYNCED.test(name)) continue;
    const at = Math.min(+v?.at || 0, Date.now()), row = await db.prepare('SELECT json, at FROM data WHERE email = ?1 AND name = ?2').bind(email, name).first();
    if (name === '_reset') { if (row && row.at > at) out[name] = { at: row.at, json: row.json }; continue; } // 로봇은 받기만: 사용자가 처음부터 다시 했으면 로봇도 대화·기억을 지운다
    if (name === '_mem' && typeof v?.json === 'string' && v.json.length <= MAXDATA) { // 줄 단위로 합쳐서 양쪽에 같은 목록
      let R; try { R = JSON.parse(v.json); } catch { continue; }
      const [g, rs] = await Promise.all([getData(db, email, '_memgone'), getData(db, email, '_reset')]), S = row ? JSON.parse(row.json) : [];
      const m = mergeMem(S, R, Math.min(+v.base || 0, Date.now()), g, rs?.at || 0), now = Date.now();
      await putData(db, email, '_mem', m.list); await gone(db, email, m.dropped);
      out[name] = { at: (await db.prepare('SELECT at FROM data WHERE email = ?1 AND name = ?2').bind(email, name).first())?.at || now, json: JSON.stringify(m.list) };
      continue;
    }
    if (typeof v?.json === 'string' && v.json.length <= MAXDATA && at > (row?.at || 0)) { try { JSON.parse(v.json); await db.prepare('INSERT INTO data (email, name, json, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email, name) DO UPDATE SET json = ?3, at = ?4').bind(email, name, v.json, at).run(); continue; } catch {} }
    if (row && row.at > at) out[name] = { at: row.at, json: row.json };
  }
  const top = (await db.prepare('SELECT MAX(id) AS id FROM msgs WHERE email = ?1').bind(email).first())?.id || 0;
  const { results } = await db.prepare(`SELECT id, at, role, content, nudge, src FROM msgs WHERE email = ?1 AND id > ?2 AND src != 'dev' AND role IN ('user', 'assistant') ORDER BY id DESC LIMIT ?3`).bind(email, since, since ? 200 : 30).all(); // 처음이면 최근 30개만
  const msgs = results.reverse().flatMap(m => { const content = plainOf(m.content); return content ? [{ at: m.at, role: m.role, content, ...(m.nudge ? { nudge: 1 } : {}), src: m.src || 'web' }] : []; });
  return { last: top, msgs, data: out };
}

export async function webApi(req, env, email, run) {
  const u = new URL(req.url), p = u.pathname, db = env.DB, post = req.method === 'POST';
  const hl = [u.searchParams.get('lang'), req.headers.get('x-lang'), req.headers.get('x-lumi-lang')].find(v => v === 'en' || v === 'ko'); // 쿼리·헤더가 보낸 언어(없으면 undefined)
  const body = async (max = 32e3) => { const t = await req.text(); if (t.length > max) throw Object.assign(new Error(hl === 'en' ? 'Too big' : '너무 커요'), { status: 413 }); return t; };
  try {
    if (p === '/api/history' && !post) return json(await history(db, email, +u.searchParams.get('before') || Infinity));
    const d = /^\/api\/data\/(\w+)$/.exec(p);
    if (d) { if (!DATA.test(d[1])) return json({ error: 'not found' }, 404);
      if (!post) { const v = await getData(db, email, d[1]); return v == null ? json({}, 404) : json(v); }
      const t = await body(MAXDATA); try { JSON.parse(t); } catch { return json({ error: 'json' }, 400); } await putData(db, email, d[1], t); return json({ ok: true }); }
    if (p === '/api/chat' && post) {
      const j = JSON.parse(await body()), m = Array.isArray(j.messages) ? j.messages : [], q = String(m.at(-1)?.role === 'user' ? m.at(-1).content : '').trim().slice(0, 300);
      const rl = [j.lang, j.ui?.lang, hl].find(v => v === 'en' || v === 'ko');
      if (!q) return json({ error: rl === 'en' ? 'No question' : '질문이 없어요' }, 400);
      const r = await talk(db, email, q, j.ui, run, rl); await logAdd(db, email, 'user', q); await logAdd(db, email, 'assistant', r.text); return json(r);
    }
    if (p === '/api/pc' && post) { const j = JSON.parse(await body()); return json(await pcJob(env, email, j.q, 'web', [j.lang, j.ui?.lang, hl].find(v => v === 'en' || v === 'ko'))); }
    if (p === '/api/search' && post) { const j = JSON.parse(await body()), r = await search(db, email, j.q, j.ui, run, [j.lang, j.ui?.lang, hl].find(v => v === 'en' || v === 'ko')); await logAdd(db, email, 'assistant', r.text); return json(r); }
    if (p === '/api/stt' && post) { const b = new Uint8Array(await req.arrayBuffer()); if (b.length > 4e6) return json({ error: hl === 'en' ? 'Too long' : '너무 길어요' }, 413); return json(await stt(run, b, hl ?? langOf((await getData(db, email, 'setup'))?.lang))); }
    if (p === '/api/tts' && post) { const j = JSON.parse(await body(4e3)); return json(await tts(run, String(j.text || '').slice(0, 300), langOf(j.lang, hl, (await getData(db, email, 'setup'))?.lang))); }
    if (p === '/api/think' && post) return json({}); // 혼자 생각하기는 아직 기기에서만(웹은 일정·약·매일 할 일 알림만)
  } catch (e) { const m = String(e.message || e); return json({ error: !e.status && /D1_|SQLITE|no such (?:table|column)|constraint|binding|is not a function|Cannot read|undefined/i.test(m) ? (hl === 'en' ? 'Please try again in a moment' : '잠시 뒤에 다시 해 주세요') : m.slice(0, 200) }, e.status || 500); } // 데이터베이스·런타임 오류 글은 밖에 안 보인다(사용량 한도 같은 안내 글은 그대로)
  return null;
}
