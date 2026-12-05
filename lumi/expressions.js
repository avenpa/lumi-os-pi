// Each expression lists only the values that differ from DEF. This file is converted as is to JSON / a C header for devices.
// shut: eyes closed gently (fully closed draws a ^ line). roll: 1 = slowly look up and around (thinking)
const DEF = { w: 64, h: 76, r: 0.8, lidTop: 0, tilt: 0, lidBot: 0, winkR: 0, shut: 0, sL: 1, sR: 1, gap: 84, y: 0, shake: 0, roll: 0, fx: '' };
const EXPR = {
  neutral:   {},
  boot:      { w: 90, gap: 30, h: 56, r: 1 }, // two eyes overlap into one (screen power-on)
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
  bliss:     { shut: 1 },                                                 // petting: eyes close contentedly (^^)
  listen:    { w: 70, h: 88, gap: 88 },                                   // listening
  think:     { h: 74, sL: 0.96, sR: 1.04, roll: 1, fx: 'dots' },         // waiting for the AI reply: look up and around + 3 dots
};
