#!/bin/bash
# WebAssembly build of lumi-face: the device screen code (eyes, ui, apps) as is, drawing on a browser canvas (web/shim + cairo_web, pango_web, canvas.js).
# Output: face/out-web/{lumi-face.js,lumi-face.wasm,canvas.js}. Needs emcc (apt emscripten) and nlohmann json (the SDK's, linked at shim/inc/nlohmann).
# Threads (waiting for the server) are used, so the page must be served cross-origin isolated (COOP same-origin + COEP require-corp).
set -euo pipefail; cd "$(dirname "$0")/.."; O=${OUT:-out-web}; mkdir -p $O
# headers linked at build time only (not committed): json comes from the SDK, key codes from Linux
mkdir -p web/shim/inc web/shim/linux
[ -e web/shim/inc/nlohmann ] || ln -sfn "$(readlink -f ../os/out/sdk/usr/include/nlohmann)" web/shim/inc/nlohmann
[ -e web/shim/linux/input-event-codes.h ] || ln -sfn /usr/include/linux/input-event-codes.h web/shim/linux/input-event-codes.h
em++ -std=c++20 ${OPT:--Os} -pthread -fwasm-exceptions -Iweb/shim -Iweb/shim/inc -Wno-unused-parameter -Wno-deprecated-declarations \
  eyes.cpp ui.cpp apps.cpp web/web.cpp web/cairo_web.cpp web/pango_web.cpp -o $O/lumi-face.js \
  -sINITIAL_MEMORY=134217728 -sPTHREAD_POOL_SIZE=8 -sSTACK_SIZE=1048576 -sENVIRONMENT=web,worker \
  -sEXPORTED_FUNCTIONS=_main,_malloc,_free,_webPointer,_webKey,_webFontsChanged,_webResize,_webStart,_webScene,_webAsk,_webFrame,_webHttpDone,_webPlayDone,_webHeard \
  -sEXPORTED_RUNTIME_METHODS=HEAPF64,HEAPU8,UTF8ToString,stringToNewUTF8,ccall
cp web/canvas.js web/audio.js $O/
ls -la $O
