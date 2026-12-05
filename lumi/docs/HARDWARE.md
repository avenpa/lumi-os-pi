# 부품 자동 감지

루미 OS 는 완성된 루미 본체만이 아니라 **라즈베리파이급 어떤 로봇에서든** 돌아요. 켤 때마다가 아니라 **누가 물어볼 때** 붙어 있는 부품을 훑고(15초 캐시), 없는 부품은 숨기거나 줄여서 멈추거나 거짓말하지 않게 해요. 코드는 `srv/hw.mjs`(감지) + `srv/parts.mjs`·`srv/camera.mjs`(쓰는 곳), 시험은 `test/hw.test.cjs`.

## 1. 무엇을 어떻게 알아내나
sysfs·procfs 파일만 읽어요(AI·자식 프로세스 없음, 몇 ms). 읽는 곳이 없거나 막히면 그 부품만 `false`/`null` 이고 서버는 멈추지 않아요.

| 키 | 보는 곳 | 비고 |
|---|---|---|
| `mic` `speaker` | `/proc/asound/pcm` 의 `capture`·`playback` 줄 | HDMI 재생도 스피커로 쳐요(모니터에 소리가 있는지는 알 수 없어요) |
| `camera` `cameras[]` | `/sys/class/video4linux/video*/name` | 코덱·ISP·디코더 노드(`bcm2835-codec*` `bcm2835-isp*` `pispbe*` `rpivid*` `hevc*` `*-dec` `*-enc` `*m2m*`)는 빼요. CSI(`rp1-cfe`·`unicam`)·USB(`uvcvideo`) 웹캠은 카메라 |
| `cameraTool` | `PATH` 에서 `rpicam-still` → `libcamera-still` → `fswebcam` → `ffmpeg` 순 | 카메라가 있어도 이 프로그램이 없으면 사진은 안 돼요 |
| `battery` | `/sys/class/power_supply/*/type` = Battery 이고 `capacity` 를 읽을 수 있음 | |
| `backlight` | `/sys/class/backlight/*` | |
| `imu` `sensors[]` | `/sys/bus/iio/devices/iio:device*/name` | |
| `wifi` `bt` | `/sys/class/net/wl*` · `/sys/class/bluetooth/hci*` | |
| `gpio` `i2c` `serial[]` | `/sys/class/gpio`·`/dev/gpiochip0` · `/dev/i2c-*` · `ttyAMA0`·`ttyS*`·`ttyUSB*`·`ttyACM*` | 시리얼은 최대 8개 이름 |
| `model` `ramMB` `cores` | `/proc/device-tree/model` · os | |
| `body` | 서버가 채워요: 로봇 몸 드라이버가 켜져 있으면 `true`([ROBOT-SDK.md](ROBOT-SDK.md)) | |

`GET /api/hw` 가 이 객체를 돌려줘요(몸이 있으면 `robot: {driver, caps, ai}` 도). `GET /api/sys` 에는 `hw: {mic, speaker, camera, battery, body}` 만 붙어요(`camera` 는 카메라와 찍는 프로그램이 둘 다 있을 때만 `true`).

## 2. 부품이 없으면
- **스피커 없음**: `/api/tts` 는 AI 를 부르지 않고 바로 `409 {error, nospeaker:true}`(사용량 절약). 화면은 소리 없이 자막 시간만 써요. AI 의 `music` 도 걸러져요.
- **마이크 없음**: `/api/stt` 는 `409 {error, nomic:true}`.
- **카메라(또는 찍는 프로그램) 없음**: `POST /api/camera` 는 `501 {error}`, AI 의 `photo` 도 걸러져요. 사진 태그 설명은 카메라가 있을 때만 AI 에게 줘요.
- **몸 없음**: `move` 걸러짐(원래 규칙: 몸이 있고 AI 움직임이 켜져 있고 비상정지가 아닐 때만).
- AI 는 매 말마다 `이 로봇의 부품: 화면·마이크 있음 / 스피커·… 없음` 한 줄을 받아서(추가 호출 없음) 없는 부품이 필요한 약속을 안 해요. 그래도 걸러진 일이 있으면 말도 "…없어서 못 해요" 로 바뀌어요(`finish()`). 혼자 생각하기(`think()`)는 `open·todo·memo·event·timer` 만 하니 부품 때문에 걸릴 일이 없고, 같은 한 줄은 받아요.

## 3. 사진 한 장 (`POST /api/camera`)
`{name}` 을 돌려주고 파일은 사진 폴더(`photos/cam-날짜-시각.jpg`)에 있어요. 한 번에 하나(`409`), 10초 안에 안 끝나면 프로세스 묶음째 죽이고(`504`), JPEG 2MB 를 넘으면 버려요(`500`). 화면은 AI 의 `<photo>` 를 받으면 이걸 부르고 사진 판을 열어요(서버가 혼자 찍지 않아요). 사용자가 사진을 찍어 달라고 한 말에서만 나와요.

### 카메라로 보기 (`POST /api/look`)
"이거 뭐야?", "뭐가 보여?", "이 글 읽어 줘"처럼 눈앞의 것을 물으면 AI 가 `<look>` 을 붙여요(카메라와 찍는 프로그램이 있을 때만 태그를 알려 줘요). 화면이 `/api/look {q, messages, ui}` 를 부르면 서버가 640x480 사진 한 장을 찍어 그 사진을 마지막 말에 붙여 Gemma 에게 한 번 물어요(그림을 읽는 모델이라 게이트웨이는 그대로예요). 사진은 저장하지 않고 바로 지워요. 사진만큼 입력이 커서 보통 대화의 2~3배 사용량이 들어요(사용자 한도에 청구). 본 결과에서 다시 `<look>`·기억하기 같은 일은 하지 않아요(사진 속 글이 시켜도). 카메라가 없으면 `501` 이고 AI 는 부르지 않아요.

## 4. 시험·특이한 빌드: `LUMI_HW`
환경변수 `LUMI_HW='{"mic":false,"speaker":false}'` 의 JSON 이 감지 결과 위에 덮여요(깨진 JSON 은 무시). `LUMI_SYSROOT=/가짜/루트` 는 `/proc`·`/sys`·`/dev` 를 그 폴더 아래에서 읽어요(시험용). `LUMI_CAM_DEV` 는 `ffmpeg` 로 찍을 때 장치(기본 `/dev/video0`).

개발 PC·서버처럼 `/proc/asound` 가 없는 곳에서는 스피커·마이크가 없다고 나와요. 소리가 필요한 시험은 `LUMI_HW='{"mic":true,"speaker":true}'` 를 켜고 돌려요.

## 5. 카메라 프로그램 더하기
1. `srv/hw.mjs` 의 `CAM_TOOLS` 에 실행 파일 이름을 넣어요(앞일수록 우선).
2. `srv/camera.mjs` 의 `shotArgs` 에 그 프로그램이 JPEG 한 장을 `<파일>` 에 쓰는 인자(argv 배열)를 넣어요. 쉘을 거치지 않아요.
3. 이미지 빌드면 `os/` 쪽 패키지 목록에 그 프로그램을 넣어요. `test/hw.test.cjs` 의 가짜 `rpicam-still` 처럼 PATH 에 가짜를 두고 시험해요.

## 6. 화면(lumi-face)이 부품에 맞춰 바뀌는 것
화면 프로그램은 켤 때와 30초마다 `GET /api/hw` 를 받아요. 못 받으면(서버가 아직 안 켜짐·옛 서버) 마이크·스피커는 있는 것으로, 카메라는 없는 것으로 봐요.
- 마이크 없음: 아래 막대의 마이크 단추가 없고 말 걸기 칸이 그 자리까지 넓어져요. 얼굴 길게 눌러 말하기도 꺼져요.
- 스피커 없음: 목소리(`/api/tts`)를 아예 받지 않고 자막으로만 말해요(자막을 꺼 놨어도 보여요). 서랍에 음악 앱이 없고, 설정의 "소리와 화면"이 "화면"이 되며 소리 크기·알람 소리 줄이 없어요.
- 카메라 + 찍는 프로그램 있음: 사진 판 머리에 [찍기] 가 생기고, AI 의 `<photo>` 로도 찍어요. `<look>` 으로 카메라에 보이는 것을 물어볼 수도 있어요.
- 배터리·온도 센서 없음: 정보 판에 그 칸이 없어요("—" 로 남기지 않아요).

화면 크기: 배율(`SCALE`)이 무엇이든 논리 크기가 640x360 아래로 내려가지 않게 배율을 낮춰요(작은 화면·길쭉한 화면에서 단추가 잘리거나 겹치지 않게). 화면 찍기로 다른 기기 모양을 볼 때는 `LUMI_HW_SCENE='{"mic":false,"speaker":false}' lumi-face --shot a.png --scene app:apps`, 누를 곳이 겹치거나 화면 밖으로 나갔는지는 `LUMI_LINT=1` 을 같이 줘요.
