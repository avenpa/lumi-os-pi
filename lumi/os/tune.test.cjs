// 내부 설정 도우미(os/files/usr/lib/lumi/tune): 가짜 sysfs(LUMI_TUNE_ROOT)에서 성능 모드·보드 불빛·화면 돌리기·부팅 때 다시 걸기
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { execFileSync } = require('node:child_process');
const BIN = path.join(__dirname, 'files/usr/lib/lumi/tune');
const R = fs.mkdtempSync(path.join(os.tmpdir(), 'tune-')), w = (f, t) => { fs.mkdirSync(path.dirname(R + f), { recursive: true }); fs.writeFileSync(R + f, t); }, r = f => fs.readFileSync(R + f, 'utf8').trim();
const run = (line, viaArg = false) => execFileSync('bash', viaArg ? [BIN, ...line.split(' ')] : [BIN], { input: viaArg ? '' : line + '\n', env: { PATH: process.env.PATH, LUMI_TUNE_ROOT: R }, stdio: ['pipe', 'pipe', 'ignore'] }).toString().trim();
for (const n of [0, 4]) { w(`/sys/devices/system/cpu/cpufreq/policy${n}/scaling_available_governors`, 'conservative ondemand userspace powersave performance schedutil\n'); w(`/sys/devices/system/cpu/cpufreq/policy${n}/scaling_governor`, 'ondemand\n'); }
w('/sys/class/leds/ACT/trigger', 'none [mmc0] timer heartbeat default-on\n'); w('/sys/class/leds/ACT/brightness', '0\n');
w('/etc/lumi.conf', '# 화면\nROTATE=auto\nSCALE=auto\n');

let g = JSON.parse(run('get')); assert.deepEqual([g.power, g.gov, g.led, g.rotate], ['balanced', 'ondemand', 'on', 'auto']); assert.ok(g.govs.includes('performance'));
assert.equal(run('power performance'), 'ok'); assert.equal(r('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor'), 'performance'); assert.equal(r('/sys/devices/system/cpu/cpufreq/policy4/scaling_governor'), 'performance', '코어 묶음 모두');
assert.equal(JSON.parse(run('get')).power, 'performance');
assert.equal(run('power balanced'), 'ok'); assert.equal(r('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor'), 'schedutil', '균형 = schedutil 먼저');
assert.equal(run('power powersave'), 'ok'); assert.equal(r('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor'), 'powersave');
for (const bad of ['power turbo', 'power performance; reboot', 'power ../../x', 'led blink', 'rotate 45', 'rotate 90;rm', 'write /etc/passwd x', '']) assert.equal(run(bad), 'bad', bad);
assert.equal(r('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor'), 'powersave', '나쁜 값은 아무것도 안 바꾼다');
assert.equal(run('led off'), 'ok'); assert.equal(r('/sys/class/leds/ACT/trigger'), 'none'); assert.equal(r('/sys/class/leds/ACT/brightness'), '0'); assert.equal(JSON.parse(run('get')).led, 'off');
w('/sys/class/leds/ACT/trigger', '[none] mmc0 timer heartbeat default-on\n'); // 커널은 쓴 뒤에도 목록 전체를 보여 준다(가짜 파일은 쓴 글자만 남아서 흉내)
assert.equal(run('led on'), 'ok'); assert.equal(r('/sys/class/leds/ACT/trigger'), 'mmc0', '켜면 원래 하던 일(mmc0)로');
assert.equal(run('rotate 180'), 'ok'); assert.match(r('/etc/lumi.conf'), /^ROTATE=180$/m); assert.match(r('/etc/lumi.conf'), /^SCALE=auto$/m, '다른 줄은 그대로');
assert.equal(JSON.parse(run('get')).rotate, '180');
// 다시 켜면 sysfs 는 처음 값: apply 가 정해 둔 것을 다시 건다(인자로도 받는다: lumi-tune-boot.service)
run('power performance'); run('led off');
w('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor', 'ondemand\n'); w('/sys/class/leds/ACT/trigger', 'none [mmc0] timer\n');
assert.equal(run('apply', true), 'ok'); assert.equal(r('/sys/devices/system/cpu/cpufreq/policy0/scaling_governor'), 'performance'); assert.equal(r('/sys/class/leds/ACT/trigger'), 'none');
// 없는 보드: cpufreq·불빛·lumi.conf 가 없으면 none
const E = fs.mkdtempSync(path.join(os.tmpdir(), 'tune0-'));
const run0 = line => execFileSync('bash', [BIN], { input: line + '\n', env: { PATH: process.env.PATH, LUMI_TUNE_ROOT: E }, stdio: ['pipe', 'pipe', 'ignore'] }).toString().trim();
assert.equal(run0('power performance'), 'none'); assert.equal(run0('led off'), 'none'); assert.equal(run0('rotate 90'), 'none'); assert.deepEqual(JSON.parse(run0('get')), { power: 'balanced', gov: '', govs: [], led: 'none', rotate: '' });
// 시스템 파일: 소켓은 lumi 만(0600), 이미지가 켠다, 옛 기기는 os-apply 가 켠다
const sock = fs.readFileSync(path.join(__dirname, 'files/etc/systemd/system/lumi-tune.socket'), 'utf8'); assert.match(sock, /SocketUser=lumi/); assert.match(sock, /SocketMode=0600/); assert.match(sock, /Accept=yes/);
assert.match(fs.readFileSync(path.join(__dirname, 'customize.sh'), 'utf8'), /lumi-tune\.socket lumi-tune-boot/);
assert.match(fs.readFileSync(path.join(__dirname, 'files/usr/lib/lumi/os-apply'), 'utf8'), /enable --now lumi-tune\.socket/);
fs.rmSync(R, { recursive: true, force: true }); fs.rmSync(E, { recursive: true, force: true });
console.log('tune ok');
