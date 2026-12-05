// 클립 = 시간(초)에 맞춰 표정(e)·모터(motor=[좌,우,ms])·소리(snd)를 내는 타임라인. 센서 이벤트(EVENTS)가 클립과 감정 변화(dv 기분, de 에너지)를 정한다.
const SPONT = ['curious', 'wink', 'happy', 'bored'];
const WIG = [0.6, -0.6, 250], BACK = [-0.6, -0.6, 500];
const CLIPS = {
  lift:  { dur: 2.8, steps: [{ t: 0, e: 'surprised', snd: 'up' }, { t: 0.8, e: 'happy' }] },
  shake: { dur: 2.5, steps: [{ t: 0, e: 'dizzy', snd: 'wobble', motor: WIG }] },
  flip:  { dur: 2.5, steps: [{ t: 0, e: 'scared', snd: 'whimper' }] },
  loud:  { dur: 2.4, steps: [{ t: 0, e: 'surprised', snd: 'blip', motor: BACK }, { t: 0.9, e: 'curious' }] },
  pet:   { dur: 2.8, steps: [{ t: 0, e: 'bliss', snd: 'purr' }] }, // 쓰다듬으면 지그시 감고 ^^
  cliff: { dur: 2.7, steps: [{ t: 0, e: 'scared', snd: 'alarm', motor: BACK }, { t: 1.2, e: 'sad' }] },
  clap:  { dur: 2.2, steps: [{ t: 0, e: 'surprised', snd: 'blip' }, { t: 0.6, e: 'happy', motor: WIG }] },
  boot:  { dur: 2.2, steps: [{ t: 0, e: 'boot' }, { t: 1.1, e: 'neutral', snd: 'up' }] },
  wake:  { dur: 1.8, steps: [{ t: 0, e: 'surprised', snd: 'up' }, { t: 0.7, e: 'happy' }] },
};
const EVENTS = {
  lift: { clip: 'lift', dv: 0.3, de: 0.2 }, shake: { clip: 'shake', dv: -0.3, de: 0.3 }, flip: { clip: 'flip', dv: -0.4, de: 0.4 },
  loud: { clip: 'loud', dv: -0.1, de: 0.3 }, pet: { clip: 'pet', dv: 0.4, de: 0.1 }, cliff: { clip: 'cliff', dv: -0.2, de: 0.4 },
  clap: { clip: 'clap', dv: 0.3, de: 0.3 },
};
