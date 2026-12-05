#!/bin/bash
# 웹(WebAssembly)판 lumi-face: 기기 화면 코드(eyes·ui·apps)를 그대로, 그리기는 브라우저 캔버스로(web/shim + cairo_web·pango_web·canvas.js).
# 결과: face/out-web/{lumi-face.js,lumi-face.wasm,canvas.js}. 필요: emcc(apt emscripten), nlohmann json(SDK 의 것, shim/inc/nlohmann 링크)
# 스레드(서버 기다리기)를 쓰므로 페이지는 교차 출처 격리(COOP same-origin + COEP require-corp)로 내보내야 한다
set -euo pipefail; cd "$(dirname "$0")/.."; O=${OUT:-out-web}; mkdir -p $O
mkdir -p web/shim/inc web/shim/linux # 빌드 때만 잇는 머리 파일(커밋 안 함): json 은 SDK 의 것, 키 번호는 리눅스 것
[ -e web/shim/inc/nlohmann ] || ln -sfn "$(readlink -f ../os/out/sdk/usr/include/nlohmann)" web/shim/inc/nlohmann
[ -e web/shim/linux/input-event-codes.h ] || ln -sfn /usr/include/linux/input-event-codes.h web/shim/linux/input-event-codes.h
em++ -std=c++20 ${OPT:--Os} -pthread -fwasm-exceptions -Iweb/shim -Iweb/shim/inc -Wno-unused-parameter -Wno-deprecated-declarations \
  eyes.cpp ui.cpp apps.cpp web/web.cpp web/cairo_web.cpp web/pango_web.cpp -o $O/lumi-face.js \
  -sINITIAL_MEMORY=134217728 -sPTHREAD_POOL_SIZE=8 -sSTACK_SIZE=1048576 -sENVIRONMENT=web,worker \
  -sEXPORTED_FUNCTIONS=_main,_malloc,_free,_webPointer,_webKey,_webFontsChanged,_webResize,_webStart,_webScene,_webAsk,_webFrame,_webHttpDone,_webPlayDone,_webHeard \
  -sEXPORTED_RUNTIME_METHODS=HEAPF64,HEAPU8,UTF8ToString,stringToNewUTF8,ccall
cp web/canvas.js web/audio.js $O/
ls -la $O
