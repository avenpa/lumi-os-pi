import { agent } from './agent.mjs';
import { haeyo, MODEL, SMART, big, dateTable } from '../ai.mjs';
import { PORT, lang, DATA, shellEnv } from './core.mjs';
import { run } from './gateway.mjs';
import { pageText, reader, both, NAVER, DDG } from './webread.mjs';
import { memText } from './memory.mjs';
import { glink } from './google.mjs';
import { dnew } from './gapps.mjs';
import { term, termStart } from './term.mjs';
import { heartWork } from './heart.mjs';

// 맡긴 일(agent.mjs) 묶기: 다른 모듈의 함수를 넘겨야 해서 모듈이 다 읽힌 뒤 server.mjs 가 startJobs() 로 만든다
let A = null;
function startJobs() {
  const r6 = (m, i) => run(m, i, { ms: 6e4 });
  A = agent({ port: PORT, haeyo, run: r6, big: (i, e) => big(r6, i, e), dateTable, MODEL, SMART, pageText, reader, both, NAVER, SEARCH_EN: DDG, lang, DATA, env: shellEnv, memText,
    onEnd: t => heartWork(t.status === 'done' ? 'done' : 'error', t.n || 0),
    gdoc: async (title, text) => glink ? (await dnew(title, text)).name : null,
    termType: cmd => { if (!term) termStart(100, 30); cmd = String(cmd).replace(/[\x00-\x1f\x7f]+/g, ' ').trim(); setTimeout(() => term?.p.stdin.write('\x15' + cmd), 800); } }); // 줄바꿈이 엔터로 눌리지 않게 한 줄로 // 관리자 명령은 화면 터미널에 적어만 둔다
  A.pump();
}

export { A, startJobs };
