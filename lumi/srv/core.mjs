// 기기 서버의 바닥: 경로·환경, 요청 한 건의 언어, 파일 읽기·쓰기, 작은 도우미. srv/ 의 다른 모듈은 여기만 믿고 쓴다.
// 이 파일은 srv/ 의 다른 모듈을 import 하지 않는다(맨 먼저 평가돼야 다른 모듈이 맨 위에서 DATA·L 같은 값을 쓸 수 있다).
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { langOf, X, report } from '../ai.mjs';

// ---- 경로·환경
// ROOT = lumi/ (server.mjs·VERSION·웹 화면 파일이 있는 곳). DATA = 사용자 데이터(기기: /var/lib/lumi/data). HOME = 기기 OS 의 /opt/lumi(없으면 개발·시험 서버)
const PORT = +process.env.PORT || 8790, ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..'), DATA = process.env.LUMI_DATA || path.join(ROOT, 'data');
const HOME = process.env.LUMI_HOME, DEVICE = !!HOME, VAR = path.dirname(DATA), VERSION = read(path.join(ROOT, 'VERSION')) || 'dev';
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`]; // 터미널이 진짜 셸이라 127.0.0.1 에만 열고 Host 도 본다(DNS 리바인딩)
const LOGIN = process.env.LUMI_LOGIN || 'https://login.avenpa.com', PUBLIC = process.env.LUMI_URL || 'https://lumi.avenpa.com', GAPI = process.env.LUMI_GAPI; // GAPI: 시험용 가짜 구글
// 셸(터미널·AI 가 치는 명령·맡긴 일)에는 비밀을 넘기지 않는다: 서버만 process.env 로 읽는다(root 도우미 LUMI_PASSWD·서명 공개키 LUMI_PUBKEY·첫 부팅 관리자 해시)
const shellEnv = { ...process.env };
for (const k of Object.keys(shellEnv)) if (/^(?:WORKERS_AI_TOKEN|CF_ACCOUNT_ID|ADMIN_HASH|ADMIN_RESET|LUMI_PASSWD|LUMI_PUBKEY)$|(?:TOKEN|SECRET|PASSWORD|PASSWD|_HASH|_KEY)$/.test(k)) delete shellEnv[k];

// ---- 언어(i18n): 요청 한 건마다 'ko'(기본) | 'en'. 요청이 보낸 lang(본문·ui·쿼리·x-lang 헤더) > 설정(data/setup.json 의 lang) > 'ko'. 요청 밖(혼자 생각하기·맡긴 일)은 설정 값.
// 어디서든 L('한국어', 'English') 로 고르고, RX() 가 그 언어의 정규식 묶음(ai.mjs X)이다. 던지는 오류도 L 로 만든다(요청 안에서 던지니 그 요청의 언어)
const reqLang = new AsyncLocalStorage(), pick = (...c) => c.find(x => x === 'en' || x === 'ko');
const lang = () => { const s = reqLang.getStore(); return s ? (s.lang ??= langOf(s.req, setupJ().lang)) : langOf(setupJ().lang); };
const L = (ko, en) => lang() === 'en' ? en : ko, RX = () => X(lang());
const reqPick = (...c) => { const s = reqLang.getStore(), x = pick(...c); if (s && x) { s.req = x; s.lang = undefined; } }; // 본문이 보낸 lang 이 헤더보다 먼저
const more = () => RX().MORE, rpt = (messages, [kq, ka, kk], [eq, ea, ek]) => report(messages, L(kq, eq), L(ka, ea), L(kk, ek), lang()); // rpt: 결과로 답하기(report) 를 언어별로
const KR = /[가-힣]/, loc = (m, en) => lang() === 'en' && KR.test(m || '') ? en : m; // 다른 서버가 한국어로 준 오류 글은 영어에선 영어 글로

// ---- 오류: oops(글, HTTP 코드) 로 던지면 server.mjs 가 그 코드와 글로 답한다
const oops = (msg, code = 409) => Object.assign(new Error(msg), { code });
const NETERR = /^fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ENETUNREACH|EHOSTUNREACH|socket hang up|operation was aborted/i; // 네트워크가 끊겼을 때 node 가 내는 오류

// ---- HTTP 도우미
const body = (req, max) => new Promise((ok, no) => {
  const a = []; let n = 0;
  req.on('data', d => { if ((n += d.length) > max) { no(oops(L('너무 길어요', 'Too long'), 413)); req.destroy(); } else a.push(d); });
  req.on('end', () => ok(Buffer.concat(a))); req.on('error', no);
});
const jbody = async (req, max) => { const b = await body(req, max); try { return JSON.parse(b) ?? {}; } catch { throw oops(L('요청 내용이 올바르지 않아요', 'The request is malformed'), 400); } }; // 깨진 JSON 은 500 이 아니라 400
const json = (res, code, o) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };

// ---- 파일
function read(f) { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return null; } }
// 자주 읽는 작은 파일(setup·memory·feel·chat.jsonl·thoughts)을 말 한 번에 여러 번 읽고 파싱하던 것을, 파일의 (수정 시각·크기·inode)가 그대로면 지난 결과를 그대로 쓴다.
// 쓰는 쪽(rename·append)은 키가 바뀌고, 이 서버가 쓸 때는 put()/inval() 이 바로 비운다. 돌려주는 값은 읽기 전용으로만 쓴다(고치려면 복사해서)
const FC = new Map(), inval = f => FC.delete(f);
const fcached = (f, parse) => {
  let k; try { const st = fs.statSync(f); k = `${st.mtimeMs}:${st.size}:${st.ino}`; } catch { FC.delete(f); return parse(null); }
  const c = FC.get(f); if (c?.k === k) return c.v;
  let t = null; try { t = fs.readFileSync(f, 'utf8'); } catch {}
  const v = parse(t); FC.set(f, { k, v }); return v;
};
// 쓰기는 늘 put(): 옆 이름(.tmp)에 다 쓴 뒤 rename 한 번으로 바꾼다. 쓰다 꺼지거나 디스크가 차도 옛 파일이 반쪽으로 남지 않는다
const put = (f, data, mode) => { // mode: 0o600 = 나만 읽기(토큰·키)
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const t = `${f}.${process.pid}.tmp`;
  try { fs.writeFileSync(t, data, mode ? { mode } : undefined); fs.renameSync(t, f); } catch (e) { fs.rmSync(t, { force: true }); throw e; } finally { inval(f); }
};
const jsonl = t => String(t ?? '').split('\n').flatMap(l => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });
const jarr = t => { try { const l = JSON.parse(t); return Array.isArray(l) ? l : []; } catch { return []; } };
const setupJ = () => fcached(path.join(DATA, 'setup.json'), t => { try { return JSON.parse((t ?? '').trim() || '{}') || {}; } catch { return {}; } });

// ---- 그 밖의 도우미
// sh: 명령 하나(셸 없이). input = 표준 입력으로 넣을 글(비밀번호처럼 인자에 두면 안 되는 것)
const sh = (cmd, args, ms = 20000, input) => new Promise((ok, no) => {
  const c = execFile(cmd, args, { timeout: ms }, (e, out, err) => e ? no(oops(String(err || e.message).trim().replace(/^Error: /, ''), 500)) : ok(out));
  if (input !== undefined) c.stdin?.on('error', () => {}).end(input);
});
const until = async (f, ms) => { for (const end = Date.now() + ms; !f() && Date.now() < end;) await new Promise(r => setTimeout(r, 100)); return f(); };
const BOTN = () => setupJ().bot || L('로봇', 'Robot'); // 부르는 이름은 처음 설정에서 사용자가 정한다
// 마지막으로 누가 쓴 때(POST 마다 touch): 자동 업데이트·다시 켜기를 미룬다
let used = Date.now();
const touch = () => { used = Date.now(); };

export { PORT, ROOT, DATA, HOME, DEVICE, VAR, VERSION, HOSTS, LOGIN, PUBLIC, GAPI, shellEnv,
  reqLang, pick, lang, L, RX, reqPick, more, rpt, KR, loc, oops, NETERR, body, jbody, json,
  read, FC, inval, fcached, put, jsonl, jarr, setupJ, sh, until, BOTN, used, touch };
