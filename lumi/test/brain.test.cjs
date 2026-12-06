const vm = require('vm'),
  fs = require('fs'),
  assert = require('assert');
for (const f of ['expressions', 'clips', 'brain'])
  vm.runInThisContext(fs.readFileSync(`${__dirname}/../${f}.js`, 'utf8'));
const mk = () => {
  const eyes = {
      log: [],
      set(n) {
        this.log.push(n);
      },
    },
    io = { motor: [], snd: [] };
  const b = new Brain(eyes, { motor: (...a) => io.motor.push(a), sound: n => io.snd.push(n) }, () => 12);
  b.tick = s => {
    for (let i = 0; i < s * 20; i++) b.update(0.05);
  };
  return { b, eyes, io };
};
const last = o => o.eyes.log[o.eyes.log.length - 1];
let o = mk();
o.b.tick(1);
assert.equal(last(o), 'neutral');
for (let i = 0; i < 3; i++) {
  o.b.event('shake');
  o.b.tick(0.5);
}
o.b.tick(3);
assert.equal(last(o), 'angry', 'shake x3 -> angry');
o = mk();
o.b.event('pet');
o.b.event('pet');
o.b.tick(0.1);
assert.equal(last(o), 'bliss');
o.b.tick(3);
assert.equal(last(o), 'happy', 'pet x2 -> happy');
o = mk();
o.b.event('cliff');
o.b.tick(0.1);
assert.deepEqual(o.io.motor[0], [-0.6, -0.6, 500]);
assert.deepEqual(o.io.snd, ['alarm']);
o = mk();
o.b.tick(IDLE_SLEEPY + 1);
assert.equal(last(o), 'sleepy');
o.b.tick(IDLE_SLEEP - IDLE_SLEEPY);
assert.equal(last(o), 'sleep');
o.b.event('shake');
o.b.tick(0.1);
assert.equal(last(o), 'surprised', 'sleeping -> wake clip');
o.b.tick(3);
assert.notEqual(last(o), 'sleep');
o = mk();
o.b.boot();
o.b.tick(0.1);
assert.deepEqual(o.eyes.log, ['boot']);
o.b.tick(2);
assert.equal(last(o), 'neutral', 'boot -> split');
console.log('brain ok');
