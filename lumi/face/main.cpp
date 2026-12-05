// lumi-face: 켜지면 DRM 화면에 로봇을 그린다. lumi.conf 의 SCALE(배율)·ROTATE(normal 90 180 270 auto)·OUTPUT(커넥터) 를 따른다.
//   lumi-face                          기기 화면(lumi-face.service 가 tty1 에서 띄움)
//   lumi-face --shot a.png [--scene welcome:1|name|wifi|kb|say|app:이름[:세부]] [--size 960x544] [--secs 1.5] [--real 1] [--taps "x,y;x,y>x2,y2"] [--lang ko|en]   화면 없이 한 장면을 PNG 로(디자인 확인·테스트)
#include "ui.h"
#include <cmath>
#include <csignal>
#include <sys/prctl.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <curl/curl.h>
#include <string>
#include <cstddef>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static volatile sig_atomic_t quit = 0;
static void notify(const char* m) { // systemd Type=notify: READY=1 = 첫 프레임이 화면에 올라갔다 -> 그때 부팅 화면(plymouth)을 끈다(lumi-face.service)
  const char* s = getenv("NOTIFY_SOCKET"); if (!s || !*s) return;
  int f = socket(AF_UNIX, SOCK_DGRAM | SOCK_CLOEXEC, 0); sockaddr_un a{}; a.sun_family = AF_UNIX; strncpy(a.sun_path, s, sizeof a.sun_path - 1);
  if (a.sun_path[0] == '@') a.sun_path[0] = 0; // 추상 소켓
  sendto(f, m, strlen(m), 0, (sockaddr*)&a, socklen_t(offsetof(sockaddr_un, sun_path) + strlen(s))); close(f);
}
int main(int argc, char** argv) {
  { const char* th = getenv("LUMI_THEME"); applyTheme(!(th && std::string(th) == "light")); } // 판 색: 어두운 판(몸체 색)이 기본(11-19). LUMI_THEME=light 면 옛 밝은 판(비교·화면 찍기용)
  std::string shot, scene, size = "960x544", taps, lang = getenv("LUMI_LANG") ? getenv("LUMI_LANG") : "ko"; double secs = 1.5; bool real = false; // lang: 화면 찍기의 말(기기에선 설정의 lang 이 정한다)
  for (int i = 1; i + 1 < argc; i += 2) {
    std::string a = argv[i];
    if (a == "--shot") shot = argv[i + 1]; else if (a == "--scene") scene = argv[i + 1]; else if (a == "--size") size = argv[i + 1]; else if (a == "--secs") secs = atof(argv[i + 1]); else if (a == "--real") real = atoi(argv[i + 1]); else if (a == "--lang") lang = argv[i + 1]; else if (a == "--taps") taps = argv[i + 1]; // "x,y;x,y" 논리 좌표, 0.6초마다 하나
  }
  curl_global_init(CURL_GLOBAL_DEFAULT);
  double S = getenv("SCALE") && atof(getenv("SCALE")) > 0 ? atof(getenv("SCALE")) : 1.5;
  std::string rot = getenv("ROTATE") ? getenv("ROTATE") : "normal";
  if (!shot.empty()) { // 화면 없이: 1/60초씩 secs 만큼 돌린 뒤 찍는다(--real 1 이면 실제 시간도 흘러 서버 답을 받는다)
    int W = atoi(size.c_str()), H = atoi(strchr(size.c_str(), 'x') ? strchr(size.c_str(), 'x') + 1 : "544");
    cairo_surface_t* sf = cairo_image_surface_create(CAIRO_FORMAT_RGB24, W, H); cairo_t* c = cairo_create(sf);
    g_lint = getenv("LUMI_LINT") != nullptr; setLang(lang); auto ui = uiNew(W / S, H / S); if (!scene.empty()) uiScene(*ui, scene);
    struct Tap { double x, y, x2, y2; bool drag; }; std::vector<Tap> tp; // "x,y" = 누름, "x,y>x2,y2" = 끌기(0.2초 동안 밀고 뗌: 목록 밀기·미끄러짐 확인)
    for (const char* p = taps.c_str(); *p;) { Tap k{}; int n = sscanf(p, "%lf,%lf>%lf,%lf", &k.x, &k.y, &k.x2, &k.y2); if (n >= 2) { k.drag = n == 4; tp.push_back(k); } p = strchr(p, ';'); if (!p) break; p++; }
    if (!tp.empty()) secs = std::max(secs, 0.6 * tp.size() + 1.5); size_t ti = 0; int dragF = -1; const int DN = 12;
    for (double t = 0; t == 0 || t < secs; t += 1 / 60.0) { if (real) usleep(16667); runLater();
      if (dragF >= 0) { const Tap& k = tp[ti]; double f = double(++dragF) / DN; uiPointer(*ui, dragF > DN ? 2 : 1, k.x + (k.x2 - k.x) * std::min(1.0, f), k.y + (k.y2 - k.y) * std::min(1.0, f)); if (dragF > DN) { dragF = -1; ti++; } }
      else if (ti < tp.size() && t >= 0.6 * (ti + 1)) { uiPointer(*ui, 0, tp[ti].x, tp[ti].y); if (tp[ti].drag) dragF = 0; else { uiPointer(*ui, 2, tp[ti].x, tp[ti].y); ti++; } }
      lintTxt.clear(); lintSurf.clear(); cairo_save(c); cairo_scale(c, S, S); uiFrame(*ui, c, 1 / 60.0); cairo_restore(c); }
    if (g_lint) { // 글 검사: 글이 든 칸(글 가운데를 품은 가장 작은 칸)의 옆 가장자리에서 PAD 안쪽이면 "붙음", 칸 가장자리를 걸치면 "넘침", 글끼리 겹치면 "겹침". 스크롤로 잘린 글은 뺀다
      double PAD = getenv("LUMI_LINT_PAD") ? atof(getenv("LUMI_LINT_PAD")) : 10; double FILL = getenv("LUMI_LINT_FILL") ? atof(getenv("LUMI_LINT_FILL")) : 0; auto one = [](std::string s) { for (auto& ch : s) if (ch == '\n') ch = ' '; return s.size() > 40 ? s.substr(0, 40) : s; };
      for (auto* v : {&lintTxt, &lintSurf}) for (auto& b : *v) { b.x /= S; b.y /= S; b.w /= S; b.h /= S; }
      for (size_t i = 0; i < lintTxt.size(); i++) { const LintBox& t = lintTxt[i]; if (t.cut || t.s.empty()) continue; double cx = t.x + t.w / 2, cy = t.y + t.h / 2; const LintBox* in = nullptr;
        for (auto& b : lintSurf) { if (b.cut) continue;
          if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) { if (!in || b.w * b.h < in->w * in->h) in = &b; }
          else { double ox = std::min(t.x + t.w, b.x + b.w) - std::max(t.x, b.x), oy = std::min(t.y + t.h, b.y + b.h) - std::max(t.y, b.y); if (ox > 2 && oy > 2 && b.w * b.h > 300) fprintf(stderr, "LINT text-crosses \"%s\" [%.0f,%.0f %.0fx%.0f] into box [%.0f,%.0f %.0fx%.0f]\n", one(t.s).c_str(), t.x, t.y, t.w, t.h, b.x, b.y, b.w, b.h); } }
        if (in) { double ml = t.x - in->x, mr = in->x + in->w - t.x - t.w, mt = t.y - in->y, mb = in->y + in->h - t.y - t.h;
          if (ml < PAD || mr < PAD || ((mt < 5 || mb < 5) && in->h < 90)) fprintf(stderr, "LINT text-tight \"%s\" [%.0f,%.0f %.0fx%.0f] in box [%.0f,%.0f %.0fx%.0f] l%.0f r%.0f t%.0f b%.0f\n", one(t.s).c_str(), t.x, t.y, t.w, t.h, in->x, in->y, in->w, in->h, ml, mr, mt, mb);
          else if (FILL > 0 && in->h < 90 && (t.w > in->w * FILL || t.h > in->h * FILL)) fprintf(stderr, "LINT text-full \"%s\" [%.0fx%.0f] in box [%.0f,%.0f %.0fx%.0f] %.0f%%x%.0f%%\n", one(t.s).c_str(), t.w, t.h, in->x, in->y, in->w, in->h, 100 * t.w / in->w, 100 * t.h / in->h); }   /* 단추에 글이 꽉 참(LUMI_LINT_FILL=0.8 이면 글이 칸 너비나 높이의 80% 넘게 차지할 때): 가장자리 10px 은 지켜도 칸이 글 크기에 딱 맞으면 답답하다 */
        for (size_t j = i + 1; j < lintTxt.size(); j++) { const LintBox& u = lintTxt[j]; if (u.cut || u.s.empty() || u.s == t.s) continue;
          double ox = std::min(t.x + t.w, u.x + u.w) - std::max(t.x, u.x), oy = std::min(t.y + t.h, u.y + u.h) - std::max(t.y, u.y);
          if (ox > 1.5 && oy > 1.5) fprintf(stderr, "LINT text-overlap \"%s\" x \"%s\" [%.0f,%.0f %.0fx%.0f]\n", one(t.s).c_str(), one(u.s).c_str(), std::max(t.x, u.x), std::max(t.y, u.y), ox, oy); } } }
    if (g_lint) { // 배치 검사(디자인 확인용): 누를 곳끼리 반쯤 겹치거나 화면 밖으로 나간 것을 적는다. 줄 안의 단추처럼 통째로 들어 있는 건 괜찮다
      auto& hs = ui->hits; double LW = W / S, LH = H / S; auto skip = [](const std::string& id) { return id == "face" || id == "card" || id == "alert-bg" || id.rfind("k:", 0) == 0; };
      for (size_t i = 0; i < hs.size(); i++) { const Hit& a = hs[i]; if (skip(a.id) || a.w <= 0 || a.h <= 0) continue;
        if (a.x < -1 || a.y < -1 || a.x + a.w > LW + 1 || a.y + a.h > LH + 1) fprintf(stderr, "LINT off-screen %s [%.0f,%.0f %.0fx%.0f] in %.0fx%.0f\n", a.id.c_str(), a.x, a.y, a.w, a.h, LW, LH);
        for (size_t j = i + 1; j < hs.size(); j++) { const Hit& b = hs[j]; if (skip(b.id) || a.id == b.id) continue;
          double ox = std::min(a.x + a.w, b.x + b.w) - std::max(a.x, b.x), oy = std::min(a.y + a.h, b.y + b.h) - std::max(a.y, b.y); if (ox <= 10 || oy <= 10) continue;
          bool ain = a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1, bin = b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;
          if (!ain && !bin) fprintf(stderr, "LINT overlap %s [%.0f,%.0f %.0fx%.0f] x %s [%.0f,%.0f %.0fx%.0f]\n", a.id.c_str(), a.x, a.y, a.w, a.h, b.id.c_str(), b.x, b.y, b.w, b.h); } } }
    cairo_surface_write_to_png(sf, shot.c_str()); fflush(nullptr); _exit(0); // 떼어 둔 http 스레드(TLS)가 남아 있어도 끝날 때 정리하다 죽지 않게
  }
  fprintf(stderr, "lumi-face: 시작, 화면 찾는 중\n"); // 켤 때 첫 프레임이 2분 늦었다(에뮬, 15차): 이 줄과 아래 "WxH@Hz" 줄의 시각 차이 = 화면 장치를 얻는 데 걸린 시간, 이 줄이 늦으면 그 앞(plymouth 놓기)
  prctl(PR_SET_DUMPABLE, 0, 0, 0, 0); // 같은 lumi 권한의 서버·AI 명령이 /proc/<pid>/mem·ptrace 로 화면 자판(비밀번호 칸)을 못 읽게
  Screen scr; if (!scr.open(getenv("OUTPUT"))) return 1;
  signal(SIGTERM, [](int) { quit = 1; }); signal(SIGINT, [](int) { quit = 1; }); signal(SIGPIPE, SIG_IGN); // 끊긴 연결에 쓰다가 프로그램이 통째로 죽지 않게
  // auto(Pi 이미지 기본): 화면 모양으로 고른다. 세로 패널(기본판 5인치 LCD 720x1280, 앞에서 보아 시계 방향 90° 눕혀 닮) -> 270,
  // 960x544(OLED판 AMOLED, 위아래 뒤집어 닮) -> 180, 그 밖(모니터) -> normal. 고른 값을 그림 앱(cage)도 쓰게 환경에 다시 넣는다
  if (rot == "auto") { rot = scr.H > scr.W ? "270" : scr.W == 960 && scr.H == 544 ? "180" : "normal"; setenv("ROTATE", rot.c_str(), 1); fprintf(stderr, "lumi-face: ROTATE=auto -> %s\n", rot.c_str()); }
  if (getenv("SCALE") && !strcmp(getenv("SCALE"), "auto")) S = std::max(scr.W, scr.H) / 640.0; // 긴 변을 640 논리 픽셀로: 960x544 -> 1.5, 1280x720 -> 2 (두 판 5인치에서 글·눈 크기가 같다)
  bool side = rot == "90" || rot == "270"; double W = scr.W, H = scr.H;
  { double lw = side ? H : W, lh = side ? W : H, s0 = S; S = std::min({S, lw / 640.0, lh / 360.0}); // 어떤 화면에서도 논리 크기는 640x360 이상: 판·단추는 그 크기에 맞춰 짰다. 작은 화면(800x480 에 배율 1.5 = 533x320)이나 길쭉한 화면(1280x400)은 배율을 낮춰 잘림·겹침 없이
    if (S != s0) fprintf(stderr, "lumi-face: SCALE %.2f -> %.2f (%dx%d)\n", s0, S, scr.W, scr.H); }
  auto ui = uiNew((side ? H : W) / S, (side ? W : H) / S);
  auto toUi = [&](double x, double y, double& lx, double& ly) { // 패널 픽셀 -> 논리 좌표(돌림 반대로)
    if (rot == "90") { lx = y / S; ly = (W - x) / S; } else if (rot == "180") { lx = (W - x) / S; ly = (H - y) / S; }
    else if (rot == "270") { lx = (H - y) / S; ly = x / S; } else { lx = x / S; ly = y / S; }
  };
  // 업데이트·되돌리기로 /opt/lumi/current 가 다른 버전을 가리키면 끝낸다 -> systemd 가 새 버전으로 다시 띄움
  char* me = realpath("/proc/self/exe", nullptr); std::string dir = me ? std::string(me).substr(0, std::string(me).rfind('/')) : ""; free(me);
  std::string cur = getenv("LUMI_HOME") ? std::string(getenv("LUMI_HOME")) + "/current" : ""; double last = now(), chk = last; bool shown = false;
  double wd = 0; // 화면이 멈추면(그리기·입력 고리가 30초 넘게 안 돌면) systemd 가 죽이고 다시 띄운다. 기한은 여기서 정한다(WATCHDOG_USEC): 이 기능이 없는 옛 버전으로 되돌아가도 안 죽게 유닛 파일엔 안 둔다
  while (!quit) {
    if (double t = now(); t - wd > 2) { notify(wd ? "WATCHDOG=1" : "WATCHDOG_USEC=30000000"); wd = t; }
    if (!cur.empty() && last - chk > 5) { chk = last; char* r = realpath(cur.c_str(), nullptr); if (r && dir != r) quit = 1; free(r); }
    if (extHolding()) { // 설치한 그림 앱(cage)이 화면을 쓰는 중: 그리지 않고 터치만 같이 읽는다
      scr.poll(50, [&](int k, double x, double y) { double lx, ly; toUi(x, y, lx, ly); extPointer(k, lx, ly); }, [](int, bool, bool) {});
      runLater(); double t = now(); extTick(*ui, t - last); last = t; continue;
    }
    // 누른 일·그리기에서 난 예외(서버가 준 json 모양이 다를 때 등)는 그 한 번만 버린다: 밖으로 새면 프로그램이 죽고, 같은 데이터면 켜질 때마다 또 죽는다
    auto onPtr = [&](int k, double x, double y) { double lx, ly; toUi(x, y, lx, ly); try { uiPointer(*ui, k, lx, ly); } catch (const std::exception& e) { fprintf(stderr, "pointer: %s\n", e.what()); } };
    auto onKey = [&](int code, bool sh, bool ct) { try { uiKey(*ui, code, sh, ct); } catch (const std::exception& e) { fprintf(stderr, "key: %s\n", e.what()); } };
    scr.poll(0, onPtr, onKey);
    int got = runLater();
    if (extHolding()) continue; // 방금 누른 것이 그림 앱을 띄웠다(화면은 이미 넘김)
    if (shown && !scr.master()) { // 화면을 다른 앱이 쥐고 있다(설치한 그림 앱이 남아 있거나): 그리지 말고 기다린다
      double t = now(); try { uiTick(*ui, t - last); } catch (const std::exception& e) { fprintf(stderr, "tick: %s\n", e.what()); } last = t; scr.poll(300, onPtr, onKey); continue;
    }
    if (shown && !got && uiQuiet(*ui)) { // 그대로인 판: 안 그리고 일만 하고, 입력이 오거나 바뀔 때까지 잠깐 잔다
      double t = now(); try { uiTick(*ui, t - last); } catch (const std::exception& e) { fprintf(stderr, "tick: %s\n", e.what()); } last = t; scr.poll(int(std::clamp(((*ui).quietUntil - t) * 1000, 1.0, 500.0)), onPtr, onKey); continue; // 입력·받은 결과(later)가 오면 바로 깨니 바뀔 때까지 자도 된다
    }
    if (shown && !got && uiSlow(*ui)) scr.poll(66, onPtr, onKey); // 눈이 숨만 쉬는 동안: 1초에 열 몇 번만 그린다(숨은 느려 똑같이 보인다. 깜빡임·말은 lively 라 제 속도)(입력이 오면 바로 깬다)
    cairo_t* c = scr.begin(); scr.poll(0, onPtr, onKey); runLater(); // begin() 이 앞 프레임이 보일 때까지(vsync) 기다린다: 그사이 온 터치를 이번 그림에 넣는다(한 프레임 덜 늦는다)
    if (extHolding()) continue;
    double t = now(); cairo_save(c);
    if (rot == "90") { cairo_translate(c, W, 0); cairo_rotate(c, M_PI / 2); } else if (rot == "180") { cairo_translate(c, W, H); cairo_rotate(c, M_PI); }
    else if (rot == "270") { cairo_translate(c, 0, H); cairo_rotate(c, -M_PI / 2); }
    cairo_scale(c, S, S); bool drew = true; try { uiFrame(*ui, c, t - last); } catch (const std::exception& e) { fprintf(stderr, "frame: %s\n", e.what()); drew = false; } last = t;
    if (!drew) { scr.abort(); usleep(100000); continue; } // 그리다 만 프레임은 버린다(앞 그림 그대로). 저장해 둔 그리기 상태(save)가 쌓였을 수 있어 그리기 문맥을 새로 만든다
    cairo_restore(c);
    scr.flip(uiDamage(*ui));
    if (!shown) { shown = true; notify("READY=1"); }
  }
  scr.close(); fflush(nullptr); _exit(0);
}
