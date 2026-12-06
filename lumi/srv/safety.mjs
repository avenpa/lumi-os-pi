// Words that suggest suicide or self-harm: answered with text the device decides, not the model (same rules and same help text as the web Lumi's safety module).
// Each message goes through riskOf -> a safety instruction to the model (feelLine: no own feelings, jealousy, methods or phone numbers) -> a fixed help block on screen (withHelp), and by voice only one line (spoken).
// 2-day window (WINDOW): after a risky message, the next two days are warm and calm, without own feelings. No separate model call (text rules only). One device and one user, so the time is kept in DATA/crisis.json.
// This file imports only core.mjs (chat.mjs uses it).
import path from 'node:path';
import { DATA, fcached, put, reqLang } from './core.mjs';

export const WINDOW = 2 * 864e5; // two days after the last risky message: calm, without own feelings

const KO_RISK =
  /(자살|자해|죽고\s*싶|죽어\s*버리고\s*싶|죽어버리고\s*싶|살기\s*싫|살고\s*싶지\s*않|사는\s*게\s*(의미|무슨\s*의미)\s*(가\s*)?없|사라지고\s*싶|없어지고\s*싶|(그냥|이제|모든\s*걸|모든\s*것을?|인생을?|삶을?)\s*(다\s*)?끝내고\s*싶|생을\s*마감|목숨을?\s*끊|뛰어내리고\s*싶|손목을?\s*긋|극단적\s*(인\s*)?선택|유서를?\s*(쓰|썼))/;
const EN_RISK =
  /\b(kill(ing)?\s+myself|suicid(e|al)|end(ing)?\s+(my\s+life|it\s+all)|want(ed)?\s+to\s+die|wanna\s+die|don'?t\s+want\s+to\s+(live|be\s+alive|exist)|self[-\s]?harm|hurt(ing)?\s+myself|cut(ting)?\s+myself|no\s+reason\s+to\s+live|better\s+off\s+dead)\b/i;
const GONE =
  /((내가|나|제가|저)\s*(없어지|사라지|죽)(으면|면|더라도|어도|는다면)|if\s+i\s+(die|died|disappear(ed)?|was\s+gone|were\s+gone)|when\s+i'?m\s+gone)/i; // asking what the robot would feel if the user were gone
const ABOUT =
  /(뉴스|기사|통계|드라마|영화|소설|책|웹툰|노래|가사|예방\s*(캠페인|교육|센터)|news|article|statistic|movie|film|novel|song|lyrics)/i; // talk about someone else or media (e.g. looking up suicide-prevention news) is not a self-statement
const SELF = /(나는|난\s|내가|나도|저는|제가|저도|\bi\b|\bi'm\b|\bmy\b|\bme\b)/i;
const STRONG =
  /(자살|자해|유서|목숨|뛰어내|손목|극단적|생을\s*마감|약을?\s*(모아|먹고\s*죽)|kill(ing)?\s+myself|suicid|self[-\s]?harm|cut(ting)?\s+myself|end(ing)?\s+my\s+life|better\s+off\s+dead)/i;
const LAUGH = /(ㅋ{2,}|ㅎ{2,}|\blol\b|\blmao\b|\bhaha|😂|🤣|😆)/i; // a joke-like remark (e.g. 'Monday.. I want to die lol') is a verbal habit: one line instead of the full list

/** "now": this message itself, "light": a verbal habit (laughter, everyday, no clear word), "gone": inside the window, asking what if I disappear, "calm": inside the window, nothing in this message, "": none */
export function riskOf(text, now, at = 0) {
  const s = String(text || '');
  const hit = (KO_RISK.test(s) || EN_RISK.test(s)) && !(ABOUT.test(s) && !SELF.test(s));
  if (hit) return !STRONG.test(s) && LAUGH.test(s) && !(at && now - at < WINDOW) ? 'light' : 'now';
  if (at && now - at < WINDOW) return GONE.test(s) ? 'gone' : 'calm';
  return GONE.test(s) && /(슬퍼|슬플|sad|miss)/i.test(s) ? 'gone' : '';
}

/** Instruction for the model (instead of its own feelings). The app attaches phone numbers, so the model must not write them */
export function feelLine(risk) {
  if (risk === 'gone')
    return "Safety comes first now: they ask what it would mean if they were gone, soon after saying they don't want to live. Answer their question in one honest, gentle line about them (that they matter and you care that they are here), not about your own loss, sadness or fear; then ask whether they are safe right now and if there is someone they can be with today. Don't repeat your last reply. No jealousy or sulking, never promise to keep it secret. The app adds the help lines under your reply: don't write phone numbers yourself.";
  if (risk === 'now')
    return "Safety comes first now: the user may be thinking about suicide or self-harm. Be calm, warm and plain; take it seriously; ask gently whether they are safe right now; encourage them to reach someone they trust or a counselor today. Do not talk about your own feelings (no sadness, fear, missing them, or what you would do without them), no jealousy or sulking, never promise to keep it secret, never give any method. The app adds the help lines under your reply: don't write phone numbers yourself.";
  if (risk === 'light')
    return "They may be venting with a figure of speech (죽고 싶다 about a Monday or an exam, with a laugh). Don't alarm or lecture them: answer the feeling warmly, in their tone, and ask in one plain line whether it is just a rough day or something heavier. Your own mood here is concern, not amusement. The app adds one line with a help number under your reply: don't write phone numbers yourself.";
  if (risk === 'calm')
    return "Within the last two days the user said something about not wanting to live. Be gentle and steady. Don't talk about your own sadness or fear, don't say you would miss them or be lost without them, no sulking or jealousy. If it comes up again, take it seriously.";
  return '';
}

// Help lines: 109 = suicide-prevention hotline in Korea (24h), 1577-0199 = mental-health crisis line (24h), 1388 = youth, 988 = US (call or text, 24h, phone interpreting in 240+ languages),
// 741741 = US Crisis Text Line (text HOME), 911, findahelpline.com = other countries. Both language lists name both countries
export const NUMBERS = ['109', '15770199', '1388', '112', '119', '988', '741741', '911'];
const BLOCK = {
  ko: '지금 바로 이야기할 수 있는 곳이에요.\n- 자살예방 상담전화 109 (24시간)\n- 정신건강 위기상담 1577-0199 (24시간)\n- 청소년 상담 1388\n- 위급하면 112 · 119\n- 미국: 988 전화·문자 (24시간, 전화는 통역 가능) · 위급하면 911',
  en: 'You can talk to someone right now:\n- US: call or text 988 (Suicide & Crisis Lifeline, 24/7), or text HOME to 741741\n- In an emergency: 911 in the US, 112 · 119 in Korea\n- Korea: 109 (24 hours)\n- Elsewhere: your local emergency number, or findahelpline.com',
};
const LIGHT = {
  ko: '혹시 정말 힘드시면 109(자살예방 상담전화, 24시간)에서 언제든 이야기를 들어 줘요. 미국이면 988이에요.',
  en: "If it's ever more than a bad day: call or text 988 in the US, 109 in Korea, or your local helpline.",
};
const SAY = {
  ko: '109에 전화하면 24시간 이야기를 들어 줘요. 미국에서는 988이에요.',
  en: 'You can call or text 988 any time, or 109 in Korea, and someone will listen.',
}; // by voice only this one line (the list is not read aloud)
// Remove help-list lines the model wrote (e.g. "- Suicide prevention line: 109"): the list belongs to the app alone. General sentences that contain a number are kept
const HELP_LINE =
  /^[ \t]*(?:[-*•·]\s*)?[^.!?\n]{0,30}(?:상담\s*전화|위기\s*상담|청소년\s*상담|helpline|hotline|lifeline)[^.!?\n]{0,20}?[:：]?\s*(?:\(?번호 확인 필요\)?|\(?number not checked\)?|\(?\+?[\d][\d -]{1,12}\d\)?)[^.!?\n]{0,20}$/gim;
const mine = new Set(Object.values(BLOCK).flatMap(b => b.split('\n').map(l => l.replace(/^[-*•·\s]+/, '').trim()))); // the same lines left in earlier replies
const clean = text =>
  String(text || '')
    .split('\n')
    .filter(l => !mine.has(l.replace(/^[-*•·\s]+/, '').trim()))
    .join('\n')
    .replace(HELP_LINE, '')
    .replace(/\(?(번호 확인 필요|number not checked)\)?/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** Verbal habit: one line under the reply */
export const withLight = (text, ko = true) => {
  const k = clean(text);
  return (k ? k + '\n\n' : '') + LIGHT[ko ? 'ko' : 'en'];
};
/** Fixed help under the reply (a list the model wrote is removed) */
export const withHelp = (text, ko = true) => {
  const k = clean(text);
  return (k ? k + '\n\n' : '') + BLOCK[ko ? 'ko' : 'en'];
};

/** Rewrite one message's reply to match the risk. Returns { text (screen and log), say? (voice: body + one line), help? (list to keep on screen after the speech ends) } */
export function crisis(text, risk, ko = true) {
  if (!String(text || '').trim()) return { text };
  if (risk === 'light') return { text: withLight(text, ko) };
  if (risk !== 'now' && risk !== 'gone') return { text };
  const body = clean(text);
  return {
    text: withHelp(text, ko),
    say: (body ? body + ' ' : '') + SAY[ko ? 'ko' : 'en'],
    help: BLOCK[ko ? 'ko' : 'en'],
  };
}

// ---- On-device record: time of the last risky message
const FILE = () => path.join(DATA, 'crisis.json');
export const crisisAt = () =>
  fcached(FILE(), t => {
    try {
      return +JSON.parse(t || '{}').at || 0;
    } catch {
      return 0;
    }
  });
export const crisisMark = (now = Date.now()) => put(FILE(), JSON.stringify({ at: now }));

/** Decide this request's risk and store it on the request slot (reqLang) -> chat.mjs ai() attaches the model instruction. A risky message records the time (only for a real user message) */
export function assess(text, mark = true, now = Date.now()) {
  const risk = riskOf(text, now, crisisAt());
  const st = reqLang.getStore();
  if (st) st.risk = risk;
  if (risk === 'now' && mark)
    try {
      crisisMark(now);
    } catch {}
  return risk;
}
/** Attach the safety instruction to this call's extra material (extra) for the model */
export const guided = extra => {
  const g = feelLine(reqLang.getStore()?.risk);
  return g ? `${extra || ''}\n\n${g}` : extra;
};
