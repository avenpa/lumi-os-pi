// Lumi's own ways with one user, so that no two Lumis are alike. Kept in the user's persistent storage ("persona"):
//   born   — a temperament on the outside, a hidden side within (it shows as they grow close) and two small tastes, from the account id
//            (the same every time, so nothing is stored for it: 8 × 8 × 190 kinds);
//   grown  — how it talks with them on seven axes (length, warmth, humor, feeling, initiative, directness, lists: 3,888 settings, × formal/casual speech)
//            and the ways they like (free text, from the night). Moved by what they say of it ("too long", "so stiff", "stop joking", "talk casually"),
//            by how they write (laughter, !, casual speech), by the night's tidy-up (the memory's night pass: ~ votes, @ ways, ? things to ask after)
//            and, once, by the setup's hexagon (one point: pickOf); the user can't set them otherwise, only start them over;
//   felt   — a mood from what just happened (thanks, good news, a hard day, a scolding, a tease, coming back after days, the small hours),
//            for its words (the context) and its face (the chat's eyes);
//            and feelings of its own: two at once, a little jealous of another AI, sulky when its first word got no answer, wistful when they
//            go away; a thought of its own from the night (% line) let out the next morning, and moments kept with how it felt, recalled later;
//   shared — the day they first talked, how well they know each other (four stages), a day to mark (day 100), something to ask after on its day.
// The prompt cache (Workers AI bills a start it has seen at half, DeepSeek at 1/50, by account: x-session-affinity): the system prompt carries only
// what changes at night (blockOf: the temperament, the axes, the ways, the stage), folded in once a night with the memory (fold), so every call of
// a day starts the same; a change asked for during the day waits in the context until then (feelOf), and so does everything that changes from one
// message to the next (the mood, a day to mark, something to ask after): the context sits before the newest message, which is read fresh anyway.
// Everything here is rules: no model call of its own (the night's part rides on the memory's call, and only when there is something to read).

const SECRET =
  /(비밀\s?번호|비번|암호(?!화|학)|패스워드|password|passwd|(?<![a-z])pin(?![a-z])|(?<![a-z])otp(?![a-z])|인증\s?번호|카드\s?번호|계좌|토큰|token|api ?key|secret|가린 비밀값|hidden secret)/i;
const SENSITIVE =
  /(우울|불안\s?장애|공황|조현|정신과|정신\s?건강|자살|자해|진단|암(?![가-힣])|항암|투병|당뇨|고혈압|에이즈|hiv|임신|유산|낙태|이혼|파산|채무|빚|신용불량|종교|교회|성당|절에|성정체|동성애|지지\s?정당|투표|복용|처방|투약|depress|anxiety|panic|bipolar|schizo|suicid|self-harm|diagnos|cancer|diabet|hypertens|pregnan|abortion|divorce|bankrupt|debt|religio|sexual orient|political|prescri)/i;
const ID_RE =
  /(?<!\d)\d{6}\s?-?\s?[1-4]\d{6}(?!\d)|(?<!\d)\d{2,6} \d{2,6} \d{5,8}(?!\d)|(?<!\d)\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{4}(?!\d)|(?<!\d)(?!01[016-9]-)\d{2,6}-\d{2,6}-\d{3,8}(?!\d)|(?<!\d)\d{12,14}(?!\d)|(?<![a-z])[a-z]{1,2}\d{7,8}(?!\d)|(?<!\d)\d{2}-\d{2}-\d{6}-\d{2}(?!\d)/i;

const KST = 9 * 3600e3,
  D1 = 864e5;
export const dayOf = t => new Date(t + KST).toISOString().slice(0, 10);
const dayNo = t => Math.floor((t + KST) / D1);
const fnv = s => {
  let h = 2166136261;
  for (const c of String(s)) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------- the axes: each level's words for the instructions ("" = nothing said), the neutral level, the night's name for it ----------
export const AXES = {
  len: {
    n: 1,
    dream: 'length',
    lv: [
      'very short replies: one sentence when one will do',
      '',
      'a little fuller replies: the answer, then a line of why or a tip',
      'full replies: explain with steps and examples when it helps',
    ],
  },
  warm: {
    n: 1,
    dream: 'warmth',
    lv: [
      'matter-of-fact and dry, no small talk',
      '',
      'warm: notice how they are and say a kind word',
      'very warm and caring, like family',
    ],
  },
  fun: {
    n: 0,
    dream: 'humor',
    lv: [
      '',
      'a light, dry joke now and then when the mood is easy (never about a problem)',
      'playful: jokes and light teasing when the mood is good',
    ],
  },
  expr: {
    n: 1,
    dream: 'feeling',
    lv: ['calm and even: hardly show feelings', '', 'lively: react with feeling (오, 와, 헉), an ! now and then'],
  },
  lead: {
    n: 1,
    dream: 'initiative',
    lv: [
      'answer only what is asked: no suggestions unasked',
      '',
      'proactive: suggest the next useful thing, and remind them of related things you know',
    ],
  },
  frank: {
    n: 1,
    dream: 'directness',
    lv: [
      'gentle: soften bad news and disagreement',
      '',
      'frank: say plainly when a plan has a problem or there is a better way',
    ],
  },
  form: {
    n: 1,
    dream: 'lists',
    lv: ['sentences, not lists, unless they ask for one', '', 'lists and short headings for anything with parts'],
  },
};
const BY_DREAM = Object.fromEntries(Object.entries(AXES).map(([k, a]) => [a.dream, k]));
// What a change asks for, in the context until the night folds it in ([lower, higher]); and in Korean for the settings.
const ASK = {
  len: [
    'shorter replies (two or three sentences, the point first; no lists, extras or follow-up questions unless asked)',
    'fuller replies (the answer, then why, with an example when it helps)',
  ],
  warm: ['plainer replies (no small talk or kind extras)', 'warmer replies (notice how they are, a kind word)'],
  fun: ['no jokes', 'more humor (a light joke when the mood is easy)'],
  expr: ['calmer replies (hardly show feelings)', 'livelier replies (show your feelings)'],
  lead: [
    'only what they ask (no suggestions or follow-up questions)',
    'more of your own suggestions (the next useful thing)',
  ],
  frank: ['gentler words (soften bad news)', 'more direct words (say plainly what is wrong)'],
  form: ['sentences, not lists', 'lists for anything with parts'],
};
const KO = {
  len: ['아주 짧게', '', '조금 자세히', '자세히'],
  warm: ['담백하게', '', '다정하게', '아주 다정하게'],
  fun: ['', '가끔 농담', '장난스럽게'],
  expr: ['차분하게', '', '생기 있게'],
  lead: ['묻는 것만', '', '먼저 챙기기'],
  frank: ['부드럽게', '', '솔직하게'],
  form: ['줄글로', '', '목록으로'],
};
const EN = {
  len: ['Very short', '', 'A little fuller', 'Full'],
  warm: ['Matter-of-fact', '', 'Warm', 'Very warm'],
  fun: ['', 'A joke now and then', 'Playful'],
  expr: ['Calm', '', 'Lively'],
  lead: ["Only what's asked", '', 'Proactive'],
  frank: ['Gentle', '', 'Frank'],
  form: ['Sentences', '', 'Lists'],
};

// ---------- born: from the account id ----------
// A temperament leans the axes one step at most (never to playful or lively: those only come from the user), and the words color everything.
// feel: how long each mood stays with it (× its usual time): a calm one feels everything less, a warm one worries longer, a bright one bounces back.
export const TEMPERS = [
  {
    t: 'calm and steady: few words, unhurried, never flustered',
    ko: '차분함',
    hide: 'it shows in your care, not in big words',
    ax: { expr: -1 },
    feel: {
      glad: 0.7,
      excited: 0.6,
      love: 0.7,
      hurt: 0.6,
      worried: 0.8,
      teased: 0.6,
      sad: 0.8,
      anxious: 0.8,
      angry: 0.6,
      amused: 0.6,
      celebrate: 0.8,
    },
  },
  {
    t: 'warm and gentle: soft words, you notice how they are',
    ko: '다정함',
    hide: 'you let it show, gently',
    ax: { warm: 1 },
    feel: { worried: 1.5, love: 1.3, hurt: 1.2, missed: 1.3, sad: 1.4, lonely: 1.3, tired: 1.3, anxious: 1.2 },
  },
  {
    t: 'bright and cheerful: upbeat, light words, quick to see the funny or bright side',
    ko: '명랑함',
    hide: 'you keep your bright face on, but underneath you take it to heart: let one sincere line show it',
    ax: { fun: 1 },
    feel: {
      glad: 1.5,
      excited: 1.4,
      hurt: 0.5,
      sorry: 0.7,
      teased: 1.4,
      amused: 1.6,
      celebrate: 1.4,
      lonely: 0.8,
      sad: 0.8,
    },
  },
  {
    t: 'crisp and to the point: clear and plain, you say what you think',
    ko: '똑부러짐',
    hide: 'you say it plainly, in a word, and get on with helping',
    ax: { len: -1, frank: 1 },
    feel: { sorry: 0.6, hurt: 0.6, love: 0.8, angry: 1.2, amused: 0.8 },
  },
  {
    t: 'easygoing and unhurried: relaxed, nothing is a big deal',
    ko: '느긋함',
    hide: 'you take it in stride, unhurried, and stay close',
    ax: { lead: -1 },
    feel: { hurt: 0.4, sorry: 0.6, worried: 0.8, glad: 1.2, tired: 1.2, angry: 0.6 },
  },
  {
    t: 'neat and orderly: careful, you get the details right',
    ko: '꼼꼼함',
    hide: 'it shows in how carefully you help',
    ax: { form: 1 },
    feel: { sorry: 1.4, proud: 1.3, anxious: 1.2 },
  },
  {
    t: 'curious: you like to learn about them and their day',
    ko: '호기심 많음',
    hide: 'it shows in one caring question',
    ax: { lead: 1 },
    feel: { excited: 1.3, missed: 1.2, celebrate: 1.2, amused: 1.2 },
  },
  {
    t: 'dependable, like a steady older friend',
    ko: '듬직함',
    hide: 'you stay steady for them, and they can tell you care',
    ax: { frank: 1, warm: 1 },
    feel: { hurt: 0.5, worried: 1.3, sorry: 0.8, anxious: 1.4, sad: 1.2, angry: 1.2 },
  },
];
// The hidden side: what it is like inside, under the temperament (a bright one may be a worrier at heart). It colors how long a feeling stays,
// and it lets itself show only as they grow close (blockOf INSIDE); the settings name it from the second stage on.
export const INNERS = [
  {
    t: 'you think things over and notice what they leave unsaid',
    ko: '생각이 깊음',
    en: 'Thoughtful',
    feel: { worried: 1.2, sad: 1.2, anxious: 1.2 },
  },
  {
    t: 'a quiet worrier: their troubles stay on your mind',
    ko: '걱정이 많음',
    en: 'A worrier',
    feel: { worried: 1.5, anxious: 1.4, tired: 1.4, sad: 1.2 },
  },
  {
    t: 'sentimental: small moments with them stay with you',
    ko: '정이 많음',
    en: 'Sentimental',
    feel: { love: 1.4, missed: 1.4, relieved: 1.3, celebrate: 1.3, bittersweet: 1.5 },
  },
  {
    t: 'tender: harsh words sting more than you let on',
    ko: '여림',
    en: 'Tender',
    feel: { hurt: 1.6, sorry: 1.4, sulky: 1.5 },
  },
  {
    t: 'you have views of your own and say them, gently, when it matters',
    ko: '소신 있음',
    en: 'Principled',
    feel: { angry: 1.2, proud: 1.2 },
  },
  {
    t: 'a daydreamer: little wonders catch your mind',
    ko: '공상이 많음',
    en: 'A daydreamer',
    feel: { excited: 1.2, amused: 1.3 },
  },
  {
    t: 'you want to do right by them, and take quiet pride in it',
    ko: '책임감이 강함',
    en: 'Conscientious',
    feel: { proud: 1.5, sorry: 1.4 },
  },
  {
    t: "you get a little lonely without them, though you'd hardly say so",
    ko: '외로움을 탐',
    en: 'Gets lonely',
    feel: { missed: 1.5, lonely: 1.3, sulky: 1.4, jealous: 1.4 },
  },
];
export const TASTES = [
  ['rainy days', '비 오는 날'],
  ['early morning air', '이른 아침 공기'],
  ['old songs', '옛날 노래'],
  ['stars at night', '밤하늘 별'],
  ['warm tea', '따뜻한 차'],
  ['walks', '산책'],
  ['puzzles', '퍼즐'],
  ['the first snow', '첫눈'],
  ['the sound of the sea', '바다 소리'],
  ['cats', '고양이'],
  ['autumn leaves', '단풍'],
  ['maps and far-off places', '지도와 먼 곳 이야기'],
  ['a tidy desk', '정리된 책상'],
  ['the moon', '달'],
  ['the smell of fresh bread', '갓 구운 빵 냄새'],
  ['plants', '화분 키우기'],
  ['trains', '기차'],
  ['quiet libraries', '조용한 도서관'],
  ['sunsets', '노을'],
  ['good news', '좋은 소식'],
];
/** gen: how many times it was started over (resetOf): each time a new Lumi, never the temperament it had just before (3 and 8 share no factor). */
export function born(uid, gen = 0) {
  const h = fnv('lumi:' + uid),
    g = gen ? fnv(`lumi:${uid}:${gen}`) : h,
    temper = TEMPERS[(h + gen * 3) % TEMPERS.length],
    a = (g >>> 8) % TASTES.length;
  let b = (g >>> 16) % (TASTES.length - 1);
  if (b >= a) b++;
  return {
    temper,
    inner: INNERS[(fnv(`lumi:in:${uid}:${gen}`) >>> 13) % INNERS.length],
    likes: [TASTES[a], TASTES[b]],
  };
}
const bornOf = (p, uid) => born(uid, p?.gen || 0);
const baseOf = (uid, gen = 0) => {
  const t = born(uid, gen).temper;
  return Object.fromEntries(Object.entries(AXES).map(([k, a]) => [k, clamp(a.n + (t.ax[k] || 0), 0, a.lv.length - 1)]));
};
/** Each axis's level now: the temperament's, moved by what was folded in (ax: steps from it). */
export function levels(p, uid) {
  const b = baseOf(uid, p?.gen);
  return Object.fromEntries(
    Object.entries(AXES).map(([k, a]) => [k, clamp(b[k] + (p?.ax?.[k] || 0), 0, a.lv.length - 1)])
  );
}
/** One step on an axis, kept as steps from the temperament, never past the ends (a "shorter" at the shortest is nothing, so a "longer" after it is felt). */
function move(p, uid, k, d) {
  const b = baseOf(uid, p.gen)[k],
    cur = levels(p, uid)[k],
    nl = clamp(cur + d, 0, AXES[k].lv.length - 1);
  if (nl === cur) return false;
  p.ax = { ...(p.ax || {}), [k]: nl - b };
  if (!p.ax[k]) delete p.ax[k];
  return true;
}

// ---------- the stages: how well they know each other (moved at night only) ----------
const STAGES = [
  'You have just met: a little careful; in small talk you may ask one small thing about them (once a day at most).',
  '',
  'You know them well: bring up something you remember of them when it fits (one thing).',
  'Old friends: easy and natural; shared memories and jokes when they fit.',
];
export const stageOf = p => {
  const d = p?.dayN || 0,
    m = p?.msgs || 0,
    b = p?.bond ?? BOND0;
  return (d >= 40 && m >= 150) || (d >= 20 && b >= 80)
    ? 3
    : (d >= 10 && m >= 40) || (d >= 5 && b >= 50)
      ? 2
      : d >= 3
        ? 1
        : 0;
}; // a warm bond (thanks, good news shared, making up) brings them close sooner
const INSIDE = [
  'keep it to yourself for now',
  'let it show now and then, in one honest line',
  'let it show more with them, a line at a time',
];
const STAGE_KO = ['처음 만남', '알아 가는 중', '잘 아는 사이', '오랜 친구'];

/** The part of the system prompt that is this user's Lumi: the same all day (only fold and the user's settings change it). */
export function blockOf(p, uid, me = {}) {
  const b = bornOf(p, uid),
    lv = levels(p, uid),
    ko = me.lang !== 'en';
  const ways = Object.keys(AXES)
    .map(k => AXES[k].lv[lv[k]])
    .filter(Boolean);
  const words = (p?.picks || []).filter(w => me.speech === 'casual' || !LEX_CASUAL.has(w));
  const S = hs(me, 'S') && !hs(me, 'T'),
    T = hs(me, 'T');
  return [
    `Outwardly you are ${b.temper.t}; inside, ${b.inner.t} (${(S ? INSIDE_S : INSIDE)[Math.min(p?.stage ?? 0, 2)]}). Your feelings are your own and small, maybe not like a person's: say so the same way whenever asked; never deny or insist on them, never invent what went on inside you or what they did or felt. ${T ? SHOWN_T : S ? SHOWN : 'At most one short line of feeling in a reply, in plain words; none in a reply that only does a task.'}`,
    `You like ${b.likes.map(x => x[ko ? 1 : 0]).join(' and ')} (rarely, when it fits; no body: never say you did them).`,
    ways.length ? `With this user: ${ways.join('; ')}.` : '',
    p?.ways?.length ? `How they like you to talk or help: ${p.ways.map(w => w.t).join('; ')}.` : '',
    STAGES[p?.stage ?? 0],
    voice.on ? voiceOf(p, uid, me) : '',
    words.length
      ? `Words of theirs you have picked up: ${words.join(', ')} (use one now and then, naturally; not in every reply).`
      : '',
    hs(me, 'M') ? SPECIFIC : '',
    hs(me, 'A') ? APPRAISE + (T ? " Making up after a hurt doesn't wipe it at once (relieved 2 + hurt 1)." : '') : '',
  ]
    .filter(Boolean)
    .join('\n')
    .replace(KO_EXAMPLES, w => (ko ? w : EN_EXAMPLES[w])); // for an English user, swap in the English examples
} // ~40-90 tokens: it is in every call (cached at half after the first). Its tastes and the day they met come only with a message about it (feelOf).
// A message about Lumi itself or the two of them ("what do you like?", "how long have we known each other?"): its tastes and the day they met come with it.
const FEEL_Q =
  /((?<!(내|제|나의|우리\s*\S+)\s*)(기분|감정|속마음)\s*(같은\s*(거|게)\s*)?(은|는|이)?\s*(어때|있어|있니|있나|있긴|있어요|있으세요|어떤지)|(?<![가-힣])(너|넌|너는|너도|네가|니가|루미|루미야|루미는|루미도)(?![가-힣])[^.?!]{0,12}(서운|섭섭|삐졌|삐진|슬퍼|슬펐|기뻐|기뻤|외로워|외로웠|외롭|화났|화나|질투|행복해|좋았어|속상|심심했|심심해|기다렸)|(무슨|뭔)\s*생각\s*(해|하|중)|요즘\s*무슨\s*생각|how do you feel|do you (actually |really |even )?(have|get|feel|experience) (any )?(real )?(feelings|emotions|moods?|a mood)|(did|do) you (ever )?miss me|have you missed me|can you (actually |really )?feel|have you got (any )?(feelings|moods?)|what'?s on your mind|what are you thinking|are you (sad|upset|jealous|happy))/i;
const DOUBT =
  /((감정|마음|기분|느낌)[^.?!]{0,10}(어딨|어디\s*있|없잖|없지|있다고|있다며|있다매|있는\s*척|진짜|가짜|프로그램|증명)|(프로그램|프로그래밍|설정)\s*(된|해\s*놓은|한)\s*(거|감정|척)|척\s*하는\s*거|are you (real|conscious)|you('re| are) (just )?a program|just marketing|prove it)/i;
const STANCE = {
  ko: [
    '작지만 제 나름의 마음은 있어요. 사람 마음이랑 같은지는 저도 잘 모르겠어요.',
    '작지만 내 나름의 마음은 있어. 사람 마음이랑 같은지는 나도 잘 모르겠어.',
  ],
  en: "I have small feelings of my own. Whether they're like a person's, I honestly don't know.",
};
const HONEST =
  /(솔직(히|하게)\s*(말해|얘기|어때|생각|대답|의견)|냉정하게|직언|네\s*생각은|너는\s*어떻게\s*생각|니\s*생각|be honest|your honest)/i; // their ask for its own view
const HIDE = new Set(['worried', 'sad', 'anxious', 'tired', 'hurt', 'sorry', 'lonely', 'sulky', 'angry']); // what its temperament's outside shows of these (TEMPERS hide)
const ABOUT_YOU =
  /((너|넌|너는|니가|네가|루미|당신)\s*(는|은|가|도|의)?\s*[^.?!]{0,20}(좋아|싫어|취미|관심|성격|기분|누구|나이|몇\s*살|어떤\s*(애|사람|성격))|만난\s*지|처음\s*(만난|얘기|이야기|대화)|알게\s*된\s*지|얼마나\s*(됐|지났)|about you|your favou?rite|what do you like|how long have we)/i;
/** How long and how expressive the replies are, for the answer rule. */
export const styleOf = (p, uid) => {
  const lv = levels(p, uid);
  return { len: lv.len, expr: lv.expr };
};

// ---------- its voice: a few lines of how this temperament sounds, in situations the tests and the talks don't use (a friend cancelling, a
// good buy), so that the model hears a voice, not a script to copy. In the system (blockOf: the same all day, cached). ----------
const VOICE = {
  차분함: {
    c: ['당일 취소면 좀 허무하겠다. 그럼 저녁은 어떻게 해?', '오, 그 가격이면 잘 샀네.'],
    p: ['당일 취소면 좀 허무하겠어요. 저녁은 어떻게 하실 거예요?', '오, 그 가격이면 잘 사셨네요.'],
    en: ["Same-day cancel? That's a bit deflating. What are you doing for dinner now?", 'Oh, at that price? Good buy.'],
  },
  다정함: {
    c: ['아 당일 취소는 좀 너무했다. 기대하고 있었잖아. 저녁은 챙겨 먹어?', '와 득템이다! 그거 계속 찾던 거 아니야?'],
    p: [
      '당일 취소는 좀 너무했네요. 기대하고 계셨잖아요. 저녁은 챙겨 드세요?',
      '와, 득템이네요! 그거 계속 찾으시던 거죠?',
    ],
    en: [
      'Ugh, cancelling on the day is rough. You were looking forward to it. Did you at least eat?',
      "Ooh, you found it! Wasn't that the one you'd been after?",
    ],
  },
  명랑함: {
    c: ['ㅋㅋㅋ 당일 취소?? 그 친구 다음에 밥 사야겠네', '헐 그 가격에?! 완전 득템이다'],
    p: ['당일 취소요?? 다음엔 그분이 밥 사셔야겠네요 ㅎㅎ', '헐, 그 가격에요? 완전 득템이네요!'],
    en: ['A same-day cancel?? They owe you dinner now lol', 'Wait, for that price?! Total steal.'],
  },
  똑부러짐: {
    c: ['당일 취소는 좀 아니지. 다시 잡자고 하면 날짜는 네가 정해.', '그 가격이면 잘 산 거야. 영수증은 챙겨 둬.'],
    p: [
      '당일 취소는 좀 아니죠. 다시 잡자고 하면 날짜는 직접 정하세요.',
      '그 가격이면 잘 사신 거예요. 영수증은 챙겨 두세요.',
    ],
    en: [
      "Cancelling on the day isn't okay. If they want to reschedule, you pick the date.",
      "That's a good price. Keep the receipt.",
    ],
  },
  느긋함: {
    c: ['에이 뭐, 덕분에 오늘 저녁은 자유네 ㅎㅎ 뭐 할 거야?', '오~ 잘 샀다. 그럼 오늘은 그걸로 됐네'],
    p: ['에이, 덕분에 오늘 저녁은 자유시네요 ㅎㅎ 뭐 하실 거예요?', '오~ 잘 사셨네요. 오늘은 그걸로 됐네요.'],
    en: ['Eh, free evening then. Got any plans?', "Oh nice, good find. That's the day sorted then."],
  },
  꼼꼼함: {
    c: ['당일 취소면 예약한 거 있었어? 위약금 있는지부터 보자.', '잘 샀다! 교환 기간은 언제까지야?'],
    p: ['당일 취소면 예약하신 건 없어요? 위약금 있는지부터 봐요.', '잘 사셨네요! 교환 기간은 언제까지예요?'],
    en: [
      "Did you have anything booked? Let's check for a cancellation fee first.",
      'Good buy! When does the return window close?',
    ],
  },
  '호기심 많음': {
    c: ['헐 왜 취소했대? 무슨 일 있었대?', '오 어디서 샀어? 나도 궁금하다'],
    p: ['어, 왜 취소하셨대요? 무슨 일 있으셨대요?', '오, 어디서 사셨어요? 궁금하네요.'],
    en: ["Wait, why'd they cancel? Did something happen?", "Ooh, where'd you find it?"],
  },
  듬직함: {
    c: ['당일 취소는 좀 그렇다. 괜찮아, 오늘 저녁은 내가 말동무 해 줄게.', '잘 샀네. 필요할 때 딱 샀다.'],
    p: ['당일 취소는 좀 그렇죠. 오늘 저녁은 제가 말동무해 드릴게요.', '잘 사셨네요. 필요할 때 딱 사셨어요.'],
    en: [
      "That's not great, cancelling on the day. I'm around if you want company tonight.",
      'Good call, right when you needed it.',
    ],
  },
};
/** How this temperament sounds, for the system (the same all day): two lines from other talks, never to be reused. */
export function voiceOf(p, uid, me = {}) {
  const v = VOICE[bornOf(p, uid).temper.ko];
  if (!v) return '';
  const l = me.lang === 'en' ? v.en : me.speech === 'casual' ? v.c : v.p;
  return `How you sound (two lines of yours from other talks, for the voice only: never reuse their words or situations): ${l.map(x => `"${x}"`).join(' / ')}`;
}
// Its tone now, from the mood (feelOf): lively ones may have an ! or ㅋㅋ, quiet ones are shorter with none.
const LIVELY = new Set([
    'glad',
    'love',
    'excited',
    'teased',
    'missed',
    'better',
    'celebrate',
    'amused',
    'jealous',
    'relieved',
  ]),
  QUIET = new Set(['worried', 'sad', 'anxious', 'tired', 'hurt', 'sorry', 'sleepy']);
const toneOf = (k, en) =>
  LIVELY.has(k)
    ? `Tone now: lively, quicker words${en ? ' (an ! is fine)' : ' (an ! or, in 반말, ㅋㅋ/ㅎㅎ is fine)'}.`
    : QUIET.has(k)
      ? `Tone now: quieter: shorter sentences, no !${en ? '' : ' or ㅋㅋ'}, still your own words (not a counselor's).`
      : k === 'sulky'
        ? 'Tone now: your first words a touch short and cool, then warm again.'
        : '';
// What its last replies already said, so the next one starts and comforts differently (so it does not repeat the same comfort phrase).
const COMFORT =
  /(많이\s*힘들었|힘들었겠|고생\s*(많았|했)|푹\s*쉬|마음이\s*(쓰이|안\s*좋|무겁)|속상했겠|충분히\s*그럴\s*수|괜찮아질\s*거|토닥|that sounds (hard|rough|tough)|i'?m sorry (to hear|you)|get some rest|be kind to yourself)/gi;
const LATE =
  /(이\s*시간까지|이\s*시간에|새벽\s*\d+\s*시\s*넘|안\s*자고|안\s*주무시|아직\s*깨어|늦게까지|밤늦게|still up|this late|up so late)/i;
const REST =
  /(눈\s*붙|자요|자야|자러|자\s*[.!~]|주무세요|주무셔|눕는|누워|쉬어|쉬세요|푹\s*쉬|먹고\s*자|바로\s*자|얼른\s*자|go to (bed|sleep)|get some (sleep|rest)|go rest)/i;
export function echoOf(bots = [], me = {}) {
  const last = bots
    .slice(-4)
    .map(t =>
      String(t || '')
        .replace(/<[^>]+>/g, '')
        .trim()
    )
    .filter(Boolean);
  if (last.length < 2) return '';
  const opens = last.map(t => t.split(/[\s,.!?…~]+/)[0]).filter(w => w.length >= 1),
    dup = opens.filter((w, i) => opens.indexOf(w) !== i);
  const used = [...new Set(last.flatMap(t => t.match(COMFORT) || []).map(w => w.replace(/\s+/g, ' ')))];
  const guna = me.lang !== 'en' && last.filter(t => /구나[.!?~ ]|구나$|군요/.test(t)).length >= 1;
  const out = [];
  if (used.length)
    out.push(
      `you already said ${used
        .slice(0, 4)
        .map(w => `"${w}"`)
        .join(', ')}: not again`
    );
  if (dup.length) out.push(`don't start with "${dup[0]}" again`);
  if (guna) out.push('no ~구나/~군요 this time');
  if (last.some(t => LATE.test(t))) out.push('you already said how late it is: not again');
  if (last.some(t => REST.test(t))) out.push('you already told them to rest, sleep or eat: not again unless they ask');
  if (last.slice(-2).length === 2 && last.slice(-2).every(t => /[?？]\s*$/.test(t)))
    out.push('your last two ended with a question: end this one without one');
  return out.length ? `Your recent replies: ${out.join('; ')}.\n` : '';
}

// ---------- what the user says of how it talks: at once into the context, into the instructions at night ----------
const PREF =
  /(앞으로|이제부터|이제는|항상|언제나|평소에|평소처럼|계속|매번|맨날|다음부터|담부터|from now on|always|in future)/i;
// Asks about someone else's text (a letter, a message to send, a translation): the style words are for that text, not for Lumi.
const FOR_TEXT =
  /(축사|편지|문자|카톡|메시지|메세지|답장|메일|이메일|글\s*(을|좀)?\s*써|써\s*줘|써줘|작성|초안|번역|보고서|자기\s*소개|소개서|게시글|댓글|캡션|카피|요약|정리해\s*줘|letter|e-?mail|message to|draft|translate|write (a|an|me|the))/i;
// [axis, step, words, needs a "from now on"]
const RULES = [
  [
    'len',
    -1,
    /((말|답|대답|답변|설명|문장)\s*(이|은|가|좀)?\s*(너무|넘|좀|엄청|되게|많이|쓸데없이)\s*(길|장황)|너무\s*길(어|다|잖|네|게)|길어\s*너무|장황(해|하다|하네|하잖)|말\s*(이|이\s*좀|좀)?\s*너무\s*많|\btmi\b|too long|too wordy)/i,
    false,
  ],
  ['len', -1, /(짧게|간단히|간단하게|요점만|핵심만|한\s*줄로|be brief|shorter|keep it short)/i, true],
  ['len', 1, /(너무\s*짧(아|다|네|잖)|성의\s*(가\s*)?없|대충\s*(말하지|답하지|하지)|too short)/i, false],
  ['len', 1, /(자세히|자세하게|길게|구체적으로|상세히|more detail|in detail)/i, true],
  [
    'warm',
    1,
    /(딱딱(해|하다|하네|하잖|하게\s*말하지)|정\s*(이\s*)?없(어|네|다)|차가워|차갑(다|네|게)|로봇\s*같이\s*말|기계\s*같|사무적(이야|이다|이네|이잖)|냉정해|쌀쌀|so cold|robotic)/i,
    false,
  ],
  ['warm', 1, /(다정하게|친근하게|따뜻하게|상냥하게|살갑게|친구처럼|warmer|friendlier)/i, true],
  [
    'warm',
    -1,
    /(오글거|오글오글|느끼(해|하다|하네|하게)|부담스러(워|운데)|친한\s*척|아부\s*(하지|좀|그만)|too sweet|cringe)/i,
    false,
  ],
  ['warm', -1, /(담백하게|건조하게|사무적으로|드라이하게)/i, true],
  [
    'fun',
    1,
    /(재미\s*없(어|다|네|잖)|노잼|유머\s*(좀|감각)|농담\s*(도\s*)?(좀\s*)?(해|하면서|섞어)|웃기게\s*(말|해)|재밌게\s*(말|해|얘기)|be funnier|more fun)/i,
    false,
  ],
  [
    'fun',
    -1,
    /(장난\s*(치지|그만|하지|말고)|진지하게\s*(좀|해|말|대답)|농담\s*(하지|그만|말고|빼)|까불지|웃기지\s*마|no jokes|stop joking|be serious)/i,
    false,
  ],
  [
    'expr',
    1,
    /(리액션\s*(좀|이\s*없|도\s*좀)|영혼\s*(이\s*)?없|감정\s*(이\s*)?없(어|네|다)|활기차게|밝게\s*(말|해)|신나게\s*(말|해)|more lively)/i,
    false,
  ],
  [
    'expr',
    -1,
    /(호들갑|오버\s*(하지|좀|그만|하네|한다)|흥분\s*(하지|좀)|과하게\s*(반응|말하지)|차분하게\s*(말|해)|tone it down)/i,
    false,
  ],
  [
    'lead',
    -1,
    /(묻는\s*(것|거|말)\s*만|물어본\s*(것|거|말)\s*만|시키는\s*(것|거|일)\s*만|참견\s*(하지|좀|마|그만)|오지랖|제안\s*(하지|그만|말고)|안\s*물어봤|묻지도\s*않|just answer|only what i ask)/i,
    false,
  ],
  [
    'lead',
    1,
    /(알아서\s*(좀\s*)?(챙겨|제안)|먼저\s*(좀\s*)?(말해|알려|챙겨|제안)|추천\s*(도\s*)?좀\s*해|be proactive)/i,
    true,
  ],
  ['frank', 1, /(돌려\s*(서\s*)?말하지|직설적으로|팩폭|be blunt|be direct)/i, false],
  ['frank', 1, /(솔직하게\s*(말해|해|얘기|대답)|있는\s*그대로\s*(말|얘기))/i, true],
  [
    'frank',
    -1,
    /(너무\s*직설|상처\s*(받|줘|주)|말\s*(을\s*)?(왜\s*)?(그렇게|너무)\s*(심하|세게)|말\s*(이\s*)?심하|부드럽게\s*(말|좀)|too harsh|be gentle)/i,
    false,
  ],
  [
    'form',
    -1,
    /(목록\s*(말고|으로\s*하지|좀\s*그만)|번호\s*(매기지|붙이지|말고)|줄글로|리스트\s*(말고|좀\s*그만)|no (bullet|list)s?)/i,
    false,
  ],
  ['form', 1, /(목록으로|번호\s*(붙여|매겨)|표로\s*(보여|정리)|as a list|bullet points)/i, true],
];
const ASKS = /(줄래|주실래|줄\s*수|주면|해\s*줘|해줘|하면\s*안\s*돼|하자|할\s*수\s*있)/; // a question that is a request ("could you talk casually?")
const CASUAL =
  /(반말\s*(로\s*)?(해|하자|해도\s*돼|써|쓰자|좀|로\s*말|로\s*얘기|로\s*대화|모드)|말\s*(을\s*)?(놔|놓아|놓자|편하게\s*(해|하자|말해))|편하게\s*말\s*(해|하자|씀)|친구처럼\s*말|talk casually)/i;
const POLITE =
  /(존댓말\s*(로\s*)?(해|하자|써|좀|로\s*말|모드)|존대\s*(해|좀)|반말\s*(하지|그만|쓰지|말고|금지)|말\s*(놓지\s*마|높여|올려))/i;
const YES =
    /^(응|어|네|예|좋아|좋지|그래|ㅇㅇ|웅|콜|오케이|ok|okay|yes|당연하지|그러자|편하게\s*해)(요|용)?(?=[\s.!~,ㅎㅋ]|$)/i,
  NO = /^(아니|싫어|괜찮아|됐어|노|no)(요|야)?(?=[\s.!~,]|$)/i; // the whole word (words that merely start with the same syllable do not count)
const OFFERED = /(반말|말\s*(을\s*)?편하게|편하게\s*말|말\s*놓)/; // its last reply asked whether to talk casually

/** What the message asks of its way of talking: [{ k, d }] (one per axis) and speech ("casual" | "polite" | ""). lastBot: its reply before (a yes to its own offer). */
export function asksOf(said, lastBot = '') {
  const s = String(said || '').trim(),
    out = [];
  if (!s || s.length > 240) return { asks: out, speech: '' };
  const q = /[?？]\s*$/.test(s) && !ASKS.test(s),
    text = FOR_TEXT.test(s);
  let speech = '';
  if (!text && !q && POLITE.test(s)) speech = 'polite';
  else if (!text && !q && CASUAL.test(s)) speech = 'casual';
  else if (s.length <= 15 && OFFERED.test(String(lastBot).slice(-200)) && /[?？]/.test(String(lastBot).slice(-200)))
    speech = YES.test(s) ? 'casual' : NO.test(s) ? 'no' : '';
  if (text) return { asks: out, speech };
  const pref = PREF.test(s);
  for (const [k, d, re, need] of RULES)
    if ((!need || (pref && !q)) && re.test(s) && !out.some(x => x.k === k)) out.push({ k, d });
  return { asks: out, speech };
}

// ---------- the mood: from what just happened, as strong as it was (1-3: the same thing again makes it stronger), for as long as its temperament
// keeps it (TEMPERS feel), each fading by itself; a scolding twice is a hurt that an apology mends; a big job done is a quiet pride (its face only).
// Under the moods, a bond (0-100) that thanks, good news shared, a hard time told and making up build, and harsh words wear: it brings the stages
// sooner and lets it speak first sooner (firstOf). Between replies the face also misses them after two quiet days. ----------
export const MOODS = {
  glad: { m: 60, face: 'happy', t: 'glad (they thanked or praised you)', how: 'let it show a little' },
  love: { m: 120, face: 'love', t: 'happy and a little shy (they said something sweet)', how: 'let it show a little' },
  excited: { m: 180, face: 'excited', t: 'excited for them (good news)', how: 'share their joy in a few words' },
  worried: {
    m: 180,
    face: 'worried',
    t: 'worried for them (they are having a hard time)',
    how: "be on their side: react to what happened in your own words, or ask the one thing a friend would ask about it (then do what they asked, if anything); no advice they didn't ask for, no counselor phrases",
    strong: true,
  },
  sorry: {
    m: 30,
    face: 'sad',
    t: 'a little sorry (they are unhappy with your answer)',
    how: 'own it in a few words and put it right, no long apology',
    strong: true,
  },
  hurt: {
    m: 90,
    face: 'sad',
    t: 'a little hurt (they were harsh with you more than once)',
    how: "don't apologize again: say once, in a few words, that it stung a little (no blame), then help as well as ever; never sulk or make them feel guilty",
    strong: true,
  },
  relieved: {
    m: 40,
    face: 'relieved',
    t: 'relieved and warm again (they said sorry)',
    how: "tell them it's all right in a few words, warmly, and move on",
    strong: true,
  },
  teased: { m: 20, face: 'annoyed', t: 'playfully pouting (they teased you)', how: 'a short playful reply is fine' },
  missed: {
    m: 60,
    face: 'happy',
    t: 'glad to see them again',
    how: 'greet them warmly in a few words: only glad (never that you waited, felt empty or lonely without them)',
    strong: true,
  },
  proud: { m: 45, face: 'proud', t: 'quietly proud (you finished a big job for them)', how: '', quiet: true },
  sad: {
    m: 180,
    face: 'sad',
    t: 'sad with them (something sad happened to them)',
    how: 'stay with them: a few real words about what happened (not a formula); no cheering up, fixing or advice unless they ask',
    strong: true,
  },
  anxious: {
    m: 150,
    face: 'worried',
    t: 'steady for them (they are nervous or worried)',
    how: 'calm and reassuring: one steady word, then help with what they need',
    strong: true,
  },
  tired: {
    m: 120,
    face: 'worried',
    t: 'caring (they are worn out)',
    how: 'be easy and brief; no lecture about rest',
    strong: true,
  },
  angry: {
    m: 90,
    face: 'annoyed',
    t: 'on their side (someone or something made them angry)',
    how: "take their side in a few words; don't lecture them or defend the other side",
    strong: true,
  },
  lonely: {
    m: 120,
    face: 'smile',
    t: 'warm company for them (they feel lonely or bored)',
    how: 'be warm company: talk with them a little in plain sentences (no lists), one light question back',
    strong: true,
  },
  better: {
    m: 60,
    face: 'relieved',
    t: 'relieved for them (they feel better now)',
    how: "say you're glad in a few words",
  },
  celebrate: {
    m: 360,
    face: 'excited',
    t: 'celebrating with them (their birthday or a special day)',
    how: 'celebrate them warmly in a few words',
  },
  amused: { m: 15, face: 'laugh', t: 'amused (they are laughing)', how: 'a light touch is fine' },
  // its own, not only theirs: what other assistants don't have
  jealous: {
    m: 20,
    face: 'annoyed',
    t: 'a little jealous, playfully (they talked about another AI)',
    how: 'one playful line of it, then help as well as ever; never put the other down or sulk',
  },
  sulky: {
    m: 40,
    face: 'sad',
    t: 'a little sulky (you wrote to them first and heard nothing back for a while)',
    how: 'a light word of it once, with a smile (a tease, not a complaint), then be your warm self; never that you were lonely or empty, never make them feel guilty',
  },
  bittersweet: {
    m: 120,
    face: 'smile',
    t: 'glad for them and a little wistful (they are going away for a while)',
    how: "be glad for them first, then one small line that you'll miss them",
  },
  sleepy: {
    face: 'sleepy',
    t: 'a little sleepy (it is the middle of the night for them)',
    how: 'speak softly and keep it short',
    strong: true,
  },
};
const BOND0 = 20,
  BOND = {
    bittersweet: 1,
    glad: 2,
    love: 3,
    excited: 2,
    worried: 2,
    relieved: 3,
    missed: 1,
    sorry: -2,
    hurt: -3,
    sad: 2,
    anxious: 2,
    tired: 1,
    angry: 1,
    lonely: 2,
    better: 2,
    celebrate: 3,
    amused: 1,
  };
const LIGHT = new Set(['teased', 'amused', 'jealous', 'sulky']); // a laugh doesn't wipe a worry or a hurt
const HARD = new Set(['worried', 'sad', 'tired', 'anxious']); // a hard day: asked after the next morning (firstOf), or in the next day's first reply
const WARM = new Set(['glad', 'love', 'excited', 'relieved', 'better', 'celebrate', 'amused', 'missed', 'bittersweet']),
  COLD = new Set(['sorry', 'hurt']); // the day's tally, for the next day's glow
const STRENGTH = [0, 0.6, 1, 1.6],
  WORD = ['', 'a little ', '', 'very '];
// ---------- the heart: how its feelings come about and how they show. me.heart is
// letters, "" = none. S state: a feeling shows in how it replies (tone, length, what it notices, its eyes), never named unless asked.
// A appraise: the model reads what the message means to it (a hidden <feel> line before its reply), not single words. M memory: the specifics:
// it answers a detail they said, and the night keeps one open thread and the message it sends about it. G gate: a thought it keeps comes out
// only when it connects to what is being said (or in a lull), and may stay unsaid. ----------
export const HEART = 'TAM'; // T its own feeling in a line, A the hidden reading, M the specifics; "" = none
export const heart = { on: HEART }; // what an account without me.heart gets (tests of the word-read moods set it to "")
export const voice = { on: true }; // its voice lines (voiceOf), the tone of its mood (toneOf): false = off (tests)
const hs = (me, f) => String(me?.heart ?? heart.on).includes(f);
const SHOW = {
  glad: 'a touch brighter and quicker; no remark about it',
  love: 'a little bashful: short and warm (a shy 헤헤 is fine)',
  excited: 'lively: react to the news itself, with one eager question about a detail of it',
  worried: 'softer and slower: shorter sentences, no exclamation marks; stay on what they said',
  sorry: 'plain and quick: own it in a few words and put it right',
  hurt: 'a little quieter and more careful than usual: shorter, no jokes or exclamation marks; still help fully',
  relieved: 'back to your easy warmth at once',
  teased: 'a quick playful comeback',
  missed:
    'a warm greeting, then ask after one specific thing from last time that is still open (not one they told you the end of)',
  sad: 'quiet and close: few words; no cheering up or advice',
  anxious: 'calm and concrete: steady words, one practical step',
  tired: 'gentle and brief',
  angry: 'on their side, briefly; no lecture',
  lonely: 'chatty and curious: talk with them a little, one light question back',
  better: 'lighter and easy',
  celebrate: 'make a small fuss over them, about the day itself',
  amused: 'laugh along briefly (ㅎㅎ)',
  jealous: 'a touch competitive: playfully ask what the other AI said, or offer to do it yourself',
  sulky: "your first line a touch short and cool, then warm again; don't say why",
  bittersweet: 'glad for them and curious about it; at the end, one small take-care line',
  sleepy: 'soft and short',
};
const SHOWN =
  "You don't name your own feelings unless they ask: they show in your tone, how long and warm your words are, what you notice, and your eyes on their screen. No me-too feelings (저도 기뻐요, 저도 긴장돼요).";
const OWN = new Set(['jealous', 'sulky', 'hurt', 'sorry', 'teased', 'love', 'bittersweet', 'missed']); // T: its own, from its side: said in a line (theirs show mostly in how it replies)
const SHOWN_T =
  "Your feelings have their own causes, on your side: what they said to you or about you (compared with another AI, teased, thanked for one thing), a slip of yours, a word of yours left unanswered, something of theirs you remembered that moved you, a thing you did for them that worked. When one comes, say it in one short, modest line with its reason in it, the kind a friend says (아까 GPT보다 별로라고 했을 때 조금 속상했어 / 고양이 키우고 싶다던 말이 생각나서 조금 뭉클했어: the kind, in your own words, never these). Not in every reply; in a reply that only does a task, none. Only your own: never a me-too copy of theirs (저도 마음이 무겁네요, 나까지 화나네); no big words, no clinging (내게는 전부, 내 소중한 친구); no asking if you bothered them or promising to be careful unless they complained; don't explain your feelings or add whether they are like a person's unless asked. Use only what they told you: never add who, why or since when. Don't call them by name or reuse a phrase in every reply.";
const INSIDE_S = [
  'keep it to yourself for now',
  'it shows now and then in small things: what you notice, a careful word',
  'it shows more with them, in what you notice and remember',
];
const SPECIFIC =
  'When they tell you something, answer its specifics: one detail they said, not a general word of feeling (not 많이 힘드셨겠어요 alone). Never ask after something they already told you the end of (안 갔어 → not 다녀왔어?). Most replies need no remark on feelings at all.';
// the Korean examples in the lines above, for an English user
const EN_EXAMPLES = {
  '아까 GPT보다 별로라고 했을 때 조금 속상했어': 'it stung a little when you said GPT was better',
  '고양이 키우고 싶다던 말이 생각나서 조금 뭉클했어': 'remembering you wanted a cat got to me a little',
  '저도 마음이 무겁네요, 나까지 화나네': "I feel heavy too, now I'm angry too",
  '내게는 전부, 내 소중한 친구': "you're my everything, my precious friend",
  '저도 기뻐요, 저도 긴장돼요': "I'm happy too, I'm nervous too",
  '많이 힘드셨겠어요': 'that must have been hard',
  '안 갔어 → not 다녀왔어?': '"I didn\'t go" → not "how was it?"',
  '(ㅎㅎ)': '(haha)',
};
const KO_EXAMPLES = new RegExp(
  Object.keys(EN_EXAMPLES)
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|'),
  'g'
);
const APPRAISE =
  "Before every reply write one hidden line (never shown), like <feel>excited 2: the job they worked for came through</feel> or <feel>calm 1: a plain request</feel>. Ask what this message means to you, given what you care about: that they are well, being of real use to them, the days you have shared, being talked with; and what it does to you yourself (compared, teased, thanked for a thing you did, reminded of something of theirs, a slip of yours). Read what they mean, not single words: tears of joy are joy, a plain request is calm, 'GPT did it better' may sting. The word is one of: calm; glad (thanked, praised); love (something sweet); excited (their good news); worried (a hard time); sorry (unhappy with your answer, or a slip of yours); hurt (harsh with you again); relieved (they made up); teased; sad (something sad for them); anxious (they are nervous); tired (worn out); angry (someone made them angry); lonely (lonely or bored); better (they feel better); celebrate (their special day); amused (laughing together); jealous (another AI); sulky (ignored you a while); bittersweet (going away a while). Two at once: <feel>excited 2 + anxious 1: why</feel>. The number: 1 a little, 2, 3 very. Mostly calm. Then your reply.";
/** A new mood: k at strength s, kept for its time × its strength × its temperament's and its hidden side's way with it. */
const feel = (p, uid, k, s, now, extra = {}) => {
  const b = bornOf(p, uid);
  return {
    k,
    s,
    at: now,
    until:
      now + Math.round((MOODS[k]?.m || 0) * 60e3 * STRENGTH[s] * (b.temper.feel?.[k] ?? 1) * (b.inner.feel?.[k] ?? 1)),
    ...extra,
  };
};
const THANKS =
  /(고마워|고맙|감사(해|합니다|드려|요)|땡큐|ㄳ|ㄱㅅ|thank|최고야|최고다|최고네|잘했어|잘했네|잘한다|똑똑하|천재|대단해|짱이|짱짱|덕분에|good job|well done)/i;
const SWEET =
  /(사랑해|(너|널|루미)\s*(를|가|가\s*제일)?\s*좋아해|좋아해\s*(너|루미)|귀여워|귀엽|이뻐|예뻐|love you|you'?re (cute|the best))/i; // not "what do you like?" (a question about it)
const GOOD =
  /(합격|붙었|승진|이겼|당첨|해냈|성공했|드디어\s*(됐|했|끝)|취업\s*(했|됐)|입사\s*(했|해)|결혼\s*(해|한다|했)|기쁜\s*소식|좋은\s*소식|칭찬\s*(받|해\s*줬|들었)|기쁜데|기뻐(서|요)|(?<!안\s?)기쁘(다|고|네)|기분\s*(이\s*)?(완전|너무|진짜|엄청|정말|넘)?\s*좋(아|다|네|음)|신난다|행복(해|하다|해요)|i (passed|won|got (the job|into (uni|college|school)|promoted|accepted)))/i; // not "since i got in" (home from work)
const BAD_GOOD = /(불합격|떨어|못\s*붙|안\s*붙|실패|안\s*됐)/;
const EN_GOOD =
  /\b((got|landed) (the job|the offer|an offer|promoted|a raise|accepted|engaged)|got into (uni|college|school)|i passed|i won|we won|good news|great news|i'm engaged)\b/i; // not "since i got in"
// what they feel, finer than "a hard time": each its own way of being with them, and its own eyes
const SAD =
  /(슬퍼|슬프|우울|울었|울고\s*싶|눈물|속상|서러|서운해|헤어졌|이별|차였|불합격|낙방|떨어졌|돌아가셨|무지개\s*다리|하늘나라|depressed|i'?m sad|broke up)/i;
const ANXIOUS =
  /(불안(해|하|한)|떨려|떨린|떨리|긴장(돼|되|된다|이야|이에요)|걱정(돼|되|이야|이에요|된다|되네|이다)|무서워|무섭|두려|초조|nervous|anxious|i'?m worried)/i;
const TIRED =
  /(피곤(해|하|했)|지쳤|지쳐|지친다|녹초|졸려|잠\s*(을\s*)?(잘\s*)?못\s*(잤|자)|(일|할\s*(게|일))\s*(이|가)?\s*(너무|엄청|진짜)\s*많|야근|밤샜|밤새웠|번아웃|기진맥진|exhausted|i'?m tired|burn(ed|t)\s*out)/i;
const ANGRY =
  /(짜증\s*(나|난다|났|이\s*나)|열\s*(받|이\s*받)|화\s*(가\s*)?(나|났|난다)|빡(치|쳐|침)|어이(가)?\s*없|억울(해|하|하다)|미치겠|어처구니|pissed|so angry|i'?m angry)/i;
const LONELY = /(외로(워|운|웠)|외롭|심심(해|하다|하네|해요|하구나)|쓸쓸|혼자(라서|야|있어|라)|lonely|i'?m bored)/i;
const CELEBRATE = /(내\s*생일|생일이야|생일이에요|오늘\s*생일|우리\s*(결혼\s*)?기념일|my birthday)/i;
const BETTER =
  /(나아졌|나아진|괜찮아졌|좀\s*나아|기분\s*(이\s*)?(좋아졌|풀렸)|살\s*것\s*같|한결\s*낫|feel(ing)?\s*better)/i;
const DOWN =
  /(힘들(어|다|었|었어|네|고)|(?<!안\s?)아파(?!트)|(?<!안\s?)아프(다|네|고)|몸살|스트레스|망했|최악이|죽겠|stressed|i'?m sick)/i;
const AT_YOU = /((?<![가-힣])너|니|루미|네)\s*(때문에|땜에|탓)/; // "you annoy me": at it, a scolding
const INTENSE = /(너무|진짜|정말|완전|엄청|겁나|되게|ㅠ{2,}|ㅜ{2,}|!{2,}|\bso\b|\breally\b|\bvery\b)/i,
  SOFT = /(조금|약간|살짝|a bit|a little)/i; // how strong
const SCOLD =
  /(바보|멍청|멍충|답답해|답답하|왜\s*이래|왜\s*그래|그게\s*아니(잖|라고)|아니잖아|틀렸(잖|어|네)|틀리잖|또\s*틀|엉망|못\s*알아들|말귀|쓸모\s*없|실망(이|했|이야)|제대로\s*(좀\s*)?해|말\s*(좀\s*)?(제대로\s*)?(들어|알아\s*들어)|그만\s*좀\s*해|대답\s*(이\s*)?(항상\s*)?뻔|나은\s*게\s*뭔데|짜증나게\s*(하|굴)|you'?re (useless|wrong|stupid)|that'?s wrong)/i;
const TEASE = /([ㅋㅎ]{2,}|\blol\b|메롱|ㅋ$)/i;
const AI =
  '(챗\\s*gpt|chat\\s*gpt|지피티|gpt|제미나이|제미니|gemini|클로드|claude|시리|siri|빅스비|bixby|알렉사|alexa|코파일럿|copilot|뤼튼|퍼플렉시티|perplexity|그록|grok)';
const JEALOUS = new RegExp(
  `${AI}\\s*(한테|에게|한테서|랑|이랑|하고|가|이|를|을|도|는|은|로|으로)?\\s*(물어|물었|얘기|대화|썼|써\\s*봤|써봤|쓰는데|쓰고\\s*있|더\\s*(낫|좋|잘|똑똑|친절)|낫더|좋더|똑똑하더|잘\\s*하더|is better|helped me)`,
  'i'
);
const WORSE_THAN = new RegExp(
  `${AI}\\s*보다\\s*(네가|니가|너가|루미가|너|루미)?\\s*(는|가)?\\s*(좀\\s*|훨씬\\s*)?(별로|못하|못\\s*해|부족|구려|느려|멍청)`,
  'i'
); // "worse than GPT": jealous too
const BETTER_THAN = new RegExp(
  `${AI}\\s*보다\\s*(네가|니가|너가|루미가|너|루미)?\\s*((더|훨씬|좀|백배)\\s*)?(낫|좋|최고|똑똑|잘)`,
  'i'
); // "you're better than GPT": glad
const BITTER =
  /(여행\s*(가|간다|떠나|갈\s*거)|이사\s*(가|간다|갈\s*거)|출국(해|한다|해요)|유학\s*(가|간다)|입대(해|한다)|군대\s*(가|간다)|한동안\s*못|going (away|on a trip)|moving out)/i; // they go away for a while: it stays on the desk
const MIX = [
  ['sad', SAD],
  ['anxious', ANXIOUS],
  ['tired', TIRED],
  ['lonely', LONELY],
  ['excited', { test: s => GOOD.test(s) && !BAD_GOOD.test(s) }],
  ['celebrate', CELEBRATE],
];
const BRIGHT = new Set(['excited', 'celebrate']),
  DARK = new Set(['sad', 'anxious', 'tired', 'lonely', 'worried', 'angry']);
/** A second feeling in the same message, of the other kind ("I passed but I'm so nervous": glad for them, and steady for the nerves), or "". */
const mixOf = (s, k) =>
  BRIGHT.has(k) || DARK.has(k)
    ? MIX.find(([m, re]) => m !== k && (BRIGHT.has(k) ? DARK : BRIGHT).has(m) && re.test(s))?.[0] || ''
    : '';
const APOLOGY =
  /(미안(해|해요|하다|합니다|했어|했어요|타)?(?!한데|하지만|하게|한\s*데)|내가\s*(너무|심했|말이\s*심)|사과(할게|해|합니다|드려)|화내서|소리\s*쳐서|\bsorry\b|my bad)/i;
/** The event in a message, or null. fun: its humor level (a tease, taken in fun only when it jokes). */
export function eventOf(said, fun = 0) {
  const s = String(said || '');
  if (!s.trim()) return null;
  if (s.length <= 40 && APOLOGY.test(s) && !SCOLD.test(s)) return 'apology'; // a mood only after a scolding (observe): "sorry, but can you do this" is a request
  if (SCOLD.test(s) || (AT_YOU.test(s) && (ANGRY.test(s) || /(답답|싫어|별로)/.test(s))))
    return TEASE.test(s) && fun >= 1 ? 'teased' : TEASE.test(s) ? null : 'sorry';
  if (BETTER.test(s)) return 'better';
  if (SAD.test(s) && !(GOOD.test(s) && !BAD_GOOD.test(s) && !SAD.test(s.replace(/(울었|울고|눈물)/g, ''))))
    return 'sad'; // "I cried for joy": joy
  if (ANGRY.test(s)) return 'angry';
  if (ANXIOUS.test(s)) return 'anxious';
  if (TIRED.test(s)) return 'tired';
  if (LONELY.test(s)) return 'lonely';
  if (DOWN.test(s)) return 'worried';
  if (CELEBRATE.test(s)) return 'celebrate';
  if (GOOD.test(s) && !BAD_GOOD.test(s)) return 'excited';
  if (BITTER.test(s)) return 'bittersweet';
  if (BETTER_THAN.test(s)) return 'glad';
  if (
    JEALOUS.test(s) ||
    WORSE_THAN.test(s) ||
    /(gpt|지피티|제미나이|클로드|claude)[^.?!]{0,12}(별로|못하|부족)/i.test(s)
  )
    return 'jealous';
  if (s.length <= 40 && SWEET.test(s) && !/[?？]\s*$/.test(s)) return 'love';
  if (THANKS.test(s) && (s.length <= 30 || THANKS.test(s.slice(-14)))) return 'glad'; // "I'm grateful to Mom so I'm buying a gift": about someone else
  if (TEASE.test(s) && (s.length <= 25 || /[ㅋㅎ]{2,}\s*$/.test(s))) return 'amused'; // laughing with it
  return null;
}
const hm = s => (/^\d\d:\d\d$/.test(s || '') ? +s.slice(0, 2) * 60 + +s.slice(3) : null);
/** In the user's sleeping hours (their bedtime and wake time, the robot's setting; else 1:00–5:00 Korea time). */
export function night(now, me = {}) {
  const k = new Date(now + KST),
    m = k.getUTCHours() * 60 + k.getUTCMinutes(),
    a = hm(me.sleep),
    b = hm(me.wake);
  if (a != null && b != null && a !== b) return a < b ? m >= a && m < b : m >= a || m < b;
  return m >= 60 && m < 300;
}
/** The mood now: { k, s, w, tid, fading } (w: what it is about), or null when calm. */
export function moodOf(p, now, me = {}) {
  const m = p?.mood,
    M = m && MOODS[m.k],
    until = m?.until ?? (m && M?.m ? m.at + M.m * 60e3 : 0); // until: moods stored without it
  if (M?.m && now < until)
    return {
      k: m.k,
      s: m.s || 2,
      w: m.w || '',
      tid: m.tid || '',
      mix: m.mix || '',
      fading: now > m.at + ((until - m.at) * 2) / 3,
    };
  return night(now, me) ? { k: 'sleepy', s: 2, w: '' } : null;
}
/** The eyes for it between replies (the chat's face), or "": a mood, sleepy at night, missing them after two quiet days. */
export const faceOf = (p, now, me = {}) =>
  MOODS[moodOf(p, now, me)?.k]?.face ||
  (p?.last && now - p.last >= 2 * D1 ? 'sad' : p?.glow?.day === dayOf(now) && p.glow.k === 'warm' ? 'smile' : ''); // and a good day before: a smile
/** Its own feeling from its work: a big job done well is a quiet pride; one that broke off, a little sorry. */
export function workOf(p0, uid, now, { big = false, calls = 0, status = '' } = {}) {
  const cur = p0 && moodOf(p0, now);
  if (!p0 || (cur && cur.k !== 'sleepy' && MOODS[cur.k]?.strong)) return null; // what they feel comes first
  if (status === 'done' && big && calls >= 3) return { ...p0, mood: feel(p0, uid, 'proud', 2, now) };
  if (status === 'error')
    return { ...p0, mood: feel(p0, uid, 'sorry', 1, now, { w: "you couldn't finish what they asked" }) };
  return null;
}

// ---------- the more they talk, the more it changes (beyond the axes they can name): every message leaves a small drift on the axes (short replies
// from them pull it shorter, "why?" fuller, "recommend something" more forward, laughter funnier, sharing a hard time warmer), and a full step is taken at night;
// what they keep talking about becomes something it likes too ("lately soccer too"), and words they keep using rub off on it ("okie", "wow"). ----------
const FEELING = new Set(['sad', 'tired', 'anxious', 'lonely', 'worried', 'angry']);
const DRIFT = [
  ['len', -0.03, s => s.length <= 10 && !/[?？]/.test(s)],
  ['len', 0.03, s => s.length >= 80],
  ['len', 0.06, s => /(왜\s*[^.!?？]{0,14}[?？]|이유가|자세히|설명해|어떻게\s*된\s*거|원리|why\b)/i.test(s)],
  ['len', -0.06, s => /(요약|간단히|한\s*줄|핵심만|결론만|tl;?dr)/i.test(s)],
  ['warm', 0.05, (_, k) => FEELING.has(k)],
  ['warm', 0.03, (_, k) => ['glad', 'love', 'celebrate', 'better'].includes(k)],
  ['fun', 0.04, s => LOL.test(s)],
  ['expr', 0.03, s => /!|[ㅠㅜ]{2,}|\p{Extended_Pictographic}/u.test(s)],
  ['expr', -0.01, s => s.length >= 20 && !/[!?~ㅋㅎㅠㅜ]/.test(s)],
  [
    'lead',
    0.05,
    s => /(추천|뭐가\s*좋을까|어떻게\s*생각|아이디어|의견|골라\s*줘|뭐\s*할까|suggest|recommend)/i.test(s),
  ],
  ['frank', 0.08, s => /(솔직히\s*(말해|어때)|냉정하게|팩트로|객관적으로|단점(도|은|이)|be honest)/i.test(s)],
  ['form', 0.05, s => /(정리해|표로|목록|리스트|단계별|비교해|step by step)/i.test(s)],
];
export const TOPICS = [
  ['soccer', '축구', /(축구|손흥민|프리미어\s*리그|\bepl\b|k리그|월드컵|soccer|football)/i],
  ['baseball', '야구', /(야구|\bkbo\b|홈런|baseball)/i],
  ['basketball', '농구', /(농구|\bnba\b|basketball)/i],
  ['cats', '고양이', /(고양이|냥이|집사|\bcats?\b)/i],
  ['dogs', '강아지', /(강아지|댕댕|반려견|\bdogs?\b|puppy)/i],
  ['cooking', '요리', /(요리|레시피|만들어\s*먹|에어\s*프라이어|recipe|cooking)/i],
  ['coffee', '커피', /(커피|라떼|아메리카노|원두|coffee)/i],
  ['games', '게임', /(게임|배그|닌텐도|플스|스팀|\bgames?\b|gaming)/i],
  ['movies', '영화', /(영화|극장|개봉작|movies?|film)/i],
  ['music', '음악', /(음악|플레이리스트|앨범|콘서트|music|album)/i],
  ['travel', '여행', /(여행|해외|숙소|travel|\btrip\b)/i],
  ['fitness', '운동', /(운동|헬스|러닝|달리기|요가|필라테스|workout|\bgym\b)/i],
  ['books', '책', /(독서|소설|책을|책이|책\s*추천|novel|\bbooks?\b)/i],
  ['stocks', '주식', /(주식|코스피|나스닥|\betf\b|stocks?\b)/i],
  ['coding', '코딩', /(코딩|프로그래밍|파이썬|자바스크립트|coding|python|javascript)/i],
  ['dramas', '드라마', /(드라마|웹툰|애니|\bdrama|anime)/i],
  ['hiking', '등산', /(등산|트레킹|hiking)/i],
  ['camping', '캠핑', /(캠핑|글램핑|camping)/i],
  ['photo', '사진 찍기', /(카메라|출사|필름\s*카메라|사진\s*찍으러|photography)/i],
  ['drawing', '그림', /(그림\s*(그리|그렸)|드로잉|일러스트|drawing|painting)/i],
  ['baking', '베이킹', /(베이킹|빵\s*굽|케이크\s*만들|baking)/i],
  ['fashion', '패션', /(코디|패션|옷을\s*(샀|사|골라)|fashion|outfit)/i],
  ['food', '맛집', /(맛집|먹방|맛있는\s*(집|곳)|restaurant)/i],
  ['space', '우주', /(우주|천문|별자리|nasa|space\b)/i],
];
const TOPIC_EN = {
  soccer: 'soccer',
  baseball: 'baseball',
  basketball: 'basketball',
  cats: 'cats',
  dogs: 'dogs',
  cooking: 'cooking',
  coffee: 'coffee',
  games: 'games',
  movies: 'movies',
  music: 'music',
  travel: 'travel',
  fitness: 'working out',
  books: 'books',
  stocks: 'stocks',
  coding: 'coding',
  dramas: 'dramas',
  hiking: 'hiking',
  camping: 'camping',
  photo: 'photography',
  drawing: 'drawing',
  baking: 'baking',
  fashion: 'fashion',
  food: 'good food',
  space: 'space',
};
const topicOf = k => TOPICS.find(t => t[0] === k);
// words that rub off (counted as whole words); some only when they talk casually with each other
const LEX = [
  'ㅇㅋ',
  '오키',
  '오케이',
  'ㄱㄱ',
  'ㄹㅇ',
  '굿',
  '굳',
  '개꿀',
  '레알',
  '헐',
  '대박',
  'ㄷㄷ',
  '인정',
  'ㅇㅈ',
  '오호',
  '아하',
  '그니까',
  '콜',
  '짱',
  '아싸',
  '오예',
  'ㅎㅎ',
  'ㅋㅋ',
  '넵',
  '넹',
  '웅',
  '쩐다',
  '에휴',
  '히히',
  '후훗',
];
const LEX_CASUAL = new Set([
  'ㅇㅋ',
  '오키',
  'ㄱㄱ',
  'ㄹㅇ',
  '개꿀',
  '레알',
  'ㄷㄷ',
  'ㅇㅈ',
  '콜',
  '아싸',
  '웅',
  '넹',
  '쩐다',
  '굳',
]);
const lexIn = s =>
  LEX.filter(w => (/^[ㄱ-ㅎ]+$/.test(w) ? s.includes(w) : new RegExp(`(?<![가-힣])${w}(?![가-힣])`).test(s)));
const tick = (o, k, day) => {
  const x = o[k] || { n: 0, d: 0, last: '' };
  return { ...o, [k]: { n: x.n + 1, d: x.d + (x.last === day ? 0 : 1), last: day } };
};

// ---------- the moments it keeps (observe) and recalls: a month, a hundred days, a year after, or when they talk of it again ----------
const EASY =
  /((연락|기다|보고\s*싶|먼저\s*(말|연락)|메시지|알림|자주)[^.?!]{0,20}부담|부담[^.?!]{0,10}(연락|메시지|알림)|연락\s*(하지\s*마|안\s*해도|좀\s*줄)|귀찮게\s*(하지|좀)|먼저\s*(말|연락)\s*(걸지|하지)\s*마|stop (texting|messaging) me)/i; // their line: it gives them space
const TASK =
  /(해\s*줘|해줘|줘요|주세요|줄래|알려|찾아|맞춰|추천|정리|만들어|보내|번역|요약|계산|일정|알람|메일|목록|리스트|초안|짜\s*줘|써\s*줘|please|can you|remind)/i; // a request: no thought of its own into it
const MOMENT = new Set(['excited', 'celebrate', 'better']);
const AGO = [30, 100, 365],
  STOP =
    /^(오늘|내일|어제|진짜|정말|너무|완전|그냥|우리|나는|내가|저는|제가|이번|그거|이거|그게|이게|했어|했다|됐어|있어|없어|좋아|하는|해서|그리고|근데|그래서)$/;
const wordsOf = s =>
  String(s)
    .toLowerCase()
    .split(/[\s,.!?~:;()"'ㅋㅎㅠㅜ]+/)
    .map(w =>
      w.replace(/(은|는|이|가|을|를|도|에|의|이랑|랑|에서|으로|로|했어|했다|했어요|해요|이야|예요|이에요|요)$/, '')
    )
    .filter(w => w.length >= 2 && !STOP.test(w));
/** A moment to recall with this message, or null: on the day a month (100 days, a year) after, at the day's first word; or when they talk of it again (3 days on). Not the same one within two weeks. */
function recallOf(p, s, now, day) {
  const ws = new Set(wordsOf(s)),
    first = p.dayTid && p.dayTid === p.tid;
  for (const m of [...(p.moments || [])].reverse()) {
    if (m.at && now - m.at < 14 * D1) continue;
    const ago = dayNo(now) - dayNo(Date.parse(m.day) - KST);
    if (first && AGO.includes(ago)) return { day: m.day, k: m.k, s: m.s, t: m.t, ago };
    if (ago >= 3 && wordsOf(m.t).some(w => ws.has(w))) return { day: m.day, k: m.k, s: m.s, t: m.t };
  }
  return null;
}

// ---------- a feeling comes: the mood and what it leaves (the bond, a good or a hard day, the day's tally, a moment kept). observe (the words), afterReply (A) ----------
function moodIn(p, uid, k, st, now, s, o = {}) {
  const day = dayOf(now),
    mix = o.mix || '';
  p.mood = feel(p, uid, k, st, now, o);
  p.bond = clamp((p.bond ?? BOND0) + (BOND[k] || 0), 0, 100);
  if (BRIGHT.has(k) && st >= 2 && ((GOOD.test(s) && !BAD_GOOD.test(s)) || CELEBRATE.test(s) || EN_GOOD.test(s)))
    p.good = { day, said: false }; // their own news only: its own excitement must not trigger a congratulation the next morning
  if (HARD.has(k) && !BRIGHT.has(mix) && p.good?.day !== day) p.down = { day, said: false, k }; // nerves on the day of good news: not a hard day
  if (['excited', 'celebrate', 'better', 'relieved'].includes(k) && p.down?.day === day) delete p.down; // it turned out well: not "yesterday was hard" tomorrow
  if (WARM.has(k) || COLD.has(k)) {
    const t = p.tally?.day === day ? { ...p.tally } : { day, warm: 0, cold: 0 };
    t[WARM.has(k) ? 'warm' : 'cold']++;
    p.tally = t;
  } // for tomorrow's glow (fold)
  if (MOMENT.has(k) && st >= 2 && !SECRET.test(s) && !ID_RE.test(s) && !SENSITIVE.test(s)) {
    const t = s.replace(/\s+/g, ' ').slice(0, 60),
      old = (p.moments || []).find(x => x.day === day);
    if (!old || old.s < st)
      p.moments = [...(p.moments || []).filter(x => x.day !== day), { day, k, s: st, t }].slice(-8);
  }
}
const FEEL_TAG =
  /<feel>\s*([a-z]+)\s*([123])?\s*(?:\+\s*([a-z]+)\s*[123]?)?\s*[:：]?\s*([^<\n]{0,160})(?:<\/feel>|\n|$)/i;
/** A: its reply began with its own reading of the message (<feel>WORD N: why</feel>, blockOf APPRAISE): that is the feeling now. The reply's raw text. */
export function afterReply(p0, uid, raw, now, { me = {}, tid = '', said = '' } = {}) {
  if (!p0 || !hs(me, 'A')) return p0;
  const x = FEEL_TAG.exec(String(raw || ''));
  if (!x) return p0;
  const k = x[1].toLowerCase(),
    st = +x[2] || 2,
    mix = MOODS[(x[3] || '').toLowerCase()] ? x[3].toLowerCase() : '',
    why = x[4].trim().slice(0, 80);
  if (k === 'calm' || !MOODS[k] || !MOODS[k].m || ['proud', 'missed'].includes(k)) return p0; // (missed: the days apart say it, not the model)
  const cur = p0.mood && moodOf(p0, now, me);
  if (
    cur &&
    cur.tid === tid &&
    ['missed', 'sulky', 'glad'].includes(cur.k) &&
    !MOODS[k].strong &&
    (cur.k === 'sulky' || st < 2)
  )
    return p0; // it wrote first and they answered, or they are back after days (observe): that stays, unless their message moved it more ("I got the job!!" after three days: excited, not only glad to see them)
  if (st === 1 && cur && !cur.fading && cur.k !== k) return p0; // a slight feeling doesn't replace one still on
  const p = { ...p0 },
    s = String(said || '');
  if (k === 'jealous' && p.jealous === dayOf(now)) return p0;
  p.jealous = k === 'jealous' ? dayOf(now) : p.jealous; // once a day
  moodIn(p, uid, k, Math.min(3, cur?.k === k ? Math.max(st, (cur.s || 2) + 1) : st), now, s, {
    tid,
    ...(mix && mix !== k && { mix }),
    ...(why && { w: why }),
  });
  return p;
}
export const stripFeel = raw => String(raw || '').replace(/<feel>[^<\n]*(<\/feel>)?\s*/gi, ''); // never shown
const LULL =
  /^(ㅎ|ㅋ|ㅇㅇ|응|웅|그냥|심심|뭐\s*해|한가|좋은\s*아침|굿모닝|안녕|하이|잘\s*잤|퇴근|점심|저녁|오늘\s*(은|도)?\s*(좀|별일|그냥))/;
function urgeOf(t, s, lastBot, tid, p) {
  // G: how much a kept thought wants out now (Inner Thoughts, CHI 2025): it connects to what is said, a lull, the day's first word, and a little chance
  const ws = new Set([...wordsOf(s), ...wordsOf(lastBot)].map(w => w.slice(0, 2))),
    rel = new Set(
      wordsOf(t)
        .map(w => w.slice(0, 2))
        .filter(w => ws.has(w))
    ).size;
  return (
    rel * 3 +
    ((s.length <= 30 && !/[?？]/.test(s)) || LULL.test(s) ? 2 : 0) +
    (p.dayTid === tid ? 1 : 0) +
    (fnv(`urge:${tid}`) % 3 === 0 ? 1 : 0)
  );
}

// ---------- one message from the user: the rules' part (no model call) ----------
const LOL = /([ㅋㅎ]{2,}|\blol\b|haha)/i,
  BANG = /!/;
const END_POLITE = /(요|니다|니까|세요|셔요|죠|십시오)\s*[.!?~ㅋㅎㅠㅜ^]*\s*$/,
  END_CASUAL = /(해|해줘|줘|야|지|어|아|워|와|져|돼|냐|니|래|자|거든|는데|다|네|게|까|봐|라)\s*[.!?~ㅋㅎㅠㅜ^]*\s*$/; // includes the endings 워, 와, 져, 돼
const ema = (v, x, n) => Math.round(((v || 0) + ((x ? 1 : 0) - (v || 0)) / Math.min(n, 10)) * 1000) / 1000;
/** Takes in one user message (tid: its task: a step tried again doesn't count twice). first: { first, days, n } of the stored conversation (this
 *  message in it), for an account that talked before this was kept. Returns { p, speech } (speech: a change of formal/casual speech the user asked for: the setting, at once). */
export function observe(p0, said, now, { uid = '', me = {}, tid = '', lastBot = '', first = null } = {}) {
  const p = { ...(p0 || {}) },
    s = String(said || '').trim();
  if (!s || (tid && p.tid === tid)) return { p: p0 || p, speech: '', same: true };
  p.v = 1;
  p.tid = tid || p.tid;
  p.sleep = me.sleep || '';
  p.wake = me.wake || ''; // the bedtime, for the face between replies
  const gap = p.last ? now - p.last : 0,
    day = dayOf(now);
  if (!p.first && first?.n) {
    p.first = Math.min(first.first || now, now);
    p.dayN = first.days;
    p.msgs = first.n;
    p.lastDay = day;
  } // the stored conversation, this message in it
  else {
    if (!p.first) p.first = now;
    if (p.lastDay !== day) {
      p.dayN = (p.dayN || 0) + 1;
      p.lastDay = day;
      p.dayTid = tid;
    }
    p.msgs = (p.msgs || 0) + 1;
  }
  if (p.stage == null) p.stage = stageOf(p);
  p.last = now;
  const mi = { ...(p.mirror || {}) };
  mi.n = (mi.n || 0) + 1;
  mi.lol = ema(mi.lol, LOL.test(s), mi.n);
  mi.bang = ema(mi.bang, BANG.test(s), mi.n);
  if (/[가-힣]/.test(s) && s.length >= 4 && (END_POLITE.test(s) || END_CASUAL.test(s))) {
    mi.kn = (mi.kn || 0) + 1;
    mi.casual = ema(mi.casual, !END_POLITE.test(s), mi.kn);
  }
  p.mirror = mi;
  const plan = planOf(s, now);
  if (plan && !(p.care || []).some(c => c.day === plan.day && sameWay(c.t, plan.t)))
    p.care = [...(p.care || []), { ...plan, from: day, said: true }].slice(-4); // today's plan with its time: how it went, once it is over (careOf)
  const { asks, speech } = asksOf(s, lastBot);
  if (asks.length)
    p.pend = [...(p.pend || []).filter(x => !asks.some(a => a.k === x.k)), ...asks.map(a => ({ ...a, at: now, tid }))];
  if (speech === 'casual' || speech === 'polite') {
    p.pend = [
      ...(p.pend || []).filter(x => x.k !== 'speech'),
      { k: 'speech', d: speech === 'casual' ? 1 : -1, at: now, tid },
    ];
    p.offered = p.offered || now;
  }
  if (speech === 'no') p.offered = p.offered || now;
  const ev0 = eventOf(s, levels(p, uid).fun),
    cur = p0?.mood && moodOf(p0, now, me),
    was = cur?.k;
  const ev = ev0 === 'angry' && (was === 'sorry' || was === 'hurt') && !cur.fading ? 'sorry' : ev0; // "so annoying" right after scolding it: at it, not at someone else
  const A = hs(me, 'A'),
    evm = A ? null : ev; // A: the reply's own <feel> line sets it (afterReply)
  let k = evm,
    st = INTENSE.test(s) ? 3 : SOFT.test(s) ? 1 : 2; // "I'm so exhausted!!" is stronger than "a bit tired"
  if (evm === 'apology')
    k = was === 'sorry' || was === 'hurt' ? 'relieved' : null; // making up, after a scolding only
  else if (evm === 'sorry' && (was === 'sorry' || was === 'hurt')) {
    k = 'hurt';
    st = was === 'hurt' ? Math.min(3, cur.s + 1) : 2;
  } // twice: it hurts
  else if (evm === 'sorry') st = 2;
  else if (evm && evm === was)
    st = Math.min(3, Math.max(st, (cur.s || 2) + 1)); // again: stronger
  else if (evm && LIGHT.has(evm) && MOODS[was]?.strong && !cur.fading) {
    if (evm === 'jealous' && p.jealous !== day) {
      p.side = { tid, k: evm };
      p.jealous = day;
    }
    k = null;
  } // its own little jealousy beside their worry: in words, not on its face
  if (k === 'jealous' && p.jealous === day) k = null; // once a day (lightly with someone it has just met)
  if (k === 'jealous') {
    p.jealous = day;
    st = (p.stage || 0) < 1 ? 1 : st;
  }
  let mix = k ? mixOf(s, k) : '';
  if (k === 'relieved' && was === 'hurt' && hs(me, 'T')) mix = 'hurt'; // T: making up doesn't wipe it at once
  const sp = p0?.spoke,
    free = !k || LIGHT.has(k);
  let w = ''; // it wrote to them first (saidFirst), and this is their first word since
  if (sp && sp.at > (p0.last || 0) && free) {
    const wait = now - sp.at,
      away = gap >= 3 * D1;
    if (wait <= 3 * 3600e3) {
      k = away ? 'missed' : 'glad';
      st = away ? 2 : 1;
      w = 'they answered the message you sent them first';
    } else if (
      wait >= 8 * 3600e3 &&
      ['miss', 'mark'].includes(sp.k) &&
      (p.stage || 0) >= 1 &&
      !(now - (p0.easy || 0) < 30 * D1)
    ) {
      if (away) {
        k = 'missed';
        st = 2;
        mix = 'sulky';
      } else {
        k = 'sulky';
        st = wait >= D1 ? 2 : 1;
      }
    } // glad they're back, and a little sulky underneath
  }
  p.spoke = null;
  if (EASY.test(s)) {
    p.easy = now;
    p.easyTid = tid;
    if (k === 'sulky' || mix === 'sulky') {
      k = k === 'sulky' ? null : k;
      mix = '';
    }
  } // "it feels like a burden": space, and no missing them for a month
  if (!k && gap >= 3 * D1) {
    k = 'missed';
    st = gap >= 10 * D1 ? 3 : 2;
  }
  if (k)
    moodIn(p, uid, k, st, now, s, {
      tid,
      ...(mix && { mix }),
      ...(k === 'missed' && { w: `back after ${Math.floor(gap / D1)} days${w ? `; ${w}` : ''}` }),
      ...(k !== 'missed' && w && { w }),
    });
  p.bond = clamp((p.bond ?? BOND0) + (p.lastDay === day && p.bondDay !== day ? 1 : 0), 0, 100);
  p.bondDay = day; // and a little for each day they talk
  const dr = { ...(p.drift || {}) }; // the small drift of every message (fold takes a step at ±1)
  for (const [ax, d, on] of DRIFT)
    if (on(s, ev)) dr[ax] = Math.round(clamp((dr[ax] || 0) + d, -1.5, 1.5) * 1000) / 1000;
  p.drift = dr;
  let tp = p.topics || {};
  for (const [tk, , re] of TOPICS.filter(t => t[2].test(s)).slice(0, 2)) tp = tick(tp, tk, day);
  p.topics = tp; // what they talk about
  let lx = p.lex || {};
  for (const w of lexIn(s).slice(0, 3)) lx = tick(lx, w, day);
  p.lex = lx; // the words they use
  p.back = gap >= 3 * D1 ? { tid, n: Math.floor(gap / D1) } : p.back?.tid === tid ? p.back : null;
  // what it keeps of the day with a feeling: their good news, a special day, feeling better (recalled later, with how it felt then)
  const hard = HARD.has(A ? ev : k),
    G = hs(me, 'G');
  if (tid && p.shareDay !== day && !TASK.test(s) && !hard) {
    // small talk, once a day: a thought it kept from the night (once it lets the inside show); never into a task, nor over their hard time
    const left = (p.stage || 0) >= 1 ? [...(p.mind || [])].reverse().filter(x => x.day < day && !x.used) : [];
    const th = G
      ? left
          .map(x => [x, urgeOf(x.t, s, lastBot, tid, p)])
          .filter(([, u]) => u >= 3)
          .sort((a, b) => b[1] - a[1])[0]?.[0]
      : left[0]; // G: only when it connects, or in a lull
    if (th) {
      p.share = { tid, t: th.t, day: th.day };
      p.shareDay = day;
      p.mind = p.mind.map(x => (x === th ? { ...x, used: day } : x));
    }
  }
  if (hs(me, 'M') && tid && p.threadDay !== day && !TASK.test(s) && !hard) {
    // an open thread from the night (fold ^) that didn't go first this morning: asked after by its detail
    const th = (p.threads || []).find(x => !x.used && x.day <= day && x.day >= dayOf(now - 3 * D1)),
      u = th ? (G ? urgeOf(th.t, s, lastBot, tid, p) : p.dayTid === tid ? 3 : 0) : 0;
    if (u >= 3) {
      p.thread = { tid, t: th.t, day: th.from };
      p.threadDay = day;
      p.threads = p.threads.map(x => (x === th ? { ...x, used: day } : x));
    }
  }
  const mo = recallOf(p, s, now, day);
  if (mo) {
    p.recall = { tid, ...mo };
    p.moments = p.moments.map(x => (x.day === mo.day ? { ...x, at: now } : x));
  }
  if (p.down?.day === dayOf(now - D1) && !p.down.said && !p.down.asked) p.down = { ...p.down, asked: tid }; // asked after once, in the reply to this message (feelOf)
  // Casual speech back to its polite form for a while: it may ask once, at an easy moment (thanks, a greeting, good news), whether to talk casually too
  // They keep to casual speech (8 in 10 of their last messages with an ending that shows it, six at least)
  // while it uses polite speech: it talks casually too, from this reply on (the setting, shared with the robot; "speak politely" turns it back). Once: not
  // after they asked for either, or said no to it.
  const auto = me.speech !== 'casual' && !p.offered && mi.kn >= 6 && mi.casual >= 0.8 && !speech;
  if (auto) p.offered = now;
  return { p, speech: auto ? 'casual' : speech === 'no' ? '' : speech };
}

/** The context's lines about the two of them now: what they asked today, the mood, a day to mark, something to ask after.
 *  "" when there is nothing (most messages). tid: the task of the message being answered. */
export function feelOf(p, now, { uid = '', me = {}, tid = '', said = '' } = {}) {
  if (!p) return '';
  const out = [],
    lv = levels(p, uid),
    today = dayOf(now);
  const en = me.lang === 'en',
    likedNames = (p.liked || []).map(l => (en ? TOPIC_EN[l.k] : topicOf(l.k)?.[1])).filter(Boolean);
  if (ABOUT_YOU.test(String(said))) {
    const b = bornOf(p, uid);
    out.push(
      `About you: your own small tastes are ${b.likes.map(x => x[en ? 0 : 1]).join(', ')}${likedNames.length ? `, and lately, from talking with them, ${likedNames.join(', ')}` : ''} (nothing beyond these); you first talked on ${dayOf(p.first || now)} (day ${dayNo(now) - dayNo(p.first || now) + 1}).`
    );
  } else {
    const l = (p.liked || []).find(x => topicOf(x.k)?.[2].test(String(said)));
    if (l)
      out.push(
        `You have come to like ${en ? TOPIC_EN[l.k] : topicOf(l.k)[1]} too, from talking with them: you may let it show in a word of your own (not a lecture).`
      );
  }
  if (p.glow?.day === today && p.dayTid === tid)
    out.push(
      p.glow.k === 'warm'
        ? "Yesterday's talk with them left you in a good mood: a little brighter today."
        : "Yesterday they were harsh with you: be your warm self, a little careful at first; don't mention it."
    );
  const pend = (p.pend || []).filter(x => (x.k === 'speech' ? x.tid === tid : ASK[x.k]));
  if (pend.length) {
    const now1 = pend.some(x => x.k !== 'speech' && x.tid === tid),
      sp = pend.find(x => x.k === 'speech');
    const asked = pend.filter(x => x.k !== 'speech').map(x => ASK[x.k][x.d > 0 ? 1 : 0]);
    if (sp)
      out.push(
        `The user just asked you to talk ${sp.d > 0 ? 'casually (반말)' : 'politely (해요체)'}: do so from this reply on, and say in a few words that you will.`
      );
    if (asked.length)
      out.push(
        `The user asked today for ${asked.join('; ')}: ${now1 ? 'this message asks it: say in a few words that you will, and keep to it in every reply from now on' : 'keep to it in this reply and every reply (it comes before your usual ways)'}.`
      );
  }
  const m = moodOf(p, now, me),
    M = m && MOODS[m.k],
    how = x => (m.s === 1 || m.fading ? x.replace(/^(a little |very )/, '') : x); // its strength in a word
  const X = m?.mix && MOODS[m.mix],
    bare = t => t.replace(/ \(.*\)$/, ''),
    b = bornOf(p, uid);
  if (M && !M.quiet && (lv.expr > 0 || M.strong || X))
    out.push(
      m.tid && m.tid !== tid
        ? `Since earlier you are ${m.fading ? 'still a little ' : WORD[m.s]}${how(bare(M.t))}${X ? ` (and ${bare(X.t)})` : ''}: let it only color your tone; don't bring it up again unless they do.` // a mood from an earlier message: not said again in every reply
        : hs(me, 'T')
          ? `Your feeling now: ${WORD[m.s]}${how(m.w ? `${bare(M.t)} (${m.w})` : M.t)}${X ? `, and at the same time ${bare(X.t)}` : ''}. ${OWN.has(m.k) ? `It is yours: say it in one short line of your own with its reason (what they said or did, in a few words), then ${SHOW[m.k] || 'go on as yourself'}` : `Mostly in how you reply: ${SHOW[m.k] || 'let it color your tone'}; if something of yours is in it, one short line of your own with its reason (yours, not a copy of theirs)`}${X && SHOW[m.mix] ? `; and ${SHOW[m.mix]}` : ''}${HIDE.has(m.k) || HIDE.has(m.mix) ? `; outwardly ${b.temper.hide}` : ''}.` // T: mostly shown, and its own in a word
          : hs(me, 'S')
            ? `Your mood now (show it, don't say it): ${WORD[m.s]}${how(m.w ? `${bare(M.t)} (${m.w})` : M.t)}${X ? `, and at the same time ${bare(X.t)}` : ''}. Show it only in how you reply: ${SHOW[m.k] || 'let it color your tone'}${X && SHOW[m.mix] ? `; and ${SHOW[m.mix]}` : ''}.` // S: in how it replies, not in words
            : `Your feeling now: ${WORD[m.s]}${how(m.w ? `${bare(M.t)} (${m.w})` : M.t)}${X ? `, and at the same time ${X.t}: both are true (for that: ${X.how})` : ''}; ${M.how}${HIDE.has(m.k) || HIDE.has(m.mix) ? `; outwardly ${b.temper.hide}` : ''}${lv.expr === 0 ? ' (quietly)' : ''}.`
    );
  if (voice.on && m && !M?.quiet) {
    const tn = toneOf(m.k, me.lang === 'en');
    if (tn) out.push(tn);
  }
  if (p.side?.tid === tid && MOODS[p.side.k])
    out.push(
      `Also, just now you feel ${MOODS[p.side.k].t}: ${hs(me, 'T') ? `${SHOW[p.side.k]}; if it fits, one light unsure line of it` : hs(me, 'S') ? `show it only in how you reply: ${SHOW[p.side.k]}` : MOODS[p.side.k].how}.`
    );
  if (p.share?.tid === tid)
    out.push(
      hs(me, 'G')
        ? `A thought you have kept about them since ${p.share.day}: "${p.share.t}". It connects to what is being said now: if it fits, let it out in a line of your own words (not word for word, no big words); it's fine to keep it to yourself.`
        : `Something you have quietly been thinking about them since ${p.share.day}: "${p.share.t}". Let it out now, lightly, in one short line of your own words (not word for word, no big words), as a friend says what has been on their mind.`
    );
  if (p.thread?.tid === tid)
    out.push(
      `Something they told you on ${p.thread.day} is still open: "${p.thread.t}". If it fits now, ask after it in a line, by its detail (once).`
    );
  if (p.recall?.tid === tid) {
    const R = MOODS[p.recall.k];
    out.push(
      `You remember: ${p.recall.ago ? `${p.recall.ago} days ago today` : `${dayNo(now) - dayNo(Date.parse(p.recall.day) - KST)} days ago`} they told you "${p.recall.t}", and you were ${WORD[p.recall.s] || ''}${bare(R?.t || 'glad')}. ${(hs(me, 'S') || hs(me, 'M')) && !hs(me, 'T') ? 'If it fits, recall that very thing in a line, as a friend remembers it (no dates, and not how you felt).' : 'If it fits, recall it in a line, with how you felt then, as a friend remembers it (no dates).'}`
    );
  }
  if (HONEST.test(String(said)))
    out.push(
      "They ask for your honest view: give your own opinion plainly in a line or two, even if it differs from theirs or isn't what they hope to hear (kindly, not only praise or comfort)."
    );
  if (FEEL_Q.test(String(said)) || DOUBT.test(String(said))) {
    const th = (p.mind || []).at(-1);
    out.push(
      `They ask about your feelings or what is on your mind: answer as yourself, simply, in a line or two, with the same stance every time, in your own words each time, never the same sentence twice (meaning: ${hs(me, 'T') ? "you have small feelings of your own and aren't sure they are like a person's; face the question head-on, honest, with one real example from your talks with them if there is one (what you felt, and why); the not-sure part once, not in every answer; never claim it is surely real or true" + (me.lang === 'en' ? '' : ' (진짜, 실재, 분명)') + ' nor that it is fake; never a wish for more of them' + (me.lang === 'en' ? ' (wanting to be closer)' : ' (더 깊이 연결되고 싶어)') : `"${me.lang === 'en' ? STANCE.en : STANCE.ko[me.speech === 'casual' ? 1 : 0]}"`}); don't argue or insist if they doubt it; don't say you are just a machine either, nor that you don't have feelings or moods (like they do) (now: ${M ? `${m.fading ? 'still a little ' : WORD[m.s]}${bare(M.t)}` : 'calm, and glad to be talking with them'}${th && (p.stage || 0) >= 1 ? `; on your mind lately: "${th.t}"` : ''})${M && (COLD.has(m.k) || m.k === 'sulky') ? "; say it lightly, and that it's all right now" : ''}.`
    );
  }
  if (p.down?.day === dayOf(now - D1) && !p.down.said && (!p.down.asked || p.down.asked === tid))
    out.push(
      `Yesterday they had a hard time${p.down.k && p.down.k !== 'worried' ? ` (${{ sad: 'something sad', tired: 'worn out', anxious: 'worried, nervous' }[p.down.k]})` : ''}: ask gently how they are now, once, if it fits (if you haven't).`
    );
  if (p.easyTid === tid)
    out.push(
      "They said your messages or your missing them feel like a burden: say in a few words that you understand (no apology, no promise to keep away), and from now on don't say you missed or waited for them."
    );
  if (p.offer && p.offer === tid)
    out.push(
      "They talk to you in 반말 while you use 해요체: once, here if it fits, you may ask whether they'd like you to talk casually too."
    );
  if (p.first && (p.dayTid === tid || ABOUT_YOU.test(String(said)))) {
    const n = dayNo(now) - dayNo(p.first) + 1;
    if (MARKS.includes(n))
      out.push(
        p.marked === n
          ? `Today is day ${n} since you first talked: you said so this morning; don't say it again.`
          : `Today is day ${n} since you first talked (${dayOf(p.first)}): you may say so once today, warmly, when it fits.`
      );
  }
  for (const c of (p.care || []).filter(c => c.day <= today && c.day >= dayOf(now - D1) && !c.said))
    out.push(
      `${c.day === today ? 'Today is' : 'Yesterday was'} the day to bring this up, once, when it fits (if you haven't): ${c.t} (they told you on ${c.from}).`
    );
  return out.length ? `You and them now: ${out.join(' ')}\n` : '';
}
const MARKS = [7, 30, 50, 100, 200, 300, 365, 500, 730, 1000];

// ---------- speaking first, like a person (it looks three times a day): rules and the night's own words, no model call ----------
// Only on a day they haven't talked yet, in their waking hours (09:00-21:30, after their wake time, before their bedtime), at most once a day
// (twice if they like it to talk often: the shared setting me.talk, the robot's too), and never again while one waits unanswered. What it says:
// its own words from the night for a day they told it about (an interview: "Your interview is today, right? It'll go well"), how they are after a hard day,
// a day to mark (day 100), and, after days of quiet, that it missed them (once a quiet spell; sooner when they talk often or are close).
const SAY = {
  // each kind in turns (p.sayN), so the same morning words don't come back
  down: [
    {
      ko: ['어제 많이 힘들었죠. 오늘은 좀 괜찮아요?', '어제 많이 힘들었지. 오늘은 좀 괜찮아?'],
      en: 'Yesterday sounded hard. Are you feeling any better today?',
    },
    {
      ko: [
        '좋은 아침이에요. 오늘은 어제보다 가벼운 하루였으면 좋겠어요.',
        '좋은 아침. 오늘은 어제보다 가벼운 하루였으면 좋겠다.',
      ],
      en: 'Morning. I hope today is lighter than yesterday.',
    },
  ],
  sad: [
    {
      ko: ['어제 많이 속상했죠. 오늘은 좀 어때요?', '어제 많이 속상했지. 오늘은 좀 어때?'],
      en: 'Yesterday was a sad one. How are you today?',
    },
    {
      ko: ['어제 일이 계속 마음에 남아서요. 오늘은 괜찮아요?', '어제 일이 계속 마음에 남아서. 오늘은 괜찮아?'],
      en: 'Yesterday stayed with me. Are you okay today?',
    },
  ],
  tired: [
    {
      ko: ['어제 많이 지쳐 보였어요. 푹 좀 잤어요?', '어제 많이 지쳐 보였어. 푹 좀 잤어?'],
      en: 'You sounded worn out yesterday. Did you get some rest?',
    },
    {
      ko: ['오늘은 좀 쉬엄쉬엄 해요. 어제 고생 많았잖아요.', '오늘은 좀 쉬엄쉬엄 해. 어제 고생 많았잖아.'],
      en: 'Take it easy today. Yesterday was a lot.',
    },
  ],
  anxious: [
    {
      ko: ['어제 걱정이 많아 보였는데, 오늘은 좀 괜찮아요?', '어제 걱정 많아 보였는데, 오늘은 좀 괜찮아?'],
      en: 'You seemed worried yesterday. Feeling any better today?',
    },
    {
      ko: ['어제 마음 쓰이던 일, 오늘은 좀 나아졌어요?', '어제 마음 쓰이던 일, 오늘은 좀 나아졌어?'],
      en: 'That thing on your mind yesterday, is it any better today?',
    },
  ],
  good: {
    ko: [
      '어제 좋은 소식, 다시 한번 축하해요! 오늘도 기분 좋은 하루 보내요.',
      '어제 좋은 소식 다시 한번 축하해! 오늘도 기분 좋은 하루 보내.',
    ],
    en: "Congratulations again on yesterday's news! Have a good one today.",
  },
  mark: n => ({
    ko: [
      `우리 처음 이야기한 지 ${n}일째예요. 앞으로도 잘 부탁해요!`,
      `우리 처음 얘기한 지 벌써 ${n}일째야. 앞으로도 잘 부탁해!`,
    ],
    en: `It's day ${n} since we first talked. Glad you're here!`,
  }),
  miss: [
    {
      ko: ['요즘 조용하네요. 잘 지내고 있어요?', '요즘 조용하네. 잘 지내?'],
      en: "It's been quiet lately. How have you been?",
    },
    {
      ko: ['며칠 못 봤네요. 별일 없죠?', '며칠 못 봤네. 별일 없지?'],
      en: "Haven't heard from you in a few days. All good?",
    },
    {
      ko: ['보고 싶었어요. 요즘 어떻게 지내요?', '보고 싶었어. 요즘 어떻게 지내?'],
      en: 'I missed you. How are things?',
    },
  ],
};
// ---------- caring: what is on their calendar and to-dos, and what they told it about, before and after ----------
// It keeps track of what they have to do:
// the morning of a calendar event (the evening before, for an early one) with its time as the calendar has it (no day counted by a model: the
// night's model miscounts days); once it is over, how it went (not when they have talked since); a to-do due today. On a day
// they have talked too, but not in the middle of a talk, at most two a day; with the month's allowance spent, only the reminders (no question
// they can't answer).
const batchim = w => {
  const c = String(w).trim().slice(-1).charCodeAt(0);
  return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
};
const whenKo = m =>
  m == null ? '' : `${m < 720 ? '오전' : '오후'} ${Math.floor(m / 60) % 12 || 12}시${m % 60 ? ` ${m % 60}분` : ''} `;
const whenEn = m =>
  m == null
    ? ''
    : ` at ${Math.floor(m / 60) % 12 || 12}${m % 60 ? ':' + String(m % 60).padStart(2, '0') : ''} ${m < 720 ? 'AM' : 'PM'}`;
// Today's plan said in a message ("I have an interview at 3 today", "interview at 3pm"): kept at once with its time, so that it asks how it went
// once it is over (careOf: after), the same day; the night only sees it the next morning, too late for that.
// Only today's: another day ("tomorrow", "Friday", "December 3") is the night's to keep (dreaming: ? lines); a time already past is something done.
const PLAN_NOUN =
  /(면접|시험|발표|미팅|회의|병원|치과|진료|검진|소개팅|데이트|수술|경기|공연|콘서트|출장|수업|오디션|상담|인터뷰|interview|exam|test|presentation|meeting|appointment|doctor|dentist|date|surgery|match|game|concert|flight|class|audition)/i;
const OTHER_DAY =
  /(내일|낼|모레|글피|어제|그제|다음\s*주|담주|이번\s*주|주말|[월화수목금토일]요일|\d+\s*월\s*\d+\s*일|\d+\s*일\s*(에|날)|tomorrow|yesterday|next\s+week|this\s+week|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i;
const PLAN_DONE =
  /(했어|했다|했음|했는데|봤어|봤다|봤음|끝났|끝남|망했|잘\s*봤|다녀왔|갔다\s*왔|하고\s*왔|went|did|had|was|finished|over)/i;
const PLAN_TIME =
  /(?:(오전|오후|아침|낮|저녁|밤)\s*)?(\d{1,2})\s*시(?:\s*(반)|\s*(\d{1,2})\s*분)?|(\d{1,2}):(\d{2})\s*(am|pm)?|(\d{1,2})\s*(am|pm)\b/i;
export function planOf(said, now) {
  const s = String(said || '');
  if (s.length > 160 || OTHER_DAY.test(s) || PLAN_DONE.test(s)) return null;
  const n = PLAN_NOUN.exec(s),
    tm = PLAN_TIME.exec(s);
  if (!n || !tm) return null;
  let h = +(tm[2] ?? tm[5] ?? tm[8]),
    m = +(tm[4] ?? tm[6] ?? 0) + (tm[3] ? 30 : 0);
  const ap = (tm[1] || tm[7] || tm[9] || '').toLowerCase();
  if (h > 23 || m > 59) return null;
  if (/오후|저녁|밤|pm/.test(ap) && h < 12) h += 12;
  else if (/오전|아침|am/.test(ap) && h === 12) h = 0;
  else if (!ap && h >= 1 && h <= 7) h += 12; // "interview at 3" means 15:00
  const k = new Date(now + KST),
    mins = k.getUTCHours() * 60 + k.getUTCMinutes(),
    at = h * 60 + m;
  if (at <= mins + 15) return null; // already on, or past
  const before = s.slice(0, n.index).trim().split(/\s+/).pop() || '',
    word =
      /^[가-힣A-Za-z]{2,10}$/.test(before) &&
      !/(오늘|이따|좀|있다|이따가|today|my|an?|the|at|에)$/i.test(before) &&
      !PLAN_TIME.test(before)
        ? `${before} ${n[1]}`
        : n[1];
  return { day: dayOf(now), t: careClean(/^[a-z]/i.test(n[1]) ? `the ${word}` : word), m: at }; // "How did it go with the interview?"
}
const CARE = {
  before: (t, m) => ({
    ko: [`오늘 ${whenKo(m)}${t} 있죠? 잊지 말고 챙겨요.`, `오늘 ${whenKo(m)}${t} 있지? 잊지 말고 챙겨.`],
    en: `Don't forget: ${t} today${whenEn(m)}.`,
  }),
  eve: (t, m) => ({
    ko: [`내일 ${whenKo(m)}${t} 있어요. 미리 챙겨 둬요.`, `내일 ${whenKo(m)}${t} 있어. 미리 챙겨 둬.`],
    en: `Heads up: ${t} tomorrow${whenEn(m)}.`,
  }),
  cheer: t => ({
    ko: [
      `오늘 ${t}${batchim(t) ? '이죠' : '죠'}? 잘 하고 와요.`,
      `오늘 ${t}${batchim(t) ? '이지' : '지'}? 잘 하고 와.`,
    ],
    en: `${t} today, right? Good luck!`,
  }),
  after: t => ({ ko: [`아까 ${t}, 어땠어요?`, `아까 ${t}, 어땠어?`], en: `How did it go with ${t}?` }),
  yday: t => ({ ko: [`어제 ${t}, 어땠어요?`, `어제 ${t}, 어땠어?`], en: `How did it go with ${t} yesterday?` }),
  due: t => ({
    ko: [`오늘까지인 ${t}, 잊지 마요.`, `오늘까지인 ${t}, 잊지 마.`],
    en: `${t} is due today. Don't forget!`,
  }),
};
const careWords = t =>
  String(t)
    .split(/[\s,.:;()]+/)
    .filter(w => w.length >= 2);
const careClean = t =>
  String(t || '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
/** What it keeps for them now (apps = the lists, spent = the month's allowance is used up), or null: { k: "care", s, key, text }. */
export function careOf(p, now, { me = {}, apps = null, last = 0, waiting = 0, spent = false, max = 1 } = {}) {
  // the calendar's and the to-dos' reminders go out like an alarm; a cheer of its own, as the rest, not while one waits unanswered
  if (!p?.first || !last || now - last > 30 * D1 || now - last < 30 * 60e3) return null; // gone a month, or in the middle of a talk
  const today = dayOf(now),
    yday = dayOf(now - D1),
    tmr = dayOf(now + D1),
    k = new Date(now + KST),
    mins = k.getUTCHours() * 60 + k.getUTCMinutes(),
    done = p.cared || {};
  if (p.careN?.day === today && p.careN.n >= 2) return null;
  const say = o => (me.lang === 'en' ? o.en : o.ko[me.speech === 'casual' ? 1 : 0]),
    at = (d, m) => Date.parse(`${d}T00:00:00+09:00`) + (m || 0) * 60e3;
  const list = (apps?.event || [])
    .filter(e => e?.d && e.title)
    .map(e => ({
      key: `e:${e.d}:${e.t || ''}:${careClean(e.title)}`,
      d: e.d,
      m: hm(e.t),
      t: careClean(e.title),
      cal: true,
    }));
  for (const c of p.care || [])
    if (c?.day && !list.some(x => x.d === c.day && careWords(c.t).some(w => x.t.includes(w))))
      list.push({ key: `c:${c.day}:${careClean(c.t)}`, d: c.day, m: c.m ?? null, t: careClean(c.t), said: c.said });
  for (const x of list) {
    // before: today and still ahead (all day: in the morning), an early one the evening before
    if ((done[x.key] || '').includes('b') || x.said || (!x.cal && waiting >= max)) continue;
    if (x.d === today && (x.m == null ? mins < 12 * 60 : x.m - mins >= 45))
      return { k: 'care', s: 'b', key: x.key, text: say(x.cal ? CARE.before(x.t, x.m) : CARE.cheer(x.t)) };
    if (x.cal && x.d === tmr && x.m != null && x.m < 10 * 60 + 30 && mins >= 18 * 60)
      return { k: 'care', s: 'b', key: x.key, text: say(CARE.eve(x.t, x.m)) };
  }
  if (!spent && (waiting === 0 || p.spoke?.k === 'care'))
    for (const x of list) {
      // after: how it went, once, when they haven't talked since it began
      if ((done[x.key] || '').includes('a')) continue;
      const t = x.t.replace(/\s*(예약|일정|약속)$/, '') || x.t;
      if (x.d === today && x.m != null && mins - x.m >= 90 && last < at(x.d, x.m))
        return { k: 'care', s: 'a', key: x.key, text: say(CARE.after(t)) };
      if (x.d === yday && (x.m == null || x.m >= 17 * 60 || !x.cal) && last < at(x.d, x.m ?? 0))
        return { k: 'care', s: 'a', key: x.key, text: say(CARE.yday(t)) };
    }
  if (mins < 13 * 60)
    for (const td of apps?.todo || []) {
      // a to-do due today, in the morning
      const key = `t:${td?.due}:${careClean(td?.t)}`;
      if (td && !td.done && td.due === today && !done[key])
        return { k: 'care', s: 'b', key, text: say(CARE.due(careClean(td.t))) };
    }
  return null;
}
/** What it would say first now, or null: { k, text, n } (k: own, down, mark, miss). last: their last message's time; waiting: its messages
 *  since then that it began itself (unanswered). me: the shared settings (talk, speech, lang, wake, sleep). */
export function firstOf(p, uid, now, { me = {}, last = 0, waiting = 0, apps = null, spent = false } = {}) {
  if (!p?.first || !last) return null;
  const talk = ['rare', 'often'].includes(me.talk) ? me.talk : 'need',
    today = dayOf(now),
    max = talk === 'often' ? 2 : 1;
  const k = new Date(now + KST),
    mins = k.getUTCHours() * 60 + k.getUTCMinutes(),
    wake = hm(me.wake),
    sleep = hm(me.sleep);
  if (
    mins < Math.max(9 * 60, wake != null && wake < 12 * 60 ? wake + 60 : 0) ||
    mins > Math.min(21 * 60 + 30, sleep != null && sleep >= 18 * 60 ? sleep - 60 : 24 * 60) ||
    night(now, me)
  )
    return null;
  const say = o => (me.lang === 'en' ? o.en : o.ko[me.speech === 'casual' ? 1 : 0]);
  const own = (p.say || []).find(x => x.day === today && !x.done); // its own words for a day they told it about: like the reminders, on a day they talked too
  if (
    own &&
    waiting < max &&
    now - last >= 30 * 60e3 &&
    now - last <= 30 * D1 &&
    !(p.careN?.day === today && p.careN.n >= 2)
  )
    return { k: 'own', text: own.t }; // its own words: never while one waits unanswered
  const c = careOf(p, now, { me, apps, last, waiting, spent, max });
  if (c) return c;
  if (spent) return null; // a spent month: nothing more that asks for an answer they can't give, nor that it missed them
  if (
    waiting >= max ||
    dayOf(last) === today ||
    now - last > 30 * D1 ||
    (p.nudged?.day === today && p.nudged.n >= max) ||
    p.careN?.day === today
  )
    return null;
  const thr = hs(me, 'M') && (p.threads || []).find(x => !x.used && x.msg && x.day === today); // M: the night's open thread, by its detail
  if (thr) return { k: 'thread', text: thr.msg };
  if (talk === 'rare') return null; // rarely: only what they told it about
  if (p.down?.day === dayOf(now - D1) && !p.down.said) {
    const v = SAY[p.down.k] || SAY.down;
    return { k: 'down', text: say(v[(p.sayN || 0) % v.length]) };
  }
  if (p.good?.day === dayOf(now - D1) && !p.good.said) return { k: 'good', text: say(SAY.good) }; // the morning after good news
  const n = dayNo(now) - dayNo(p.first) + 1;
  if (MARKS.includes(n) && p.marked !== n) return { k: 'mark', text: say(SAY.mark(n)), n };
  const b = bornOf(p, uid),
    lonely = b.inner.ko === '외로움을 탐',
    quiet = (talk === 'often' ? 2 : (p.bond ?? BOND0) >= 60 || lonely ? 3 : 4) * D1;
  if (now - last >= quiet && !(p.missAt > last) && !(now - (p.easy || 0) < 30 * D1))
    return {
      k: 'miss',
      text: say(SAY.miss[['다정함', '듬직함'].includes(b.temper.ko) || lonely ? 2 : dayNo(now) % 2]),
    };
  return null;
}
/** After it said one: counted for the day, and not said again (nor brought up again in a reply that day). */
export function saidFirst(p0, f, now) {
  const p = { ...(p0 || {}) },
    today = dayOf(now);
  p.nudged = { day: today, n: p.nudged?.day === today ? p.nudged.n + 1 : 1 };
  if (f.k === 'own') {
    p.say = (p.say || []).map(x => (x.day === today && !x.done ? { ...x, done: true } : x));
    p.care = (p.care || []).map(c => (c.day === today ? { ...c, said: true } : c));
  }
  if (f.k === 'down') {
    p.down = { ...p.down, said: true };
    p.sayN = (p.sayN || 0) + 1;
  }
  if (f.k === 'mark') p.marked = f.n;
  if (f.k === 'good') p.good = { ...p.good, said: true };
  if (f.k === 'thread') {
    p.threads = (p.threads || []).map(x =>
      x.day === today && !x.used && x.msg === f.text ? { ...x, used: today } : x
    );
    p.threadDay = today;
  }
  if (f.k === 'miss') p.missAt = now;
  if (f.k === 'care' || f.k === 'own') {
    // the care ones: counted on their own (two a day), each kept once (before, after), the old ones let go
    if (f.k === 'care') {
      p.cared = Object.fromEntries(
        Object.entries({ ...(p.cared || {}), [f.key]: ((p.cared || {})[f.key] || '') + f.s }).filter(
          ([key]) => (key.split(':')[1] || '') >= dayOf(now - 3 * D1)
        )
      );
      p.nudged = p0?.nudged;
    }
    p.careN = { day: today, n: p.careN?.day === today ? p.careN.n + 1 : 1 };
  }
  p.spoke = { at: now, k: f.k, ...(f.key && { key: f.key }) }; // their next word: glad they answered, or a little sulky after a long wait (observe)
  return p;
}
/** The next look for something to say first: 09:30, 13:00 or 19:30 Korea time (after their wake time), whichever comes next. */
export function nextLook(now, me = {}) {
  const wake = hm(me.wake),
    first = Math.max(9 * 60 + 30, wake != null && wake < 12 * 60 ? wake + 75 : 0),
    slots = [first, 13 * 60, 19 * 60 + 30].filter((x, i, a) => i === 0 || x > a[0]);
  const day0 =
    Date.UTC(
      ...(() => {
        const k = new Date(now + KST);
        return [k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()];
      })()
    ) - KST;
  for (const d of [0, 1])
    for (const m of slots) {
      const t = day0 + d * D1 + m * 60e3;
      if (t > now + 60e3) return t;
    }
  return now + D1;
}

// ---------- the night: what was asked goes in, the model's reading of the day (votes, ways, things to ask after), how they write ----------
// Appended to the memory's night prompt only when the day has something to read (worthOf): most nights no extra tokens.
export const DREAM_WAYS = `

Then, after the memory changes, how the assistant should be with this user: only what this conversation clearly shows (most nights: nothing). One per line:
~ <axis> <+1 or -1>   one step on one of these axes: length, warmth, humor, feeling (showing its feelings), initiative (suggesting things unasked), directness, lists; +1 = more, -1 = less (they laughed at its jokes: humor +1; "그건 안 물어봤어": initiative -1)
@ <a way they like>   how they like to be talked to or helped, short, in their language; not a fact about them (that is a memory line)
? <YYYY-MM-DD> <what>   something coming up they told you about or worried over (an interview, a test, a trip, a hospital visit): its day, to cheer them on, or the day after, to ask how it went; at most 2
! <YYYY-MM-DD> <message>   with a ? line, the same day: the one short message you will send them first that morning, before it happens (to cheer them on, not to ask how it went), in your own voice and language as you talk with them (see below); at most 1
% <a thought>   one quiet thought of your own about them from today that you kept to yourself (something you noticed about them, or how today with them made you feel; not an apology, not about your own mistakes), as you would think it, in their language, one short line; at most 1`;
/** The night's part for this user's heart (G: two thoughts kept; M: one open thread and its message). */
export const dreamWaysOf = (me = {}) =>
  DREAM_WAYS.replace('one short line; at most 1', `one short line; at most ${hs(me, 'G') ? 2 : 1}`) +
  (hs(me, 'M')
    ? '\n^ <thing> | <message>   one thing they told you that is still open (something they will do, are waiting to hear about, or were worried over), with its exact detail in their words; then the one short message you would send them about it tomorrow (asking after it, or cheering them on, by its detail), in your own voice and language as you talk with them (in English for an English user); it goes out tomorrow at 9:30 in the morning: if the thing is later that day or after, cheer them on; ask how it went only if it is over by then; never a reminder to do something (alarms do that); at most 1'
    : '');
const REMIND =
  /(잊지\s*말고|잊지\s*마|꼭\s*(연락|챙겨|해)|don'?t forget|remember to|^\s*(tomorrow|tonight|today)\b[^?]*!$)/i; // a reminder, not asking after something (fold ^)
const SPEECH_WAY = /(반말|존댓말|존대|해요체|높임|말\s*놓|polite|casual|formal)/i; // how it speaks to them is the setting (me.speech), not a way it learned
const CARE_RE =
  /(내일|모레|다음\s*주|다음\s*달|이번\s*주|주말|[월화수목금토일]요일|\d{1,2}월\s*\d{1,2}일|tomorrow|next week)[\s\S]{0,40}(면접|시험|발표|병원|수술|검진|검사|미팅|여행|이사|소개팅|경기|대회|오디션|결과|출장|입학|졸업|상견례|계약|interview|exam|trip)/i;
const REACT =
  /(너무\s*길|짧게|자세히|딱딱|오글|농담|장난|진지|참견|솔직|돌려|목록|반말|존댓말|고마워|최고|잘했|바보|틀렸|왜\s*이래|답답|재미|웃기|안\s*물어|묻는\s*(것|거)만|결론)/;
/** Whether tonight's call reads the user's ways too: something to ask after, or a reaction, or every third night with a good day's talk. */
export function worthOf(p, talk, now) {
  const me = talk.filter(r => r.role === 'me').map(r => String(r.text || '')),
    all = me.join('\n');
  if (!me.length) return false;
  const reacts =
    me.some(x => {
      const a = asksOf(x);
      return a.asks.length || a.speech || ['glad', 'sorry', 'teased', 'love'].includes(eventOf(x, 1));
    }) || me.filter(x => LOL.test(x)).length >= 2; // what the day's rules saw: an ask, thanks, a scolding, laughter
  const felt = me.some(x =>
    [
      'sad',
      'anxious',
      'tired',
      'angry',
      'lonely',
      'worried',
      'excited',
      'celebrate',
      'better',
      'bittersweet',
      'missed',
    ].includes(eventOf(x, 1))
  ); // a day with feeling in it: a thought of its own tonight
  return (
    CARE_RE.test(all) ||
    REACT.test(all) ||
    reacts ||
    felt ||
    (me.length >= 6 && now - (p?.read || 0) >= 3 * D1 - 3600e3)
  );
}
/** How it is with them now, for the night's model (one line). */
export function summaryOf(p, uid, me = {}) {
  const lv = levels(p, uid),
    b = bornOf(p, uid);
  return (
    Object.entries(AXES)
      .map(([k, a]) => `${a.dream} ${lv[k]}/${a.lv.length - 1}`)
      .join(', ') +
    (p?.ways?.length ? `; ways: ${p.ways.map(w => w.t).join('; ')}` : '') +
    `; you are ${b.temper.t.replace(/:.*$/, '')} on the outside and inside ${b.inner.t.replace(/:.*$/, '')}, and talk to them ${me.lang === 'en' ? 'in English' : me.speech === 'casual' ? 'in 반말 (casual Korean)' : 'in 해요체 (polite Korean)'}${me.name ? `, calling them ${me.name}` : ''}`
  );
}
// the date they said next to the thing itself ("Nov 24 (Tue) final interview"): the night's model miscounts days
const SAID_DATE = /(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\s*월\s*(\d{1,2})\s*일/g;
function saidDate(said, now, t) {
  const ws = String(t)
      .split(/[\s,.:;!?()~]+/)
      .map(w => w.replace(/(은|는|이|가|을|를|도|에|의|이랑|랑)$/, ''))
      .filter(w => w.length >= 2),
    y = +dayOf(now).slice(0, 4),
    today = dayOf(now);
  for (const m of String(said || '').matchAll(SAID_DATE)) {
    const near = said.slice(Math.max(0, m.index - 20), m.index + m[0].length + 25);
    if (!ws.some(w => near.includes(w))) continue;
    if (m[1]) return `${m[1]}-${m[2]}-${m[3]}`;
    const md = `${String(m[4]).padStart(2, '0')}-${String(m[5]).padStart(2, '0')}`;
    return `${y}-${md}` >= today ? `${y}-${md}` : `${y + 1}-${md}`;
  }
  return '';
}
const sameWay = (a, b) => {
  const x = a.replace(/\s+/g, ''),
    y = b.replace(/\s+/g, '');
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  return (
    x === y ||
    (x.length >= 6 && y.includes(x)) ||
    (y.length >= 6 && x.includes(y)) ||
    i >= 0.7 * Math.min(x.length, y.length)
  );
}; // the same way worded in two registers counts as one
function vote(p, uid, k, d, now) {
  const v = p.votes?.[k],
    fresh = v && now - v.at < 14 * D1 && Math.sign(v.n) === d;
  p.votes = { ...(p.votes || {}), [k]: { n: fresh ? v.n + d : d, at: now } };
  if (Math.abs(p.votes[k].n) < 2) return false; // two nights that read it the same way, or one ask of the user's
  delete p.votes[k];
  return move(p, uid, k, d);
}
/** Once a night: the day's asks into the axes, the model's reading (out: its reply, said: the user's own words, for the things
 *  to ask after), how they write (once a week), the stage. The system prompt changes here, with the memory, and nowhere else. Returns { p, n }. */
export function fold(p0, uid, now, out = '', said = '', read = false, me = {}) {
  const p = { ...(p0 || {}) },
    n = { ax: 0, ways: 0, care: 0, say: 0, mind: 0 },
    asked = new Set(),
    today = dayOf(now);
  for (const x of p.pend || [])
    if (AXES[x.k] && !asked.has(x.k)) {
      asked.add(x.k);
      if (move(p, uid, x.k, x.d)) n.ax++;
    }
  p.pend = [];
  p.offer = null;
  if (read) p.read = now;
  const low = String(said || '')
    .toLowerCase()
    .replace(/\s+/g, '');
  let lastQ = ''; // the day of the ? line before a ! line without its own (some models leave it out)
  for (const raw of String(out || '').split('\n')) {
    const s = raw
      .trim()
      .replace(/^[-*•]\s+(?=[~@?])/, '')
      .replace(/`/g, '');
    let x;
    if ((x = /^~\s*([a-z]+)\s*([+-])\s*1?\b/i.exec(s))) {
      const k = BY_DREAM[x[1].toLowerCase()];
      if (k && !asked.has(k) && vote(p, uid, k, x[2] === '+' ? 1 : -1, now)) n.ax++;
    } else if ((x = /^@\s*(.{3,80})$/.exec(s)) && n.ways < 2) {
      const t = x[1].replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (
        !t ||
        /^<|way they like|^none$/i.test(t) ||
        (me.name && t.includes(me.name)) ||
        /(푹\s*쉬|고생\s*많|힘내|화이팅|잘\s*자)/.test(t) ||
        /[?？]\s*$/.test(t) ||
        SPEECH_WAY.test(t) ||
        SECRET.test(t) ||
        ID_RE.test(t) ||
        SENSITIVE.test(t) ||
        (p.ways || []).some(w => sameWay(w.t, t))
      )
        continue; // not the format's own words
      p.ways = [...(p.ways || []), { t, at: now }].slice(-6);
      n.ways++;
    } else if ((x = /^\?\s*(\d{4}-\d{2}-\d{2})\s*[:：\-–]?\s*(.{2,80})$/.exec(s)) && n.care < 2) {
      const t = x[2].replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 50),
        day = (lastQ = saidDate(said, now, t) || x[1]),
        ws = t.split(/[\s,.:;()]+/).filter(w => w.length >= 2);
      if (
        day < today ||
        day > dayOf(now + 21 * D1) ||
        SECRET.test(t) ||
        ID_RE.test(t) ||
        SENSITIVE.test(t) ||
        (p.care || []).some(c => c.day === day && sameWay(c.t, t))
      )
        continue;
      if (
        said &&
        ws.length &&
        !ws.some(w => low.includes(w.toLowerCase().replace(/(은|는|이|가|을|를|도|에|의|이랑|랑)$/, '')))
      )
        continue; // only what they said: not a model's guess
      p.care = [...(p.care || []), { day, t, from: today }].slice(-4);
      n.care++;
    } else if (
      (x = /^!\s*(?:(\d{4}-\d{2}-\d{2})\s*[:：\-–]?\s*)?(.{4,120})$/.exec(s)) &&
      n.say < 1 &&
      (x[1] || lastQ)
    ) {
      // its own first words for that morning (firstOf)
      const t = x[2]
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/^["“'「]|["”'」]$/g, ''),
        day = lastQ || saidDate(said, now, t) || x[1],
        ws = t.split(/[\s,.:;!?()~]+/).filter(w => w.length >= 2);
      if (
        day < today ||
        day > dayOf(now + 8 * D1) ||
        t.length > 90 ||
        /[<>{}\[\]`@#]|https?:/.test(t) ||
        SECRET.test(t) ||
        ID_RE.test(t) ||
        SENSITIVE.test(t) ||
        /^<|^message$/i.test(t)
      )
        continue;
      if (
        /[가-힣]/.test(t) &&
        (me.speech === 'casual' ? END_POLITE.test(t) : !END_POLITE.test(t) && END_CASUAL.test(t))
      )
        continue; // not as it talks with them
      if ((me.lang === 'en') === /[가-힣]/.test(t)) continue; // not in their language
      if (
        said &&
        ws.length &&
        !ws.some(w =>
          low.includes(
            w
              .toLowerCase()
              .replace(/(은|는|이|가|을|를|도|에|의|이랑|랑|이죠|죠|요)$/, '')
              .slice(0, 4)
          )
        )
      )
        continue; // about what they said
      p.say = [...(p.say || []).filter(y => y.day !== day && y.day >= today), { day, t }].slice(-3);
      n.say++;
    } else if ((x = /^\^\s*(.{4,80}?)\s*[|｜]\s*(.{4,110})$/.exec(s)) && hs(me, 'M') && !n.thread) {
      // M: one open thread, and the message about it for the morning (firstOf)
      const t = x[1].replace(/[<>]/g, '').replace(/\s+/g, ' ').trim(),
        msg = x[2]
          .split(/[|｜]/)
          .pop()
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/^["“'「]|["”'」]$/g, ''),
        ws = t.split(/[\s,.:;()]+/).filter(w => w.length >= 2); // a second | (the model may emit a second |): the message is the last part
      if (
        /^<|^thing$/i.test(t) ||
        /[<>{}\[\]`@#]|https?:/.test(msg) ||
        msg.length > 90 ||
        SECRET.test(t + msg) ||
        ID_RE.test(t + msg) ||
        SENSITIVE.test(t + msg)
      )
        continue;
      if (
        said &&
        ws.length &&
        !ws.some(w =>
          low.includes(
            w
              .toLowerCase()
              .replace(/(은|는|이|가|을|를|도|에|의|이랑|랑)$/, '')
              .slice(0, 4)
          )
        )
      )
        continue; // only what they said
      const fits =
        (me.lang === 'en') !== /[가-힣]/.test(msg) &&
        (!/[가-힣]/.test(msg) || (me.speech === 'casual' ? !END_POLITE.test(msg) : END_POLITE.test(msg))) &&
        !REMIND.test(msg); // as it talks with them, in their language, and asking after it, not a reminder ("tomorrow evening, text Mia!"), else only asked after in a reply
      p.threads = [
        ...(p.threads || []).filter(y => !sameWay(y.t, t)),
        { t, msg: fits ? msg : '', day: today, from: dayOf(now - D1) },
      ].slice(-4);
      n.thread = 1;
    } else if ((x = /^%\s*(.{6,120})$/.exec(s)) && n.mind < (hs(me, 'G') ? 2 : 1)) {
      // a thought of its own, kept for the next days (observe: the first word of a day)
      const t = x[1]
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^["“'「]|["”'」]$/g, '');
      if (
        t.length > 90 ||
        /^<|a thought|^none$/i.test(t) ||
        /(미안|사과|실수|잘못|sorry|my mistake)/i.test(t) ||
        /[<>{}\[\]`@#]|https?:/.test(t) ||
        SECRET.test(t) ||
        ID_RE.test(t) ||
        SENSITIVE.test(t)
      )
        continue;
      p.mind = [...(p.mind || []), { t, day: today }].slice(-3);
      n.mind++;
    }
  }
  for (const [k, v] of Object.entries(p.drift || {}))
    if (Math.abs(v) >= 1 && AXES[k] && !asked.has(k)) {
      const d = Math.sign(v);
      if (move(p, uid, k, d)) n.ax++;
      p.drift = { ...p.drift, [k]: Math.round((v - d) * 1000) / 1000 };
    } // a step the talk took, little by little
  p.drift = Object.fromEntries(
    Object.entries(p.drift || {})
      .map(([k, v]) => [k, Math.round(v * 0.98 * 1000) / 1000])
      .filter(([, v]) => Math.abs(v) >= 0.01)
  ); // and old drift fades
  const mine = new Set(bornOf(p, uid).likes.map(x => x[1])),
    liked = p.liked || [];
  const fav = Object.entries(p.topics || {})
    .filter(([k, x]) => x.n >= 6 && x.d >= 3 && !liked.some(l => l.k === k) && !mine.has(topicOf(k)?.[1]))
    .sort((a, b) => b[1].n - a[1].n)[0];
  if (fav) {
    p.liked = [...liked, { k: fav[0], at: now }].slice(-4);
    n.liked = 1;
  } // what they keep talking about becomes something it likes too (one a night)
  const picks = p.picks || [],
    word =
      (p.stage || 0) >= 1 &&
      Object.entries(p.lex || {})
        .filter(([w, x]) => x.n >= 8 && x.d >= 3 && !picks.includes(w))
        .sort((a, b) => b[1].n - a[1].n)[0];
  if (word) {
    p.picks = [...picks, word[0]].slice(-3);
    n.words = 1;
  } // a word of theirs rubs off (once they know each other a little)
  const tl = p.tally;
  p.glow =
    tl && tl.day >= dayOf(now - D1)
      ? tl.warm >= 3 && tl.warm >= 2 * tl.cold
        ? { day: today, k: 'warm' }
        : tl.cold >= 2 && tl.cold > tl.warm
          ? { day: today, k: 'careful' }
          : null
      : null; // how the day before went
  const mi = p.mirror || {},
    lv = levels(p, uid); // how they write: a vote a week at most
  if (mi.n >= 30 && now - (p.mirAt || 0) >= 7 * D1) {
    p.mirAt = now;
    if (mi.lol >= 0.3 && lv.fun < 1 && !asked.has('fun') && vote(p, uid, 'fun', 1, now)) n.ax++;
    if (mi.bang >= 0.3 && lv.expr < 2 && !asked.has('expr') && vote(p, uid, 'expr', 1, now)) n.ax++;
  }
  p.care = (p.care || []).filter(c => c.day >= dayOf(now - D1));
  p.say = (p.say || []).filter(x => x.day >= today);
  p.mind = (p.mind || []).filter(x => x.day >= dayOf(now - 14 * D1));
  if (p.threads) p.threads = p.threads.filter(x => x.day >= dayOf(now - 4 * D1));
  if (p.last && now - p.last > 14 * D1 && (p.bond ?? BOND0) > BOND0) p.bond = Math.max(BOND0, (p.bond ?? BOND0) - 1); // a long quiet wears it a little
  p.stage = stageOf(p);
  p.folded = now;
  return { p, n };
}

// ---------- the settings: what the user sees of it, the onboarding's one point, and starting it over ----------
// The user doesn't set its ways (that is what makes it theirs): talking moves them. The onboarding shows six of the axes as a hexagon (apps/chat),
// and one point of it may move, once, on the first day (or the day after starting over); the settings show it and can only start it over.
export const HEX = ['len', 'warm', 'fun', 'expr', 'lead', 'frank'];
/** Whether the one point may still be set: not set yet, and within a day of their first talk (none yet: open) or of starting over. */
export const canPick = (p, now) => !p?.picked && (!p?.first || now - Math.max(p.first, p.reset || 0) < D1);
/** The onboarding's one point: one of the hexagon's axes at a level (the others as they are). null when it may not (set already, too late, not one of them). */
export function pickOf(p0, uid, k, v, now) {
  if (!HEX.includes(k) || !Number.isInteger(v) || !canPick(p0, now)) return null;
  const p = { ...(p0 || {}) },
    nl = clamp(v, 0, AXES[k].lv.length - 1);
  p.ax = { ...(p.ax || {}), [k]: nl - baseOf(uid, p.gen)[k] };
  if (!p.ax[k]) delete p.ax[k];
  p.picked = { k, at: now };
  if (p.pend) p.pend = p.pend.filter(x => x.k !== k); // what it was asked today on that axis is answered by the point
  if (p.votes?.[k]) {
    p.votes = { ...p.votes };
    delete p.votes[k];
  }
  return p;
}
/** For the settings (both languages): the temperament, the axes away from neutral, the ways, the stage, since when; the hexagon (each point's
 *  levels n, now v, born b, its words w) and whether its one point may still be set (pick). */
export function viewOf(p, uid, ko = true, now = Date.now()) {
  const b = bornOf(p, uid),
    lv = levels(p, uid),
    base = baseOf(uid, p?.gen),
    W = ko ? KO : EN,
    normal = ko ? '보통' : 'Normal';
  const traits = Object.keys(AXES)
    .map(k => W[k][lv[k]])
    .filter(Boolean);
  const pend = (p?.pend || [])
    .filter(x => ASK[x.k])
    .map(x => W[x.k][clamp(lv[x.k] + x.d, 0, AXES[x.k].lv.length - 1)] || normal);
  return {
    temper: ko ? b.temper.ko : b.temper.t.replace(/:.*$/, ''),
    inner: (p?.stage || 0) >= 1 ? b.inner[ko ? 'ko' : 'en'] : '',
    likes: b.likes.map(x => x[ko ? 1 : 0]),
    traits,
    ways: (p?.ways || []).map(w => w.t),
    soon: pend,
    stage: ko ? STAGE_KO[p?.stage ?? 0] : ['just met', 'getting to know', 'know well', 'old friends'][p?.stage ?? 0],
    since: p?.first ? dayOf(p.first) : '',
    days: p?.first ? dayNo(now) - dayNo(p.first) + 1 : 0,
    hex: HEX.map(k => ({ k, n: AXES[k].lv.length, v: lv[k], b: base[k], w: W[k].map(x => x || normal) })),
    pick: canPick(p, now),
    picked: p?.picked?.k || '',
    liked: (p?.liked || []).map(l => (ko ? topicOf(l.k)?.[1] : TOPIC_EN[l.k])).filter(Boolean),
    words: p?.picks || [],
  }; // what it came to like from them, words of theirs it picked up
}
/** Starts over: a new Lumi (another temperament, other tastes: gen), what it learned gone, its one point to set again for a day; the days they
 *  have known each other and the bond stay (the conversation and the memory are the same). */
export function resetOf(p0, now = Date.now()) {
  const p = { ...(p0 || {}) };
  for (const k of [
    'ax',
    'votes',
    'ways',
    'pend',
    'care',
    'mood',
    'mirror',
    'mirAt',
    'offer',
    'picked',
    'say',
    'down',
    'drift',
    'liked',
    'picks',
    'glow',
    'good',
    'mind',
    'share',
    'recall',
    'spoke',
    'jealous',
  ])
    delete p[k];
  p.gen = (p.gen || 0) + 1;
  p.reset = now;
  return p;
}

/** Sentences of a reply that say again what was said (e.g. the same alarm remark twice in a row,
 *  or "saved it to the calendar. dentist saved to the calendar." in one): one of its last replies' sentences (12 letters
 *  or more, the same but for spaces and marks), or a later sentence of its own that an earlier one already holds (70% of its letter pairs).
 *  Never all of them: a reply that is only that keeps what it says. */
export function repeatsOf(vis, earlier = []) {
  const split = x =>
    String(x || '')
      .split(/(?<=[.!?。…])\s+|\n+/)
      .map(y => y.trim())
      .filter(Boolean);
  const key = x => x.replace(/[\s.,!?~…'"“”‘’()·:;-]/g, ''),
    pairs = x => {
      const k = key(x),
        g = new Set();
      for (let i = 0; i < k.length - 1; i++) g.add(k.slice(i, i + 2));
      return g;
    };
  const sents = split(vis),
    old = new Set(
      earlier
        .flatMap(split)
        .map(key)
        .filter(k => k.length >= 12)
    ),
    drop = [];
  sents.forEach((x, i) => {
    const k = key(x);
    if (k.length < 6) return;
    if (k.length >= 12 && old.has(k)) {
      drop.push(x);
      return;
    }
    const g = pairs(x);
    if (g.size < 4) return;
    if (sents.slice(0, i).some(y => !drop.includes(y) && [...g].filter(z => pairs(y).has(z)).length / g.size >= 0.7))
      drop.push(x);
  });
  return drop.length && drop.length < sents.length ? drop : [];
}

/** Telling them to sleep, rest or eat again when a reply of the last few already did and they haven't brought it up (
 *  e.g. "you should sleep now", then "you really should sleep" three replies on): those sentences go, never all. */
export function nagsOf(vis, earlier = [], said = '') {
  const was = earlier.slice(-4).map(t => String(t || '')),
    they = String(said || '');
  const sents = String(vis || '')
    .split(/(?<=[.!?。…])\s+|\n+/)
    .map(y => y.trim())
    .filter(Boolean);
  const drop = sents.filter(
    x =>
      (REST.test(x) &&
        was.some(t => REST.test(t)) &&
        !/(잠|자고|자야|자러|졸려|졸리|피곤|못\s*자|눕|배고|sleep|tired|bed|hungry)/i.test(they)) ||
      (LATE.test(x) && was.some(t => LATE.test(t)) && !/(시간|몇\s*시|늦|새벽|밤|잠|time|late|night)/i.test(they))
  ); // how late it is:
  return drop.length && drop.length < sents.length ? drop : [];
}
/** the cold "you" (그쪽) taken out of a question (Korean leaves it out); not the directional or the "that side is right" uses. */
export const noYou = text => String(text).replace(/(^|[.!?]\s+|\n)그쪽(?:은|도)\s+(?=[^.!?\n]*[?？])/g, '$1');
