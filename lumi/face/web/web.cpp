// 웹(WebAssembly)판 lumi-face: main.cpp·screen.cpp·talk.cpp·media.cpp·term.cpp·ext.cpp 대신.
// 화면 = 페이지의 캔버스(LC.bind), 루프 = requestAnimationFrame, 기기 서버 = 페이지의 가짜 서버(window.LumiServer.handle, 동기).
// 소리·마이크는 페이지의 Web Audio(audio.js), 터미널·음악·사진·설치한 앱은 웹에선 없다(조용히 빈 것).
#include "../face.h"
#include "../ui.h"
#include <emscripten.h>
#include <emscripten/threading.h>
#include <condition_variable>
#include <deque>
#include <map>
#include <mutex>

// ---- 다른 스레드 -> 화면 스레드
static std::mutex qm; static std::deque<std::function<void()>> q;
int laterFd() { return -1; }
void later(std::function<void()> f) { std::lock_guard<std::mutex> l(qm); q.push_back(std::move(f)); }
int runLater() {
  std::deque<std::function<void()>> now; { std::lock_guard<std::mutex> l(qm); now.swap(q); }
  for (auto& f : now) { try { f(); } catch (const std::exception& e) { fprintf(stderr, "later: %s\n", e.what()); } }
  return int(now.size());
}

// ---- 기기 서버: 페이지의 서버(window.LumiServer.handle)를 화면 스레드에서 부른다. 다른 스레드면 화면 스레드가 부를 때까지 기다린다.
// handle 은 {code, body} 를 바로 주거나(체험의 가짜 서버), Promise 를 준다(로그인한 AI 연결: 사이트의 진짜 /api). Promise 면 이 스레드가 webHttpDone 까지 기다린다
thread_local size_t httpMax = 0;
EM_JS(char*, js_http, (const char* m, const char* p, const char* b, int bn, const char* t, const char* x), {
  let r; try { const raw = HEAPU8.slice(b, b + bn); r = (window.LumiServer && LumiServer.handle) ? LumiServer.handle(UTF8ToString(m), UTF8ToString(p), new TextDecoder().decode(raw), UTF8ToString(t), UTF8ToString(x), raw) : { code: 0, body: "" }; } catch (e) { console.error("LumiServer", e); r = { code: 500, body: "" }; }
  if (r && typeof r.then === "function") { const id = (Module.netN = (Module.netN || 0) + 1);
    r.then(v => v, e => { console.warn("LumiServer", e); return { code: 0, body: "" }; }).then(v => { const s = stringToNewUTF8(String((v && v.body) ?? "")); Module._webHttpDone(id, (v && v.code) | 0, s); });
    return stringToNewUTF8(JSON.stringify([-1, String(id), 0])); }
  const s = JSON.stringify([r.code | 0, String(r.body ?? ""), r.slow ? 1 : 0]); return stringToNewUTF8(s);
});
static char* httpMain(const char* m, const char* p, const char* b, int bn, const char* t, const char* x) { return js_http(m, p, b, bn, t, x); }
struct NetDone { bool done = false; int code = 0; std::string body; };
static std::mutex netM; static std::condition_variable netCv; static std::map<int, NetDone> netQ;
extern "C" EMSCRIPTEN_KEEPALIVE void webHttpDone(int id, int code, char* body) { { std::lock_guard<std::mutex> l(netM); auto& d = netQ[id]; d.done = true; d.code = code; d.body = body; } free(body); netCv.notify_all(); }
// 바깥 주소(날씨 open-meteo · 지역 찾기 Nominatim, 둘 다 키 없음): 화면 밖 스레드(웹 워커)에서 동기 XHR 로 바로 받는다. 그 밖의 바깥 주소는 체험에서 안 부른다
EM_JS(char*, js_xhr, (const char* u), {
  let r = [0, "", 0]; try { const url = UTF8ToString(u); if (["api.open-meteo.com", "nominatim.openstreetmap.org"].includes(new URL(url).host) && url.startsWith("https:")) { const x = new XMLHttpRequest(); x.open("GET", url, false); x.send(); r = [x.status, x.responseText, 0]; } } catch (e) {}
  return stringToNewUTF8(JSON.stringify(r));
});
Http http(const std::string& method, const std::string& path, const std::string& body, const std::string& type, const std::string& extra) {
  bool main = emscripten_is_main_browser_thread();
  if (path.rfind("https://", 0) == 0 && method == "GET" && !main) {
    char* s = js_xhr(path.c_str()); Http r; try { auto j = json::parse(s); r.code = j[0]; r.body = j[1]; } catch (...) {} free(s); return r;
  }
  char* s = main ? httpMain(method.c_str(), path.c_str(), body.c_str(), int(body.size()), type.c_str(), extra.c_str())
                 : (char*)emscripten_sync_run_in_main_runtime_thread(EM_FUNC_SIG_IIIIIII, httpMain, method.c_str(), path.c_str(), body.c_str(), int(body.size()), type.c_str(), extra.c_str());
  Http r; try { auto j = json::parse(s); r.code = j[0]; r.body = j[1]; r.slow = j[2] == 1; } catch (...) { r.code = 0; } free(s);
  if (r.code == -1) { // 기다리는 답(Promise): 화면 스레드는 기다릴 수 없어 실패로, 다른 스레드는 올 때까지
    int id = std::atoi(r.body.c_str()); r.code = 0; r.body.clear();
    if (!main) { std::unique_lock<std::mutex> l(netM); netCv.wait(l, [id] { return netQ[id].done; }); r.code = netQ[id].code; r.body = std::move(netQ[id].body); netQ.erase(id); }
  }
  if (httpMax && r.body.size() > httpMax) r.body.resize(httpMax);
  return r;
}
std::string b64dec(const std::string& s) {
  std::string o; int v = 0, n = 0;
  for (unsigned char ch : s) {
    int d = ch >= 'A' && ch <= 'Z' ? ch - 'A' : ch >= 'a' && ch <= 'z' ? ch - 'a' + 26 : ch >= '0' && ch <= '9' ? ch - '0' + 52 : ch == '+' ? 62 : ch == '/' ? 63 : -1;
    if (d < 0) continue; v = v << 6 | d; if ((n += 6) >= 8) { n -= 8; o += char(v >> n & 255); }
  }
  return o;
}

// ---- 소리: 목소리 재생·듣기·알림음은 페이지의 window.LV(audio.js, Web Audio)가 한다. 화면 스레드에서만 부른다(아니면 later 로 넘긴다)
static std::map<int, std::function<void()>> playDones; static int playGen = 0; // 기기처럼 틀었던 것마다 끝(멈춤 포함)을 알린다
static std::function<void(std::string, int)> heardDone; static bool recOn = false;
EM_JS(int, js_play, (const unsigned char* w, int n, int gen, double vol), { try { return window.LV ? LV.play(HEAPU8.slice(w, w + n), gen, vol) : 0; } catch (e) { return 0; } });
EM_JS(void, js_vstop, (), { try { window.LV && LV.stop(); } catch (e) {} });
EM_JS(double, js_level, (), { try { return window.LV ? LV.level() : 0; } catch (e) { return 0; } });
EM_JS(int, js_listen, (), { try { return window.LV ? LV.listen() : 0; } catch (e) { return 0; } });
EM_JS(void, js_lstop, (), { try { window.LV && LV.listenStop(); } catch (e) {} });
extern "C" EMSCRIPTEN_KEEPALIVE void webPlayDone(int gen) { auto it = playDones.find(gen); if (it == playDones.end()) return; auto f = std::move(it->second); playDones.erase(it); if (f) later(f); }
extern "C" EMSCRIPTEN_KEEPALIVE void webHeard(char* wav, int n, int st) { std::string w(wav ? wav : "", wav ? n : 0); free(wav); recOn = false; if (!heardDone) return; auto f = std::move(heardDone); heardDone = nullptr; later([f, w, st] { f(w, st); }); }
bool Voice::play(const std::string& wav, std::function<void()> done) {
  if (wav.empty() || !emscripten_is_main_browser_thread()) return false;
  int my = ++playGen; playDones[my] = std::move(done); if (js_play((const unsigned char*)wav.data(), int(wav.size()), my, Voice::vol)) return true;
  playDones.erase(my); return false;
}
void Voice::stop() { if (!emscripten_is_main_browser_thread()) return later([] { Voice::stop(); }); js_vstop(); }
double Voice::level() { return emscripten_is_main_browser_thread() ? js_level() : 0; }
bool Voice::listen(std::function<void(std::string, int)> done) {
  if (recOn || !emscripten_is_main_browser_thread()) return false;
  heardDone = std::move(done); recOn = true; if (js_listen()) return true;
  recOn = false; auto f = std::move(heardDone); heardDone = nullptr; later([f] { f("", 2); }); return false;
}
void Voice::listenStop() { if (emscripten_is_main_browser_thread()) js_lstop(); else later([] { js_lstop(); }); }
bool Voice::listening() { return recOn; }
EM_JS(void, js_chime, (const char* t, double v), { try { window.LV && LV.chime(UTF8ToString(t), v); } catch (e) {} });
void chime(const std::string& tone) { double v = Voice::vol; if (emscripten_is_main_browser_thread()) js_chime(tone.c_str(), v); else later([tone, v] { js_chime(tone.c_str(), v); }); }
namespace music {
void play(const std::string&) {} void pause() {} void resume() {} void seek(double) {} void stop() {}
bool playing() { return false; } bool loaded() { return false; } double pos() { return 0; } double dur() { return 0; } std::string cur() { return ""; }
void onEnd(std::function<void()>) {}
}
cairo_surface_t* imageLoad(const std::string&, int, int) { return nullptr; }
bool qrDraw(cairo_t*, const std::string&, double, double, double, Col) { return false; }
void termDraw(Ui&, cairo_t*, double, double, double, double, double) {}
bool termKey(Ui&, int, bool, bool) { return false; }
void termSend(const std::string&) {}
void termIdle(Ui&) {}
void termRun(const std::string&) {}
void termPrefill(const std::string&) {}
const std::vector<ExtApp>& extApps() { static std::vector<ExtApp> none; return none; }
void extIcon(cairo_t*, const ExtApp&, double, double, double, double) {}
void extRun(Ui&, const ExtApp&) {}
void browserOpen(Ui&, const std::string&) {}
std::vector<std::string> aptMine(const std::string&) { return {}; }
bool extHolding() { return false; }
void extPointer(int, double, double) {}
void extTick(Ui& u, double dt) { appTick(u, dt); }
void screenRelease() {}
void screenAcquire() {}

// ---- 화면·루프
static std::unique_ptr<Ui, UiDel> ui; static cairo_surface_t* scr; static cairo_t* cx; static double S = 2, last = 0, drawn = 0; static int W = 0, H = 0; static bool whole = true;
EM_JS(void, js_drew, (), { const f = window.LC && LC.onDraw; if (f) f(); }); // 3D 보기: 화면 그림이 바뀌었을 때만 로봇 화면(텍스처)을 새로
static void frame() {
  int got = runLater(); double t = now();
  try {
    if (!whole && !got && uiQuiet(*ui)) { uiTick(*ui, t - last); last = t; return; }      // 그대로인 판: 안 그린다
    if (!whole && !got && uiSlow(*ui) && t - drawn < 0.066) { uiTick(*ui, t - last); last = t; return; } // 숨만 쉬는 눈: 1초에 15번
    bool w = whole; whole = false; if (w) uiWhole = true;
    cairo_save(cx); cairo_scale(cx, S, S); uiFrame(*ui, cx, std::min(0.1, t - last)); cairo_restore(cx); uiWhole = false; js_drew();
  } catch (const std::exception& e) { fprintf(stderr, "frame: %s\n", e.what()); cairo_destroy(cx); cx = cairo_create(scr); whole = true; }
  last = drawn = t;
}
extern "C" {
EMSCRIPTEN_KEEPALIVE void webPointer(int kind, double x, double y) { if (!ui) return; try { uiPointer(*ui, kind, x / S, y / S); } catch (const std::exception& e) { fprintf(stderr, "pointer: %s\n", e.what()); } }
EMSCRIPTEN_KEEPALIVE void webKey(int code, int shift, int ctrl) { if (!ui) return; try { uiKey(*ui, code, shift, ctrl); } catch (const std::exception& e) { fprintf(stderr, "key: %s\n", e.what()); } }
void webRelayoutAll();
EMSCRIPTEN_KEEPALIVE void webFontsChanged() { // 늦게 온 글꼴: 잰 글을 다 버리고 화면 전체를 다시
  for (auto& [k, v] : txtCache) g_object_unref(v.l); txtCache.clear(); webRelayoutAll(); whole = true;
}
EMSCRIPTEN_KEEPALIVE void webResize(int canvasId, int w, int h, double scale) { // 캔버스 크기(화면 픽셀)·배율이 바뀜: 논리 크기가 같으면 그대로, 다르면 새 Ui
  W = w; H = h; S = scale; if (cx) cairo_destroy(cx); if (scr) cairo_surface_destroy(scr);
  scr = cairo_web_screen_surface(canvasId, w, h); cx = cairo_create(scr); whole = true;
}
EMSCRIPTEN_KEEPALIVE void webFrame() { if (ui && cx) frame(); } // 크기를 바꾼 그 자리에서 다시 그린다: 캔버스 크기를 바꾸면 비워져서, 다음 프레임까지 한 장이 까맣게 깜빡였다
EMSCRIPTEN_KEEPALIVE void webStart(const char* lang, int dark) {
  applyTheme(dark); setLang(lang); ui = uiNew(W / S, H / S); last = now();
  emscripten_set_main_loop(frame, 0, false);
}
EMSCRIPTEN_KEEPALIVE void webScene(const char* s) { if (ui) uiScene(*ui, s); whole = true; }
EMSCRIPTEN_KEEPALIVE void webAsk(const char* q) { if (!ui) return; try { kbHide(*ui); ask(*ui, q, false); } catch (const std::exception& e) { fprintf(stderr, "ask: %s\n", e.what()); } } // 페이지의 예시 말 단추: 말 걸기 칸에 쳐서 보낸 것과 같다
}
int main() { return 0; }
// 세계 시계: 그 도시의 지금 UTC 차이(초). 모르면 -999999
EM_JS(double, js_tz, (const char* z), {
  try { const d = new Date(), p = new Intl.DateTimeFormat('en-US', { timeZone: UTF8ToString(z), hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(d), g = t => +p.find(x => x.type === t).value;
    return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(d.getTime() / 1000) * 1000) / 1000); } catch (e) { return -999999; }
});
long webTzOff(const char* zone) { return long(js_tz(zone)); }
