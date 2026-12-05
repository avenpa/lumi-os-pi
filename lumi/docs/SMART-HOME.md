# 스마트홈 (Home Assistant)

로봇이 집의 불·플러그·선풍기·에어컨·커튼·가습기·청소기·장면을 켜고 꺼요. [Home Assistant](https://www.home-assistant.io) 한 곳에만 붙어요(Hue·SmartThings·Tuya·Matter 기기는 Home Assistant 에 연결해 두면 같이 보여요). 코드는 `srv/home.mjs`(연결·목록·움직이기·말 알아듣기) + `server.mjs`(`/api/home`, 연결 페이지) + `face/apps-home.inc`(화면), 시험은 `home.test.cjs`(가짜 Home Assistant, AI 없음).

## 1. 연결
1. 로봇 화면 앱 서랍 › **스마트홈**(또는 설정 › 스마트홈) › **연결하기** 를 누르면 QR 이 떠요. 화면엔 QR 과 두 줄 안내만 있어요(주소엔 토큰이 들어 있어 글로 안 적어요).
2. 같은 Wi‑Fi 의 폰으로 찍으면 주소와 토큰을 넣는 페이지가 열려요.
   - 주소: 보통 `http://homeassistant.local:8123`
   - 토큰: Home Assistant › 내 프로필 › 보안 › **장기 액세스 토큰** › 토큰 만들기
3. 로봇이 그 주소에 `GET /api/` 를 불러 보고, Home Assistant 가 맞고 토큰이 통하면 저장해요.

주소·토큰은 `data/home-secret.json`(0600) 에만 있어요. `/api/home` 답·기록·AI 프롬프트 어디에도 토큰은 안 나가요. 끊으려면 스마트홈 화면 맨 아래 **연결 끊기**(파일을 지워요).

연결 페이지는 음악·사진 올리기와 같은 리스너(`0.0.0.0:8793`, 토큰 주소, 10분 뒤 닫힘) 아래 `/<토큰>/home` 에서만 열려요. 기기 서버(127.0.0.1:8790)는 여전히 LAN 에 안 열려요. 이 페이지는 암호화 없는 HTTP 라서, 붙여 넣는 순간 같은 Wi-Fi 를 엿보는 기기가 있으면 토큰이 보일 수 있어요(화면 자판으로 180자 넘는 토큰을 치게 할 수는 없어 이렇게 뒀어요). 걱정되면 연결한 뒤 Home Assistant 에서 그 토큰만 따로 만들어 쓰고, 필요 없어지면 지워 주세요.

## 2. 다루는 것
| 종류 | Home Assistant 도메인 | 화면 | 말 |
|---|---|---|---|
| 불 | `light` | 켜고 끄기, 밝기 막대(밝기를 바꿀 수 있는 등만) | "거실 불 꺼 줘" "불 다 꺼" "거실 조명 밝기 30퍼센트" "밝게/어둡게" |
| 플러그·스위치 | `switch` `input_boolean` | 켜고 끄기 | "책상 플러그 켜 줘" |
| 선풍기·가습기 | `fan` `humidifier` | 켜고 끄기 | "선풍기 켜 줘" |
| 에어컨·보일러 | `climate` | 켜고 끄기, 온도 − + | "에어컨 22도로" "온도 올려 줘" |
| 커튼·블라인드 | `cover` | 열기·닫기(움직이는 중엔 멈춤) | "커튼 닫아 줘" |
| 청소기 | `vacuum` | 시작·돌아가기 | "청소기 돌려 줘" "청소기 멈춰" |
| 장면 | `scene` `script` | 누르면 실행 | "영화 모드" |

화면 맨 위 **불 모두 끄기** 는 켜져 있는 불만 꺼요(`POST /api/home {id:"all:light", do:"off"}`). 플러그·에어컨은 안 건드려요(냉장고가 물려 있을 수 있어요).

"거실 불 켜져 있어?" 처럼 물으면 지금 상태를 말해요. 영어도 같아요("turn off the lights", "set the thermostat to 21 degrees").

**안 다루는 것**: 문 잠금(`lock`), 경보(`alarm_control_panel`), 차고문·대문(`cover` 의 `garage`·`door`·`gate`). 말 한마디나 잘못 누른 화면으로 열리면 안 돼서 목록에 아예 안 넣어요. 주소를 알아도 `/api/home` 으로 부를 수 없어요(목록에 있는 기기만 움직여요). 기기는 80개, 장면은 24개까지 보여요.

## 3. 말로 할 때 (AI 를 안 써요)
스마트홈 말은 `/api/chat` 맨 앞에서 `srv/home.mjs` 의 `say()` 가 기기·방 이름과 맞춰 바로 해요. AI 를 안 부르니 한도를 안 쓰고 빠르며, 읽은 웹 글·메일이 AI 를 꾀어 `/api/home` 을 부르게 할 길이 없어요. 토큰 파일은 AI 가 돌리는 명령과 같은 계정(lumi) 것이지만, AI 가 만든 스크립트는 파일 칸(bwrap, `agent.mjs` 의 `sandbox()`) 안에서 돌아 `/var/lib/lumi` 가 빈 폴더로 보여요(0.1.8 부터. 그전엔 글자 검사뿐이었어요). 한계: bubblewrap 을 못 깐 기기(업데이트 때 오프라인)는 글자 검사만 남고, 터미널에서 사람이 직접 치는 명령은 막지 않아요. 그게 걱정되면 Home Assistant 에서 로봇용 계정을 따로 만들어 불·플러그만 보이게 하세요.

- 기기 이름이 말에 그대로 있으면 그 기기("거실 스탠드 켜 줘").
- 방 이름 + 종류("거실 불") 면 그 방의 그 종류 전부. 방 이름은 Home Assistant 의 구역(area)에서 읽어요.
- 방을 모르는 말("안방 불 꺼 줘"인데 안방이 없음)이면 다른 불을 끄지 않고 못 찾았다고 말해요.
- 종류 낱말도 기기 이름도 없는 말("음악 틀어 줘")은 Home Assistant 를 기다리지 않고 바로 보통 대화로 넘겨요.
- 60자를 넘는 긴 말, "10분 뒤에" 같은 예약은 여기서 안 해요(보통 대화로 넘어가요).

## 4. API (기기 안에서만, 127.0.0.1:8790)
- `GET /api/home` → `{linked:false}` 또는 `{linked:true, host, items:[{id,name,kind,area,ok,on,dim?,bri?,temp?,cur?,min?,max?,step?,pos?,moving?}], scenes:[{id,name}]}`. 못 닿으면 `{linked:true, error, items:[]}`. `?fresh=1` 은 4초 캐시를 건너뛰어요.
- `POST /api/home` `{id, do, v?}` — `id` 는 목록의 기기(또는 `all:light` + `off`). `do`: `on` `off` `toggle` `bri`(v 1~100) `temp`(v 도) `open` `close` `stop` `pos`(v 0~100) `run`. 답 `{ok, item}` 또는 409 `{ok:false, error}`.
- `POST /api/home` `{unlink:true}` — 연결 끊기.

## 5. 다른 허브를 붙이려면
`srv/home.mjs` 의 `toItem()`(상태 → 화면 모양)과 `service()`(할 일 → 호출)만 그 허브에 맞게 바꾸면 화면·말은 그대로 써요. 기기 서버가 클라우드 OAuth 를 받을 길은 없으니(LAN 에 안 열려요) 토큰을 폰에서 붙여 넣을 수 있는 허브여야 해요.
