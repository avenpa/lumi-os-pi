# Lumi 로봇 SDK

루미는 **얼굴·대화·AI 비서 소프트웨어**예요. 몸(바퀴·관절·센서)은 어떤 보드든 아래 규격(HAL)만 맞추면 붙어요. 루미 쪽 코드는 `robot.mjs` 하나, 몸 쪽은 한 줄짜리 JSON 몇 개면 돼요.

```
 말·화면·AI  ──►  server.mjs(srv/)  ──►  robot.mjs (안전 규칙)  ──►  드라이버  ──►  몸(Arduino·ESP32·ROS·내 보드)
 (앞으로 가)      /api/robot/*       속도 상한·명령 수명·비상정지   sim|serial|http|file
```

## 1. 켜기
`data/robot.json` (또는 환경변수 `LUMI_ROBOT='{"driver":"sim"}'`):

| 키 | 뜻 | 기본 |
|---|---|---|
| `driver` | `sim` · `serial` · `http` · `file` · `base`(머리 밑 포고 UART 몸통, [BASE-MODULE.md](BASE-MODULE.md)) | (없으면 몸 없음) |
| `maxSpeed` | 속도 상한 0.05~1 (모든 명령에 곱함) | 0.5 |
| `ttl` | 명령 수명 ms (이어서 안 보내면 저절로 멈춤) | 500 |
| `ai` | `true` 면 AI("앞으로 가")가 몸을 움직여도 됨 | 꺼짐 |
| `path`/`baud` | serial: 장치(`/dev/ttyUSB0`)·속도 | 115200 |
| `url`/`token` | http: 로봇 주소·Bearer 토큰 | |

몸이 연결되면 앱 목록에 **로봇** 판이 생겨요(방향 버튼·비상정지·센서·LED·관절).

## 2. 명령 (루미 → 몸), 값은 항상 -1..1
| 명령 | JSON | 설명 |
|---|---|---|
| 달리기 | `{"t":"drive","lin":0.2,"ang":0}` | lin 앞(+)/뒤(-), ang 왼(+)/오른(-) 회전. **maxSpeed 가 이미 곱해져서** 와요 |
| 관절 | `{"t":"servo","id":"head","pos":0.5}` | `caps.servos` 에 있는 id 만 |
| LED | `{"t":"led","rgb":[255,0,0]}` | `caps.led` 가 있을 때 |

정지는 `drive` 0,0 으로 와요. 루미는 `ttl` 안에 다음 `drive` 가 안 이어지면 스스로 0,0 을 보내요(**몸 쪽도 1초 넘게 명령이 없으면 멈추게** 짜 두면 가장 안전해요).

## 3. 상태 (몸 → 루미)
- 시리얼: 한 줄에 JSON 하나(`\n`). `{"t":"hello","caps":{"drive":true,"led":true,"servos":["pan"],"sensors":["distance_cm"]}}` 로 능력을 알리고, `{"t":"state","distance_cm":23.5,"battery":88}` 를 올려요.
- HTTP: 루미가 0.5초마다 `GET {url}/state` 로 JSON(`{"battery":88,"caps":{...}}`)을 가져가고, 명령은 `POST {url}/cmd` 로 보내요.
- 센서 이름은 마음대로(숫자·문자). 자주 쓰는 이름: `distance_cm`(앞 거리) · `battery`(%) · `bump`(0/1). 로봇 판이 있는 대로 보여 줘요.

## 4. 내 드라이버 (file)
`data/drivers/mine.mjs` + `{"driver":"file","path":"mine.mjs"}`. `data/drivers/` 밖 파일은 못 써요.
```js
export default (opts) => ({
  name: 'mine', caps: { drive: true },
  open(emit) { emit({ connected: true }); },     // emit({센서: 값}) 으로 상태를 올린다
  send(m) { /* m = {t:'drive'|'servo'|'led', ...} 를 내 보드 말로 */ },
  close() {},
});
```
예제: `docs/examples/` (Arduino 시리얼, ESP32 HTTP, GPIO 드라이버).

## 5. 안전 (드라이버·AI·화면 누구든 같은 규칙, `robot.mjs` 가 지켜요)
1. 속도 상한 `maxSpeed` 2. 명령 수명 `ttl`(화면이 멈추거나 손을 떼면 저절로 섬) 3. **비상정지** `{"t":"estop"}`: `reset` 을 보내기 전엔 모든 명령 거절 4. AI 움직임은 `ai:true` 로 켜야 하고, 사용자가 움직이라고 말했을 때만, 한 번에 최대 3초
이 소프트웨어 안전 장치는 **하드웨어 비상정지를 대신하지 못해요.** 바퀴가 큰 로봇은 전원을 끊는 물리 스위치를 꼭 다세요.

## 6. 만들면서 시험하기 (몸이 없어도)
`{"driver":"sim"}` = 4×3 m 방의 가상 로봇(벽·부딪힘·배터리·거리 센서). 웹 데모(lumi.avenpa.com/demo)의 로봇 판이 이거예요.
시험: `node test/robot.test.cjs`(가상·시리얼(가짜 tty)·HTTP·내 드라이버·말→명령), `node test/robot-ui.test.cjs`(화면).

## 7. 앱 만들기
화면 앱(판)은 `index.html` 의 `<section class=card id=이름>` + 그 판의 JS 입니다. `robot-ui.js` 가 가장 작은 실제 예예요: 앱 목록 버튼(`data-card`), `OPEN.이름` 으로 열릴 때 할 일, `post('/api/…')` 로 서버 호출. AI 가 부를 수 있는 동작은 `ai.mjs` 의 태그(예: `<move>`)로 더해요.
