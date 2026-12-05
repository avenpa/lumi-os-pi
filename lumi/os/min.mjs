// 기기 묶음에 넣기 전 JS 를 압축한다(주석·여백·안쪽 변수 이름 없애기 = 리버스 엔지니어링 막기).
// export 이름은 그대로 둬서 모듈끼리 import 가 유지된다. release.sh 가 파일마다 부른다: node os/min.mjs <파일> > 압축본
import { readFileSync } from 'node:fs';
import { transform } from '../../node_modules/esbuild-wasm/lib/main.js';
const r = await transform(readFileSync(process.argv[2], 'utf8'),
  { minify: true, charset: 'utf8', format: 'esm', loader: 'js', legalComments: 'none' });
process.stdout.write(r.code);
