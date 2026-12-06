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

// Binds the delegated jobs (agent.mjs). It has to pass in functions from other modules, so server.mjs builds it with startJobs() after every module has loaded
let A = null;
function startJobs() {
  const r6 = (m, i) => run(m, i, { ms: 6e4 });
  A = agent({
    port: PORT,
    haeyo,
    run: r6,
    big: (i, e) => big(r6, i, e),
    dateTable,
    MODEL,
    SMART,
    pageText,
    reader,
    both,
    NAVER,
    SEARCH_EN: DDG,
    lang,
    DATA,
    env: shellEnv,
    memText,
    onEnd: t => heartWork(t.status === 'done' ? 'done' : 'error', t.n || 0),
    gdoc: async (title, text) => (glink ? (await dnew(title, text)).name : null),
    termType: cmd => {
      if (!term) termStart(100, 30);
      cmd = String(cmd)
        .replace(/[\x00-\x1f\x7f]+/g, ' ')
        .trim();
      setTimeout(() => term?.p.stdin.write('\x15' + cmd), 800);
    },
  }); // one line so a newline is not pressed as Enter // admin commands are only typed on the terminal screen, not run
  A.pump();
}

export { A, startJobs };
