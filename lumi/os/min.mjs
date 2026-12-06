// Minifies JS before it goes into the device bundle (strips comments, whitespace and local variable names to deter reverse engineering).
// Export names are kept so imports between modules still work. release.sh calls it per file: node os/min.mjs <file> > minified
import { readFileSync } from 'node:fs';
import { transform } from '../../node_modules/esbuild-wasm/lib/main.js';
const r = await transform(readFileSync(process.argv[2], 'utf8'), {
  minify: true,
  charset: 'utf8',
  format: 'esm',
  loader: 'js',
  legalComments: 'none',
});
process.stdout.write(r.code);
