// 표정 = 기본값(DEF)과 다른 숫자만 적는다. 이 파일이 나중에 기기용 JSON/C 헤더로 그대로 변환된다.
// shut: 두 눈을 지그시 감음(다 감으면 ^ 선) · roll: 1이면 위를 보며 천천히 굴림(생각 중)
const DEF = { w: 64, h: 76, r: 0.8, lidTop: 0, tilt: 0, lidBot: 0, winkR: 0, shut: 0, sL: 1, sR: 1, gap: 84, y: 0, shake: 0, roll: 0, fx: '' };
const EXPR = {
  neutral:   {},
  boot:      { w: 90, gap: 30, h: 56, r: 1 }, // 두 눈이 겹쳐 하나로 보임(화면 켜질 때)
  happy:     { h: 66, lidBot: 0.52 },
  sad:       { lidTop: 0.25, tilt: -0.3, h: 72, y: 6 },
  angry:     { lidTop: 0.18, tilt: 0.3, h: 76, w: 66 },
  surprised: { w: 74, h: 96, r: 0.9, gap: 90 },
  sleepy:    { lidTop: 0.5, y: 6 },
  sleep:     { lidTop: 0.93, h: 70, y: 8, fx: 'zzz' },
  curious:   { sL: 0.85, sR: 1.25, fx: 'q' },
  dizzy:     { fx: 'dizzy' },
  bored:     { lidTop: 0.42, h: 70, y: 4 },
  scared:    { w: 58, h: 80, tilt: -0.14, lidTop: 0.06, shake: 1.4, gap: 80 },
  wink:      { winkR: 1, lidBot: 0.2 },
  bliss:     { shut: 1 },                                                 // 쓰다듬으면 지그시 감고 ^^
  listen:    { w: 70, h: 88, gap: 88 },                                   // 마이크 듣는 중
  think:     { h: 74, sL: 0.96, sR: 1.04, roll: 1, fx: 'dots' },         // AI 답 기다리는 중: 위를 보며 굴림 + 점 3개
};
