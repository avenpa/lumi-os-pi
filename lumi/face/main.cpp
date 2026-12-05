// lumi-face: draws the robot on the DRM display when started. Follows SCALE, ROTATE (normal 90 180 270 auto) and OUTPUT (connector) from lumi.conf.
//   lumi-face                          device screen (started on tty1 by lumi-face.service)
//   lumi-face --shot a.png [--scene welcome:1|name|wifi|kb|say|app:name[:detail]] [--size 960x544] [--secs 1.5] [--real 1] [--taps "x,y;x,y>x2,y2"] [--lang ko|en]   render one scene to PNG without a display (design check, tests)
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
// systemd Type=notify: READY=1 means the first frame is on screen -> only then drop the boot splash (plymouth) (lumi-face.service)
static void notify(const char* m) {
  const char* s = getenv("NOTIFY_SOCKET"); if (!s || !*s) return;
  int f = socket(AF_UNIX, SOCK_DGRAM | SOCK_CLOEXEC, 0); sockaddr_un a{}; a.sun_family = AF_UNIX; strncpy(a.sun_path, s, sizeof a.sun_path - 1);
  // abstract socket
  if (a.sun_path[0] == '@') a.sun_path[0] = 0;
  sendto(f, m, strlen(m), 0, (sockaddr*)&a, socklen_t(offsetof(sockaddr_un, sun_path) + strlen(s))); close(f);
}
int main(int argc, char** argv) {
  // theme: dark (body color) by default; LUMI_THEME=light selects the light theme (for comparisons and screenshots)
  { const char* th = getenv("LUMI_THEME"); applyTheme(!(th && std::string(th) == "light")); }
  // lang: language for screenshots (on the device the lang setting decides)
  std::string shot, scene, size = "960x544", taps, lang = getenv("LUMI_LANG") ? getenv("LUMI_LANG") : "ko"; double secs = 1.5; bool real = false;
  for (int i = 1; i + 1 < argc; i += 2) {
    std::string a = argv[i];
    // "x,y;x,y" logical coordinates, one every 0.6 s
    if (a == "--shot") shot = argv[i + 1]; else if (a == "--scene") scene = argv[i + 1]; else if (a == "--size") size = argv[i + 1]; else if (a == "--secs") secs = atof(argv[i + 1]); else if (a == "--real") real = atoi(argv[i + 1]); else if (a == "--lang") lang = argv[i + 1]; else if (a == "--taps") taps = argv[i + 1];
  }
  curl_global_init(CURL_GLOBAL_DEFAULT);
  double S = getenv("SCALE") && atof(getenv("SCALE")) > 0 ? atof(getenv("SCALE")) : 1.5;
  std::string rot = getenv("ROTATE") ? getenv("ROTATE") : "normal";
  // no display: run secs seconds in 1/60 s steps, then capture (with --real 1 real time also passes so server replies arrive)
  if (!shot.empty()) {
    int W = atoi(size.c_str()), H = atoi(strchr(size.c_str(), 'x') ? strchr(size.c_str(), 'x') + 1 : "544");
    cairo_surface_t* sf = cairo_image_surface_create(CAIRO_FORMAT_RGB24, W, H); cairo_t* c = cairo_create(sf);
    g_lint = getenv("LUMI_LINT") != nullptr; setLang(lang); auto ui = uiNew(W / S, H / S); if (!scene.empty()) uiScene(*ui, scene);
    // "x,y" = tap, "x,y>x2,y2" = drag (pushes for 0.2 s then releases: to check list scrolling and sliding)
    struct Tap { double x, y, x2, y2; bool drag; }; std::vector<Tap> tp;
    for (const char* p = taps.c_str(); *p;) { Tap k{}; int n = sscanf(p, "%lf,%lf>%lf,%lf", &k.x, &k.y, &k.x2, &k.y2); if (n >= 2) { k.drag = n == 4; tp.push_back(k); } p = strchr(p, ';'); if (!p) break; p++; }
    if (!tp.empty()) secs = std::max(secs, 0.6 * tp.size() + 1.5); size_t ti = 0; int dragF = -1; const int DN = 12;
    for (double t = 0; t == 0 || t < secs; t += 1 / 60.0) { if (real) usleep(16667); runLater();
      if (dragF >= 0) { const Tap& k = tp[ti]; double f = double(++dragF) / DN; uiPointer(*ui, dragF > DN ? 2 : 1, k.x + (k.x2 - k.x) * std::min(1.0, f), k.y + (k.y2 - k.y) * std::min(1.0, f)); if (dragF > DN) { dragF = -1; ti++; } }
      else if (ti < tp.size() && t >= 0.6 * (ti + 1)) { uiPointer(*ui, 0, tp[ti].x, tp[ti].y); if (tp[ti].drag) dragF = 0; else { uiPointer(*ui, 2, tp[ti].x, tp[ti].y); ti++; } }
      lintTxt.clear(); lintSurf.clear(); cairo_save(c); cairo_scale(c, S, S); uiFrame(*ui, c, 1 / 60.0); cairo_restore(c); }
    if (g_lint) { // Text lint: a text's box is the smallest box containing its center. Text within PAD of the box's side edge is "stuck", text crossing the box edge is "overflow", overlapping texts are "overlap". Text clipped by scrolling is skipped.
      double PAD = getenv("LUMI_LINT_PAD") ? atof(getenv("LUMI_LINT_PAD")) : 10; double FILL = getenv("LUMI_LINT_FILL") ? atof(getenv("LUMI_LINT_FILL")) : 0; auto one = [](std::string s) { for (auto& ch : s) if (ch == '\n') ch = ' '; return s.size() > 40 ? s.substr(0, 40) : s; };
      for (auto* v : {&lintTxt, &lintSurf}) for (auto& b : *v) { b.x /= S; b.y /= S; b.w /= S; b.h /= S; }
      for (size_t i = 0; i < lintTxt.size(); i++) { const LintBox& t = lintTxt[i]; if (t.cut || t.s.empty()) continue; double cx = t.x + t.w / 2, cy = t.y + t.h / 2; const LintBox* in = nullptr;
        for (auto& b : lintSurf) { if (b.cut) continue;
          if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) { if (!in || b.w * b.h < in->w * in->h) in = &b; }
          else { double ox = std::min(t.x + t.w, b.x + b.w) - std::max(t.x, b.x), oy = std::min(t.y + t.h, b.y + b.h) - std::max(t.y, b.y); if (ox > 2 && oy > 2 && b.w * b.h > 300) fprintf(stderr, "LINT text-crosses \"%s\" [%.0f,%.0f %.0fx%.0f] into box [%.0f,%.0f %.0fx%.0f]\n", one(t.s).c_str(), t.x, t.y, t.w, t.h, b.x, b.y, b.w, b.h); } }
        if (in) { double ml = t.x - in->x, mr = in->x + in->w - t.x - t.w, mt = t.y - in->y, mb = in->y + in->h - t.y - t.h;
          if (ml < PAD || mr < PAD || ((mt < 5 || mb < 5) && in->h < 90)) fprintf(stderr, "LINT text-tight \"%s\" [%.0f,%.0f %.0fx%.0f] in box [%.0f,%.0f %.0fx%.0f] l%.0f r%.0f t%.0f b%.0f\n", one(t.s).c_str(), t.x, t.y, t.w, t.h, in->x, in->y, in->w, in->h, ml, mr, mt, mb);
          else if (FILL > 0 && in->h < 90 && (t.w > in->w * FILL || t.h > in->h * FILL)) fprintf(stderr, "LINT text-full \"%s\" [%.0fx%.0f] in box [%.0f,%.0f %.0fx%.0f] %.0f%%x%.0f%%\n", one(t.s).c_str(), t.w, t.h, in->x, in->y, in->w, in->h, 100 * t.w / in->w, 100 * t.h / in->h); }   /* button text is crammed (LUMI_LINT_FILL=0.8: text takes over 80% of the box width or height): even with the 10px edge margin, a box that fits the text exactly feels cramped */
        for (size_t j = i + 1; j < lintTxt.size(); j++) { const LintBox& u = lintTxt[j]; if (u.cut || u.s.empty() || u.s == t.s) continue;
          double ox = std::min(t.x + t.w, u.x + u.w) - std::max(t.x, u.x), oy = std::min(t.y + t.h, u.y + u.h) - std::max(t.y, u.y);
          if (ox > 1.5 && oy > 1.5) fprintf(stderr, "LINT text-overlap \"%s\" x \"%s\" [%.0f,%.0f %.0fx%.0f]\n", one(t.s).c_str(), one(u.s).c_str(), std::max(t.x, u.x), std::max(t.y, u.y), ox, oy); } } }
    // layout lint (design check): reports tap targets that half-overlap each other or stick out of the screen. Buttons fully inside a row are fine.
    if (g_lint) {
      auto& hs = ui->hits; double LW = W / S, LH = H / S; auto skip = [](const std::string& id) { return id == "face" || id == "card" || id == "alert-bg" || id.rfind("k:", 0) == 0; };
      for (size_t i = 0; i < hs.size(); i++) { const Hit& a = hs[i]; if (skip(a.id) || a.w <= 0 || a.h <= 0) continue;
        if (a.x < -1 || a.y < -1 || a.x + a.w > LW + 1 || a.y + a.h > LH + 1) fprintf(stderr, "LINT off-screen %s [%.0f,%.0f %.0fx%.0f] in %.0fx%.0f\n", a.id.c_str(), a.x, a.y, a.w, a.h, LW, LH);
        for (size_t j = i + 1; j < hs.size(); j++) { const Hit& b = hs[j]; if (skip(b.id) || a.id == b.id) continue;
          double ox = std::min(a.x + a.w, b.x + b.w) - std::max(a.x, b.x), oy = std::min(a.y + a.h, b.y + b.h) - std::max(a.y, b.y); if (ox <= 10 || oy <= 10) continue;
          bool ain = a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1, bin = b.x >= a.x - 1 && b.y >= a.y - 1 && b.x + b.w <= a.x + a.w + 1 && b.y + b.h <= a.y + a.h + 1;
          if (!ain && !bin) fprintf(stderr, "LINT overlap %s [%.0f,%.0f %.0fx%.0f] x %s [%.0f,%.0f %.0fx%.0f]\n", a.id.c_str(), a.x, a.y, a.w, a.h, b.id.c_str(), b.x, b.y, b.w, b.h); } } }
    // so a detached http thread (TLS) still alive at exit cannot crash cleanup
    cairo_surface_write_to_png(sf, shot.c_str()); fflush(nullptr); _exit(0);
  }
  // the time between this line and the "WxH@Hz" line below is how long acquiring the display device took; if this line itself is late, the cause is earlier (releasing plymouth)
  fprintf(stderr, "lumi-face: 시작, 화면 찾는 중\n");
  // keep the server and AI commands running with the same lumi privileges from reading the on-screen keyboard (password field) via /proc/<pid>/mem or ptrace
  prctl(PR_SET_DUMPABLE, 0, 0, 0, 0);
  Screen scr; if (!scr.open(getenv("OUTPUT"))) return 1;
  // do not let the whole program die when writing to a closed connection
  signal(SIGTERM, [](int) { quit = 1; }); signal(SIGINT, [](int) { quit = 1; }); signal(SIGPIPE, SIG_IGN);
  // auto (default for the Pi image): choose by the screen shape. Portrait panel (default 5-inch LCD 720x1280, which lies rotated 90 degrees clockwise seen from the front) -> 270,
  // 960x544 (OLED AMOLED, which is upside down) -> 180, anything else (monitor) -> normal. The chosen value is put back into the environment so the graphical app (cage) uses it too.
  if (rot == "auto") { rot = scr.H > scr.W ? "270" : scr.W == 960 && scr.H == 544 ? "180" : "normal"; setenv("ROTATE", rot.c_str(), 1); fprintf(stderr, "lumi-face: ROTATE=auto -> %s\n", rot.c_str()); }
  // long side to 640 logical pixels: 960x544 -> 1.5, 1280x720 -> 2 (text and eyes are the same size on both 5-inch panels)
  if (getenv("SCALE") && !strcmp(getenv("SCALE"), "auto")) S = std::max(scr.W, scr.H) / 640.0;
  bool side = rot == "90" || rot == "270"; double W = scr.W, H = scr.H;
  // the logical size is at least 640x360 on any screen because the layouts and buttons are built for it. Small screens (800x480 at scale 1.5 = 533x320) or elongated ones (1280x400) get a lower scale so nothing is clipped or overlapping.
  { double lw = side ? H : W, lh = side ? W : H, s0 = S; S = std::min({S, lw / 640.0, lh / 360.0});
    if (S != s0) fprintf(stderr, "lumi-face: SCALE %.2f -> %.2f (%dx%d)\n", s0, S, scr.W, scr.H); }
  auto ui = uiNew((side ? H : W) / S, (side ? W : H) / S);
  // panel pixel -> logical coordinate (inverse of the rotation)
  auto toUi = [&](double x, double y, double& lx, double& ly) {
    if (rot == "90") { lx = y / S; ly = (W - x) / S; } else if (rot == "180") { lx = (W - x) / S; ly = (H - y) / S; }
    else if (rot == "270") { lx = (H - y) / S; ly = x / S; } else { lx = x / S; ly = y / S; }
  };
  // When an update or rollback makes /opt/lumi/current point to another version, exit -> systemd restarts the new version.
  char* me = realpath("/proc/self/exe", nullptr); std::string dir = me ? std::string(me).substr(0, std::string(me).rfind('/')) : ""; free(me);
  std::string cur = getenv("LUMI_HOME") ? std::string(getenv("LUMI_HOME")) + "/current" : ""; double last = now(), chk = last; bool shown = false;
  // if the screen hangs (draw/input loop not running for over 30 s), systemd kills and restarts it. The deadline is set here (WATCHDOG_USEC), not in the unit file, so rolling back to an older version without this feature does not get it killed.
  double wd = 0;
  while (!quit) {
    if (double t = now(); t - wd > 2) { notify(wd ? "WATCHDOG=1" : "WATCHDOG_USEC=30000000"); wd = t; }
    if (!cur.empty() && last - chk > 5) { chk = last; char* r = realpath(cur.c_str(), nullptr); if (r && dir != r) quit = 1; free(r); }
    // an installed graphical app (cage) owns the screen: do not draw, only read touch as well
    if (extHolding()) {
      scr.poll(50, [&](int k, double x, double y) { double lx, ly; toUi(x, y, lx, ly); extPointer(k, lx, ly); }, [](int, bool, bool) {});
      runLater(); double t = now(); extTick(*ui, t - last); last = t; continue;
    }
    // A tap or a draw that throws (e.g. a malformed server json) is dropped just that once: if it escaped the program would die, and with the same data die on every start.
    auto onPtr = [&](int k, double x, double y) { double lx, ly; toUi(x, y, lx, ly); try { uiPointer(*ui, k, lx, ly); } catch (const std::exception& e) { fprintf(stderr, "pointer: %s\n", e.what()); } };
    auto onKey = [&](int code, bool sh, bool ct) { try { uiKey(*ui, code, sh, ct); } catch (const std::exception& e) { fprintf(stderr, "key: %s\n", e.what()); } };
    scr.poll(0, onPtr, onKey);
    int got = runLater();
    // the tap just launched a graphical app (the screen is already handed over)
    if (extHolding()) continue;
    // another app holds the screen (an installed graphical app may still be running): do not draw, wait
    if (shown && !scr.master()) {
      double t = now(); try { uiTick(*ui, t - last); } catch (const std::exception& e) { fprintf(stderr, "tick: %s\n", e.what()); } last = t; scr.poll(300, onPtr, onKey); continue;
    }
    // unchanged view: do the work without drawing and sleep briefly until input arrives or something changes
    if (shown && !got && uiQuiet(*ui)) {
      // input and results (later) wake it immediately, so it can sleep until something changes
      double t = now(); try { uiTick(*ui, t - last); } catch (const std::exception& e) { fprintf(stderr, "tick: %s\n", e.what()); } last = t; scr.poll(int(std::clamp(((*ui).quietUntil - t) * 1000, 1.0, 500.0)), onPtr, onKey); continue;
    }
    // while the eyes only breathe: draw just a dozen times per second (breathing is slow, so it looks the same; blinks and speech use lively and run at full speed). Input wakes it at once.
    if (shown && !got && uiSlow(*ui)) scr.poll(66, onPtr, onKey);
    // begin() waits until the previous frame is visible (vsync): put touches that arrive meanwhile into this frame (one frame less latency)
    cairo_t* c = scr.begin(); scr.poll(0, onPtr, onKey); runLater();
    if (extHolding()) continue;
    double t = now(); cairo_save(c);
    if (rot == "90") { cairo_translate(c, W, 0); cairo_rotate(c, M_PI / 2); } else if (rot == "180") { cairo_translate(c, W, H); cairo_rotate(c, M_PI); }
    else if (rot == "270") { cairo_translate(c, 0, H); cairo_rotate(c, -M_PI / 2); }
    cairo_scale(c, S, S); bool drew = true; try { uiFrame(*ui, c, t - last); } catch (const std::exception& e) { fprintf(stderr, "frame: %s\n", e.what()); drew = false; } last = t;
    // discard a half-drawn frame (the previous picture stays). Saved drawing state (save) may have piled up, so create a new drawing context.
    if (!drew) { scr.abort(); usleep(100000); continue; }
    cairo_restore(c);
    scr.flip(uiDamage(*ui));
    if (!shown) { shown = true; notify("READY=1"); }
  }
  scr.close(); fflush(nullptr); _exit(0);
}
