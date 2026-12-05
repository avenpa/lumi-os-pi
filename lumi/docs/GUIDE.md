# Lumi 소프트웨어 안내 (구조·고치는 법)

`lumi/` 는 로봇 하나에서 도는 소프트웨어 전부다: 기기 서버(Node, 의존성 없음), 화면 프로그램 `lumi-face`(C++), OS 이미지·업데이트(`os/`), 그리고 lumi-site 가 가져다 쓰는 웹 화면.
이 문서는 "어디에 무엇이 있고 어떻게 고치나"만 다룬다.

## 1. 한눈에

```
 화면(lumi-face, C++)  ──HTTP 127.0.0.1:8790──>  server.mjs  ──>  srv/*.mjs  ──>  어벤파 AI 게이트웨이 · 구글 · 웹
 웹 화면(index.html…)  ──┘  (시험·lumi-site)        길 표          기능           (login.avenpa.com, lumi.avenpa.com)
 감시 guard(root, os/) ──/api/sys 10초마다──┘
```

| 자리 | 무엇 | 기기에 들어가나 |
|---|---|---|
| `server.mjs` | 기기 서버 입구: 길 표(`ROUTES`)·요청 검사·켜기. 기능 코드는 없다 | 예(압축본) |
| `srv/` | 기기 서버 기능 모듈(아래 2장) | 예(압축본) |
| `ai.mjs` | AI 말 만들기 공통부(프롬프트·태그·정규식·`chat()`)와 기기·웹이 같이 쓰는 상태 글(`stateLines` `weatherLine`)·할 일 정리 조각(`saidOk` `oneShot` `notInRoutine` `stepVol` `lastOpen`)·울타리(`fence` `unfence`). **웹 Worker 에서도 돌아서 `node:` 모듈을 쓰지 않는다** | 예 |
| `robot.mjs` | 몸 SDK(바퀴·서보·LED, 드라이버 sim/serial/file). lumi-site 데모가 브라우저용으로 묶는다(`docs/ROBOT-SDK.md`) | 예 |
| `web.mjs` | 웹 Lumi(lumi.avenpa.com/app)의 서버 쪽. lumi-site `scripts/build-app.mjs` 가 `ai.mjs` 와 함께 복사해 간다(고친 뒤 lumi-site 에서 다시 만들고 배포해야 웹에 들어간다). 할 일 정리·상태 글은 기기와 같은 `ai.mjs` 조각을 쓴다 | 아니오 |
| `index.html` `app.js` `apps.js` `i18n.js` `eyes.js` `expressions.js` `clips.js` `brain.js` `qr.js` `robot-ui.js` `vendor/` | 웹 화면. 기기는 안 쓴다(기기 화면은 `face/`). lumi-site 가 이 이름·이 자리 그대로 읽으니 **옮기지 않는다**. `eyes.js` 와 친구들은 `face/eyes.cpp` 의 원본(같이 고친다) | 아니오 |
| `face/` | 기기 화면 `lumi-face`: DRM 에 직접 그림(Wayland·X·크롬 없음) | 예(바이너리) |
| `os/` | 이미지 굽기·OTA 묶기·감시·이미지에 들어가는 설정(`os/README.md`) | `os/files` 만 |
| `test/` | 서버·공통 JS 시험. `test/run.sh` 가 한 번에 돌린다 | 아니오 |
| `tools/` | 운영자 도구(로컬 AI 게이트웨이, 평가, i18n 훑기). 공개본에서 빠진다 | 아니오 |
| `docs/` | 설계 문서(이 파일, 하드웨어 감지, 스마트홈, 몸 SDK) | 아니오 |
| `data/` `music/` `photos/` | 개발 서버의 런타임 데이터(git 제외). 기기에선 `/var/lib/lumi/{data,music,photos}` | — |

## 2. 기기 서버 `srv/`

모듈은 기능 하나씩이다. 서로 import 해도 되지만 **맨 위(모듈을 읽을 때)에서는 `core.mjs` 값만 쓴다**: 다른 모듈은 함수 안에서만 부른다(순환 import 에서 아직 안 만들어진 값을 읽지 않게).
시간이 지나며 도는 일(타이머·연결)은 `startX()` 로 감싸 두고 `server.mjs` 가 켤 때 차례로 부른다.

| 모듈 | 하는 일 | 주요 길 |
|---|---|---|
| `core.mjs` | 바닥: 경로(`ROOT` `DATA` `HOME` `VAR`), 요청 한 건의 언어(`L` `RX` `reqPick`), 오류 `oops(글, 코드)`, 요청 몸통 `body`/`jbody`, 파일 `read`/`fcached`/`put`, `sh`, `touch`. **다른 srv 모듈을 import 하지 않는다** | — |
| `gateway.mjs` | AI 부르기 `run(model, input)`: 어벤파 게이트웨이(https *.avenpa.com)만, 모델별 시간 제한, 말 한 번 45초 마감 | — |
| `chat.mjs` | 대화 고르기 `route()`, 답의 할 일 정리 `finish()`, 상태 글 `ctx()`, 읽은 글 울타리 `outside()`, 말로 시킨 명령 `doCmd()`, 말 길 표 `TALKS` | `/api/chat` `/api/do` `/api/search` `/api/read` `/api/mail` `/api/doc` `/api/memo` `/api/save` `/api/recall` `/api/send` `/api/reply` `/api/look` |
| `safety.mjs` | 자살·자해 말 대응: 위험도 `riskOf`·모델 안내·고정 도움말·소리 한 줄(웹 `worker/safety.js` 와 같은 규칙, 2일 창은 `crisis.json`) | — |
| `legal.mjs` | 이용약관·개인정보처리방침 동의: 지금 버전(`LEGAL_VERSION`·www 에서 받은 `legal.json`)·`needTerms`·`GET/POST /api/terms`·옛 setup 사본이 동의를 못 지우게(`keepTerms`) | `legal.json` |
| `webread.mjs` | 검색(네이버·DuckDuckGo 글자 판)·페이지 읽기(본문 덩어리) | `/api/page` |
| `safeget.mjs` | 밖으로 나가는 GET: 사설 IP·DNS 리바인딩 막기(주소 고정), 화면 안 브라우저 페이지 | `/api/web` |
| `memory.mjs` | 기억·기분·사이(bond)·대화 기록(`chat.jsonl`)·배우기·떠올리기 | `/api/memory` `/api/hist` `/api/history` |
| `think.mjs` | 혼자 생각하기: AI 는 새 메일·내일 준비 때만(한 번), 그 밖(10분마다·대화 끝)은 규칙으로 먼저 말 걸기(`heart.mjs`). 밤 정리(잘 시간·새벽 3~6시 한 번): 기억 고르기·성격 접기. 생각 일기 `thoughts.jsonl` | `/api/think` `/api/thoughts` |
| `heart.mjs` | 이 사용자만의 루미(성격·말투·기분·함께한 날·먼저 말 걸기): 웹 Lumi 와 같은 규칙 `persona.mjs` 를 기기 상태 `data/_persona.json` 으로. 계정과 `_persona` 로 맞춘다(나중에 바뀐 쪽). 시스템 글엔 밤에만 바뀌는 칸, 기분은 `<참고>` 에 | — |
| `persona.mjs` | 만든 파일: ai-avenpa-web `worker/persona.js` 그대로(`tools/persona-sync.mjs` 로 다시 만든다, 손으로 고치지 않는다). AI 를 부르지 않는 규칙뿐 | — |
| `jobs.mjs` | 맡긴 일(`agent.mjs`) 묶기 `A` | `/api/tasks` |
| `agent.mjs` | 맡긴 일·만들기 엔진: 셸 허용목록 `readOnly`·`SAFE`/`SECRET`, 만들기 스크립트 격리(bwrap) | — |
| `google.mjs` | 구글 연결(QR·봉인 토큰)·토큰·API 부르기 `g()`·화면용 대신 부르기(막는 목록 `GBLOCK`) | `/api/google` `/api/google/off` `/api/g/…` |
| `gapps.mjs` | 메일 읽기·쓰기(미리보기 뒤 보내기)·드라이브 문서·메모·저장·구글 포토 | `/api/mailsend` `/api/g/save` |
| `ring.mjs` | 알람·약·타이머·일정이 울릴 때 할 말(존댓말/반말, 기기 Lumi 와 같은 규칙)과 울린 뒤 짧은 대답(먹었어 = 약 기록·10분만·알았어, AI 없이). 대답은 `data/rang.json` 에 두었다가 맞추기로 계정에(폰의 같은 알림 닫기·대화 한 줄) | `/api/ring` `/api/ring/answer` |
| `ringtalk.mjs` | 만든 파일: ai-avenpa-web `worker/ringtalk.js` 그대로(`tools/ringtalk-sync.mjs` 로 다시 만든다, 손으로 고치지 않는다) | — |
| `link.mjs`·`wsc.mjs` | 한몸: 로봇이 ESP32 Lumi 와 같은 제어 줄(ctl, WebSocket)에 붙는다(wsc = 의존성 없는 작은 WebSocket 클라이언트). 웹이 눈·소리·밝기·말·듣기·업데이트를 다루고 웹 대화 중 눈이 반응한다. 화면이 0.5초마다 상태를 알리고 명령을 받아 간다 | `/api/link/poll` |
| `sense.mjs` | 몸 훑기 `scan()`(보드·화면·소리·카메라·입력·USB·I2C·센서) · 지금 상태 `stats()`(코어별 %·클럭·온도·스로틀·전력·메모리·저장·많이 쓰는 프로그램). sysfs/procfs 만 읽고 던지지 않음 | — |
| `tune.mjs` | 내부 설정 root 도우미(`/run/lumi-tune.sock` → `/usr/lib/lumi/tune`: get·power·led·rotate·apply) 부르기. 도우미가 없으면 그 도구·화면 줄을 안 보임 | `/api/tune` |
| `sync.mjs` | 계정과 맞추기(앱 데이터·기억·대화, 30초마다)·컴퓨터 일. 바뀐 목록은 화면이 `/api/data/stamp`(5초마다)로 알아채 다시 읽는다. 설정은 같이 쓰는 키(`SHARED_SETUP`)만 계정과 맞추고, 웹 "따라가기"(follow)가 꺼지면 설정은 안 맞춘다 | `/api/pc` |
| `license.mjs` | 기기 키·라이선스 토큰, 토큰 붙여 받기 `osFetch` | — |
| `update.mjs` | OTA: 서명 확인 → 받으며 sha256 → 풀기 → 검사 → `current` 링크 바꾸기, 자동 업데이트 | `/api/update` |
| `device.mjs` | Wi‑Fi(nmcli)·밝기·SSH·공장 초기화·관리자 비밀번호 도우미 | `/api/net` `/api/bri` `/api/dev` `/api/factory` `/api/admin` |
| `share.mjs` | 폰에서 올리기(같은 Wi‑Fi, 토큰 주소, 10분) | `/api/share` |
| `camera.mjs` | 사진 찍기·카메라로 보기 | `/api/camera` |
| `files.mjs` | 정적 파일(웹 화면·음악·사진만), 앱 데이터 `data/<이름>.json` | `/api/data/…` `/api/music` `/api/photos` |
| `term.mjs` | 터미널 하나(`script` 로 pty), 출력 64KB 기억 | `/api/term` |
| `parts.mjs` | 붙은 것: 몸 `ROBOT`, 부품 `HW()`(`hw.mjs` 감지), 스마트홈 `HA`(`home.mjs`) | `/api/robot…` `/api/hw` `/api/home` |
| `system.mjs` | 기기 상태 한 장(감시가 보는 곳) | `/api/sys` |
| `hw.mjs` `home.mjs` | 부품 감지(sysfs 읽기만, `docs/HARDWARE.md`) · Home Assistant(`docs/SMART-HOME.md`) | — |

길에 없는 `POST /api/*` 는 `ai.mjs api()`(받아쓰기 등)로, 나머지는 정적 파일로 간다.

### 요청 한 건이 지나는 길
1. `server.mjs handle()`: Host 가 `127.0.0.1:포트`·`localhost:포트` 인가 → POST 면 `x-lumi: 1` 헤더 → 만들기 스크립트가 보낸 게 아닌가(`A.fromMake`) → POST 면 `touch()`.
2. 기기 전용 길(`DEVICE_ONLY`)인데 기기가 아니면 안내만.
3. `ROUTES` 에서 찾기: 글 길은 그대로 같음, 정규식 길은 차례로. 방법 `'GET'` = POST 가 아닌 모든 것.
4. 처리가 돌려준 값 = 200 JSON. 다른 코드는 `oops(글, 코드)` 를 던지거나 `reply(코드, 값)`. 스트림처럼 직접 답했으면 `DONE`.
5. 던진 오류는 한곳에서 JSON `{error}` 로: 네트워크 오류는 사람 말로 바꾼다.

### 새 길·기능 넣는 법
- 기능은 맞는 `srv/` 모듈에 함수로 넣고 export, `server.mjs` 의 `ROUTES` 에 한 줄. 요청 몸통은 `c.jbody(최대 바이트)`(깨진 JSON = 400), 쿼리는 `c.u.searchParams`.
- 사용자에게 보이는 글은 늘 `L('한국어 해요체', 'English')`. 영어 쪽에 한글이 있으면 `test/i18n.test.mjs` 가 잡는다.
- 파일 쓰기는 `put(파일, 글[, 0o600])`(옆 이름에 쓰고 rename 한 번). 덧붙이기(대화 기록)만 `appendFileSync`.
- 웹·메일·문서·명령 출력처럼 밖에서 온 글을 AI 에 넘길 땐 `outside()` 로 감싼다(안의 `< >` 는 `‹ ›` 로 바뀌어 울타리를 글 안에서 못 닫는다). 화면 상태(`ctx()`)의 값도 같은 식으로 바꾼다. 그 글을 읽은 뒤 단계(step>0)의 답은 `finish()` 가 남기기·보내기·움직이기 같은 일을 뺀다(`AFTER_READ`).
- 기기 명령은 허용목록(`agent.mjs readOnly`)에 있는 읽기 명령만 혼자 친다. 그 밖은 터미널에 적어만 두고 사람이 엔터.
- 새 srv 파일은 묶음에 저절로 들어간다(`os/release.sh` 가 `srv/*.mjs` 를 다 압축). 맨 위에서 다른 srv 모듈 값을 쓰면 순환 import 로 켜지다 죽을 수 있다: 켤 때 할 일은 `startX()` 로.

## 3. 화면 `face/`
- `main.cpp` 켜기·배율·회전 → `screen.cpp`(DRM, page flip) → `ui.cpp`(눈 → 판 움직임, 자막, 아래 막대, 두벌식 키보드, 대화) → `apps.cpp`(앱 서랍·앱).
- `apps.cpp` 는 `apps-data.inc`(상태와 서버·구글 일) · `apps-cards.inc`(앱 판 그리기) · `apps-setup.inc`(설정) · `apps-tools.inc`(도구 앱) · `apps-home.inc`(스마트홈) 를 그대로 끼워 넣는다(따로 컴파일하지 않음, 같은 정적 상태를 같이 씀).
- `talk.cpp` 서버 부르기·목소리, `media.cpp` 소리·사진·QR, `term.cpp` 터미널(libvterm), `ext.cpp` 터미널로 깐 앱, `eyes.cpp` 눈 엔진(`eyes.js` 와 픽셀 1:1, `face/eyes.test.cjs` 가 견준다).
- 빌드는 SDK chroot(`os/out/sdk`, trixie) 안에서 `face/build.sh`(`-s` 로 심볼 제거). 기기 쪽 새 공유 라이브러리는 `dlopen`(앱 OTA 는 패키지를 못 깐다).
- 화면 한 장 찍기: `face/out/lumi-face --shot a.png --scene welcome:1`(`--taps`, `LUMI_LINT=1` 겹침·글 검사, `LUMI_HW_SCENE` 부품 없는 모양).

## 4. OS·업데이트 `os/`
- `build.sh pi|radxa|emu` 이미지 굽기(mmdebstrap, sudo) → `customize.sh` 가 앱 묶음을 `/opt/lumi/factory` 에 풀고 `current` 링크.
- 앱 묶음 `release.sh`: 시험 → `face/build.sh` → 서버 JS 압축(`min.mjs`, 주석·안쪽 이름 지움) → `VERSION server.mjs ai.mjs robot.mjs srv/ lumi-face os/` tar → 서명(latest.json). 올리기는 `PUBLISH=1` 일 때만.
- 기기: `/opt/lumi/{factory,releases/<버전>,current}`(앱), `/var/lib/lumi/{data,music,photos}`(사용자 것, 업데이트로 안 바뀜), `/var/lib/lumi-os`(root 감시 기록).
- 업데이트 흐름: 서버 `srv/update.mjs` 가 받아 풀고 `pending.json{prev,next}` 을 남긴 뒤 링크를 바꾸고 끝난다 → systemd 가 새 버전을 띄운다 → 감시 `files/usr/lib/lumi/guard`(root) 가 새 버전이 90초 안에 `/api/sys` 에 뜨는지 보고, 안 뜨면 `prev` 로 되돌리고 그 버전을 `bad` 에 적는다. 계속 죽으면 `factory` 로. OS 부분(`os/`)은 서버가 넘긴 `os-part.tgz` 를 감시가 서명을 다시 확인하고 깐다.
- 자세한 것: `os/README.md`.

## 5. 시험
```
test/run.sh                 # 기기 없이 도는 것 전부(차례로, 로그 /tmp/lumi-test/<이름>.log). /tmp/lumi-test.lock 으로 차례를 맞춘다
test/run.sh agent os        # 골라서
test/run.sh live google     # 진짜 AI(사용자 한도에 청구)·크롬. 이름으로 콕 집을 때만 돈다
```
- 시험은 고정 포트 87xx~89xx 를 쓴다. 오래 띄우는 서버는 그 범위를 피한다.
- `face/eyes.test.cjs` 는 `face/build.sh` 뒤에, `test/sync.test.mjs` 는 lumi-site 저장소가 있을 때(다른 자리면 `LUMI_SITE`).
- 시험 출력은 파일로 받는다(`| tail` 로 받으면 남은 서버가 파이프를 쥐어 멈춘다).

## 6. 개발 서버
```
node server.mjs                                         # http://127.0.0.1:8790, 데이터 lumi/data
LUMI_DATA=/tmp/d PORT=8931 LUMI_HW='{"mic":true,"speaker":true}' node server.mjs   # 부품을 정해서(이 서버엔 소리 장치가 없다)
LUMI_ROBOT='{"driver":"sim"}'                           # 가짜 몸
LUMI_AI=http://127.0.0.1:<포트>                         # 기기가 아닐 때만: 가짜/로컬 게이트웨이(tools/dev-gateway.mjs)
```
환경 값: `LUMI_HOME`(기기 OS, 있으면 기기), `LUMI_UPDATE` `LUMI_PUBKEY`(OTA), `LUMI_LOGIN` `LUMI_URL` `LUMI_LINK`(로그인·중계), `LUMI_GAPI`(가짜 구글), `LUMI_SYNC=1`(기기 아닐 때 맞추기), `LUMI_DEBUG`(AI 사용량 찍기), `LUMI_AI_TSCALE`(시험에서 AI 시간 줄이기).
