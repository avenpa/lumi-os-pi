# Lumi OS

전원을 켜면 루미 눈(부팅 화면) → 루미 화면 프로그램(`face/lumi-face`, 크롬·Wayland 없이 DRM 에 직접)이 뜨는 Raspberry Pi 5·Zero 2 W 이미지(한 이미지로 둘 다. Pi 4·400·CM4·3B+ 도 켜지게 넣었지만 실물 시험 전). Raspberry Pi OS(trixie arm64)와 같은 저장소에서 필요한 패키지만 깐다.

두 판(로봇 둘 다 Zero 2 W, Pi 5 도 그대로 켜짐): 펌웨어가 Pi 5 는 `kernel_2712.img`·`initramfs_2712`, Zero 2 W·3B+ 는 `bootcode.bin` → `start.elf`, Pi 4·400·CM4 는 EEPROM → `start4.elf` 로 `kernel8.img`·`initramfs8` 을 고른다(config.txt `[pi5]`/`[pi02]`/`[pi3]`/`[pi4]`). Pi 4·3B+ 는  뒤 넣었다: QEMU raspi4b 로만 봤다.
| 판 | 화면 | lumi.conf (이미지 기본 `ROTATE=auto`·`SCALE=auto` 가 알아서) | 화면이 안 나오면 cmdline.txt 끝에 |
|---|---|---|---|
| OLED판 | Waveshare 5inch HDMI AMOLED 960x544, 위아래 뒤집어 닮 | `ROTATE=180` `SCALE=1.5` | `video=HDMI-A-1:960x544@60` |
| 기본판 | Waveshare 5inch 720x1280 LCD(SKU 28919, 세로 패널, 터치·전원은 USB-C), 앞에서 보아 시계 방향 90° 눕혀 닮 | `ROTATE=270` `SCALE=2` (거꾸로면 `ROTATE=90`) | `video=HDMI-A-1:720x1280@60` |

auto 는 lumi-face 가 화면 모드를 보고 고른다: 세로(H>W) → 270, 960x544 → 180, 그 밖 → normal. 배율은 긴 변을 640 논리 픽셀로(두 판에서 눈·글 크기가 같다). 그림·터치(evdev)·부분 그리기·그림 앱(cage -r)이 같이 돈다. 부팅 화면(plymouth)은 세로 화면이면 미리 돌린 `eyes-side.png` 를 쓴다.
Waveshare 위키의 `hdmi_timings=720 0 80 20 76 1280 0 10 10 10 0 0 0 63 0 74250000 0` 은 펌웨어 화면용이라 KMS(vc4-kms-v3d, disable_fw_kms_setup=1)에선 안 먹는다. 패널이 EDID 를 주면 그대로, 안 주면 위 `video=`(CVT 타이밍이라 패널이 안 받으면 그 타이밍을 담은 EDID 파일을 `drm.edid_firmware=HDMI-A-1:edid/….bin` 으로 줘야 함 — 아직 안 만듦).
소리는 I2S 한 카드(`googlevoicehat-soundcard`: MAX98357A 앰프 + SPH0645 마이크, GPIO18·19·20·21, GPIO16 = 앰프 SD), 포고 UART 는 `/dev/ttyAMA0`(Pi 5 `dtparam=uart0=on`, Zero 2 W `dtoverlay=disable-bt` — 블루투스는 안 씀).
화면 프로그램은 웹(index.html·eyes.js)과 같은 모양·움직임을 C++ 로 옮긴 것이고(`face/eyes.test.cjs` 가 눈 픽셀을 비교), 서버(server.mjs·srv/)는 그대로 쓴다.

## 명령
| 할 일 | 명령 |
|---|---|
| Pi 이미지 굽기 | `./os/build.sh pi` → `os/out/lumi-<VERSION>-pi.img.xz` (Pi 5·Zero 2 W 같이. Raspberry Pi Imager 나 `xzcat … \| dd` 로 SD 에) |
| 소개 영상 | `face/build.sh` 의 SDK 에서 `make lumi-demo` → `lumi-demo 1280x726 34 \| ffmpeg -f rawvideo -pix_fmt bgr0 -s 1280x726 -r 30 -i - …` (실제 화면 코드로 대본을 그림) |
| 에뮬레이터 이미지 | `./os/build.sh emu` → `os/out/emu/` |
| 화면 프로그램 | `face/build.sh` (trixie SDK `os/out/sdk` 안에서 컴파일) · `face/out/lumi-face --shot a.png --scene welcome:1` (화면 없이 한 장면) |
| 에뮬레이터 띄우기 | `./os/emu.sh` (QEMU virt 2코어·1GB, 기기 서버 → 127.0.0.1:8792, 화면 → VNC 웹소켓 127.0.0.1:5701, `DEBUG=1` 이면 시리얼 root 셸) |
| 에뮬레이터 웹 화면 | `node os/emu/view.mjs` (127.0.0.1:8790 = lumi.avenpa.com, noVNC 로 실시간 화면·누르기·키보드) |
| 앱 업데이트 내기 | `VERSION` 올리고 `./os/release.sh` → 시험(os·eyes·agent·face.test, 하나라도 틀리면 멈춤, `NOTEST=1` 로 건너뜀) → `os/out/www/{lumi-<v>.tar.gz,latest.json}`, `PUBLISH=1` 이면 R2 에 올린다 |
| 테스트 | `node os/os.test.cjs` (기기 API), `os/tools/guard-test.sh` (감시의 OS 부분 깔기: 서명·바꿔치기·되돌리기. sudo 필요, 겹친 파일 시스템 안에서 돌아 호스트는 안 바뀐다), `node os/emu/view.test.cjs` (구글 연결 중계·폰 올리기 잇기), `face/out/face.test` (두벌식·시각 읽기·처음 설정과 앱 장면마다 그려지는지), `node face/eyes.test.cjs` (눈 = eyes.js) |

빌드는 `mmdebstrap` 만 sudo 로 돈다(이 서버가 arm64 라 에뮬레이션 없음, 2분 남짓). 설치된 패키지 버전은 `versions-<pi|emu>.lock`.
업데이트 서명 비밀키는 `~/.secrets/lumi-update.key` (이미지·저장소에 넣지 않는다). 공개키는 `files/usr/lib/lumi/update.pub`.

## 구조
```
/boot/firmware/lumi.conf     ROTATE · OUTPUT · SCALE · LUMI_UPDATE (/etc/lumi.conf 가 이걸 가리킨다, PC 에서 고칠 수 있음)
/opt/lumi/factory/           이미지에 구운 버전(root 것, 업데이트가 못 지움)
/opt/lumi/releases/<v>/      업데이트로 받은 버전(지금 것과 새 것만 남김)
/opt/lumi/current -> …       lumi.service 가 띄우는 버전
/var/lib/lumi/data           LUMI_DATA (사용자 데이터)
/var/lib/lumi/{pending.json,bad}   업데이트 중 표시 · 켜지지 않은 버전 (SSH 켜짐 표시는 root 것 /var/lib/lumi-os/ssh-on, 키는 /etc/ssh/lumi_keys/lumi: 관리자 비밀번호 도우미가 쓴다)
```
켜질 때 화면: 무지개(`disable_splash`)·라즈베리 로고(`logo.nologo`)·글자(`quiet`, console=tty3) 를 끄고 plymouth `lumi` 테마(앱 첫 화면과 같은 자리의 루미 눈)를 띄운다. `lumi-face` 가 `plymouth deactivate`(그림은 남김) 뒤 화면을 잡아 같은 눈으로 첫 프레임을 그리고, 준비됐다고 알리면(Type=notify) 그때 plymouth 를 끈다 — 글자·검은 화면이 끼지 않는다.
서비스: `lumi`(node server.mjs, lumi 사용자), `lumi-face`(tty1 login 세션, DRM 화면·evdev 터치/키보드·PipeWire 소리, `current` 가 바뀌면 스스로 끝나 새 버전으로 다시 켜짐), `lumi-guard`(root, 10초마다 /api/sys. 업데이트 뒤엔 20초 지켜보고, 서버가 안 뜨거나 화면 프로그램이 계속 죽으면 이전 버전으로).
화면 프로그램: 눈(표정·깜빡임·시선·숨쉬기·쓰다듬기·문지르면 어지러움), 처음 설정(인사·인터넷·이름·동네·잘 시간·구글 QR·끝, 아래 막대 없음), 말 걸기(화면 키보드 두벌식/영문/숫자·기호, 실제 키보드), 마이크(말 끝나면 알아서 보냄), 목소리 + 자막, 아래 막대의 앱 서랍(`face/apps.cpp`): 정보·타이머/스톱워치·알람·메모·할 일·달력·음악·사진 액자·메일·드라이브·브라우저(글 읽기 모드, 서버 `/api/page`)·설정(일반·소리와 화면·Wi‑Fi·구글·업데이트·개발자·초기화)·터미널(`face/term.cpp`, libvterm). AI 가 붙인 일(타이머·일정·검색·명령 실행·메일·문서 읽기…)은 웹 app.js 와 같은 규칙으로 판을 연다. 데이터는 웹과 같은 `data/*.json`, 음악·사진은 `/var/lib/lumi/{music,photos}`(업데이트로 안 바뀜). 구글 연결: 로봇 QR → 폰이 `<공개 주소>/?google` → 로그인 서버 → `#google=` 토큰을 그 페이지가 기기 서버 `/api/google` 로(에뮬레이터는 `emu/view.mjs` 가 넘김).
AI 가 만든 스크립트(만들기)는 세 겹 안에서 돈다(`srv/agent.mjs` `sandbox()`): pasta 네트워크 칸(인터넷 O, 기기 서버 X) + bwrap 파일 칸(기기는 읽기만, 쓰기는 `~/work`·`~/.make-home` 뿐, `/var/lib/lumi`·진짜 홈·`/run`·`/tmp` 는 빈 폴더, `/proc` 은 제 프로세스만, `/dev` 는 기본 장치만) + 서버의 요청 가려내기. 0.1.8 전 이미지는 `os-apply` 가 passt·bubblewrap 을 깐다(못 깔면 그 겹만 빠진다).
권한: polkit 규칙으로 lumi 사용자가 NetworkManager · 다시 켜기 · ssh.service 만. 셸 로그인 없음(getty·시리얼 끔), SSH 는 기본 꺼짐(공개키만, 호스트 키는 처음 켤 때 만든다), 서버 포트는 127.0.0.1:8790(폰에서 올리기를 켠 동안만 LAN 8793).
개발 도구: 이미지에 git·jq·ssh·nodejs·nano·curl 이 들어 있고, 앱 서랍 › 도구 › 개발 탭(face/apps-tools.inc `devConv`)에 Base64·URL·JSON·SHA-256·시간·진법·색·UUID 변환이 있다(`app:dev:<도구번호>:<입력>` 으로 화면 찍기, face.test 가 계산을 검증).

개발자 판(터미널·개발 도구·기기 정보·SSH·관리자 비밀번호 상태)은 설정에 칸이 없다: 설정 › 업데이트의 "지금 버전" 줄을 다섯 번 이어 누르면 열린다.
관리자(sudo): lumi 는 sudo 그룹이지만 비밀번호가 없어 잠겨 있다. 처음 비밀번호는 화면(처음 설정 · 설정 › 개발자)에서 정할 수 있다: root 도우미 `set` 이 `/dev/input` 을 직접 읽어 화면을 1.5초 넘게 누르는 것을 25초 안에 봐야 정한다(하루 5번, 이미 있으면 못 바꿈. 가짜 터치를 막으려고 event 노드는 0640: `91-lumi-input.rules`). 또는 SD 카드 lumi.conf 의 `ADMIN_HASH` 로 정하면(해시라 길이를 검사할 수 없다: 8자 넘게 쓸 것. 틀리면 6번에 15분 막힌다) 터미널에서 `sudo apt install …` 이 된다(`/etc/sudoers.d/lumi`: 매번 묻기 — AI 가 같은 터미널에 쳐도 못 이어 씀). 비밀번호는 root 도우미(`lumi-passwd.socket` → `/usr/lib/lumi/passwd`: status/set/clear, 틀리면 2초, 5번이면 5분 막음)만 정한다. 잊으면 SD 카드 boot 의 lumi.conf 에 `ADMIN_RESET=1` → 켤 때 guard 가 지움.

내부 설정(0.2.9): root 도우미 `lumi-tune.socket`(Accept=yes, lumi 만 0600) → `/usr/lib/lumi/tune` 한 줄 명령 `get`·`power performance|balanced|powersave`(CPU governor, balanced = schedutil→ondemand→conservative)·`led on|off`(보드 ACT 불빛)·`rotate auto|normal|90|180|270`(lumi.conf ROTATE, 4초 뒤 lumi-face 다시 켬). 값은 `/var/lib/lumi-os/tune.*` 에 두고 켤 때 `lumi-tune-boot` 가 다시 건다. 시험 `os/tune.test.cjs`(가짜 sysfs, `LUMI_TUNE_ROOT`). 실기기에서는 아직 안 봤다.

가볍게: 묶음은 서버(server.mjs·srv/·ai.mjs·robot.mjs)와 lumi-face 만(웹 화면 파일 없음, 약 0.5MB). 이미지에서 python(netplan 명령·growpart 가 끌어오던 것: `netplan.io` 빈 꾸러미 + sfdisk/partx), 안 쓰는 Pretendard 굵기, Pi 5(CYW43455)·Zero 2 W(CYW43436/43436s) 칩 말고 다른 Wi‑Fi 펌웨어, 이 보드들이 안 읽는 start*.elf(cd·db·x 판)·다른 보드 dtb 를 뺐다. 커널이 둘(rpi-2712·rpi-v8)이라 이미지가 약 65MB 커졌다(xz 165→231MB). initramfs 는 MODULES=list + 화면 드라이버만(hwdb 없이, Pi 17→11MB). 서버·화면은 NetworkManager 를 기다리지 않고 뜬다. 화면은 60fps 그대로 두되 그릴 것만 줄인다: 다 열려 가만히 있는 판은 판이 말한 다음 바뀔 때(초 경계·스톱워치·음악 위치·터미널 출력 등, 최대 0.5초)까지 아예 안 그리고(잠들어 기다림), 그동안에도 시간·알람·타이머는 계속 돈다. 쉬는 얼굴은 눈 둘레만 다시 그려 그 부분만 화면 버퍼로 옮기고, 글은 pango 레이아웃을, 아이콘·원은 A8 마스크를 다시 쓴다. 화면(DRM master)을 설치한 그림 앱이 가져가 있으면(고아가 남은 경우 포함) 그리지 않고 기다린다.
업데이트(묶음에 lumi-face 도 들어 있다): latest.json 의 `sig2`(`lumi-update-v2\n버전\nsha256\n기기 종류` 의 ed25519 서명, 0.1.3 부터. `sig` = `버전\nsha256` 는 옛 기기용으로 같이 둔다) 확인 → 기기 종류(arm64·amd64)가 이 기기인지 → 지금보다 새 버전인지(옛 버전으로 내려가지 않는다) → 묶음 sha256 → 묶음 안 lumi-face 가 이 CPU 용인지 → `releases/<v>` 에 풀기 → `pending.json`{prev,next} → `current` 링크 교체 → 서버 종료 → systemd 가 새 버전으로.
OS 부분 업데이트: 묶음에 `os/`(= `os/files`, lumi.conf·update.pub 빼고)가 들어 있다. 새 버전이 정상으로 뜨면 guard(root)가 서버가 깔면서 남겨 둔 묶음(`/var/lib/lumi/os-part.{json,tgz}`, lumi 가 쓰는 곳이라 root 임시 폴더로 베껴 서명·sha256 을 다시 확인)을 쓰고, 없으면 latest.json·묶음을 직접 받아(토큰이 필요 없는 주소만: 0.1.8 부터 업데이트 주소는 라이선스 토큰이 있어야 해서 root 가 직접 받으면 401) 바뀐 파일만 root 것으로 깐다(`/var/lib/lumi-os/applied`). 깐 뒤 멀쩡하던 sudoers(`visudo -c`)·sshd(`sshd -t`) 설정이 깨지면 바뀐 파일을 전부 옛것으로 되돌린다. systemd 파일이면 daemon-reload, initramfs·plymouth 면 update-initramfs, `os-apply` 가 바뀌었으면 그것(꾸러미 설치 등)을 돌린다. 깔린 것(`/var/lib/lumi-os/applied`, root 것)보다 옛 버전의 OS 부분은 서명이 맞아도 깔지 않는다(0.1.8: current 를 옛 버전으로 돌려 옛 sudoers·sshd 설정을 되살리는 길).
구글 연결(실기기): QR = `<공개 주소>/?google=<코드>` → `emu/view.mjs` 가 코드를 쿠키에 담아 로그인 서버로 → 돌아온 토큰을 코드 자리에 10분 둔다 → 기기가 `GET <LUMI_LINK>/api/link/<코드>`(헤더 x-lumi-verifier, 코드 = sha256(verifier) 앞 16바이트)로 한 번 가져간다. lumi.avenpa.com 은 Cloudflare Access 뒤라 실기기는 `/api/link/*` 를 Access 밖으로 열어야 한다(에뮬은 `LUMI_LINK=http://10.0.2.2:8790`).
같은 버전이라도 지금 lumi-face 가 이 CPU 용이 아니면(옛 amd64 이미지가 arm64 묶음을 받은 경우) 다시 깐다.
자동 업데이트(설정 › 업데이트, 기본 켬): 서버가 20분마다 보고, 잘 시간(설정의 sleep~wake, 없으면 2~5시)에 30분 넘게 아무도 안 쓰면(POST 요청 없음) 깐다.
보안 업데이트: `lumi-secupdate.timer`(매일 3~4시) → `/usr/lib/lumi/secupdate` 가 Debian 보안 저장소(trixie-security)만 따로 목록으로 받아 고친 판만 깐다(새 꾸러미 없음, 커널·netplan.io 빈 꾸러미는 붙잡음). 깐 게 있으면 잘 시간·30분 안 씀일 때 다시 켠다(`/api/sys` 의 `night`·`idle`). 자동 업데이트를 끄면 안 한다.
화면 멈춤: lumi-face 가 2초마다 systemd 에 살아 있다고 알린다(기한 30초는 프로그램이 `WATCHDOG_USEC` 로 정함 — 유닛 파일에 두면 이 기능 없는 옛 버전으로 되돌아갔을 때 계속 죽는다). 멈추면 systemd 가 다시 띄운다.
감시가 90초 안에 새 버전을 못 보면(느린 기기는 첫 시작이 30초를 넘는다) prev 로 되돌리고 그 버전을 `bad` 에 적는다. 업데이트가 아닌데 계속 죽으면(켠 뒤 한 번 답했거나 5분이 지난 다음, 30초 동안 답이 없을 때 다시 켜기를 3번 넘게 해도) `factory` 로 돌아간다.
초기화(설정 > 초기화 > 처음 설정)는 설정만, 공장 초기화는 `/var/lib/lumi`(bad 빼고)·Wi‑Fi·SSH 키를 지우고 다시 켠다.

## 시험한 것 / 못 한 것
0.4.8~0.4.14 (에뮬레이터): 이미지 다시 굽기 + 사용자 데이터 옮기기, OS 부분 업데이트(lumi-face.service 바뀜 → root 소유로 깔리고 daemon-reload), 관리자 비밀번호 도우미(set/clear/busy), SSH 켜기(호스트 키 생성), 설치한 앱(htop 은 터미널, foot 은 cage 로 화면 넘김 → 위 끝에서 쓸어 닫기 → 얼굴로), 폰 올리기·구글 연결 중계(view.test), CPU(쉬는 판 7%·깨어남 초당 3번, TCG). 실기기·실제 폰으로는 아직.
에뮬레이터(QEMU virt, TCG, Debian arm64 커널 — Pi 커널 대신)에서 확인: 부팅 → 화면 프로그램(0.3.x: 부팅 화면 눈 → 앱 눈 이음매 없음, 웹 화면에서 처음 설정·한글 입력·대화·검색 대답, 업데이트 0.3.1→0.3.2 뒤 화면 프로그램 새 버전으로 다시 켜짐, 기기 전체 메모리 약 190MB), 처음 설정, 업데이트 0.1.0→0.1.1, 일부러 깨진 버전 → 30초 뒤 자동 되돌림 + bad, 서명 조작 거절, 공장 초기화 → 재부팅, 갑자기 전원 끊김(QEMU SIGKILL) → 다시 켜짐, 첫 부팅 화면(검정 → 루미 눈 → 검정/거의 검정 → 앱, 글자·로고·흰 화면 없음. TCG 라 앱까지 약 170초).
이 서버에서는 `os/emu/lumi-emu.service`(QEMU, 코어 2·3) + `os/emu/lumi-view.service`(웹 화면) 로 상시 떠서 lumi.avenpa.com 이 에뮬레이터의 실시간 화면이 된다. 소리·마이크는 웹 화면으로 안 온다.
에뮬레이터(TCG)에선 화면 프로그램이 vCPU 하나를 거의 다 쓴다(초당 60번 소프트웨어 그리기). 실제 Pi 에선 훨씬 가벼울 것으로 보지만 재 보지 못했다.
Zero 2 W(QEMU raspi3b + zero-2-w dtb + disable-bt, mem=512M, TCG): rpi-v8 커널 → initramfs8 → 루트 마운트 → systemd → lumi-grow·lumi·lumi-guard 까지 뜬다(QEMU 엔 vc4 화면이 없어 lumi-face 는 실패, QEMU 의 bcm2835 watchdog 은 켜자마자 리셋해서 시험 땐 `systemd.watchdog_sec=0`).
0.1.8 (2026-11-16, 이 서버에서만): 감시의 OS 부분 깔기를 `os/tools/guard-test.sh` 로(서버가 남긴 묶음의 서명·sha256, 바꿔치기·링크·다른 기기 종류·다른 버전·다른 키 거절, 틀린 sudoers·sshd 설정 되돌리기). 에뮬레이터·실기기에서는 아직 안 봤다: 라이선스 주소에서 받은 업데이트 뒤 OS 부분이 실제로 깔리는지, 서비스의 `StartLimitIntervalSec=0`, 화면이 없을 때 lumi-face 가 2초마다 다시 찾는 것, 보안 업데이트 타이머 `Persistent=true`. 만들기 파일 칸(bwrap)은 `agent.test.cjs` 로 이 서버에서 봤고(혼자일 때 + 빈 네트워크, 그리고 root 로 흉내 낸 사용자 칸 안에서), pasta 안에서 도는 실제 조합은 이 서버에 pasta 가 없어 못 봤다(조합이 안 되면 서버가 알아서 파일 칸만 뺀다).
못 한 것(실제 보드 필요): Pi 5·Zero 2 W 부팅 자체와 20초 목표, Zero 2 W(A53 1GHz·512MB)에서 60fps·메모리 여유, 기본판 LCD 의 EDID·회전 방향·터치 좌표, vc4 에서 plymouth → lumi-face 넘김, 화면 프로그램 CPU, Waveshare AMOLED 해상도(EDID 가 없으면 cmdline 에 `video=HDMI-A-1:960x544@60`), 터치, 마이크·스피커, 백라이트(HDMI AMOLED 는 /sys/class/backlight 가 없을 수 있음 → 화면을 어둡게 칠하는 쪽으로 대신), Wi‑Fi 실제 연결, 첫 부팅 파티션 늘리기(lumi-grow), 하드웨어 watchdog.

## Radxa Zero 3W (`./os/build.sh radxa` → `os/out/lumi-<VERSION>-radxa.img.xz`, 2026-11-10)
SD 카드용. 메인라인 커널(Debian 6.12)엔 Zero 3W 의 Wi‑Fi(AIC8800) 드라이버가 없어서 **Radxa 저장소(bookworm)의 벤더 커널 5.10.160-39-rk356x + 벤더 u-boot 2017.09** 를 쓴다(저장소 우선순위 100, 꾸러미 이름에 버전이 있어 저절로 안 올라감).
Wi‑Fi 는 `aic8800-sdio-dkms` 를 이미지 안에서 빌드해 `/lib/modules/<커널>/extra/` 로 옮긴 뒤 dkms·헤더·컴파일러를 지운다(커널을 바꾸면 다시 빌드해야 함).
디스크: GPT, 섹터 64 = idbloader, 16384 = u-boot.itb(u-boot-rk2410 꾸러미의 radxa-zero3), p1 FAT 512M `/boot/firmware`(extlinux.conf · Image(gzip 푼 것) · initrd · lumi.dtb · lumi.conf, 부팅 표시) @16 MiB, p2 ext4 `/`.
`lumi.dtb` = `rk3566-radxa-zero-3w-aic8800ds2.dtb` + `radxa-zero3-rpi-camera-v1.3`(OV5647) + `radxa/lumi-audio.dts`(I2S3-M0: 핀 12/35/40 → MAX98357A, 38 ← INMP441, 더미 코덱) + `radxa/lumi-uart.dts`(핀 8/10 = UART2 → `/dev/ttyS2`, 디버그 콘솔 fiq-debugger 끔)을 빌드 때 fdtoverlay 로 합친 것. 옛 판(Wi‑Fi AP6212)은 extlinux 의 `fdt` 를 `/lumi-ap6212.dtb` 로.
주의: u-boot 가 켤 때 핀 8 로 글자를 내보내니 몸통 쪽은 부팅 중 들어오는 쓰레기를 무시. 로봇 SDK 의 base 드라이버 기본 포트(/dev/ttyAMA0)는 이 보드에선 /dev/ttyS2. 실물에서 아직 안 켜 봄.
