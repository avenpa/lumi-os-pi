# 지원 현황 (사실만)

| 항목 | 상태 | 근거 |
|---|---|---|
| 화면·대화·앱 (웹 UI) | 시험함 | `test/live.test.cjs`, 웹 데모 |
| 에뮬레이터 이미지(QEMU, arm64·x86) | 부팅·실행 시험함 | emulate.avenpa.com |
| Raspberry Pi 5 이미지 | **빌드만**, 실제 보드 부팅은 아직 시험 안 함 | `os/build.sh pi` |
| Raspberry Pi 4·400·CM4·3B+ (같은 Pi 이미지) | 펌웨어(start4.elf·fixup4.dat)·dtb 를 넣음(2026-11-18). QEMU raspi4b 부팅만 확인, **실제 보드는 아직** | `os/customize.sh`, `os/pi/config.txt` `[pi4]`·`[pi3]` |
| 가상 로봇(sim) | 시험함 | `test/robot.test.cjs`, `test/robot-ui.test.cjs`, 웹 데모 |
| 시리얼 드라이버 | 프로토콜 시험함(가짜 tty), **실제 보드는 아직** | `test/robot.test.cjs` |
| HTTP 드라이버 | 프로토콜 시험함(로컬 서버), **실제 보드는 아직** | `test/robot.test.cjs` |
| 몸통 모듈(바퀴, 포고 도킹) | 규격·펌웨어 초안만, **실물 없음. 몸통(Rev D P02, 바퀴 P06~P09)은 있으나 장식용 · 모터 자리 설계는 아직** | `docs/BASE-MODULE.md`, `test/robot.test.cjs`(도킹 끊김 포함) |
| 모터·서보 실제 구동 | **시험 안 함** | 구동부 하드웨어 없음 |
| Jetson·Orange Pi 등 다른 보드 | **지원 안 함** (PC·UEFI 이미지는 2026-11-17 에 없앴다. 이미지는 Raspberry Pi 5·Zero 2 W(+ 4·400·CM4·3B+ 시험 전), Radxa Zero 3W 뿐) | |
| ROS | 직접 지원 안 함. HTTP 다리로 붙이는 방법을 문서에 둘 예정 | |

"어떤 로봇에도"는 **규격(HAL)을 맞추면 붙는다**는 뜻이에요. 위 표에서 "시험함"만 동작을 보장해요. 실제 보드·모터 시험 결과는 이슈로 알려 주세요.
