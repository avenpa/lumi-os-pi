// ai.mjs 는 웹 Lumi(lumi-site Worker)가 복사해 쓴다: process·Buffer 가 없어도 돌아야 한다(node: 모듈·process.env 직접 접근 금지). node test/worker.test.mjs
import assert from 'node:assert/strict';
const ai = await import('../ai.mjs');
const saved = { process: globalThis.process, Buffer: globalThis.Buffer };
globalThis.process = undefined; globalThis.Buffer = undefined; // Worker 에는 둘 다 없다(nodejs_compat 없이)
try {
  const calls = [], run = async (model) => { calls.push(model.split('/').pop()); if (/deepseek|gpt-oss/.test(model)) throw new Error('boom'); return { response: '[happy] 네, 알겠어요. <timer>180 라면 다 됐어요!</timer>' }; };
  const r = await ai.chat(run, [{ role: 'user', content: '라면 3분 타이머 맞춰줘, 그리고 왜 그런지 설명해 줘' }], '', { smart: true, mem: '- 오이를 싫어함', bot: '콩이' });
  assert.equal(r.acts[0].type, 'timer'); assert.match(calls.join(), /deepseek.*gpt-oss.*gemma|deepseek.*gemma/); // 큰 모델이 오류면 gpt-oss -> Gemma
  assert.equal((await ai.chat(run, [{ role: 'user', content: 'hello' }], '', { lang: 'en' })).text.length > 0, true);
  assert.match(ai.htmlText('<main><p>안녕하세요 오늘 서울 날씨는 맑아요.</p><script>x</script><p>두 번째 문장입니다 정말로요</p></main>', 100, 'ko'), /안녕하세요/);
  assert.equal(ai.spoken('C#은 3*4 예요 [네이버](https://naver.com)'), 'C#은 3*4 예요 네이버'); // 말하기용 정리도 Worker 에서 돈다
  assert.equal((await ai.stt(async () => ({ text: '안녕' }), new Uint8Array(70000), 'ko')).text, '안녕');
  // 시간 초과(504)면 gpt-oss 를 건너뛰고 Gemma 로
  const c2 = []; await ai.chat(async m => { c2.push(m.split('/').pop()); if (/deepseek/.test(m)) throw Object.assign(new Error('AI가 느려요'), { code: 504 }); if (/gpt-oss/.test(m)) throw new Error('should not be called'); return { response: '네.' }; }, [{ role: 'user', content: '왜 그래? 설명해 줘' }], '', { smart: true }); assert.ok(!c2.some(m => /gpt-oss/.test(m)), c2.join());
} finally { globalThis.process = saved.process; globalThis.Buffer = saved.Buffer; }
console.log('worker ok');
