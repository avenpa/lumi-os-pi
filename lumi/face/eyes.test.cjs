// Checks that the eyes of the native screen program (lumi-face) match the web version (eyes.js): renders the same expression for one frame (1/60 s) and compares the 960x544 pixels.
// node face/eyes.test.cjs  (run face/build.sh first). Fails if more than 0.4% of pixels differ (channel diff > 64); only edge anti-aliasing differences are tolerated.
const { chromium } = require('playwright'),
  { execFileSync } = require('child_process'),
  fs = require('fs'),
  path = require('path');
const D = __dirname,
  M = path.join(D, '..'),
  OUT = '/tmp/lumi-eyes';
const EX = [
  'neutral',
  'happy',
  'sad',
  'angry',
  'surprised',
  'sleepy',
  'sleep',
  'bored',
  'scared',
  'wink',
  'bliss',
  'listen',
  'think',
  'dizzy',
  'boot',
];
fs.mkdirSync(OUT, { recursive: true });
const lib = '/tmp/lumi-libs';
fs.mkdirSync(lib, { recursive: true });
fs.copyFileSync(path.join(M, 'os/out/sdk/usr/lib/aarch64-linux-gnu/libqrencode.so.4'), lib + '/libqrencode.so.4'); // library missing on this host (Ubuntu)
const fc = '/tmp/lumi-fonts.conf';
fs.writeFileSync(
  fc,
  `<?xml version="1.0"?><fontconfig><dir>${path.join(M, 'os/out/sdk/usr/share/fonts')}</dir><cachedir>/tmp/lumi-fc</cachedir></fontconfig>`
);
(async () => {
  const b = await chromium.launch(),
    p = await b.newPage({ viewport: { width: 960, height: 544 } });
  let bad = 0;
  await p.setContent('<canvas width=960 height=544></canvas>');
  for (const f of ['expressions.js', 'eyes.js'])
    await p.addScriptTag({ content: fs.readFileSync(path.join(M, f), 'utf8') + `;window.Eyes=Eyes` });
  for (const x of EX) {
    const png = `${OUT}/${x}.png`;
    execFileSync(path.join(D, 'out/lumi-face'), ['--shot', png, '--scene', 'eyes:' + x, '--secs', '0'], {
      env: { ...process.env, FONTCONFIG_FILE: fc, LD_LIBRARY_PATH: lib, LUMI_URL: 'http://127.0.0.1:1' },
    });
    const r = await p.evaluate(
      async ([x, data]) => {
        const c = document.querySelector('canvas'),
          ctx = c.getContext('2d'),
          e = new Eyes(240, 160);
        e.set(x);
        e.snap();
        e.update(1 / 60);
        const vw = 640,
          vh = 544 / 1.5,
          dpr = 1.5,
          s = Math.min((vw * 0.78) / 148, (vh * 0.32) / 76),
          ox = vw / 2 - 120 * s,
          oy = vh / 2 - 80 * s; // same placement as app.js
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, 960, 544);
        ctx.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr);
        e.draw(ctx);
        const js = ctx.getImageData(0, 0, 960, 544).data,
          img = new Image();
        img.src = data;
        await img.decode();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(img, 0, 0);
        const na = ctx.getImageData(0, 0, 960, 544).data;
        let diff = 0,
          lit = 0;
        for (let i = 0; i < js.length; i += 4) {
          lit += js[i] > 40;
          if (Math.max(Math.abs(js[i] - na[i]), Math.abs(js[i + 1] - na[i + 1]), Math.abs(js[i + 2] - na[i + 2])) > 64)
            diff++;
        }
        return { diff: diff / (960 * 544), lit };
      },
      [x, 'data:image/png;base64,' + fs.readFileSync(png).toString('base64')]
    );
    const ok = r.diff < 0.004 && r.lit > 500;
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${x.padEnd(10)} 다른 픽셀 ${(r.diff * 100).toFixed(3)}%`);
  }
  await b.close();
  console.log(bad ? `eyes: ${bad} FAIL` : 'eyes ok');
  process.exit(bad ? 1 : 0);
})();
