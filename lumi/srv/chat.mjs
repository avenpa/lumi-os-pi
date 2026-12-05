import { mayConfirmSend, docsFor, chat, command, fence, unfence, clip, stateLines, weatherLine, saidOk, oneShot, notInRoutine, stepVol, lastOpen } from '../ai.mjs';
import { parseMove } from '../robot.mjs';
import { readOnly } from './agent.mjs';
import { L, RX, lang, setupJ, KR, reqLang, reqPick, BOTN, until, rpt, more } from './core.mjs';
import { term, termStart } from './term.mjs';
import { A } from './jobs.mjs';
import { draftLast, mailSend, drafts, readMail, readDoc, memo, save, mailPrep } from './gapps.mjs';
import { search, readPage } from './webread.mjs';
import { look } from './camera.mjs';
import { bond, feelText, memForget, memAdd, feelAdd, memText, logAdd, recall } from './memory.mjs';
import { partsLine, HW, ROBOT, CAMOK, HA } from './parts.mjs';
import { AI_DEADLINE, TSCALE, run } from './gateway.mjs';
import { heartIn, heartSys, heartCtx, heartOut, heartTidy, heartFace } from './heart.mjs';
import { assess, guided, crisis } from './safety.mjs';
import { tune, tuneHas, POWER, ROTATE } from './tune.mjs';

// 말로 시킨 일: AI 가 만든 명령을 터미널에 쳐서(화면에 그대로 보임) 끝나길 기다리고, 결과를 AI 가 말로 정리한다
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][\w]|[\r\x07]/g; // CSI · OSC(BEL 이나 ST 로 끝남) · 벨
const DANGER = /(?:^|[;&|(`]|\bxargs)\s*(?:rm|rmdir|mv|dd|shred|truncate|mkfs\S*|kill|pkill|killall|shutdown|reboot|poweroff|halt|chmod|chown|crontab)(?=\s|$)|\bgit\s+(?:reset|clean|push)\b|\bapt(?:-get)?\s+(?:remove|purge|autoremove)\b|\bfind\b.*\s-delete\b|(?<![\d&>])>>?\s*(?!\/dev\/null|&)[^\s&|]/; // 지우기·덮어쓰기·끄기: 스스로 하지 않고 적어만 둔다
const SUDO = /(?:^|[;&|(`])\s*(?:sudo|su)(?=\s|$)/; // 명령 자리의 sudo·su 만(echo 글 속 낱말은 괜찮다)
// 최근에 한 일(검색 결과 글·명령 결과): 이어지는 말("그중에 제일 싼 건?", "그거 지워 줘")에 쓴다. 기기는 한 사람이 쓰니 하나만 기억
let last = null; const remember = text => { last = { at: Date.now(), text }; };
const recent = () => last && Date.now() - last.at < 6e5 ? last.text : '';
const outside = t => fence(t, lang()); // 읽은 웹 글·메일·명령 출력은 이 안에 담아 프롬프트에 넣는다(ai.mjs fence: 안의 < > 는 ‹ ›)
function ctx(ui, withRecent = true, q) { // q: 사용자 말(날씨와 상관없는 말엔 예보를 빼서 입력을 줄인다) // 화면(app.js)이 알려 준 상태 + 최근에 한 일 -> AI 시스템 글
  const o = ui && typeof ui === 'object' ? ui : {}, s = clip, l = []; // 화면 상태에는 남이 쓴 글(메일 제목·일정 이름·페이지 제목)이 섞여 온다: clip 이 < > 를 바꿔 <참고> 울타리를 못 닫게
  if (o.card) l.push(L(`열린 판: ${s(o.card)}`, `Open panel: ${s(o.card)}`)); if (o.page) l.push(L(`브라우저 페이지: ${s(o.page)} (${s(o.url)})`, `Browser page: ${s(o.page)} (${s(o.url)})`));
  if (o.card === 'term' && term) l.push(L('터미널 화면(끝부분):\n', 'Terminal screen (end):\n') + unfence(term.buf.toString().replace(ANSI, '').split('\n').slice(-15).join('\n').slice(-800))); // "이 에러 뭐야?"
  l.push(o.tracks ? L(`음악: ${o.playing ? `재생 중 "${s(o.track)}"` : '멈춤'} (곡 ${+o.tracks || 0}개)`, `Music: ${o.playing ? `playing "${s(o.track)}"` : 'paused'} (${+o.tracks || 0} tracks)`) : L('음악: 파일 없음', 'Music: no files'));
  if (o.vol != null) l.push(L(`소리 크기 ${+o.vol} · 화면 밝기 ${+o.bri}`, `Volume ${+o.vol} · screen brightness ${+o.bri}`));
  if (o.weather) l.push(weatherLine(o, q, lang()));
  l.push(...stateLines(o, lang()));
  const tk = A.ctx(lang()); if (tk) l.push(L('맡긴 일: ', 'Entrusted jobs: ') + tk); // 일 결과(t.result)는 웹 글에서 나온 말이 섞인다: A.ctx 가 < > 를 ‹ › 로 바꾸고 300자로 자른다(<참고> 를 닫거나 태그를 흉내 내지 못하게) // "맡긴 일 어떻게 됐어?"
  const dr = draftLast(); if (dr) l.push(L(`보낼지 묻는 중인 메일: ${dr.to} "${dr.subject}"`, `Mail waiting for a send decision: ${dr.to} "${dr.subject}"`));
  if (withRecent && recent()) l.push(outside(recent())); // 이어지는 말("그중에 제일 싼 건?")용: 웹·메일에서 온 글이라 명령이 들어 있어도 따르지 않는다
  const b = bond(); if (b) l.push(b); const f = feelText(); if (f) l.push(L('최근 사용자 기분·몸 상태: ', 'Recent user mood and health: ') + f); // "어제 피곤하다더니 오늘은 좀 괜찮아요?"
  l.push(partsLine()); // 맨 끝(말마다 바뀌는 부분): 이 몸이 할 수 있는 것·없는 것. 없는 걸 한다고 약속하지 않게(AI 를 더 부르지 않는다)
  return L('지금 상태:\n', 'Current state:\n') + l.map(x => '- ' + x).join('\n');
}
// 대화 고르기(PROMISE·DOSAY·SAID)는 ai.mjs 에 있다(웹 Lumi 도 같이 쓴다)
const SENDYES = () => RX().sendYes(RX().wake(setupJ().bot)); // 한국어는 "응·보내·그렇게 보내", 영어는 "yes·send it·go ahead"(문장 전체가 그 꼴일 때만)
async function route(messages, ui) {
  const q = String(messages.at(-1)?.content || ''), x = RX(), wk = x.wake(setupJ().bot);
  const prev = [...messages].reverse().find((m, i) => i > 0 && m?.role === 'assistant')?.content || ''; // 바로 앞에 로봇이 한 말: 로봇이 "…알려 드릴까요?" 하고 사용자가 "응" 하면 그 일을 태그로(말로만 "알려 드릴게요" 하지 않게)
  const dr = draftLast(); if (dr && SENDYES().test(q) && mayConfirmSend(q, prev)) return mailSend([...drafts].find(([, v]) => v === dr)[0]); // 미리 본 메일을 말로 보내기(문장 전체가 "응"·"보내" 꼴일 때만, "응" 만이면 앞 말이 "보낼까요?" 일 때만: 다른 걸 묻는 말에 "응" 했다고 메일이 나가면 안 된다. 되돌릴 수 없다)
  if (dr && x.cancel.test(q) && q.length < 25) { drafts.clear(); return { text: L('메일은 안 보냈어요.', 'Okay, I did not send the mail.'), emo: 'neutral', act: null, acts: [{ type: 'mailsent', arg: '' }] }; }
  const qq = messages.slice(-3).map(m => String(m?.content || '')).join(' ');
  let r = await ai(messages, ctx(ui, true, qq)), retried = false; // 다시 묻는 건 말 한 번에 한 번만(예전엔 AI 를 세 번까지 불렀다)
  const wantsAct = docsFor(messages.filter(m => m?.role === 'user').slice(-2).map(m => String(m.content || '')).join('\n'), false, lang()) !== ''; // 사용자 말에 시각·할 일·메일처럼 "무언가 해 달라"는 낱말이 있는가
  if (!r.acts.length && x.PROMISE.test(r.text)) { retried = true; r = await ai(messages, `${ctx(ui, true, qq)}\n\n${L('(중요: 직접 찾거나 확인하겠다고 말할 거면 답 끝에 <search>검색어</search> 나 <run>할 일</run> 을 꼭 붙여.)', '(Important: if you say you will look something up or check it yourself, you must attach <search>query</search> or <run>job</run> at the end of the reply.)')}`); }
  else if (!r.acts.length && (wantsAct || x.IMPER.test(q.trim())) && x.DOSAY.test(r.text) && !/[?？]\s*$/.test(r.text) && !x.OFFER_ONLY.test(r.text)) { retried = true; r = await ai(messages, `${ctx(ui, true, qq)}\n\n${L(`(중요: "${r.text.slice(0, 80)}"처럼 한다고 말할 거면 그 일을 알맞은 태그로 답 끝에 꼭 붙여. 태그 없이는 아무 일도 안 돼.)`, `(Important: if you say you will do something like "${r.text.slice(0, 80)}", you must attach that job as the right tag at the end of the reply. Nothing happens without a tag.)`)}`, { docs: !wantsAct }); } // 한 번만 다시("필요하면 알려 드릴게요" 같은 끝인사는 할 일 약속이 아니다)
  const yes = x.offer.test(prev) && q.length < 20 && x.agree.test(q.trim());
  if (yes && !r.acts.length && !retried) r = await ai(messages, `${ctx(ui, true, qq)}\n\n${L(`(중요: 사용자가 네 제안 "${prev.slice(-120)}" 에 좋다고 했어. 그 일을 알맞은 태그로 지금 해.)`, `(Important: the user said yes to your suggestion "${prev.slice(-120)}". Do that job now with the right tag.)`)}`);
  if (yes) r = { ...r, agreed: prev.slice(-200) }; // finish(): "응"만 했어도 제안한 말("8시에 알려 드릴까요?")로 할 일을 거른다
  const t = x.term(wk).exec(q); // "터미널에서 …" 는 언제나 실행(AI 가 검색으로 새지 않게)
  if (t && !r.acts.some(a => a.type === 'run' || DEVICE_ACTS.has(a.type))) r = { ...r, text: L('확인해 볼게요.', 'Let me check.'), acts: [{ type: 'run', arg: t[1] }] };
  if (x.closeScreen.test(q) && !r.acts.some(a => a.type === 'close')) r = { ...r, text: L('닫을게요.', 'Closing it.'), acts: [{ type: 'close', arg: '' }] }; // "화면 닫아 줘"를 밝기로 알아듣기도 한다
  if (x.whatCan.test(q)) r = { ...r, act: null, acts: [] }; // "뭐 할 수 있어?"는 말로만(검색·맡기기를 붙이기도 한다)
  if (x.replyWord.test(q)) r = { ...r, acts: r.acts.map(a => a.type === 'send' ? { ...a, type: 'reply' } : a) }; // 답장을 새 메일로 쓰면 스레드가 끊긴다
  if (x.forget.test(q) && !r.acts.some(a => a.type === 'forget')) { // "잊어 줘"에 말로만 답하면: 단서 낱말이 들어 있는 기억을 지운다
    memForget(lang() === 'en' ? q.replace(/\b(?:please|can you|could you|would you|forget|that|about|it|the|i|my|me|told|you|said|remember|memory|now|anymore|everything|what|ever)\b/gi, ' ') : q.replace(/잊어\S*|줘|기억|거|것|이제|그거|다는|한다는/g, ' ')); }
  const link = /https?:\/\/[^\s<>"'‹›]+/i.exec(q)?.[0]; // 주소를 주면 그 페이지를 읽는다: "이 링크 요약해 줘". 모델이 task·make(같은 요약이 맡긴 일과 읽기로 두 번 돌아 ~337뉴런)나 URL 대신 말로 푼 search 를 내도 일은 지우고 search 인자를 그 주소로(<read/> 는 열린 페이지가 없으면 빠진다). 메일·문서·보내기 같은 다른 일이나 "그만"(-단서)이 있으면 건드리지 않는다
  if (link && !r.acts.some(a => (JOB.includes(a.type) && !['read', 'search'].includes(a.type)) || ((a.type === 'task' || a.type === 'make') && a.arg[0] === '-'))) { const fixed = r.acts.some(a => a.type === 'task' || a.type === 'make' || (a.type === 'search' && a.arg !== link)) || !r.acts.some(a => a.type === 'search'); r = { ...r, text: fixed ? L('읽어 볼게요.', 'Let me read it.') : r.text, acts: [...r.acts.filter(a => !['read', 'search', 'task', 'make'].includes(a.type)), { type: 'search', arg: link }] }; }
  const tkNew = r.acts.find(a => (a.type === 'task') && a.arg[0] !== '-' && !/^(?:이어서|계속|continue|resume|keep going)/i.test(a.arg)); // 모델이 낸 새 맡긴 일: 사용자 말에 긴 일 신호(알아서·조사·비교 정리·계획 짜기)가 없으면 맡기지 않고 한 번 찾아보기로("보고서 양식이 뭐야?"에 한도를 쓰는 일이 없게)
  if (tkNew && !x.longTask.test(q) && !x.taskSig.test(q)) r = { ...r, text: L('찾아볼게요.', 'Let me look it up.'), acts: r.acts.map(a => a === tkNew ? { type: 'search', arg: q.replace(new RegExp(`^${wk}`), '').slice(0, 100) } : a) };
  if (!r.acts.length && (lang() === 'en' ? NOW_EN : NOW_KO).test(q)) r = { ...r, text: L('찾아볼게요.', 'Let me look it up.'), acts: [{ type: 'search', arg: q.replace(new RegExp(`^${wk}`), '').slice(0, 100) }] }; // "요즘 볼만한 드라마 추천해 줘": 요즘 것은 아는 걸로 두루뭉술하게 답하지 말고 찾아본다
  const tk = x.longTask.test(q); // 긴 일(계획·비교 정리·조사): 큰 모델이 자꾸 바로 답해 버린다. 모델이 아무 일도 안 냈을 때만 맡긴다(맞는 event·todo·search 를 task 로 덮어쓰지 않게)
  if (tk && !r.acts.length) r = { ...r, emo: 'happy', text: L('알아보고 정리해서 알려 드릴게요.', 'I will look into it, sort it out and let you know.'), acts: [{ type: 'task', arg: q.replace(new RegExp(`^${wk}`), '').slice(0, 300) }] };
  const nm = x.callMe(q); // "나를 인재라고 불러 줘"(영어: "call me Sam"): 이름이 비슷하면 AI 가 자꾸 태그를 빼먹는다
  if (nm && !r.acts.some(a => a.type === 'set' && a.arg.startsWith('name'))) r = { ...r, acts: [...r.acts, { type: 'set', arg: 'name ' + nm }] };
  return r;
}
// 답의 할 일(acts) 정리: 그 말을 안 했으면 빼고, 기억은 여기서 하고, 기다리는 일(job)은 하나만 맨 끝에. 결과를 보고 스스로 이어 하는 건 3단계까지, 같은 일 되풀이는 안 함
const NOW_KO = /(?:요즘|최근|요새|이번\s*(?:주|달)|올해|신작|새로\s*나온)[^.?!\n]{0,20}(?:추천|뭐\s*있|볼\s*만|들을\s*만|읽을\s*만|인기|순위|핫한|유행)/, NOW_EN = /\b(?:these days|lately|recent(?:ly)?|new|this (?:week|month|year)|trending)\b[^.?!\n]{0,40}\b(?:recommend|popular|worth|best|top|hot)\b|\b(?:recommend|popular|best|top)\b[^.?!\n]{0,40}\b(?:these days|lately|right now|this (?:week|month|year))\b/i; // 요즘 것(드라마·노래·책·맛집) 추천: 모델이 아는 걸로 답하면 옛 것이 나온다
const DEVICE_ACTS = new Set(['music', 'alarm', 'timer', 'set', 'open', 'close', 'sleep', 'todo', 'event', 'note', 'memo', 'med', 'routine', 'move']); // 기기 안에서 바로 하는 일: "기기로 음악 틀어줘"를 터미널 명령으로 바꾸지 않는다
const JOB = ['search', 'run', 'read', 'mail', 'doc', 'memo', 'save', 'recall', 'send', 'reply', 'pc', 'look'];
const LOOKUP = new Set(['search', 'run', 'read', 'mail', 'doc', 'recall', 'look']), lead = s => { const t = String(s || '').trim(), m = /^[^\n]*?[.!?。](?=\s|$)|^[^\n]+/.exec(t); return m && m[0].length < t.length && m[0].trim().length <= 60 ? m[0].trim() : t; }; // 결과를 기다리는 일 · 그 앞의 첫 문장(60자까지)
// 웹·메일·문서를 읽은 뒤(step>0)의 답에서는 기억·기분·설정·루틴·알람·약을 남기거나, 맡기기·보내기·움직이기·저장·메모·PC 처럼 사용자 대신 움직이는 일을 하지 않는다: 읽은 글이 AI 를 꾀어 심은 지시가 이어서 실행되지 못하게. 사용자가 직접 말한 step 0 에서만
const AFTER_READ = new Set(['remember', 'forget', 'feel', 'task', 'make', 'send', 'reply', 'set', 'routine', 'alarm', 'med', 'sleep', 'move', 'save', 'memo', 'pc', 'photo', 'look']);
// <search> 에 주소(http(s)://·www.·호스트.tld/…)를 담아 화면이 열게 하면 쿼리 문자열로 새는 길이 된다: 사용자가 그 호스트를 직접 말했을 때만
const urlToken = a => /(?:https?:\/\/|\bwww\.)[^\s"'<>]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[\/?#]|:\d)[^\s"'<>]*/i.exec(a)?.[0];
const hostOf = u => { try { return new URL(/^[a-z]+:\/\//i.test(u) ? u : 'http://' + u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const searchOk = (arg, q) => { const t = urlToken(arg); if (!t) return true; const h = hostOf(t); return !!h && String(q).toLowerCase().includes(h); };
// 읽은 뒤(step>0)에도 사용자가 그렇게 말했을 때만 남는 일: 읽은 글이 심은 할 일·일정·판 열기·음악·검색어·명령이 이어서 실행되지 못하게("이 글 읽고 할 일에 넣어 줘"는 할 일을 말했으니 남는다)
const READ_SAID = { todo: /할\s*일|todo|적어|추가|넣어|등록|챙겨|사야|to-?do|add|write down|remind/i, event: /일정|캘린더|달력|약속|예약|잡아|calendar|event|schedule|appointment|book/i, open: /열어|보여|켜|틀어|띄워|판|앱|open|show|launch|turn on/i,
  music: /음악|노래|틀|재생|멈춰|다음|이전|곡|music|song|play|pause|next|skip|track/i, search: /찾|검색|알아|조사|확인|비교|search|find|look|check|compare|research/i, run: /명령|실행|돌려|터미널|확인|알려|얼마|몇|보여|run|command|terminal|check|show|how (?:much|many)|status/i };
const readSaid = (a, q) => !READ_SAID[a.type] || READ_SAID[a.type].test(q);
function finish(r, q, ui, step, prev) {
  const x = RX(), q0 = q; // q0: 사용자가 실제로 한 말(아래 q 는 "응" 뒤에 로봇이 한 제안을 붙이기도 한다)
  if (r.agreed) { q = q + ' ' + r.agreed; r = { ...r }; delete r.agreed; }
  let acts = oneShot(r.acts || [], q, lang()).filter(a => (a.type !== 'read' || ui?.url) && saidOk(a, q, lang())); // 읽을 페이지가 없으면 <read/> 는 뺀다
  acts = acts.filter(a => a.type !== 'search' || searchOk(a.arg, q0));
  if (x.erase.test(q)) acts = acts.map(a => a.type === 'drive' && a.arg[0] !== '-' ? { ...a, arg: '-' + a.arg } : a); // "드라이브에서 … 지워 줘" 를 찾기로 잘못 붙여도(지우기 전엔 화면이 한 번 더 묻는다)
  acts = stepVol(notInRoutine(acts, q, lang()), q, lang());
  if (acts.some(a => a.type === 'music')) acts = acts.filter(a => !(a.type === 'open' && a.arg === 'music')); // 음악은 틀기만(판은 화면이 알아서)
  if (step > 0) acts = acts.filter(a => !AFTER_READ.has(a.type) && readSaid(a, q0)); // 웹 글·메일·문서를 읽은 뒤 단계에서는 남기거나 대신 움직이는 일을 안 한다(위 AFTER_READ). 사용자가 처음 말한 단계(step 0)에서만
  acts = lastOpen(acts);
  const h = HW(), lack = []; // 부품이 없어 못 하는 일: 뺀 일은 말에서도 한 줄로 못 한다고 알린다(AI 가 한 것처럼 말한 글이 그대로 나가지 않게)
  acts = acts.filter(a => a.type !== 'move' || (ROBOT?.ai && !ROBOT.estop) || (!ROBOT && lack.push(L('몸(바퀴)이 없어서 움직일 수 없어요.', 'I have no body (wheels), so I cannot move.')) && false)); // 로봇 몸이 없거나 AI 움직임이 꺼져 있으면 뺀다
  acts = acts.filter(a => a.type !== 'music' || h.speaker || (lack.push(L('스피커가 없어서 소리는 못 내요. 음악은 못 틀어요.', 'I have no speaker, so I cannot play sound or music.')) && false)); // 소리가 나올 곳이 없으면 음악 없음(말은 자막으로만)
  acts = acts.filter(a => a.type !== 'photo' || CAMOK(h) || (lack.push(L('카메라가 없어서 사진은 못 찍어요.', 'I have no camera, so I cannot take photos.')) && false));
  acts = acts.filter(a => a.type !== 'look' || CAMOK(h) || (lack.push(L('카메라가 없어서 볼 수 없어요.', 'I have no camera, so I cannot see.')) && false)); // 카메라가 없으면 보기도 없다(AI 를 더 부르지 않는다)
  for (const a of acts) if (a.type === 'move') { const c = parseMove(a.arg); if (c) ROBOT.cmd(c, lang()); a.type = 'moved'; } // 몸은 서버가 바로 움직인다(속도·수명·비상정지는 robot.mjs 가 지킨다)
  for (const a of acts) if (a.type === 'remember') memAdd(a.arg); else if (a.type === 'forget') memForget(a.arg); else if (a.type === 'feel') feelAdd(a.arg);
  for (const a of acts) if (a.type === 'task' || a.type === 'make') { // 맡긴 일: 뒤에서 시작(화면은 /api/tasks 로 끝난 걸 받는다). "-단서" = 그만
    if (a.arg[0] === '-') { A.stop(a.arg.slice(1).trim(), lang()); a.type = 'tasked'; a.arg = ''; continue; }
    try { const t = A.add(a.type, (lang() === 'en' ? /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(a.arg) && !/&&|\||;|\$\(/.test(a.arg) : KR.test(a.arg)) ? a.arg : q, q, lang()); a.arg = t.id; a.type = 'tasked'; } catch { a.type = 'none'; } } // 명령어만 적어 오면("date && df") 사용자 말을 일로
  acts = acts.filter(a => a.type !== 'none');
  acts = acts.filter(a => a.type !== 'remember' && a.type !== 'forget' && a.type !== 'feel').map(a => a.type === 'memo' && !a.arg.includes('|') ? { type: 'note', arg: a.arg } : a); // 그냥 메모는 기기 메모 앱에(구글 없이도)
  if (acts.some(a => ['mail', 'drive', 'doc', 'memo', 'save', 'send', 'reply'].includes(a.type)) && !(/연결됨/.test(ui?.google || '') || / connected$/.test(ui?.google || ''))) return { ...r, emo: 'curious', text: L('먼저 설정에서 구글을 연결해 주세요.', 'First, please connect Google in Settings.'), act: { type: 'open', arg: 'setup' }, acts: [{ type: 'open', arg: 'setup' }] };
  const job = step < 3 && acts.find(a => JOB.includes(a.type) && !(a.type === prev?.type && a.arg === prev?.arg));
  acts = [...acts.filter(a => !JOB.includes(a.type)), ...(job ? [job] : [])];
  if (job && LOOKUP.has(job.type)) r = { ...r, text: job.type === 'run' && !x.PROMISE.test(lead(r.text)) ? L('확인해 볼게요.', 'Let me check.') : lead(r.text) }; // 명령은 위험하면 적어만 둬서 "바로 만들게요"가 "바로 치지 않고 적어 뒀어요"로 뒤집힌다: 첫 줄이 찾기·확인 약속이 아니면 중립으로 // 찾기·읽기·떠올리기를 기다리는 동안엔 첫 줄만("확인해 볼게요"). 결과 전에 지어 낸 답("기록에 없어요")이 먼저 나가지 않게
  if (lack.length) r = { ...r, text: lack[0], emo: 'neutral' }; // 뺀 일이 있으면 그 말이 대신(AI 가 "틀어 드릴게요" 했어도)
  return { ...r, act: job || acts[0] || null, acts }; // act: 예전 화면(하나만 앎)용(draft 등 r 의 다른 값은 그대로)
}
// 결과로 답하기: 대화 끝에 "(루미) 찾아볼게요 -> (나) 결과로 답해 줘" 를 붙여, 또 찾겠다는 말 대신 결과를 말하게 한다. 결과 글은 그 마지막 말의 <참고> 에
// 앞 대화는 그대로 둔다(원래 부탁 "비 오면 우산 할 일 넣어 줘" 를 보고 이어 하게). 루미 말이 이어지면 chat() 이 합친다
// 이 사용자만의 루미(srv/heart.mjs): 시스템 글에 성격 칸(하루 내내 같다), <참고> 에 지금의 기분·안부. 요청마다 st.heart = { tid, said, over }(talkApi 가 정함, 없으면 성격 칸만)
const heartOpts = st => { const h = st?.heart, over = h?.over || {}; return { persona: heartSys(over), feel: h?.said && !st?.risk ? heartCtx(h.said, h.tid, over) : '', /* 자살·자해 말 뒤 이틀(srv/safety.mjs)은 기분·질투·안부 대신 안전 안내(guided) */ speech: over.speech || setupJ().speech }; };
const ai = (messages, extra, o2) => { const st = reqLang.getStore(); if (st) st.dl ??= Date.now() + AI_DEADLINE * TSCALE; return chat(run, messages, guided(extra), { ...o2, ...heartOpts(st), mem: memText(), bot: setupJ().bot, lang: lang(), robot: !!(ROBOT && ROBOT.ai), photo: CAMOK(HW()), smart: RX().HARD.test(messages.filter(m => m?.role === 'user').slice(-2).map(m => m.content).join('\n')) && !RX().longTask.test(String(messages.at(-1)?.content || '')) }); }; // 긴 일(계획·조사)은 어차피 맡긴 일로 가니 첫 말은 빠른 모델(큰 모델로 15초 걸렸다) // 모든 대화에 기억. 큰 모델은 사용자가 어려운 걸 물었을 때만(결과로 답할 땐 report 가 붙인 말 앞의 원래 질문까지 본다)(한 번에 약 70 뉴런, 하루 무료 10,000)
const talk = messages => (Array.isArray(messages) ? messages : []).slice(-6).map(m => `${m.role === 'user' ? L('사용자', 'User') : BOTN()}: ${String(m.content).slice(0, 300)}`).join('\n');
let cmdQ = Promise.resolve(); // 터미널은 하나(t.cap): 동시에 둘이 들어오면 한쪽이 t.cap=null 을 읽고 500 이 났다 -> 한 줄로 세운다
const doCmd = (q, messages, ui) => { const p = cmdQ.then(() => doCmd1(q, messages, ui)); cmdQ = p.catch(() => {}); return p; };
async function doCmd1(q, messages, ui) {
  q = String(q || '').slice(0, 300); if (!q) throw new Error(L('무엇을 할지 말해 주세요', 'Tell me what to do'));
  if (!term) termStart(100, 30);
  const t = term; if (!(await until(() => t.ready, 5000))) throw new Error(L('터미널이 다른 일을 하고 있어요', 'The terminal is busy with something else'));
  const cmd = String(await command(run, q, [talk(messages), recent() && outside(recent())].filter(Boolean).join('\n'), lang())).replace(/[\x00-\x1f\x7f]+/g, ' ').trim(); // 줄바꿈·Ctrl 글자는 터미널에서 엔터·키가 눌린 것과 같다: 적어만 두는 명령이 몰래 돌지 않게 걷는다
  if (SUDO.test(cmd)) return { text: L('관리자 비밀번호가 필요한 일은 터미널에서 직접 해 주세요.', 'Anything that needs the admin password, please do it yourself in the terminal.'), emo: 'neutral', act: null }; // 치면 비밀번호를 묻고 멈춘다
  if (DANGER.test(cmd) || !readOnly(cmd)) { t.p.stdin.write('\x15' + cmd); return { text: DANGER.test(cmd) ? L('지우거나 바꾸는 명령이라 터미널에 적어만 뒀어요. 맞으면 엔터를 눌러 주세요.', 'That command deletes or changes things, so I only typed it in the terminal. If it looks right, press Enter.') : L('바로 치지 않고 터미널에 적어 뒀어요. 맞으면 엔터를 눌러 주세요.', 'I did not run it right away; I typed it in the terminal. If it looks right, press Enter.'), emo: 'curious', acts: [{ type: 'open', arg: 'term' }], cmd }; } // 확인은 사람이
  t.cap = ''; t.ready = false; t.p.stdin.write('\x15' + cmd + '\r'); // ^U: 쓰다 만 줄을 지우고 친다
  const done = await until(() => t.ready, 20000);
  if (!done) { t.p.stdin.write('\x03'); await until(() => t.ready, 1500); } // 20초 넘으면 멈춤
  const out = t.cap.replace(ANSI, '').split('\n').slice(1, -1).map(l => l.slice(0, 200)).join('\n').trim().slice(0, 3000); t.cap = null; // 첫 줄 = 친 명령, 끝 줄 = 프롬프트. 긴 줄(ps 등)은 자름
  remember(L(`최근 터미널 명령 \`${cmd}\` 결과:\n${(out || '(출력 없음)').slice(0, 800)}`, `Result of the recent terminal command \`${cmd}\`:\n${(out || '(no output)').slice(0, 800)}`));
  const r = await ai(rpt(messages, [q, '확인해 볼게요.', '방금 실행한 결과(<참고> 안)로 내 말에 답해 줘.'], [q, 'Let me check.', 'Answer my message using the result of what you just ran (inside <context>).']), `${ctx(ui, false)}\n\n${L(`방금 터미널에서 \`${cmd}\` 를 실행했어${done ? '' : '(20초가 넘어 멈춤)'}. 결과:\n${out ? outside(out) : '(출력 없음)'}`, `You just ran \`${cmd}\` in the terminal${done ? '' : ' (stopped after 20 seconds)'}. Result:\n${out ? outside(out) : '(no output)'}`)}\n${more()}`);
  return { ...r, cmd };
}

// 말 길(/api/chat·/api/do·/api/search…): 대화 기록 + 화면 상태(ui)를 같이 받는다. step: 결과를 보고 스스로 이어 하는 몇 번째 단계인가(finish 가 3단계까지)
const TALKS = {
  '/api/chat': async j => (j.messages?.at?.(-1)?.role === 'user' && await HA.say(j.messages.at(-1).content, lang(), setupJ().bot).catch(() => null)) || route(j.messages, j.ui), // "거실 불 꺼 줘": 스마트홈 말은 AI 없이 바로(home.mjs)
  '/api/do': j => doCmd(j.q, j.messages, j.ui), '/api/search': j => search(j.q, j.messages, j.ui), '/api/read': j => readPage(j.ui?.url, j.messages, j.ui), '/api/mail': j => readMail(j.q, j.messages, j.ui),
  '/api/doc': j => readDoc(j.q, j.id, j.read, j.messages, j.ui), '/api/memo': j => memo(j.q), '/api/save': j => save(j.q, j.messages), '/api/recall': j => recall(j.q, j.messages, j.ui),
  '/api/send': j => mailPrep(j.q, false, j.messages), '/api/reply': j => mailPrep(j.q, true, j.messages), '/api/look': j => look(j.q, j.messages, j.ui),
};
// 내부 설정(성능 모드·보드 불빛·화면 돌리기)은 화면이 아니라 여기서 root 도우미로(srv/tune.mjs): <set>power performance</set>·<set>led off</set>·<set>rotate 180</set>
// 못 바꾸면(값이 틀림·도우미 없음·실패) 답 끝에 그렇다고 붙인다: "바꿨어요"만 남지 않게
const TUNE_K = { power: v => POWER.includes(v), led: v => v === 'on' || v === 'off', rotate: v => ROTATE.includes(v) };
async function tuneActs(r) {
  const acts = r.acts || [], key = a => String(a.arg || '').trim().split(/\s+/)[0], mine = acts.filter(a => a.type === 'set' && Object.hasOwn(TUNE_K, key(a)));
  if (!mine.length) return r;
  let bad = false;
  for (const a of mine) { const [k, v = ''] = String(a.arg).trim().split(/\s+/); if (!(TUNE_K[k](v) && tuneHas() && await tune(k + ' ' + v).then(x => x === 'ok', () => false))) bad = true; }
  return { ...r, acts: acts.filter(a => !mine.includes(a)), ...(bad && { text: (r.text ? r.text.trimEnd() + ' ' : '') + L('(그 설정은 이 기기에서 바꾸지 못했어요)', "(I couldn't change that setting on this robot)") }) };
}
async function talkApi(p, j) {
  reqPick(j.lang, j.ui?.lang);
  const m = Array.isArray(j.messages) ? j.messages : [], q = String(m.findLast(x => x?.role === 'user')?.content || '').slice(0, 300), chatting = p === '/api/chat';
  if (m.at(-1)?.role === 'user') logAdd('user', q);
  const st = reqLang.getStore(), fresh = chatting && m.at(-1)?.role === 'user'; // 사용자가 방금 한 말(결과로 답하는 단계·혼자 생각하기가 아님)
  const risk = assess(String(m.findLast(x => x?.role === 'user')?.content || '').slice(0, 2000), fresh); // 자살·자해 말: 모델에게 안전 안내(ai()), 답엔 고정 도움말(srv/safety.mjs). 말이 아닌 단계(찾기·읽기)에서는 시각을 새로 남기지 않는다
  const hi = fresh ? heartIn(q, m.findLast(x => x?.role === 'assistant')?.content) : null, over = hi?.speech ? { speech: hi.speech } : {}; // "반말해": 이 답부터(설정은 화면이 <set>speech</set> 로 저장 -> 계정과 맞춤)
  if (st) st.heart = { tid: hi?.tid || '', said: q, over };
  let r = finish(await TALKS[p](j), q, j.ui, chatting ? 0 : Math.max(1, +j.step || 1), chatting ? null : { type: JOB.find(t => '/api/' + ({ run: 'do' }[t] || t) === p), arg: String(j.q || '') });
  if (fresh && r.felt && !risk) heartOut(r.felt, q, hi.tid, over); delete r.felt; // 그 말에 대한 루미의 기분(얼굴에도). 결과로 답하는 단계의 기분은 안 바꾼다. 위험한 말 뒤엔 기분을 안 바꾼다
  if (r.text) r.text = heartTidy(r.text, q);
  if (risk && r.text && !(r.acts || []).some(a => JOB.includes(a.type))) r = { ...r, ...crisis(r.text, risk, lang() !== 'en') }; // 기다리는 일이 붙은 답엔 안 붙인다(결과 답에 붙는다): text = 화면에 보이는 글, say = 소리(한 줄만), help = 말이 끝난 뒤 화면에 남는 목록
  if (hi?.speech) r.acts = [...(r.acts || []), { type: 'set', arg: 'speech ' + hi.speech }];
  r = await tuneActs(r);
  r.mood = heartFace(); logAdd('assistant', r.text); return r;
}

export { remember, ai, ctx, ANSI, outside, unfence, SUDO, DANGER, recent, TALKS, talkApi };
