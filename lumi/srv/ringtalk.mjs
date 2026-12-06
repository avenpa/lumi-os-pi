// How a Lumi device rings :
// what it says (in the user's polite or casual style, a few ways so the same alarm doesn't sound canned), what its screen shows (short, ends in a noun,
// no period or emoji, the time in digits: the screen's rule), its face; and the few short answers it takes right there without
// the model ("okay", "five more minutes", "took it"): only the transcription is spent, and what they do is real (a timer to ring again, the medicine log).
// No model call here: every line is a template (an alarm is not worth a charge on the user's allowance).

const clean = s =>
  String(s || '')
    .replace(/[.。!?！？\s]+$/u, '')
    .trim();
const pick = (arr, seed) => {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return arr[(h >>> 0) % arr.length];
};
const hmOf = at => new Date(at + 9 * 3600e3).toISOString().slice(11, 16); // Korea time
const drop0 = hm => String(hm || '').replace(/^0(\d)/, '$1'); // "07:00" -> "7:00"

/** Between their bedtime and wake-up (the shared settings' sleep and wake, "23:00" / "07:00"): a calendar event doesn't speak on the device then. */
export function asleep(hm, me) {
  const s = me?.sleep,
    w = me?.wake;
  if (!/^\d\d:\d\d$/.test(s || '') || !/^\d\d:\d\d$/.test(w || '') || s === w) return false;
  return s < w ? hm >= s && hm < w : hm >= s || hm < w;
}

/** One ring (worker/push.js rings: kind, msg, t, at, again) as the device has it:
 *  { say: spoken, status and short: on its screen, mood: its face }. me: the shared settings (speech, lang). */
export function ringWords(r, me = {}, ko = me.lang !== 'en') {
  const casual = ko && me.speech === 'casual',
    msg = clean(r.msg),
    hm = r.t || hmOf(r.at),
    h = +hm.slice(0, 2),
    seed = r.key || msg + hm;
  const P = (pol, cas, en) => (ko ? (casual ? cas : pol) : en);
  if (r.kind === 'med') {
    const m = msg || P('약', '약', 'your medicine');
    return {
      mood: 'smile',
      status: P(`약 · ${drop0(hm)}`, `약 · ${drop0(hm)}`, `Medicine · ${drop0(hm)}`),
      short: ko ? `${m} 먹을 시간` : `Time for ${m}`,
      say: r.again
        ? P(`${m}, 이제 드실 시간이에요.`, `${m}, 이제 먹을 시간이야.`, `Time for ${m} now.`)
        : pick(
            P(
              [`${m} 드실 시간이에요.`, `${m} 챙겨 드실 시간이에요.`],
              [`${m} 먹을 시간이야.`, `${m} 챙겨 먹을 시간이야!`],
              [`Time for ${m}.`, `It's time for ${m}.`]
            ),
            seed
          ) +
          P(' 드시면 ‘먹었어’라고 말해 주세요.', ' 먹으면 ‘먹었어’라고 말해 줘.', ' Say “I took it” once you have.'),
    };
  }
  if (r.kind === 'timer') {
    return {
      mood: 'surprised',
      status: r.again ? P('다시 알림', '다시 알림', 'Again') : P('타이머', '타이머', 'Timer'),
      short: r.again
        ? msg || (ko ? '다시 알림' : 'Reminder')
        : msg
          ? ko
            ? `타이머 끝 · ${msg}`
            : `Timer · ${msg}`
          : ko
            ? '타이머 끝'
            : 'Timer done',
      say: r.again
        ? msg
          ? P(
              `다시 알려 드려요. ${msg} 시간이에요.`,
              `다시 알려 줄게. ${msg} 시간이야.`,
              `Here's your reminder again: ${msg}.`
            )
          : P('다시 알려 드려요. 시간 됐어요!', '다시 알려 줄게. 시간 됐어!', "Here's your reminder again.")
        : msg
          ? pick(
              P(
                [`타이머 끝났어요! ${msg} 시간이에요.`, `시간 됐어요. ${msg}!`],
                [`타이머 끝났어! ${msg} 시간이야.`, `시간 됐어! ${msg}!`],
                [`Time's up! ${msg}.`, `Your timer's done: ${msg}.`]
              ),
              seed
            )
          : pick(
              P(
                ['타이머 끝났어요!', '시간 다 됐어요!'],
                ['타이머 끝났어!', '시간 다 됐어!'],
                ["Time's up!", "Your timer's done."]
              ),
              seed
            ),
    };
  }
  if (r.kind === 'event') {
    const m = msg || P('일정', '일정', 'your event');
    return {
      mood: 'curious',
      status: P(`일정 · ${drop0(hm)}`, `일정 · ${drop0(hm)}`, `Event · ${drop0(hm)}`),
      short: `${m} · ${drop0(hm)}`,
      say: pick(
        P(
          [`지금 ${m} 시간이에요.`, `${m}, 지금이에요!`],
          [`지금 ${m} 시간이야.`, `${m}, 지금이야!`],
          [`It's time for ${m}.`, `${m} is now.`]
        ),
        seed
      ),
    };
  }
  // an alarm: in the morning with nothing written (or a wake-up one), a good morning
  const morning = h >= 4 && h < 11 && (!msg || /기상|일어나|wake|起/i.test(msg));
  return {
    mood: morning ? 'happy' : 'surprised',
    status: P(`알람 · ${drop0(hm)}`, `알람 · ${drop0(hm)}`, `Alarm · ${drop0(hm)}`),
    short: msg && !morning ? `${msg} · ${drop0(hm)}` : ko ? `알람 · ${drop0(hm)}` : `Alarm · ${drop0(hm)}`,
    say: morning
      ? pick(
          P(
            ['좋은 아침이에요! 일어날 시간이에요.', '좋은 아침이에요. 벌써 일어날 시간이에요!'],
            ['좋은 아침! 일어날 시간이야.', '굿모닝! 벌써 일어날 시간이야.'],
            ['Good morning! Time to get up.', "Morning! It's time to get up."]
          ),
          seed
        )
      : r.again
        ? P(
            `다시 알려 드려요. ${msg || '알람'} 시간이에요.`,
            `다시 알려 줄게. ${msg || '알람'} 시간이야.`,
            `Here's your alarm again${msg ? ': ' + msg : ''}.`
          )
        : msg
          ? pick(
              P(
                [`${msg} 시간이에요.`, `${msg}, 지금이에요!`, `${msg}, 잊지 마세요!`],
                [`${msg} 시간이야.`, `${msg}, 지금이야!`, `${msg}, 잊지 마!`],
                [`It's time: ${msg}.`, `${msg}, now!`, `Don't forget: ${msg}.`]
              ),
              seed
            )
          : P('알람 시간이에요.', '알람 시간이야!', 'Your alarm.'),
  };
}

// ---- the short answers right after a ring ----
const NUM = {
  한: 1,
  두: 2,
  세: 3,
  네: 4,
  다섯: 5,
  여섯: 6,
  일곱: 7,
  여덟: 8,
  아홉: 9,
  열: 10,
  십: 10,
  십오: 15,
  이십: 20,
  삼십: 30,
  오: 5,
  일: 1,
  이: 2,
  삼: 3,
  사: 4,
};
const TOOK = /(먹었|먹엇|챙겨\s*먹었|복용했|i\s*took|took\s*it|taken)/i;
const NOT = /(안\s*먹|못\s*먹|아직|안\s*했|not\s*yet|haven'?t|didn'?t|not)/i;
const LATER =
  /(이따|나중에|좀\s*있다|조금\s*있다|잠깐|잠시|있다가|좀\s*이따|later|snooze|in\s+a\s+(?:bit|minute|while)|\d+\s*분|\d+\s*(?:more\s+)?min|(한|두|세|다섯|열|십오|십|이십|삼십|오)\s*분|\b(?:one|two|three|five|ten|fifteen|twenty|thirty)\s+(?:more\s+)?min)/i;
const EN_NUM = { one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, twenty: 20, thirty: 30 };
// every word one of these ("yeah okay", "thank you"): a Korean question like "where are you?" starts like a bare "uh" and must not count as an acknowledgment
const ACK =
  /^(응|웅|어|엉|네|넵|넹|예|옙|그래|그래요|그럴게|그럴게요|알았어|알았어요|알았다|알겠어|알겠어요|알겠습니다|오케이|오키|ㅇㅋ|ㅇㅇ|고마워|고마워요|고맙습니다|땡큐|감사|감사해요|감사합니다|좋아|좋아요|됐어|됐어요|그만|꺼|꺼줘|줘|루미야|lumi|ok|okay|thanks|thank|you|got|it|sure|yes|yeah|yep|alright|stop|cool)$/i;
/** What they said right after a ring, if it is one of the short answers: { act: "took" | "snooze" | "ack", min } — or null (a real question: the model). */
export function quickAnswer(heard, r) {
  const s = String(heard || '')
    .trim()
    .replace(/[.,!?~…。]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length > 24) return null; // a sentence: a real question ("already? what was I supposed to do?")
  if (r?.kind === 'med' && TOOK.test(s) && !NOT.test(s)) return { act: 'took' };
  const later = LATER.exec(s);
  if (later || (r?.kind === 'med' && NOT.test(s))) {
    const d = /(\d{1,3})\s*(?:분|(?:more\s+)?min)/i.exec(s)?.[1],
      k = /(십오|이십|삼십|다섯|여섯|일곱|여덟|아홉|한|두|세|열|십|오)\s*분/.exec(s)?.[1],
      e = /\b(one|two|three|five|ten|fifteen|twenty|thirty)\s+(?:more\s+)?min/i.exec(s)?.[1]?.toLowerCase();
    const min = Math.max(1, Math.min(60, Number(d) || NUM[k] || EN_NUM[e] || (r?.kind === 'med' ? 10 : 5)));
    return { act: 'snooze', min };
  }
  const words = s.split(' ');
  if (words.length <= 4 && words.every(w => ACK.test(w))) return { act: 'ack' };
  return null;
}
/** What the device says back, and shows. */
export function quickWords(q, r, me = {}, ko = me.lang !== 'en') {
  const casual = ko && me.speech === 'casual',
    P = (pol, cas, en) => (ko ? (casual ? cas : pol) : en),
    seed = (r?.key || '') + q.act;
  if (q.act === 'took')
    return {
      mood: 'love',
      short: ko ? `${clean(r.msg) || '약'} 먹음` : `Taken · ${clean(r.msg) || 'medicine'}`,
      say: pick(
        P(
          ['잘하셨어요! 드신 걸로 적어 뒀어요.', '좋아요. 드신 걸로 적어 뒀어요.'],
          ['잘했어! 먹은 걸로 적어 뒀어.', '좋아, 먹은 걸로 적어 뒀어.'],
          ['Nice. I marked it taken.', 'Great, marked as taken.']
        ),
        seed
      ),
    };
  if (q.act === 'snooze')
    return {
      mood: 'smile',
      short: ko ? `${q.min}분 뒤 다시` : `Again in ${q.min} min`,
      say: P(
        `네, ${q.min}분 뒤에 다시 알려 드릴게요.`,
        `응, ${q.min}분 뒤에 다시 알려 줄게.`,
        `Okay, I'll remind you again in ${q.min} minute${q.min === 1 ? '' : 's'}.`
      ),
    };
  return {
    mood: 'happy',
    short: ko ? '확인' : 'Okay',
    say: pick(
      r?.kind === 'event'
        ? P(['네, 잘 다녀오세요!', '네!'], ['응, 잘 다녀와!', '응!'], ['Okay, have a good one!', 'Sure!'])
        : P(['네!', '좋아요!'], ['응!', '좋아!'], ['Okay!', 'Sure!']),
      seed
    ),
  };
}
/** The receipt under the chat (worker/apps.js receipt style: "kind · what"), for a ring the user answered on the device. result: the act's short words. */
export function ringReceipt(name, r, result, ko) {
  const who = /lumi|루미/i.test(name || '') ? name : `${name || ''} Lumi`.trim();
  const words = ringWords(r, { lang: ko ? 'ko' : 'en' }, ko).short;
  return ko
    ? `${who}${/[가-힣]$/.test(who) && (who.charCodeAt(who.length - 1) - 0xac00) % 28 ? '이' : '가'} 알렸어요 · ${words}${result ? ' · ' + result : ''}`
    : `${who} rang · ${words}${result ? ' · ' + result : ''}`;
}
