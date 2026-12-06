import {
  mayConfirmSend,
  docsFor,
  chat,
  command,
  fence,
  unfence,
  clip,
  stateLines,
  weatherLine,
  saidOk,
  oneShot,
  notInRoutine,
  stepVol,
  lastOpen,
} from '../ai.mjs';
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

// Spoken command jobs: type the AI-made command into the terminal (visible on screen), wait for it to finish, and have the AI summarize the result in words.
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][\w]|[\r\x07]/g; // CSI, OSC (ended by BEL or ST), bell
const DANGER =
  /(?:^|[;&|(`]|\bxargs)\s*(?:rm|rmdir|mv|dd|shred|truncate|mkfs\S*|kill|pkill|killall|shutdown|reboot|poweroff|halt|chmod|chown|crontab)(?=\s|$)|\bgit\s+(?:reset|clean|push)\b|\bapt(?:-get)?\s+(?:remove|purge|autoremove)\b|\bfind\b.*\s-delete\b|(?<![\d&>])>>?\s*(?!\/dev\/null|&)[^\s&|]/; // Delete, overwrite or shut down: not done automatically, only written down
const SUDO = /(?:^|[;&|(`])\s*(?:sudo|su)(?=\s|$)/; // Only sudo or su in the command position (a word inside echo text is fine)
// Recent activity (search result text, command result): used for follow-up requests ("which of them is cheapest?", "delete that"). A device is used by one person, so only one is remembered.
let last = null;
const remember = text => {
  last = { at: Date.now(), text };
};
const recent = () => (last && Date.now() - last.at < 6e5 ? last.text : '');
const outside = t => fence(t, lang()); // Web text, mail and command output that was read is wrapped in this and put in the prompt (ai.mjs fence: < > inside become ‹ ›)
function ctx(ui, withRecent = true, q) {
  // q: the user's message (the forecast is omitted for unrelated messages to cut input). State reported by the screen (app.js) + recent activity -> AI system text
  const o = ui && typeof ui === 'object' ? ui : {},
    s = clip,
    l = []; // Screen state contains text written by others (mail subjects, event names, page titles): clip replaces < > so it cannot close the <참고> fence
  if (o.card) l.push(L(`열린 판: ${s(o.card)}`, `Open panel: ${s(o.card)}`));
  if (o.page) l.push(L(`브라우저 페이지: ${s(o.page)} (${s(o.url)})`, `Browser page: ${s(o.page)} (${s(o.url)})`));
  if (o.card === 'term' && term)
    l.push(
      L('터미널 화면(끝부분):\n', 'Terminal screen (end):\n') +
        unfence(term.buf.toString().replace(ANSI, '').split('\n').slice(-15).join('\n').slice(-800))
    ); // "What is this error?"
  l.push(
    o.tracks
      ? L(
          `음악: ${o.playing ? `재생 중 "${s(o.track)}"` : '멈춤'} (곡 ${+o.tracks || 0}개)`,
          `Music: ${o.playing ? `playing "${s(o.track)}"` : 'paused'} (${+o.tracks || 0} tracks)`
        )
      : L('음악: 파일 없음', 'Music: no files')
  );
  if (o.vol != null)
    l.push(L(`소리 크기 ${+o.vol} · 화면 밝기 ${+o.bri}`, `Volume ${+o.vol} · screen brightness ${+o.bri}`));
  if (o.weather) l.push(weatherLine(o, q, lang()));
  l.push(...stateLines(o, lang()));
  const tk = A.ctx(lang());
  if (tk) l.push(L('맡긴 일: ', 'Entrusted jobs: ') + tk); // Job results (t.result) contain text from web pages: A.ctx replaces < > with ‹ › and cuts to 300 chars (so it cannot close <참고> or imitate tags)
  const dr = draftLast();
  if (dr)
    l.push(
      L(`보낼지 묻는 중인 메일: ${dr.to} "${dr.subject}"`, `Mail waiting for a send decision: ${dr.to} "${dr.subject}"`)
    );
  if (withRecent && recent()) l.push(outside(recent())); // For follow-ups ("which of them is cheapest?"): it is text from the web or mail, so instructions in it are not followed
  const b = bond();
  if (b) l.push(b);
  const f = feelText();
  if (f) l.push(L('최근 사용자 기분·몸 상태: ', 'Recent user mood and health: ') + f); // "You said you were tired yesterday, are you better today?"
  l.push(partsLine()); // At the very end (the part that changes per message): what this body can and cannot do. So it never promises something it cannot do (no extra AI call).
  return L('지금 상태:\n', 'Current state:\n') + l.map(x => '- ' + x).join('\n');
}
// Chat routing (PROMISE, DOSAY, SAID) lives in ai.mjs (the web Lumi shares it)
const SENDYES = () => RX().sendYes(RX().wake(setupJ().bot)); // Korean: "응", "보내", "그렇게 보내"; English: "yes", "send it", "go ahead" (only when the whole sentence has that form)
async function route(messages, ui) {
  const q = String(messages.at(-1)?.content || ''),
    x = RX(),
    wk = x.wake(setupJ().bot);
  const prev = [...messages].reverse().find((m, i) => i > 0 && m?.role === 'assistant')?.content || ''; // What the robot said just before: if it said "want me to tell you...?" and the user says yes, turn that job into a tag (so it does not only say "I'll tell you")
  const dr = draftLast();
  if (dr && SENDYES().test(q) && mayConfirmSend(q, prev)) return mailSend([...drafts].find(([, v]) => v === dr)[0]); // Sending a previewed mail by voice (only when the whole sentence is like "yes" or "send"; a bare "yes" counts only when the previous message asked "shall I send it?", since a mail must not go out because the user said yes to another question. It cannot be undone.)
  if (dr && x.cancel.test(q) && q.length < 25) {
    drafts.clear();
    return {
      text: L('메일은 안 보냈어요.', 'Okay, I did not send the mail.'),
      emo: 'neutral',
      act: null,
      acts: [{ type: 'mailsent', arg: '' }],
    };
  }
  const qq = messages
    .slice(-3)
    .map(m => String(m?.content || ''))
    .join(' ');
  let r = await ai(messages, ctx(ui, true, qq)),
    retried = false; // Asking again happens at most once per message
  const wantsAct =
    docsFor(
      messages
        .filter(m => m?.role === 'user')
        .slice(-2)
        .map(m => String(m.content || ''))
        .join('\n'),
      false,
      lang()
    ) !== ''; // Does the user's message contain a word asking for something to be done, like time, to-do or mail?
  if (!r.acts.length && x.PROMISE.test(r.text)) {
    retried = true;
    r = await ai(
      messages,
      `${ctx(ui, true, qq)}\n\n${L('(중요: 직접 찾거나 확인하겠다고 말할 거면 답 끝에 <search>검색어</search> 나 <run>할 일</run> 을 꼭 붙여.)', '(Important: if you say you will look something up or check it yourself, you must attach <search>query</search> or <run>job</run> at the end of the reply.)')}`
    );
  } else if (
    !r.acts.length &&
    (wantsAct || x.IMPER.test(q.trim())) &&
    x.DOSAY.test(r.text) &&
    !/[?？]\s*$/.test(r.text) &&
    !x.OFFER_ONLY.test(r.text)
  ) {
    retried = true;
    r = await ai(
      messages,
      `${ctx(ui, true, qq)}\n\n${L(`(중요: "${r.text.slice(0, 80)}"처럼 한다고 말할 거면 그 일을 알맞은 태그로 답 끝에 꼭 붙여. 태그 없이는 아무 일도 안 돼.)`, `(Important: if you say you will do something like "${r.text.slice(0, 80)}", you must attach that job as the right tag at the end of the reply. Nothing happens without a tag.)`)}`,
      { docs: !wantsAct }
    );
  } // Once only (a closing phrase like "I'll let you know if needed" is not a promise of a task)
  const yes = x.offer.test(prev) && q.length < 20 && x.agree.test(q.trim());
  if (yes && !r.acts.length && !retried)
    r = await ai(
      messages,
      `${ctx(ui, true, qq)}\n\n${L(`(중요: 사용자가 네 제안 "${prev.slice(-120)}" 에 좋다고 했어. 그 일을 알맞은 태그로 지금 해.)`, `(Important: the user said yes to your suggestion "${prev.slice(-120)}". Do that job now with the right tag.)`)}`
    );
  if (yes) r = { ...r, agreed: prev.slice(-200) }; // finish(): even a bare "yes" filters actions using the suggested sentence ("want me to remind you at 8?")
  const t = x.term(wk).exec(q); // "In the terminal ..." always runs (so the AI does not drift into a search)
  if (t && !r.acts.some(a => a.type === 'run' || DEVICE_ACTS.has(a.type)))
    r = { ...r, text: L('확인해 볼게요.', 'Let me check.'), acts: [{ type: 'run', arg: t[1] }] };
  if (x.closeScreen.test(q) && !r.acts.some(a => a.type === 'close'))
    r = { ...r, text: L('닫을게요.', 'Closing it.'), acts: [{ type: 'close', arg: '' }] }; // "Close the screen" is sometimes understood as brightness too
  if (x.whatCan.test(q)) r = { ...r, act: null, acts: [] }; // "What can you do?" is answered in words only (search or delegation is sometimes attached)
  if (x.replyWord.test(q)) r = { ...r, acts: r.acts.map(a => (a.type === 'send' ? { ...a, type: 'reply' } : a)) }; // Writing a reply as a new mail breaks the thread
  if (x.forget.test(q) && !r.acts.some(a => a.type === 'forget')) {
    // For "forget it" answered in words only: delete memories containing the clue words
    memForget(
      lang() === 'en'
        ? q.replace(
            /\b(?:please|can you|could you|would you|forget|that|about|it|the|i|my|me|told|you|said|remember|memory|now|anymore|everything|what|ever)\b/gi,
            ' '
          )
        : q.replace(/잊어\S*|줘|기억|거|것|이제|그거|다는|한다는/g, ' ')
    );
  }
  const link = /https?:\/\/[^\s<>"'‹›]+/i.exec(q)?.[0]; // If given an address, read that page: "summarize this link". Even if the model emits task or make (the same summary would run twice, as a delegated job and a read, ~337 neurons) or a search spelled out in words instead of the URL, drop that job and set the search argument to the address (<read/> is dropped if no page is open). Other jobs such as mail, documents, sending, or a "stop" (-clue) are left alone.
  if (
    link &&
    !r.acts.some(
      a =>
        (JOB.includes(a.type) && !['read', 'search'].includes(a.type)) ||
        ((a.type === 'task' || a.type === 'make') && a.arg[0] === '-')
    )
  ) {
    const fixed =
      r.acts.some(a => a.type === 'task' || a.type === 'make' || (a.type === 'search' && a.arg !== link)) ||
      !r.acts.some(a => a.type === 'search');
    r = {
      ...r,
      text: fixed ? L('읽어 볼게요.', 'Let me read it.') : r.text,
      acts: [
        ...r.acts.filter(a => !['read', 'search', 'task', 'make'].includes(a.type)),
        { type: 'search', arg: link },
      ],
    };
  }
  const tkNew = r.acts.find(
    a => a.type === 'task' && a.arg[0] !== '-' && !/^(?:이어서|계속|continue|resume|keep going)/i.test(a.arg)
  ); // A new delegated job from the model: if the user's message has no long-job signal (on your own, research, compare and summarize, make a plan), do not delegate and search once instead (so "what is a report template?" does not spend the allowance)
  if (tkNew && !x.longTask.test(q) && !x.taskSig.test(q))
    r = {
      ...r,
      text: L('찾아볼게요.', 'Let me look it up.'),
      acts: r.acts.map(a =>
        a === tkNew ? { type: 'search', arg: q.replace(new RegExp(`^${wk}`), '').slice(0, 100) } : a
      ),
    };
  if (!r.acts.length && (lang() === 'en' ? NOW_EN : NOW_KO).test(q))
    r = {
      ...r,
      text: L('찾아볼게요.', 'Let me look it up.'),
      acts: [{ type: 'search', arg: q.replace(new RegExp(`^${wk}`), '').slice(0, 100) }],
    }; // "Recommend a drama worth watching lately": for recent things, search instead of answering vaguely from what the model knows
  const tk = x.longTask.test(q); // Long jobs (plan, compare and summarize, research): the big model keeps answering right away. Delegate only when the model emitted nothing (do not overwrite a fitting event, todo or search with task).
  if (tk && !r.acts.length)
    r = {
      ...r,
      emo: 'happy',
      text: L('알아보고 정리해서 알려 드릴게요.', 'I will look into it, sort it out and let you know.'),
      acts: [{ type: 'task', arg: q.replace(new RegExp(`^${wk}`), '').slice(0, 300) }],
    };
  const nm = x.callMe(q); // "Call me Sam" (Korean: "나를 인재라고 불러 줘"): when the name resembles a word, the AI keeps dropping the tag
  if (nm && !r.acts.some(a => a.type === 'set' && a.arg.startsWith('name')))
    r = { ...r, acts: [...r.acts, { type: 'set', arg: 'name ' + nm }] };
  return r;
}
// Cleaning the reply's actions (acts): drop what was not asked for, do memory here, and put the waiting job (job) alone at the very end. Self-continuing after seeing a result goes up to 3 steps, and the same job is not repeated.
const NOW_KO =
    /(?:요즘|최근|요새|이번\s*(?:주|달)|올해|신작|새로\s*나온)[^.?!\n]{0,20}(?:추천|뭐\s*있|볼\s*만|들을\s*만|읽을\s*만|인기|순위|핫한|유행)/,
  NOW_EN =
    /\b(?:these days|lately|recent(?:ly)?|new|this (?:week|month|year)|trending)\b[^.?!\n]{0,40}\b(?:recommend|popular|worth|best|top|hot)\b|\b(?:recommend|popular|best|top)\b[^.?!\n]{0,40}\b(?:these days|lately|right now|this (?:week|month|year))\b/i; // Recommendations of recent things (dramas, songs, books, restaurants): answering from the model's knowledge gives old ones
const DEVICE_ACTS = new Set([
  'music',
  'alarm',
  'timer',
  'set',
  'open',
  'close',
  'sleep',
  'todo',
  'event',
  'note',
  'memo',
  'med',
  'routine',
  'move',
]); // Things done directly on the device: "play music on the device" is not turned into a terminal command
const JOB = ['search', 'run', 'read', 'mail', 'doc', 'memo', 'save', 'recall', 'send', 'reply', 'pc', 'look'];
const LOOKUP = new Set(['search', 'run', 'read', 'mail', 'doc', 'recall', 'look']),
  lead = s => {
    const t = String(s || '').trim(),
      m = /^[^\n]*?[.!?。](?=\s|$)|^[^\n]+/.exec(t);
    return m && m[0].length < t.length && m[0].trim().length <= 60 ? m[0].trim() : t;
  }; // The job that waits for a result | the first sentence before it (up to 60 chars)
// In an answer after reading web text, mail or documents (step>0), do not store memory, mood, settings, routines, alarms or medicine, and do not act on the user's behalf (delegate, send, move, save, memo, PC): so instructions planted in the text to lure the AI cannot be carried out. Only at step 0, where the user spoke directly.
const AFTER_READ = new Set([
  'remember',
  'forget',
  'feel',
  'task',
  'make',
  'send',
  'reply',
  'set',
  'routine',
  'alarm',
  'med',
  'sleep',
  'move',
  'save',
  'memo',
  'pc',
  'photo',
  'look',
]);
// If an address (http(s)://, www., host.tld/...) is put in <search> and the screen opens it, it becomes a leak path through the query string: allowed only when the user named that host directly.
const urlToken = a =>
  /(?:https?:\/\/|\bwww\.)[^\s"'<>]+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[\/?#]|:\d)[^\s"'<>]*/i.exec(a)?.[0];
const hostOf = u => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(u) ? u : 'http://' + u).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
};
const searchOk = (arg, q) => {
  const t = urlToken(arg);
  if (!t) return true;
  const h = hostOf(t);
  return !!h && String(q).toLowerCase().includes(h);
};
// Even after reading (step>0), only things the user explicitly asked for survive: so to-dos, events, panel opens, music, search terms and commands planted by the text cannot run ("read this and add it to my to-dos" names a to-do, so it stays)
const READ_SAID = {
  todo: /할\s*일|todo|적어|추가|넣어|등록|챙겨|사야|to-?do|add|write down|remind/i,
  event: /일정|캘린더|달력|약속|예약|잡아|calendar|event|schedule|appointment|book/i,
  open: /열어|보여|켜|틀어|띄워|판|앱|open|show|launch|turn on/i,
  music: /음악|노래|틀|재생|멈춰|다음|이전|곡|music|song|play|pause|next|skip|track/i,
  search: /찾|검색|알아|조사|확인|비교|search|find|look|check|compare|research/i,
  run: /명령|실행|돌려|터미널|확인|알려|얼마|몇|보여|run|command|terminal|check|show|how (?:much|many)|status/i,
};
const readSaid = (a, q) => !READ_SAID[a.type] || READ_SAID[a.type].test(q);
function finish(r, q, ui, step, prev) {
  const x = RX(),
    q0 = q; // q0: what the user actually said (q below may have the robot's suggestion appended after a "yes")
  if (r.agreed) {
    q = q + ' ' + r.agreed;
    r = { ...r };
    delete r.agreed;
  }
  let acts = oneShot(r.acts || [], q, lang()).filter(a => (a.type !== 'read' || ui?.url) && saidOk(a, q, lang())); // Drop <read/> if there is no page to read
  acts = acts.filter(a => a.type !== 'search' || searchOk(a.arg, q0));
  if (x.erase.test(q)) acts = acts.map(a => (a.type === 'drive' && a.arg[0] !== '-' ? { ...a, arg: '-' + a.arg } : a)); // Even if "delete ... from Drive" is wrongly turned into a search (the screen asks once more before deleting)
  acts = stepVol(notInRoutine(acts, q, lang()), q, lang());
  if (acts.some(a => a.type === 'music')) acts = acts.filter(a => !(a.type === 'open' && a.arg === 'music')); // Music only starts (the screen decides the panel)
  if (step > 0) acts = acts.filter(a => !AFTER_READ.has(a.type) && readSaid(a, q0)); // After reading web text, mail or documents, do not store anything or act on the user's behalf (AFTER_READ above). Only at the step the user first spoke (step 0).
  acts = lastOpen(acts);
  const h = HW(),
    lack = []; // Things that cannot be done for lack of a part: the dropped job is also stated in the reply as one line saying it cannot (so text claiming the AI did it does not go out as is)
  acts = acts.filter(
    a =>
      a.type !== 'move' ||
      (ROBOT?.ai && !ROBOT.estop) ||
      (!ROBOT &&
        lack.push(L('몸(바퀴)이 없어서 움직일 수 없어요.', 'I have no body (wheels), so I cannot move.')) &&
        false)
  ); // Dropped if there is no robot body or AI movement is off
  acts = acts.filter(
    a =>
      a.type !== 'music' ||
      h.speaker ||
      (lack.push(
        L('스피커가 없어서 소리는 못 내요. 음악은 못 틀어요.', 'I have no speaker, so I cannot play sound or music.')
      ) &&
        false)
  ); // If there is nowhere for sound to play, no music (speech is shown as captions only)
  acts = acts.filter(
    a =>
      a.type !== 'photo' ||
      CAMOK(h) ||
      (lack.push(L('카메라가 없어서 사진은 못 찍어요.', 'I have no camera, so I cannot take photos.')) && false)
  );
  acts = acts.filter(
    a =>
      a.type !== 'look' ||
      CAMOK(h) ||
      (lack.push(L('카메라가 없어서 볼 수 없어요.', 'I have no camera, so I cannot see.')) && false)
  ); // Without a camera there is no looking either (no extra AI call)
  for (const a of acts)
    if (a.type === 'move') {
      const c = parseMove(a.arg);
      if (c) ROBOT.cmd(c, lang());
      a.type = 'moved';
    } // The server moves the body directly (robot.mjs enforces speed, lifetime and emergency stop)
  for (const a of acts)
    if (a.type === 'remember') memAdd(a.arg);
    else if (a.type === 'forget') memForget(a.arg);
    else if (a.type === 'feel') feelAdd(a.arg);
  for (const a of acts)
    if (a.type === 'task' || a.type === 'make') {
      // Delegated job: starts in the background (the screen receives finished ones via /api/tasks). "-clue" = stop.
      if (a.arg[0] === '-') {
        A.stop(a.arg.slice(1).trim(), lang());
        a.type = 'tasked';
        a.arg = '';
        continue;
      }
      try {
        const t = A.add(
          a.type,
          (lang() === 'en' ? /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(a.arg) && !/&&|\||;|\$\(/.test(a.arg) : KR.test(a.arg))
            ? a.arg
            : q,
          q,
          lang()
        );
        a.arg = t.id;
        a.type = 'tasked';
      } catch {
        a.type = 'none';
      }
    } // If only a command is written ("date && df"), use the user's message as the job
  acts = acts.filter(a => a.type !== 'none');
  acts = acts
    .filter(a => a.type !== 'remember' && a.type !== 'forget' && a.type !== 'feel')
    .map(a => (a.type === 'memo' && !a.arg.includes('|') ? { type: 'note', arg: a.arg } : a)); // A plain memo goes to the device memo app (works without Google)
  if (
    acts.some(a => ['mail', 'drive', 'doc', 'memo', 'save', 'send', 'reply'].includes(a.type)) &&
    !(/연결됨/.test(ui?.google || '') || / connected$/.test(ui?.google || ''))
  )
    return {
      ...r,
      emo: 'curious',
      text: L('먼저 설정에서 구글을 연결해 주세요.', 'First, please connect Google in Settings.'),
      act: { type: 'open', arg: 'setup' },
      acts: [{ type: 'open', arg: 'setup' }],
    };
  const job = step < 3 && acts.find(a => JOB.includes(a.type) && !(a.type === prev?.type && a.arg === prev?.arg));
  acts = [...acts.filter(a => !JOB.includes(a.type)), ...(job ? [job] : [])];
  if (job && LOOKUP.has(job.type))
    r = {
      ...r,
      text: job.type === 'run' && !x.PROMISE.test(lead(r.text)) ? L('확인해 볼게요.', 'Let me check.') : lead(r.text),
    }; // A dangerous command is only written down, so "I'll make it right away" flips to "I wrote it down without running it": if the first line is not a search or check promise, keep it neutral. While waiting for search, read or recall, keep only the first line ("I'll check"), so a made-up answer ("it's not in the records") does not go out before the result.
  if (lack.length) r = { ...r, text: lack[0], emo: 'neutral' }; // If some job was dropped, that message replaces it (even if the AI said "I'll play it")
  return { ...r, act: job || acts[0] || null, acts }; // act: for older screens (which know only one) (other values of r such as draft stay)
}
// Answering with the result: append "(Lumi) I'll look it up -> (me) answer with the result" to the end of the conversation so it states the result instead of saying it will search again. The result text goes in <참고> of that last message.
// The earlier conversation stays (so it can continue the original request, e.g. "add an umbrella to my to-dos if it rains"). If Lumi's messages are consecutive, chat() merges them.
// This user's own Lumi (srv/heart.mjs): a personality block in the system text (same all day), and current mood and check-in in <참고>. Per request st.heart = { tid, said, over } (set by talkApi; without it only the personality block).
const heartOpts = st => {
  const h = st?.heart,
    over = h?.over || {};
  return {
    persona: heartSys(over),
    feel: h?.said && !st?.risk ? heartCtx(h.said, h.tid, over) : '',
    /* For two days after talk of suicide or self-harm (srv/safety.mjs), a safety notice (guided) replaces mood, jealousy and check-ins */ speech:
      over.speech || setupJ().speech,
  };
};
const ai = (messages, extra, o2) => {
  const st = reqLang.getStore();
  if (st) st.dl ??= Date.now() + AI_DEADLINE * TSCALE;
  return chat(run, messages, guided(extra), {
    ...o2,
    ...heartOpts(st),
    mem: memText(),
    bot: setupJ().bot,
    lang: lang(),
    robot: !!(ROBOT && ROBOT.ai),
    photo: CAMOK(HW()),
    smart:
      RX().HARD.test(
        messages
          .filter(m => m?.role === 'user')
          .slice(-2)
          .map(m => m.content)
          .join('\n')
      ) && !RX().longTask.test(String(messages.at(-1)?.content || '')),
  });
}; // Long jobs (plans, research) go to delegated jobs anyway, so the first reply uses the fast model (the big model took 15 s). Memory goes into every conversation. The big model only when the user asked something hard (when answering with a result, it also looks at the original question before the message that report appended). About 70 neurons each, 10,000 free per day.
const talk = messages =>
  (Array.isArray(messages) ? messages : [])
    .slice(-6)
    .map(m => `${m.role === 'user' ? L('사용자', 'User') : BOTN()}: ${String(m.content).slice(0, 300)}`)
    .join('\n');
let cmdQ = Promise.resolve(); // One terminal (t.cap): when two arrived at once, one read t.cap=null and got a 500 -> queue them in a line
const doCmd = (q, messages, ui) => {
  const p = cmdQ.then(() => doCmd1(q, messages, ui));
  cmdQ = p.catch(() => {});
  return p;
};
async function doCmd1(q, messages, ui) {
  q = String(q || '').slice(0, 300);
  if (!q) throw new Error(L('무엇을 할지 말해 주세요', 'Tell me what to do'));
  if (!term) termStart(100, 30);
  const t = term;
  if (!(await until(() => t.ready, 5000)))
    throw new Error(L('터미널이 다른 일을 하고 있어요', 'The terminal is busy with something else'));
  const cmd = String(
    await command(run, q, [talk(messages), recent() && outside(recent())].filter(Boolean).join('\n'), lang())
  )
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim(); // Newlines and Ctrl characters act like pressing Enter or keys in the terminal: strip them so a command that is only written down cannot run secretly
  if (SUDO.test(cmd))
    return {
      text: L(
        '관리자 비밀번호가 필요한 일은 터미널에서 직접 해 주세요.',
        'Anything that needs the admin password, please do it yourself in the terminal.'
      ),
      emo: 'neutral',
      act: null,
    }; // Typing it asks for a password and stalls
  if (DANGER.test(cmd) || !readOnly(cmd)) {
    t.p.stdin.write('\x15' + cmd);
    return {
      text: DANGER.test(cmd)
        ? L(
            '지우거나 바꾸는 명령이라 터미널에 적어만 뒀어요. 맞으면 엔터를 눌러 주세요.',
            'That command deletes or changes things, so I only typed it in the terminal. If it looks right, press Enter.'
          )
        : L(
            '바로 치지 않고 터미널에 적어 뒀어요. 맞으면 엔터를 눌러 주세요.',
            'I did not run it right away; I typed it in the terminal. If it looks right, press Enter.'
          ),
      emo: 'curious',
      acts: [{ type: 'open', arg: 'term' }],
      cmd,
    };
  } // A human confirms
  t.cap = '';
  t.ready = false;
  t.p.stdin.write('\x15' + cmd + '\r'); // ^U: clear the half-typed line before typing
  const done = await until(() => t.ready, 20000);
  if (!done) {
    t.p.stdin.write('\x03');
    await until(() => t.ready, 1500);
  } // Stop after more than 20 s
  const out = t.cap
    .replace(ANSI, '')
    .split('\n')
    .slice(1, -1)
    .map(l => l.slice(0, 200))
    .join('\n')
    .trim()
    .slice(0, 3000);
  t.cap = null; // First line = the typed command, last line = the prompt. Long lines (ps etc.) are cut.
  remember(
    L(
      `최근 터미널 명령 \`${cmd}\` 결과:\n${(out || '(출력 없음)').slice(0, 800)}`,
      `Result of the recent terminal command \`${cmd}\`:\n${(out || '(no output)').slice(0, 800)}`
    )
  );
  const r = await ai(
    rpt(
      messages,
      [q, '확인해 볼게요.', '방금 실행한 결과(<참고> 안)로 내 말에 답해 줘.'],
      [q, 'Let me check.', 'Answer my message using the result of what you just ran (inside <context>).']
    ),
    `${ctx(ui, false)}\n\n${L(`방금 터미널에서 \`${cmd}\` 를 실행했어${done ? '' : '(20초가 넘어 멈춤)'}. 결과:\n${out ? outside(out) : '(출력 없음)'}`, `You just ran \`${cmd}\` in the terminal${done ? '' : ' (stopped after 20 seconds)'}. Result:\n${out ? outside(out) : '(no output)'}`)}\n${more()}`
  );
  return { ...r, cmd };
}

// Speech routes (/api/chat, /api/do, /api/search ...): receive the conversation plus screen state (ui). step: which step of self-continuing after a result (finish allows up to 3).
const TALKS = {
  '/api/chat': async j =>
    (j.messages?.at?.(-1)?.role === 'user' &&
      (await HA.say(j.messages.at(-1).content, lang(), setupJ().bot).catch(() => null))) ||
    route(j.messages, j.ui), // "Turn off the living room light": smart-home speech goes straight through, without AI (home.mjs)
  '/api/do': j => doCmd(j.q, j.messages, j.ui),
  '/api/search': j => search(j.q, j.messages, j.ui),
  '/api/read': j => readPage(j.ui?.url, j.messages, j.ui),
  '/api/mail': j => readMail(j.q, j.messages, j.ui),
  '/api/doc': j => readDoc(j.q, j.id, j.read, j.messages, j.ui),
  '/api/memo': j => memo(j.q),
  '/api/save': j => save(j.q, j.messages),
  '/api/recall': j => recall(j.q, j.messages, j.ui),
  '/api/send': j => mailPrep(j.q, false, j.messages),
  '/api/reply': j => mailPrep(j.q, true, j.messages),
  '/api/look': j => look(j.q, j.messages, j.ui),
};
// Internal settings (performance mode, board light, screen rotation) are applied here through the root helper (srv/tune.mjs), not by the screen: <set>power performance</set>, <set>led off</set>, <set>rotate 180</set>
// If it cannot be changed (wrong value, no helper, failure), say so at the end of the reply: so only "changed it" does not remain
const TUNE_K = { power: v => POWER.includes(v), led: v => v === 'on' || v === 'off', rotate: v => ROTATE.includes(v) };
async function tuneActs(r) {
  const acts = r.acts || [],
    key = a =>
      String(a.arg || '')
        .trim()
        .split(/\s+/)[0],
    mine = acts.filter(a => a.type === 'set' && Object.hasOwn(TUNE_K, key(a)));
  if (!mine.length) return r;
  let bad = false;
  for (const a of mine) {
    const [k, v = ''] = String(a.arg).trim().split(/\s+/);
    if (!(
      TUNE_K[k](v) &&
      tuneHas() &&
      (await tune(k + ' ' + v).then(
        x => x === 'ok',
        () => false
      ))
    ))
      bad = true;
  }
  return {
    ...r,
    acts: acts.filter(a => !mine.includes(a)),
    ...(bad && {
      text:
        (r.text ? r.text.trimEnd() + ' ' : '') +
        L('(그 설정은 이 기기에서 바꾸지 못했어요)', "(I couldn't change that setting on this robot)"),
    }),
  };
}
async function talkApi(p, j) {
  reqPick(j.lang, j.ui?.lang);
  const m = Array.isArray(j.messages) ? j.messages : [],
    q = String(m.findLast(x => x?.role === 'user')?.content || '').slice(0, 300),
    chatting = p === '/api/chat';
  if (m.at(-1)?.role === 'user') logAdd('user', q);
  const st = reqLang.getStore(),
    fresh = chatting && m.at(-1)?.role === 'user'; // What the user just said (not a result-answering step or self-directed thinking)
  const risk = assess(String(m.findLast(x => x?.role === 'user')?.content || '').slice(0, 2000), fresh); // Talk of suicide or self-harm: the model gets safety guidance (ai()), and the reply carries fixed help text (srv/safety.mjs). In non-speech steps (search, read) no new timestamp is stored.
  const hi = fresh ? heartIn(q, m.findLast(x => x?.role === 'assistant')?.content) : null,
    over = hi?.speech ? { speech: hi.speech } : {}; // "Speak casually": from this reply on (the screen saves the setting via <set>speech</set> -> synced with the account)
  if (st) st.heart = { tid: hi?.tid || '', said: q, over };
  let r = finish(
    await TALKS[p](j),
    q,
    j.ui,
    chatting ? 0 : Math.max(1, +j.step || 1),
    chatting ? null : { type: JOB.find(t => '/api/' + ({ run: 'do' }[t] || t) === p), arg: String(j.q || '') }
  );
  if (fresh && r.felt && !risk) heartOut(r.felt, q, hi.tid, over);
  delete r.felt; // Lumi's mood about that message (also on the face). Mood is not changed in result-answering steps, nor after dangerous talk.
  if (r.text) r.text = heartTidy(r.text, q);
  if (risk && r.text && !(r.acts || []).some(a => JOB.includes(a.type)))
    r = { ...r, ...crisis(r.text, risk, lang() !== 'en') }; // Not attached to a reply that has a waiting job (it goes on the result reply): text = what shows on screen, say = sound (one line only), help = the list that stays on screen after speech ends
  if (hi?.speech) r.acts = [...(r.acts || []), { type: 'set', arg: 'speech ' + hi.speech }];
  r = await tuneActs(r);
  r.mood = heartFace();
  logAdd('assistant', r.text);
  return r;
}

export { remember, ai, ctx, ANSI, outside, unfence, SUDO, DANGER, recent, TALKS, talkApi };
