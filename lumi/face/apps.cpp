// 앱 서랍과 앱들(웹 apps.js·app.js 를 옮긴 것): 정보·타이머·알람·메모·할 일·달력·음악·사진·메일·드라이브·브라우저·설정(터미널은 term.cpp).
// 데이터는 웹과 같은 곳·모양: 기기 서버 data/*.json(timers·alarms·memo·todo·cal·setup). 구글을 연결하면 일정·할 일은 구글이 원본(/api/g/<구글 API 경로>)
// 그리기는 ui.cpp 와 같이 매 프레임 처음부터. 받아 오는 일은 다른 스레드에서, 결과는 later() 로
// 한 파일이 너무 커서 조각으로 나눴다: apps-data.inc(상태·일) · apps-cards.inc(앱 판) · apps-setup.inc(설정) · apps-tools.inc(도구 앱). 순서대로 끼워 넣어 한 번에 컴파일한다
#include "ui.h"
#include <algorithm>
#include <array>
#include <chrono>
#include <cstring>
#include <mutex>
#include <set>

// ---- 그리는 조각(웹 .card 의 로봇 화면 크기 그대로: 줄 42, 단추 38, 글 14.5)
static double A = 1; // 지금 그리는 판 내용의 불투명도
static double text(cairo_t* c, const std::string& s, double x, double y, double size, int weight, Col k, double w = -1, PangoAlignment al = PANGO_ALIGN_LEFT, double lh = 0) {
  Txt t(c, s, size, weight, -0.01, w, al, lh); double s0 = tsz(size); t.draw(c, x, w > 0 ? y : y - (fsz(s0) - s0) * .62, k, A); return t.h; // 한 줄 글은 글자를 키워도 가운데가 제자리에(줄 높이는 그대로라 아래로 처지지 않게)
}
static double textW(cairo_t* c, const std::string& s, double size, int weight) { Txt t(c, s, size, weight, -0.01); return t.w; }
static void line(cairo_t* c, const std::string& s, double x, double y, double w, double size, int weight, Col k, bool right = false) { // 한 줄, 넘치면 …
  Txt t(c, s, size, weight, -0.01, -1, PANGO_ALIGN_LEFT, 0, false, 1); pango_layout_set_width(t.l, int(std::max(1.0, w) * PANGO_SCALE)); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END);
  pango_layout_set_alignment(t.l, right ? PANGO_ALIGN_RIGHT : PANGO_ALIGN_LEFT); t.draw(c, x, y - t.h / 2, k, A);
}
// 두 줄까지 줄바꿈하고 그래도 넘치면 …(목록의 이름: 한 줄에서 … 로 자르면 무슨 알람·타이머인지 안 보였다). cy = 가운데 y, 돌려줌 = 높이. draw = false 면 높이만 잰다
static double wrap2(cairo_t* c, const std::string& s, double x, double cy, double w, double size, int weight, Col k, bool draw = true, int lines = 2) { // lines: 좁은 칸(타이머 이름)은 세 줄까지
  Txt t(c, s, size, weight, -0.01, std::max(20.0, w), PANGO_ALIGN_LEFT, 1.35, false, 30 + lines); pango_layout_set_height(t.l, -lines); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END);
  PangoRectangle lg; pango_layout_get_extents(t.l, nullptr, &lg); double h = lg.height / double(PANGO_SCALE); if (draw) t.draw(c, x, cy - h / 2, k, A); return h;
}
// svg path(24 칸 viewBox, 웹 아이콘 그대로) + 덧붙인 것: O cx cy r = 동그라미, R x y w h r = 둥근 네모
static void iconPath(cairo_t* c, const char* d, double x, double y, double size) {
  cairo_save(c); cairo_translate(c, x, y); cairo_scale(c, size / 24, size / 24); cairo_new_path(c);
  double cx = 0, cy = 0, sx = 0, sy = 0; char cmd = 0; const char* p = d;
  auto num = [&]() { while (*p == ' ' || *p == ',') p++; char* e; double v = strtod(p, &e); if (e == p) return double(NAN); // "1.5.5" = 1.5 .5
    const char* dot = strchr(p, '.'); if (dot && dot < e) { const char* d2 = strchr(dot + 1, '.'); if (d2 && d2 < e) { v = strtod(std::string(p, d2).c_str(), nullptr); e = (char*)d2; } }
    p = e; return v; };
  while (*p) {
    while (*p == ' ' || *p == ',') p++; if (!*p) break;
    if (isalpha((unsigned char)*p)) cmd = *p++;
    bool rel = islower((unsigned char)cmd); char C = toupper(cmd); double ox = rel ? cx : 0, oy = rel ? cy : 0;
    if (C == 'Z') { cairo_close_path(c); cx = sx; cy = sy; continue; }
    if (C == 'M') { cx = ox + num(); cy = oy + num(); sx = cx; sy = cy; cairo_move_to(c, cx, cy); cmd = rel ? 'l' : 'L'; }
    else if (C == 'L') { cx = ox + num(); cy = oy + num(); cairo_line_to(c, cx, cy); }
    else if (C == 'H') { cx = (rel ? cx : 0) + num(); cairo_line_to(c, cx, cy); }
    else if (C == 'V') { cy = (rel ? cy : 0) + num(); cairo_line_to(c, cx, cy); }
    else if (C == 'C') { double a = ox + num(), b = oy + num(), e = ox + num(), f = oy + num(); cx = ox + num(); cy = oy + num(); cairo_curve_to(c, a, b, e, f, cx, cy); }
    else if (C == 'A') { // rx = ry, 돌림 없음(웹 아이콘이 다 그렇다)
      double r = num(); num(); num(); int large = num(), sweep = num(); double x2 = ox + num(), y2 = oy + num(), x1 = cx, y1 = cy;
      double dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, L = (dx * dx + dy * dy) / (r * r); if (L > 1) r *= std::sqrt(L);
      double co = std::sqrt(std::max(0.0, (r * r - dx * dx - dy * dy) / (dx * dx + dy * dy))) * (large == sweep ? -1 : 1);
      double ccx = co * dy + (x1 + x2) / 2, ccy = -co * dx + (y1 + y2) / 2, a1 = std::atan2(y1 - ccy, x1 - ccx), a2 = std::atan2(y2 - ccy, x2 - ccx);
      if (sweep) cairo_arc(c, ccx, ccy, r, a1, a2); else cairo_arc_negative(c, ccx, ccy, r, a1, a2);
      cx = x2; cy = y2;
    } else if (C == 'O') { double a = num(), b = num(), r = num(); cairo_new_sub_path(c); cairo_arc(c, a, b, r, 0, 2 * M_PI); cairo_close_path(c); }
    else if (C == 'R') { double a = num(), b = num(), w = num(), h = num(); rr(c, a, b, w, h, num()); }
    else p++; // 모르는 것
  }
  cairo_restore(c);
}
void icon(cairo_t* c, const char* d, double x, double y, double size, Col k, double lw, bool fill) {
  src(c, k); if (!fill) { cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND); cairo_set_line_join(c, CAIRO_LINE_JOIN_ROUND); }
  shape(c, d, {x, y, size}, fill ? 0 : lw, [&](cairo_t* cc) { iconPath(cc, d, x, y, size); });
}
static const char *I_BACK = "M15 6l-6 6 6 6", *I_GO = "M9 6l6 6-6 6", *I_CHECK = "M5 12l5 5 9-10";
// 줄·단추 앞에 놓는 줄 그림(글을 줄이는 대신 그림으로 알아보게): 24 칸, 줄 굵기 1.7
static const char *IC_EDIT = "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4", *IC_UP = "M12 16V4M7.5 8.5L12 4l4.5 4.5M5 20h14", *IC_PIN = "M12 21C8 17 5.5 13.5 5.5 10a6.5 6.5 0 0 1 13 0C18.5 13.5 16 17 12 21zO12 10 2.3",
  *IC_BOT = "R5 8 14 11 3M12 4v4M9.5 13v1.5M14.5 13v1.5", *IC_ME = "O12 8 4M4 20.5a8 8 0 0 1 16 0", *IC_MOON = "M20 14.5A8 8 0 0 1 9.5 4a7.5 7.5 0 1 0 10.5 10.5z", *IC_SUN = "O12 12 4M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5",
  *IC_MOTION = "M3 12c3-7 6-7 9 0c3 7 6 7 9 0", *IC_CLOCK = "O12 12 9M12 7v5l3 2", *IC_IMG = "R3 3 18 18 3O9 9 2M21 15l-5-5L5 21", *IC_CC = "R3 5 18 14 3M7 14h4M13 14h4M7 10.5h2M11 10.5h6",
  *IC_TAG = "M4 4h7l9 9-7 7-9-9zO8 8 1.2", *IC_DOWN = "M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14", *IC_SYNC = "M4 12a8 8 0 0 1 14-5.3M20 4v4h-4M20 12a8 8 0 0 1-14 5.3M4 20v-4h4", *IC_TERM = "M5 7l5 5-5 5M13 18h6",
  *IC_GLOBE = "O12 12 9M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18", *IC_KEY = "O8 15 4M11 12l9-9M16 7l3 3", *IC_AI = "M12 4l1.8 5.2L19 11l-5.2 1.8L12 18l-1.8-5.2L5 11l5.2-1.8z", *IC_LOCK = "R5 11 14 9 2.5M8 11V8a4 4 0 0 1 8 0v3",
  *IC_REDO = "M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4", *IC_USER = "O12 12 9O12 10 3M6.5 18a6.5 6.5 0 0 1 11 0", *IC_CHIP = "R6 6 12 12 2M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3", *IC_TEMP = "M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0z",
  *IC_BATT = "R3 8 16 9 2M21 11v3", *IC_NOTE = "M9 18V5l11-2v13O6 18 3O17 16 3", *IC_CHAT = "M4 5h16v11H10l-5 4v-4H4z", *IC_PLAY = "M8 5.5v13l11-6.5z", *IC_PAUSE = "R6.5 5 4 14 1.2R13.5 5 4 14 1.2", *IC_FLAG = "M6 21V4M6 4h11l-2.5 4 2.5 4H6", *IC_SKIP = "M6 5.5v13l9.5-6.5zM18 5.5v13",
  *IC_LINK = "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1", *IC_UNLINK = "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M5 19L19 5", *IC_BRACE = "M8 4c-2 0-3 1-3 3v2c0 1.5-.7 2.5-2 3c1.3.5 2 1.5 2 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1.5.7 2.5 2 3c-1.3.5-2 1.5-2 3v2c0 2-1 3-3 3", *IC_TRASH2 = "M4 7h16M9.5 11v6M14.5 11v6M6 7l.9 11.2A2 2 0 0 0 8.9 20h6.2a2 2 0 0 0 2-1.8L18 7M9 7V4.5h6V7";
struct Box { double x, y, w, h; };
static bool pressed(Ui& u, const std::string& id) { return u.press == id; }
// 둥근 단추(머리의 ‹ × 등): 누르면 옅은 바탕
static void roundBtn(Ui& u, cairo_t* c, double x, double y, double d, const std::string& id, const char* ic, const std::string& glyph, std::function<void()> f, bool bg = false) {
  bool on = pressed(u, id); cairo_arc(c, x + d / 2, y + d / 2, d / 2 * (on ? .96 : 1), 0, 2 * M_PI); src(c, on ? SURF2 : bg ? SURF : hex(0, 0), A); cairo_fill(c);
  if (ic) icon(c, ic, x + (d - 18) / 2, y + (d - 18) / 2, 18, on ? INK : INK2, 1.7);
  else { Txt t(c, glyph, 21, 300); t.draw(c, x + (d - t.w) / 2, y + (d - t.h) / 2 - 1, on ? INK : INK2, A); }
  hit(u, x, y, d, d, id, f);
}
// 글 단추(.b): 폭은 글에 맞춘다. 돌려줌 = 폭
static double pillW(cairo_t* c, const std::string& label, double h, double pad = -1) { return textW(c, label, h < 36 ? 13 : h >= 48 ? 16.5 : 15, 600) + (pad >= 0 ? pad * 2 : h < 36 ? 26 : h >= 48 ? 40 : 34); } // btn() 과 같은 글 크기로 잰다
static double pill(Ui& u, cairo_t* c, double x, double y, double h, const std::string& label, const std::string& id, bool pri, std::function<void()> f, double pad = -1) {
  double w = pillW(c, label, h, pad); btn(u, c, x, y, w, h, id, label, pri, f, A); return w;
}
static void iconBtn(Ui& u, cairo_t* c, double x, double y, double w, double h, const std::string& id, const char* ic, bool fill, Col bg, Col fg, std::function<void()> f, const std::string& lb = "") { // 그림 단추. lb = 옆에 붙는 이름(자리가 되면: 그림만으론 뭘 하는 단추인지 몰랐다)
  Col k = bg; k.a *= pressed(u, id) ? .8 : 1; surface(c, x, y, w, h, eyeR(h), A, k); Col ik = fg; ik.a *= A; Txt t(c, lb, 14.5, 550); bool named = !lb.empty() && 20 + 7 + t.w + 20 <= w; double iw = named ? 20 : 22, ix = named ? x + (w - iw - 7 - t.w) / 2 : x + (w - 22) / 2;
  icon(c, ic, ix, y + (h - iw) / 2, iw, ik, 2.1, fill); if (named) t.draw(c, ix + iw + 7, y + (h - t.h) / 2, fg, A); hit(u, x, y, w, h, id, f); }
// 판 머리의 글 단추(먹색, 누르면 옅게). chev = 앞에 ‹. 돌려줌 = 폭
static bool isDone(const std::string& l) { return l == "완료" || l == "Done"; } // 머리의 [완료]는 굵게(영어도)
static const char* actIcon(const std::string& t) { // 머리의 단추 가운데 그림으로 충분한 것(편집 = 연필, 완료 = 체크, 폰에서 올리기 = 올림 화살표, 지역 = 핀)
  if (t == "편집" || t == "Edit") return IC_EDIT; if (isDone(t) || t == "올리기 닫기" || t == "Close upload") return I_CHECK; if (t == "폰에서 올리기" || t == "Upload from phone") return IC_UP; if (t == "지역" || t == "Location") return IC_PIN;
  if (t == "넘김 멈추기" || t == "Pause slideshow") return "M9 6v12M15 6v12"; if (t == "자동 넘김" || t == "Play slideshow") return "M8 5l11 7-11 7z"; return nullptr; } // 사진: 멈춤·재생 그림을 붙인다("자동 넘김 켜짐"은 누르는 단추가 아니라 상태 글로 읽혔다, 셋)
static double navW(cairo_t* c, const std::string& l, bool chev) { return (l.empty() ? 0 : textW(c, l, 15.5, isDone(l) ? 600 : 400)) + (chev ? 20 : 0) + 14; }
static double navBtn(Ui& u, cairo_t* c, double x, double cy, const std::string& l, const std::string& id, bool chev, std::function<void()> f, Col k = ACC) {
  double w = navW(c, l, chev), al = pressed(u, id) ? .35 : 1, tx = x + 7; Col kk = k; kk.a *= A * al;
  if (chev) { icon(c, I_BACK, x + 1, cy - 11, 22, kk, 2.3); tx = x + 20; }
  if (!l.empty()) { Txt t(c, l, 15.5, isDone(l) ? 600 : 400, -0.01); t.draw(c, tx, cy - t.h / 2, k, A * al); }
  hit(u, x - 4, cy - 20, w + 8, 40, id, f); return w;
}
static const double HB = 44; // 판 머리의 ‹ × 와 단추 묶음 높이(34 는 작다는 말이 셋)
static void gBtn(Ui& u, cairo_t* c, double x, double cy, double d, const std::string& id, const char* ic, std::function<void()> f) { // 눈 모양 네모 단추(‹ ×): 누르면 한 톤 어두워짐
  bool on = pressed(u, id); surface(c, x, cy - d / 2, d, d, eyeR(d), A, on ? TILE2 : SURF);
  icon(c, ic, x + d / 2 - 11, cy - 11, 22, INK, 2.1); hit(u, x - 4, cy - d / 2 - 4, d + 8, d + 8, id, f);
}
static double closeBtn(Ui& u, cairo_t* c, double r, double cy) { Ui* up = &u; gBtn(u, c, r - HB, cy, HB, "close", "M7.5 7.5l9 9M16.5 7.5l-9 9", [up] { open(*up, ""); }); return r - HB; } // r = 오른쪽 끝, 돌려줌 = 왼쪽 끝
// 판 머리: ‹ · 가운데 제목(+작은 글)이나 탭 · 오른쪽 글 단추들은 판돌 하나에 · ×. 돌려줌 = 내용이 시작하는 y
using Acts = std::vector<std::pair<std::string, std::function<void()>>>;
struct GTab { std::string first, ko, en; const std::string& second() const { return isEn() ? en : ko; } }; // first = 앱 이름, 탭 글(한국어 · 영어)
static const std::vector<std::vector<GTab>> GRP = { // 첫 칸 = 서랍에 있는 앱
  {{"alarm", "알람", "Alarm"}, {"timer", "타이머", "Timer"}, {"focus", "집중", "Focus"}, {"clock", "세계 시계", "World clock"}}, {{"calc", "계산기", "Calculator"}, {"conv", "단위 변환", "Convert"}, {"pick", "뽑기", "Random"}},
  {{"memo", "메모", "Notes"}, {"todo", "할 일", "To-do"}}, {{"cal", "달력", "Calendar"}, {"dday", "디데이", "Countdown"}}}; // 개발 도구·기기 정보·터미널은 설정 › 개발자에서 연다(집에서 쓰는 사람에겐 뜻 모를 칸이었다)
static int grpOf(const std::string& id) { for (size_t g = 0; g < GRP.size(); g++) for (auto& t : GRP[g]) if (t.first == id) return g; return -1; }
static double seg(Ui& u, cairo_t* c, double x, double y, double w, double h, const std::vector<std::string>& ls, int sel, const std::string& id, std::function<void(int)> f);
static double anim(Ui& u, const std::string& id, double to, double rate);
// 판 머리의 탭: 글만 놓고, 고른 탭 뒤에 판보다 한 톤 어두운 눈 모양 칸 + 굵은 먹 글씨(칸은 새 탭으로 미끄러진다). 검은 알약은 판에서 가장 무거웠고, 밑줄만 그으면 제목·링크처럼 보였고, 흰 칸은 iOS 나눔 단추 같았다. 밝은 칸 = 누르는 단추, 어두운 칸 = 지금 있는 곳
static void tabs(Ui& u, cairo_t* c, double x, double cy, double maxW, const std::vector<std::string>& ls, int sel, std::function<void(int)> f) {
  std::vector<double> tw, xs; double tot = 0, pad = 13; for (auto& l : ls) { tw.push_back(textW(c, l, 15, 700)); tot += tw.back(); }
  if (tot + pad * 2 * ls.size() > maxW) pad = std::max(5.0, (maxW - tot) / (2 * ls.size())); /* 영어·큰 글자: 탭 사이를 좁힌다 */
  double bx = x, sx = x, sw = 0; for (size_t i = 0; i < ls.size(); i++) { xs.push_back(bx); if (int(i) == sel) { sx = bx; sw = tw[i] + pad * 2; } bx += tw[i] + pad * 2; }
  double ax = anim(u, "tabx:" + ls[0], sx, 18), aw = anim(u, "tabw:" + ls[0], sw, 18); surface(c, ax, cy - 16, aw, 32, eyeR(32), A, hex(0, .13));
  for (size_t i = 0; i < ls.size(); i++) { bool on = int(i) == sel; std::string k = "tab" + std::to_string(i); int j = i;
    Txt t(c, ls[i], 15, on ? 700 : 500, -0.01); t.draw(c, xs[i] + pad + (tw[i] - t.w) / 2, cy - t.h / 2, on || pressed(u, k) ? INK : INK2, A);
    hit(u, xs[i], cy - 21, tw[i] + pad * 2, 42, k, [f, j] { f(j); }); }
}
static std::function<void()> backF; static std::string backL; // 설정 안쪽 페이지: ‹ 가 설정으로. backL = ‹ 옆에 적을 돌아갈 곳 이름(빈칸이면 꺾쇠만)
static double hdX = 0, hdA = 1, tabAt = -9; static int tabDir = 1; // 탭 넘김: 내용만 밀리며 나타나고 머리(탭)는 제자리
static double headerIn(Ui& u, cairo_t* c, const Box& b, const std::string& title, const std::string& sub, const Acts& acts, bool back);
static double header(Ui& u, cairo_t* c, const Box& b, const std::string& title, const std::string& sub, const Acts& acts = {}, bool back = true) {
  cairo_save(c); cairo_translate(c, -hdX, 0); double oa = A; A = hdA; double r = headerIn(u, c, b, title, sub, acts, back); A = oa; cairo_restore(c); return r;
}
static double g_appsY = 0; static bool g_backApps = false; // 서랍 스크롤(앱으로 들어가기 전)
static double headerIn(Ui& u, cairo_t* c, const Box& b, const std::string& title, const std::string& sub, const Acts& acts, bool back) {
  double y = b.y + 8, h = HB, cy = y + h / 2, l = b.x + 10, r = b.x + b.w - 8; Ui* up = &u;
  auto lab = [](const std::string& t) -> std::string { return t == "폰에서 올리기" ? "폰에서 가져오기" : t == "Upload from phone" ? "Add from phone" : t == "올리기 닫기" ? "닫기" : t == "Close upload" ? "Close" : t; }; // 그림 옆에 붙는 짧은 이름
  if (back) { // ‹ 가 앱 목록으로 가는 화면이면 "‹ 앱"으로 적는다(자리가 될 때만): ‹ 와 × 가 나란히 있어 어느 쪽이 어디로 가는지 모르겠다는 말이 판마다 나왔다. × = 얼굴로
    std::string bl = backF ? backL : tr("앱", "Apps"); double lw = bl.empty() ? 0 : textW(c, bl, 14.5, 550) + 10;
    if (lw > 0) { double need = 0, ext = 0; int g0 = backF ? -1 : grpOf(u.drawn); if (g0 >= 0) for (auto& t : GRP[g0]) need += textW(c, t.second(), 15, 700) + 26; else need = textW(c, title, 18.5, 700) + 20;
      for (auto& a : acts) if (!a.first.empty()) ext += actIcon(a.first) ? 20 + 6 + textW(c, lab(a.first), 14, isDone(a.first) ? 600 : 500) + 24 : 40;
      if ((r - HB - 8) - (l + HB + lw + 8) - ext - 24 < need) lw = 0; } backL.clear();
    std::function<void()> bf = backF ? backF : std::function<void()>([up] { g_backApps = true; open(*up, "apps"); });
    if (lw > 0) { bool on = pressed(u, "back"); surface(c, l, cy - HB / 2, HB + lw, HB, eyeR(HB), A, on ? TILE2 : SURF); icon(c, I_BACK, l + 6, cy - 11, 22, INK, 2.1); Txt bt(c, bl, 14.5, 550, -0.01); bt.draw(c, l + 30, cy - bt.h / 2, INK, A); hit(u, l - 4, cy - HB / 2 - 4, HB + lw + 8, HB + 8, "back", bf); }
    else gBtn(u, c, l, cy, HB, "back", I_BACK, bf);
    l += HB + lw + 8; } else l += 6;
  r = closeBtn(u, c, r, cy) - 8;
  std::vector<double> ws; double tot = 0; // ‹ › 는 꺾쇠, 나머지는 글(완료는 굵은 파랑)
  bool wide = false; { double need = 0, ext = 0; int g0 = backF ? -1 : grpOf(u.drawn); // 그림 + 이름이 들어갈 자리가 있으면 이름도(연필만으론 편집인지 새로 쓰기인지 몰랐다). 모자라면 그림만
    if (g0 >= 0) for (auto& t : GRP[g0]) need += textW(c, t.second(), 15, 700) + 22; else need = textW(c, title, 18.5, 700) + 20;
    for (auto& a : acts) if (!a.first.empty()) ext += actIcon(a.first) ? 20 + 6 + textW(c, lab(a.first), 14, isDone(a.first) ? 600 : 500) + 24 : 40;
    wide = r - l - ext - 16 >= need; }
  for (auto& a : acts) { const std::string& t = a.first; double ww = t.empty() ? 0 : t == "‹" || t == "›" ? 36 : actIcon(t) ? (wide ? 20 + 6 + textW(c, lab(t), 14, isDone(t) ? 600 : 500) + 24 : 38) : textW(c, t, 15, isDone(t) ? 600 : 500) + 28; ws.push_back(ww); tot += ww; }
  if (tot > 0) { r -= tot; surface(c, r, cy - HB / 2, tot, HB, eyeR(HB), A); double ax = r;
    for (size_t i = 0; i < acts.size(); i++) { if (!ws[i]) continue; const std::string& t = acts[i].first; std::string id = "h:" + t;
      if (pressed(u, id)) { rr(c, ax + 2, cy - HB / 2 + 2, ws[i] - 4, HB - 4, 9); src(c, PRESS, A); cairo_fill(c); }
      if (t == "‹" || t == "›") icon(c, t == "‹" ? I_BACK : I_GO, ax + 7, cy - 11, 22, INK, 2.1);
      else if (const char* ai = actIcon(t)) { Col k = INK; k.a *= A; if (wide) { icon(c, ai, ax + 12, cy - 9, 18, k, isDone(t) ? 2.4 : 1.9); Txt tx(c, lab(t), 14, isDone(t) ? 600 : 500, -0.01); tx.draw(c, ax + 12 + 18 + 6, cy - tx.h / 2, INK, A); } else icon(c, ai, ax + (ws[i] - 20) / 2, cy - 10, 20, k, isDone(t) ? 2.4 : 1.9); }
      else { Txt tx(c, t, 15, isDone(t) ? 600 : 500, -0.01); tx.draw(c, ax + 14, cy - tx.h / 2, ACC, A); }
      hit(u, ax, cy - HB / 2 - 2, ws[i], HB + 4, id, acts[i].second); ax += ws[i]; }
    r -= 8; }
  double side = std::max(l - b.x, b.x + b.w - r), cw = b.w - side * 2; // 가운데 제목. 자리가 모자라면 왼쪽에 붙여서
  if (int g = backF ? -1 : grpOf(u.drawn); g >= 0) { // 묶음 앱: 제목 자리에 탭(같은 판 안에서 바로 바뀐다)
    std::vector<std::string> ls; int sel = 0; for (auto& t : GRP[g]) { if (t.first == u.drawn) sel = ls.size(); ls.push_back(t.second()); }
    (void)cw; tabs(u, c, l + 2, cy, r - l - 6, ls, sel, [up, g, sel](int i) { if (i == sel) return; tabAt = now(); tabDir = i > sel ? 1 : -1; double ca = up->ca; open(*up, GRP[g][i].first); up->ca = ca; }); // 탭·제목은 ‹ 바로 옆 왼쪽부터
    return y + h + 10;
  }
  bool mid = false; double tx = l + 6, tw = r - l - 12;
  Txt t(c, title, sub.empty() ? 18.5 : 16, 700, -0.02, -1, PANGO_ALIGN_LEFT, 0, false, 8); pango_layout_set_width(t.l, int(std::max(1.0, tw) * PANGO_SCALE)); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END);
  pango_layout_set_alignment(t.l, mid ? PANGO_ALIGN_CENTER : PANGO_ALIGN_LEFT); t.draw(c, tx, sub.empty() ? cy - t.h / 2 : cy - t.h + 1, INK, A);
  if (!sub.empty()) { Txt s2(c, sub, 11.5, 450, 0, -1, PANGO_ALIGN_LEFT, 0, false, 9); pango_layout_set_width(s2.l, int(std::max(1.0, tw) * PANGO_SCALE)); pango_layout_set_ellipsize(s2.l, PANGO_ELLIPSIZE_END);
    pango_layout_set_alignment(s2.l, mid ? PANGO_ALIGN_CENTER : PANGO_ALIGN_LEFT); s2.draw(c, tx, cy + 1, FAINT, A); }
  return y + h + 10;
}
static Ui* gU = nullptr; // 지금 그리는 화면(appDraw·설정 조각이 정해 둔다): 줄 사이 틈을 판 색으로 칠할 때 쓴다
static void mark(double y, int t) { if (gU && gU->clip0 > -1e8) gU->marks.push_back({y, t}); } // 스크롤 영역 안의 줄 경계(ui.cpp scrollEnd 가 걸친 줄을 가릴 때 쓴다)
static double h3(cairo_t* c, const std::string& s, double x, double y) { mark(y, 3); return text(c, s, x + 16, y, 15, 650, INK) + 10; } // 묶음 머리글(13 회색은 작고 흐리다는 말이 탁자마다: 15 먹색)
static double foot(cairo_t* c, const std::string& s, double x, double y, double w) { return text(c, s, x + 16, y + 9, 15, 400, INK2, w - 32, PANGO_ALIGN_LEFT, 1.45) + 26; } // 묶음 아래 설명(아래 여백을 넉넉히: 다음 머리글이 윗 설명이 아니라 제 묶음에 붙어 보이게)
static Box listBox{0, 0, 0, 0}; // 방금 그린 묶음(눌린 줄 표시를 그 둥근 모서리 안으로 자른다)
static void listBg(cairo_t* c, double x, double y, double w, double h) { surface(c, x, y, w, h, 14, A); listBox = {x, y, w, h}; mark(y, 1); mark(y + h, 2); } // 묶음 = 판돌
static void sep(cairo_t* c, double x, double y, double w, double = 16) { if (gU) rowGap(*gU, c, x, y, w); else { src(c, SEP, A); cairo_rectangle(c, x + 16, y, w - 16, 0.7); cairo_fill(c); } } // 줄 사이: 가는 줄 대신 판 색 틈(줄마다 따로 떨어진 둥근 칸)
static double cardBot = 1e9; // 지금 그리는 판의 내용 아래 끝(appDraw 가 정함)
static std::string emptyL; static std::function<void()> emptyF; // 빈 화면 아래 단추(부르기 직전에 정해 두면 한 번 쓰고 지운다): "구글 연결하기"처럼 다음에 할 일을 바로 누르게
static void emptyAct(const std::string& l, std::function<void()> f) { emptyL = l; emptyF = std::move(f); }
static const char* cardIcon(const std::string& id); // 빈 화면 그림에 쓸 앱 그림(APPS 아래에 정의)
static double emptyBox(cairo_t* c, double x, double y, double w, const std::string& msg, double h = -1) { // 빈 화면: 상자 없이 로봇 얼굴 + 글(+ 단추). h 를 안 주면 남은 자리 한가운데에(위에만 몰려 아래가 텅 비었다)
  bool fillAll = h < 0; if (fillAll) h = 92;
  std::string bl = emptyL; std::function<void()> bf = emptyF; emptyL.clear(); emptyF = nullptr;
  Txt t(c, msg, 16.5, 400, -0.01, std::min(w - 24, 420.0), PANGO_ALIGN_CENTER, 1.5, true, 2); pango_layout_set_width(t.l, int(std::min(w - 24, 420.0) * PANGO_SCALE));
  double lim = h < 92 ? h : cardBot - y; if (lim < t.h + 2) return h; // 자리가 모자라면(키보드가 올라온 판) 안 그린다: 글이 반만 보이거나 아래 칸과 겹치지 않게
  bool loading = msg.size() >= 3 && msg.compare(msg.size() - 3, 3, "…") == 0; const char* ic = loading || !gU ? nullptr : cardIcon(gU->drawn); // 불러오는 중엔 그림 없이 작은 얼굴만
  if (ic && !bl.empty() && (h < 92 ? h : cardBot - y) < 76 + 12 + t.h + 14 + BTN_H()) ic = nullptr; // 그림 때문에 다음 할 일 단추가 빠지면 안 된다: 자리가 모자라면 작은 얼굴만
  double BH = BTN_H(), eh = h >= 80 && lim >= (ic ? 90 : 44) + t.h ? (ic ? 76 : 30) : 0, bh = !bl.empty() && gU && lim >= eh + 12 + t.h + 14 + BH ? BH : 0, tot = eh + (eh ? 12 : 0) + t.h + (bh ? 14 + bh : 0), ty = y + std::max(0.0, ((fillAll ? std::min(lim, 280.0) - 10 : std::min(std::max(h, bh ? 150.0 : 92.0), lim)) - tot) / 2);
  if (eh && ic) { // 앱 그림 칸에 작은 로봇 얼굴이 기대 있는 그림. 얼굴은 눈만(광채·입 없음), 색은 판 회색·먹색만
    double ts = 72, tx = x + w / 2 - ts / 2 + 14; surface(c, tx, ty, ts, ts, eyeR(ts), A, SELC); { Col k = INK2; k.a *= A; icon(c, ic, tx + 18, ty + 18, 36, k, 1.8); }
    double fw = 46, fh = 28, fx = tx - fw + 14, fy = ty + ts - fh + 4, ew = 9, g = 6; surface(c, fx, fy, fw, fh, 8, A, FACEBG); src(c, FACEEYE, A); rr(c, fx + fw / 2 - g / 2 - ew, fy + 8, ew, fh - 16, 3); rr(c, fx + fw / 2 + g / 2, fy + 8, ew, fh - 16, 3); cairo_fill(c); ty += eh + 12; }
  else if (eh) { double cx = x + w / 2, fw = 50, ew = 10, g = 7; surface(c, cx - fw / 2, ty, fw, eh, 9, A, FACEBG); src(c, FACEEYE, A); rr(c, cx - g / 2 - ew, ty + 8, ew, eh - 16, 3.5); rr(c, cx + g / 2, ty + 8, ew, eh - 16, 3.5); cairo_fill(c); ty += eh + 12; } // 작은 로봇 얼굴(검은 화면에 회색 눈 둘): 회색 알약 둘만 있으면 불러오는 중 자리처럼 보였다
  t.draw(c, x + (w - std::min(w - 24, 420.0)) / 2, ty, INK2, A);
  if (bh) { double bw = std::min(w - 24, std::max({200.0, w * 0.6, textW(c, bl, 16.5, 600) + 56})); /* 빈 화면의 다음 할 일 단추 56, 넉넉한 폭 */ btn(*gU, c, x + (w - bw) / 2, ty + t.h + 14, bw, bh, "empty:" + bl, bl, true, bf, A); }
  return fillAll ? h : std::max(h, tot + 14); // 글이 길어 잡아 둔 높이를 넘으면 그만큼 돌려준다(아래 글과 붙지 않게)
}
static void rowPress(Ui& u, cairo_t* c, const std::string& id, double x, double y, double w, double h) { // 눌린 줄: 옅게 어둡게. 묶음의 첫 줄·끝 줄은 둥근 모서리 밖으로 네모 귀가 삐져나오지 않게 묶음 모양으로 자른다
  if (!pressed(u, id)) return; const Box& L = listBox; bool in = x >= L.x - .5 && x + w <= L.x + L.w + .5 && y >= L.y - .5 && y + h <= L.y + L.h + .5;
  double t = in && y > L.y + 1 ? y + 1.5 : y, bt = in && y + h < L.y + L.h - 1 ? y + h - 1.5 : y + h; // 줄 사이 틈은 안 칠한다
  cairo_save(c); if (in) { rr(c, L.x, L.y, L.w, L.h, 14); cairo_clip(c); } rr(c, x, t, w, bt - t, in ? 6 : 0); src(c, PRESS, A); cairo_fill(c); cairo_restore(c);
}
static void chk(Ui& u, cairo_t* c, double cx, double cy, bool on, const std::string& id, std::function<void()> f) {
  double r = pressed(u, id) ? 12 : 13, p = anim(u, "ck:" + id, on ? 1 : 0, 24); // 체크하면 먹색이 안에서 번지며 찬다(뚝 바뀌지 않게)
  if (p < 0.999) { cairo_arc(c, cx, cy, r, 0, 2 * M_PI); src(c, hex(0, .35), A * (1 - p)); cairo_set_line_width(c, 1.5); cairo_stroke(c); }
  if (p > 0.001) { cairo_arc(c, cx, cy, r * (.55 + .45 * p), 0, 2 * M_PI); src(c, ACC, A * p); cairo_fill(c); Col w = ONACC; w.a = A * p; icon(c, I_CHECK, cx - 8, cy - 8, 16, w, 2.2); }
  hit(u, cx - 24, cy - 24, 48, 48, id, f); // 보이는 원 26pt(화면 39px), 누르는 곳 48pt: 원이 작아 잘 안 맞았다(14차)
}
// 작은 움직임(스위치 손잡이·탭의 고른 칸): id 마다 값을 기억해 목표로 스르륵. 움직이는 동안은 판을 계속 그리게 한다(appNext). 내용이 안 보일 땐(판이 열리는 중) 바로 목표로
static std::map<std::string, double> animV; static double animUntil = 0;
static double anim(Ui& u, const std::string& id, double to, double rate) {
  if (animV.size() > 300) animV.clear(); auto it = animV.find(id); if (it == animV.end() || A < 0.05 || g_still) { animV[id] = to; return to; } // g_still: 설정의 움직임 줄이기
  double& v = it->second; if (std::abs(v - to) < 0.004) return v = to; v = approach(v, to, rate, u.dt); animUntil = now() + 0.1; return v;
}
static void toggle(Ui& u, cairo_t* c, double x, double cy, bool on, const std::string& id, std::function<void()> f, double k = 1) { // 52x30(k 배), 켜지면 주황. k: 알람처럼 자주 켜고 끄는 줄은 크게
  if (k != 1) { cairo_save(c); cairo_translate(c, x, cy); cairo_scale(c, k, k); cairo_translate(c, -x, -cy); }
  double p = anim(u, "tg:" + id, on ? 1 : 0, 22); // 켜고 끌 때 손잡이가 미끄러지고 색이 번진다(뚝 바뀌지 않게)
  rr(c, x + 4, cy - 13, 46, 26, eyeR(26)); src(c, TRACKOFF, A); cairo_fill_preserve(c); /* 꺼진 길: 밝은 칸(#d5d8dc)과 3.2:1. 전엔 1.9:1 이라 저시력 사용자가 판마다 켜짐·꺼짐을 못 갈랐다 */ src(c, ORG, A * p); cairo_fill(c); // 눈 모양 길 + 네모난 손잡이(둥근 알약 스위치보다 로봇 눈에 가깝게)
  { bool on2 = pressed(u, id); double kw = on2 ? 24 : 20, kx = x + 4 + 13 + 20 * p; surface(c, kx - kw / 2, cy - 10, kw, 20, 6.5, A, KNOB); } // 손잡이는 늘 밝게(주황 위 먹색 손잡이는 구멍처럼 보였다)
  if (k != 1) cairo_restore(c);
  hit(u, x - 10, cy - 24 * k, 52 * k + 20, 48 * k, id, f); // 누르는 칸 48 이상
}
static void slider(Ui& u, cairo_t* c, double x, double cy, double w, double v, const std::string& id, std::function<void(double, bool)> set) {
  double kx = x + 15 + (w - 30) * clamp01(v); /* 손잡이는 길 안에서만 움직인다(끝에서 길 밖으로 반쯤 나가 옆 아이콘에 닿았다) */
  rr(c, x, cy - 3, w, 6, 3); src(c, TRACK, A); cairo_fill(c); rr(c, x, cy - 3, kx - x, 6, 3); src(c, ACC, A); cairo_fill(c);
  { bool on = pressed(u, id); double kw = on ? 32 : 28, kh = on ? 24 : 22; surface(c, kx - kw / 2, cy - kh / 2, kw, kh, eyeR(kh), A, INK); surface(c, kx - kw / 2 + 2, cy - kh / 2 + 2, kw - 4, kh - 4, eyeR(kh - 4), A, KNOB); } // 손잡이 = 흰 눈 모양 + 먹색 테(흰 손잡이만은 밝은 칸에 묻히고, 먹색 덩어리는 무거웠다)
  Ui* up = &u; hit(u, x - 10, cy - 22, w + 20, 44, id, nullptr, [up, x, w, set, id](double px, double, int k) { up->press = k == 2 ? "" : id; set(clamp01((px - x - 15) / std::max(1.0, w - 30)), k == 2); });
}
// 입력 줄. 찾기 = iOS 검색 막대(돋보기 칸, 키보드 [검색]). 추가 = 평소엔 "＋ 새 메모" 줄, 누르면 칸 + [추가]가 열린다(비우고 키보드를 닫으면 다시 접힘)
static const char* I_PLUS = "O12 12 9M12 8v8M8 12h8";
static double addRow(Ui& u, cairo_t* c, double x, double y, double w, Field& f, const std::string& label, std::function<void()> add, double fx = 0, Field* f0 = nullptr, double f0w = 0, const std::string& newL = "") { // 높이 48(BTN2_H), 돌려줌 = 높이
  const double AH = BTN2_H();
  if (label == "찾기" || label == "Find" || label == "Search") { f.go = tr("검색", "Search"); f.enter = add; f.find = true; field(u, c, f, x, y, w - fx, AH, 15, 12, false, A); return AH; }
  bool shown = u.focus == &f || (f0 && u.focus == f0) || !f.text().empty() || (f0 && !f0->text().empty());
  if (!shown) { std::string id = "new:" + f.ph; Ui* up = &u; Field* first = f0 ? f0 : &f; double al = pressed(u, id) ? .4 : 1;
    listBg(c, x, y, w - fx, AH); Col k = ACC; k.a *= A * al; icon(c, I_PLUS, x + 12, y + (AH - 22) / 2, 22, k, 1.8);
    Txt t(c, newL.empty() ? f.ph : newL, 15, 500, -0.01); t.draw(c, x + 42, y + (AH - t.h) / 2, ACC, A * al);
    hit(u, x, y, w - fx, AH, id, [up, first] { focusOn(*up, first); }); return AH; }
  double bw = pillW(c, label, AH); f.go = label; f.enter = add;
  if (f0) { field(u, c, *f0, x, y, f0w, AH, 15, 12, false, A); x += f0w + 8; w -= f0w + 8; }
  field(u, c, f, x, y, w - bw - 8 - fx, AH, 15, 12, false, A); pill(u, c, x + w - bw - fx, y, AH, label, "add:" + label, true, add);
  return AH;
}
// 값 줄(iOS): 평소엔 이름 · 값(회색) · [수정]. 누르면 그 자리에서 칸이 열리고 [취소] [완료]. f2 가 있으면 칸이 둘(아래 줄). 돌려줌 = 높이
static Field* editing = nullptr;
static void reveal(Ui& u, double y, double h) { if (u.scs.empty() || u.clip1 > 1e8) return; double& o = u.sy[u.scs.back().id]; if (y + h > u.clip1) o += y + h - u.clip1; else if (y < u.clip0) o -= u.clip0 - y; } // 키보드에 가리면 밀어 올림
static double editRow(Ui& u, cairo_t* c, double x, double y, double w, const std::string& label, const std::string& value, Field& f, std::function<bool()> save,
                      Field* f2 = nullptr, const std::string& editL = tr("수정", "Edit"), const std::string& init = "", const char* ic = nullptr) {
  Ui* up = &u; double rh = ROW_H(), io = ic ? 30 : 0, lw = std::max(84.0, textW(c, label, 15, 400) + 28) + io; if (ic) { Col k = INK; k.a *= A * .82; icon(c, ic, x + 14, y + rh / 2 - 10, 20, k, 1.7); } // 설정 페이지의 다른 줄과 같은 높이(여기만 44 로 굳어 있어 큰 글자에서 묶음 칸과 줄이 어긋났다)
  if (editing != &f) {
    std::string id = "ed:" + label; rowPress(u, c, id, x, y, w, rh); line(c, label, x + 16 + io, y + rh / 2, lw - io, 15, 400, INK);
    double ew = 18; (void)editL; icon(c, IC_EDIT, x + w - 16 - ew, y + rh / 2 - 9, 18, INK2, 1.7); // 고치기: 글 단추 대신 연필(줄 전체를 누르면 열린다)
    line(c, value, x + lw, y + rh / 2, w - lw - ew - 32, 15, 400, INK2, true);
    hit(u, x, y, w, rh, id, [up, &f, f2, init] { kbHide(*up); editing = &f; f.set(init); if (f2) f2->h.clear(); focusOn(*up, &f); }); return rh;
  }
  auto done = [up, &f, f2, save] { f.h.commit(); if (f2) f2->h.commit(); if (!save()) return; editing = nullptr; kbHide(*up); f.h.clear(); if (f2) f2->h.clear(); };
  auto cancel = [up, &f, f2] { editing = nullptr; kbHide(*up); f.h.clear(); if (f2) f2->h.clear(); };
  std::string dn = tr("완료", "Done"), cn = tr("취소", "Cancel");
  f.go = f2 ? tr("다음", "Next") : dn; f.enter = f2 ? std::function<void()>([up, f2] { focusOn(*up, f2); }) : std::function<void()>(done); if (f2) { f2->go = dn; f2->enter = done; }
  double bx = x + w - 6 - navW(c, dn, false); navBtn(u, c, bx, y + rh / 2, dn, "ok:" + label, false, done); bx -= navW(c, cn, false); navBtn(u, c, bx, y + rh / 2, cn, "no:" + label, false, cancel);
  line(c, label, x + 16 + io, y + rh / 2, lw - io, 15, 400, INK); double fw = bx - 6 - x - lw, fh2 = std::min(rh - 12, grow(32));
  field(u, c, f, x + lw - 4, y + (rh - fh2) / 2, fw + 4, fh2, 15, 9, false, A); // 이름표와 칸 사이 8pt(붙어 보이지 않게)
  if (f2) { sep(c, x, y + rh, w); field(u, c, *f2, x + lw - 4, y + rh + (rh - fh2) / 2, fw + 4, fh2, 15, 9, false, A); rh *= 2; }
  if (u.focus == &f || (f2 && u.focus == f2)) reveal(u, y, rh);
  return rh;
}
// 알림 창(iOS alert): 제목·설명(·비밀번호 칸) + [취소 | 확인]. 판 위 가운데. 지우는 일이면 빨강
struct Alert { std::string title, msg, ok; bool red = true; Field* f = nullptr; std::function<void()> fn; };
static Alert al; static bool alOn = false; static double alAt = -9, alOff = -9; // alAt: 뜬 때(0.18초 동안 뒤가 흐려지며 창이 살짝 커진다) · alOff: 단추로 닫은 때(0.14초 동안 스르륵 사라진다)
static void alClose() { alOn = false; alOff = now(); }
static void alert(Ui& u, Alert a) { kbHide(u); al = std::move(a); if (!alOn) alAt = now(); alOn = true; if (al.f) { al.f->h.clear(); focusOn(u, al.f); } }
static void alertDraw(Ui& u, cairo_t* c, const Box& b) { // 판 아래에서 올라오는 창: 제목·설명은 왼쪽, 단추는 오른쪽 끝에(가운데 뜨는 알림 창 대신)
  double out = alOn ? 0 : clamp01((now() - alOff) / .14); if (out >= 1) return; bool live = alOn; // 닫히는 동안: 그리기만 하고 누를 곳은 없다(뒤 단추가 바로 눌린다)
  Ui* up = &u; double in = g_still ? 1 : clamp01((now() - alAt) / .2), ie = (1 - std::pow(1 - in, 3)) * (g_still ? (alOn ? 1 : 0) : 1 - out), oa = A; A *= ie; if (A < 0.01) { A = oa; return; }
  blurBehind(c, b.x, b.y, b.w, b.h, 18, A); // 뒤 내용을 흐리게: 창 글과 뒤 글이 섞여 읽히지 않게
  rr(c, b.x, b.y, b.w, b.h, 18); src(c, hex(0, .26), A); cairo_fill(c); if (live) hit(u, b.x, b.y, b.w, b.h, "alert-bg", [] {}); // 뒤는 못 누름
  double w = std::min(b.w - 24, 440.0), pad = 18; Txt t(c, al.title, 17.5, 700, -0.02, w - pad * 2, PANGO_ALIGN_LEFT); Txt m(c, al.msg, 13.5, 400, -0.01, w - pad * 2, PANGO_ALIGN_LEFT, 1.45, false, 10);
  std::string no = tr("취소", "Cancel"); double fh = al.f ? 38 + 12 : 0, bh = 38, h = pad + t.h + 6 + m.h + fh + 16 + bh + 14, x = b.x + (b.w - w) / 2, y = std::max(b.y + 8, b.y + b.h - h - 12) + (1 - ie) * 18;
  surface(c, x, y, w, h, 18, A, SELC);
  t.draw(c, x + pad, y + pad, INK, A); m.draw(c, x + pad, y + pad + t.h + 6, INK2, A);
  if (al.f && live) { al.f->go = al.ok; al.f->enter = [up] { alClose(); kbHide(*up); if (al.fn) al.fn(); }; field(u, c, *al.f, x + pad, y + pad + t.h + 6 + m.h + 12, w - pad * 2, 38, 14.5, 12, false, A); }
  double by = y + h - 14 - bh, okw = std::max(84.0, textW(c, al.ok, 14.5, 600) + 32), now_ = std::max(72.0, textW(c, no, 14.5, 600) + 28), bx = x + w - 14 - okw;
  auto b2 = [&](double bx, double bw, const std::string& l, const std::string& id, Col k, Col tk, std::function<void()> f) {
    surface(c, bx, by, bw, bh, eyeR(bh), A * (pressed(u, id) ? .7 : 1), k);
    Txt s(c, l, 14.5, 600, -0.01); s.draw(c, bx + (bw - s.w) / 2, by + (bh - s.h) / 2, tk, A); if (live) hit(u, bx, by, bw, bh, id, f); };
  b2(bx - 8 - now_, now_, no, "al:no", ALNO, INK, [up] { alClose(); kbHide(*up); if (al.f) al.f->h.clear(); });
  b2(bx, okw, al.ok, "al:ok", al.red ? RED : ACC, al.red ? hex(0xffffff) : ONACC, [up] { alClose(); kbHide(*up); if (al.fn) al.fn(); });
  A = oa;
}
// 목록 편집: 머리의 [편집]을 누르면 줄 오른쪽 끝에 휴지통 단추가 나오고, 누르면 그 자리에 빨간 [지우기]가 밀려 나온다(한 번 더 눌러야 지워진다). 줄 내용은 그대로(밀리지 않는다)
static bool listEdit = false; static std::string delArm; static double indV = 0; // indV: 편집 켜짐 정도(0~1, appDraw 가 매 프레임 스르륵 맞춘다)
static double ind() { return 0; }
static const char* I_TRASH = IC_TRASH2;
static void editAct(Acts& acts, bool any) { if (any || listEdit) acts.push_back({listEdit ? tr("완료", "Done") : tr("편집", "Edit"), [] { listEdit = !listEdit; delArm.clear(); }}); else listEdit = false; }
static void delRow(Ui& u, cairo_t* c, double x, double ry, double w, double rh, const std::string& k, std::function<void()> del) {
  double e = indV; if (e < 0.02) return; std::string dl = tr("지우기", "Delete"); double dp = listEdit ? anim(u, "da:" + k, delArm == k ? 1 : 0, 24) : 0, pw = textW(c, dl, 14, 600) + 28, cover = 66 + std::max(0.0, pw + 16 - 66) * dp, bh = std::min(34.0, rh - 10);
  cairo_save(c); cairo_rectangle(c, x, ry + 1.5, w, rh - 3); cairo_clip(c); // 오른쪽 끝(스위치·시각 글)을 묶음 색으로 덮고 그 위에 단추
  { cairo_pattern_t* g = cairo_pattern_create_linear(x + w - cover - 18, 0, x + w - cover, 0); cairo_pattern_add_color_stop_rgba(g, 0, SURF.r, SURF.g, SURF.b, 0); cairo_pattern_add_color_stop_rgba(g, 1, SURF.r, SURF.g, SURF.b, A * e);
    cairo_rectangle(c, x + w - cover - 18, ry, cover + 18, rh); cairo_set_source(c, g); cairo_fill(c); cairo_pattern_destroy(g); }
  if (dp < 0.98) { bool on = pressed(u, "dm" + k); double bx = x + w - 8 - 36 + (1 - e) * 10; surface(c, bx, ry + (rh - bh) / 2, 36, bh, eyeR(bh), A * e * (1 - dp), on ? TILE2 : SELC); Col ik = INK2; ik.a = A * e * (1 - dp); icon(c, I_TRASH, bx + 8, ry + rh / 2 - 10, 20, ik, 1.7); }
  if (dp > 0.02) { bool on = pressed(u, "dd" + k); double bx = x + w - 8 - pw + (1 - dp) * 24; surface(c, bx, ry + (rh - bh) / 2, pw, bh, eyeR(bh), A * dp * (on ? .8 : 1), RED); Txt t(c, dl, 14, 600); t.draw(c, bx + (pw - t.w) / 2, ry + (rh - t.h) / 2, hex(0xffffff), A * dp); }
  cairo_restore(c); if (!listEdit) return;
  if (delArm == k) { hit(u, x, ry, w - pw - 16, rh, "dm" + k, [] { delArm.clear(); }); hit(u, x + w - pw - 16, ry, pw + 16, rh, "dd" + k, [del] { delArm.clear(); del(); }); } // 다른 곳을 누르면 그만둔다
  else hit(u, x + w - 56, ry, 56, rh, "dm" + k, [k] { delArm = k; });
}
// 설정 줄: [줄 그림] 이름 · 값(옅게) · ›. 그림은 칸 없이 먹색 줄만(col 은 안 씀)
static void row(Ui& u, cairo_t* c, double x, double y, double w, double rh, const std::string& label, const std::string& value, const std::string& id, std::function<void()> f,
                bool chev = true, const char* ic = nullptr, unsigned col = 0, Col lk = INK) {
  if (f) rowPress(u, c, id, x, y, w, rh); double lx = x + 16; (void)col; if (ic) { Col k = lk; k.a *= A * .82; icon(c, ic, x + 14, y + rh / 2 - 10, 20, k, 1.7); lx = x + 46; }
  double lw = std::min(textW(c, label, 15, 400) + 1, w - (lx - x) - 40); line(c, label, lx, y + rh / 2, lw, 15, 400, lk);
  double r = x + w - 16; if (chev) { Txt ot(c, tr("열기", "Open"), 15, 500, -0.01); r -= ot.w + 12; ot.draw(c, x + w - 16 - ot.w, y + rh / 2 - ot.h / 2, INK, A); } // 여는 줄: › 대신 "열기"(꺾쇠 줄은 iOS 같아서)
  if (!value.empty()) line(c, value, lx + lw + 12, y + rh / 2, r - lx - lw - 16, 15, 400, INK2, true);
  if (f) hit(u, x, y, w, rh, id, f);
}

#include "apps-data.inc"

// ---- 앱 서랍
struct AppDef { const char *id, *name, *en, *ic; const char* label() const { return tr(name, en); } }; // name = 한국어, en = 영어
static const AppDef APPS[] = { // 서랍(14개, 일곱 칸 두 줄). 자주 쓰는 타이머·할 일은 탭 안에만 있어 못 찾았다(셋) -> 밖으로. 집중은 시계 탭에만(칸이 둘이었다). 터미널은 설정 › 개발자
  {"alarm", "알람", "Alarm", "O12 13 7.5M12 9v4l2.6 1.8M5.5 3.2L2.8 5.8M18.5 3.2l2.7 2.6"}, {"timer", "타이머", "Timer", "O12 13.5 7.5M12 10v3.5l2.3 1.6M9.5 2.8h5M12 2.8V6"}, {"weather", "날씨", "Weather", "M7 19h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 19z"},
  {"setup", "설정", "Settings", "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1O15 6 2O9 12 2O17 18 2"}, // 설정은 첫 줄 끝: 맨 끝이라 글자 크기 바꾸려고 한참 내렸다
  {"cal", "달력", "Calendar", "R3 4 18 18 3M16 2v4M8 2v4M3 10h18"}, {"todo", "할 일", "To-do", "O12 12 9M8 12.4l2.8 2.9 5.2-6"},
  {"memo", "메모", "Notes", "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5"}, {"home", "스마트홈", "Smart home", "M3.5 11.2L12 3.8l8.5 7.4M5.5 9.8V20h13V9.8M10 20v-5.5h4V20"},
  {"music", "음악", "Music", "M9 18V5l11-2v13O6 18 3O17 16 3"}, {"photo", "사진", "Photos", "R3 3 18 18 3O9 9 2M21 15l-5-5L5 21"},
  {"calc", "계산기", "Calculator", "R5 3 14 18 2.5M8.5 7.5h7M8.5 12v.01M12 12v.01M15.5 12v.01M8.5 16v.01M12 16v.01M15.5 16v.01"},
  {"web", "브라우저", "Browser", "O12 12 9M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"}, {"mail", "메일", "Mail", "R3 5 18 14 2M3 7l9 6 9-6"},
  {"drive", "드라이브", "Drive", "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"},
};
static const char* cardIcon(const std::string& id) { if (id == "setup") return "R5 3 14 18 2.5M9 8h6M9 12h6M9 16h3"; /* 설정에서 빈 화면은 로봇의 기억(일기장) */ for (auto& a : APPS) if (id == a.id) return a.ic; if (id == "dday") return IC_FLAG; if (id == "setup") return IC_CHAT; if (id == "focus" || id == "clock") return IC_CLOCK; return nullptr; }
bool appKnown(const std::string& n) { if (n == "apps" || n == "term" || n == "dev" || n == "info" || n == "ring" || grpOf(n) >= 0) return true; for (auto& a : APPS) if (n == a.id) return true; return false; }
static void drawApps(Ui& u, cairo_t* c, const Box& b) { // 내장 앱 뒤에 터미널로 깐 앱(ext.cpp). 두 줄이 한 화면, 넘치면 밀어서
  std::vector<const AppDef*> in; for (auto& a : APPS) if (strcmp(a.id, "music") || hwHas("speaker", true)) in.push_back(&a); // 스피커가 없는 기기엔 음악 앱이 없다(빈 칸 없이 당겨 놓는다)
  const std::vector<ExtApp>& ext = extApps(); int nb = in.size(), n = nb + int(ext.size()), cols = 4, rows = (n + cols - 1) / cols; // 한 줄 넷 고정(일곱 칸 두 줄은 이름을 9.5pt 까지 줄였다), 넘치면 밀어서
  double y = header(u, c, b, tr("앱", "Apps"), ext.empty() ? "" : isEn() ? std::to_string(ext.size()) + " installed " + pl(ext.size(), "app", "apps") : "설치한 앱 " + std::to_string(ext.size()) + "개", {}, false), x0 = b.x + 12, w = b.w - 24, h = b.y + b.h - 12 - y;
  double cw = w / cols, nameH = 0; for (int i = 0; i < n; i++) nameH = std::max(nameH, wrap2(c, i >= nb ? ext[i - nb].name : in[i]->label(), 0, 0, cw - 12, 15, 550, INK, false));
  double ch = std::max(grow(112), 8 + 68 + 8 + nameH + 12); scrollBegin(u, c, "apps", x0, y, w, h);
  for (int i = 0; i < n; i++) {
    if (y + (i / cols + 1) * ch < u.clip0 || y + (i / cols) * ch > u.clip1) continue; // 밀려나 안 보이는 줄은 안 그림
    const ExtApp* e = i >= nb ? &ext[i - nb] : nullptr;
    double R = std::min(34.0, std::floor(cw / 2 - 9)), cx = x0 + (i % cols + 0.5) * cw, cy = y + (i / cols) * ch + 8 + R; std::string id = e ? "x:" + e->id : std::string("app:") + in[i]->id; bool on = pressed(u, id); double r = on ? R - 1.5 : R;
    surface(c, cx - r, cy - r, r * 2, r * 2, r * .64, A, on ? SURF : SELC); // 앱 = 흰 눈 모양 칸에 먹색 그림(판과 비슷한 옅은 칸은 묻혔고, 먹색 칸은 판에서 너무 무거웠다)
    if (e) extIcon(c, *e, cx, cy, R + 3, A); else icon(c, in[i]->ic, cx - R * .46, cy - R * .46, R * .92, INK, 1.9);
    std::string an = e ? e->name : in[i]->label();
    { Txt t(c, an, 15, 550, -0.01, cw - 12, PANGO_ALIGN_CENTER, 1.25, false, 33); pango_layout_set_height(t.l, -2); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END); t.draw(c, cx - (cw - 12) / 2, cy + R + 8, INK, A); } // 이름은 줄이지 않고 두 줄까지(전엔 9.5pt 까지 줄였다)
    if (e) { ExtApp a = *e; hit(u, cx - cw / 2, cy - R - 8, cw, ch, id, [&u, a] { extRun(u, a); }); }
    else { std::string to = in[i]->id; /* 누른 칸 그대로 연다: "알람"을 눌렀는데 마지막에 본 "타이머" 탭이 열렸다(15차) */ hit(u, cx - cw / 2, cy - R - 8, cw, ch, id, [&u, to] { if (to == "web") browserOpen(u); else open(u, to); }); }
  }
  scrollEnd(u, c, "apps", rows * ch);
}

#include "apps-cards.inc"
#include "apps-setup.inc"
#include "apps-tools.inc"
#include "apps-home.inc"

// ---- 화면에 그리기
void appDraw(Ui& u, cairo_t* c, double x, double y, double w, double h, double a) {
  A = a; Box b{x, y, w, h}; const std::string& n = u.drawn; cardBot = y + h - 12; u.shY = y; u.shH = h * .6; u.shA = SHINE * a;
  struct Clip { cairo_t* c; ~Clip() { cairo_restore(c); } } clip{c}; cairo_save(c); rr(c, x, y, w, h, 18); cairo_clip(c); // 판 밖(키보드·아래 막대)으로 넘치지 않게
  { cairo_pattern_t* g = cairo_pattern_create_linear(0, y, 0, y + h * .6); cairo_pattern_add_color_stop_rgba(g, 0, 1, 1, 1, .13 * a); cairo_pattern_add_color_stop_rgba(g, 1, 1, 1, 1, 0); // 위에서 내리는 옅은 빛
    cairo_rectangle(c, x, y, w, h * .6); cairo_set_source(c, g); cairo_fill(c); cairo_pattern_destroy(g); }
  gU = &u; indV = anim(u, "ind", listEdit ? 1 : 0, 18);
  hdA = a; hdX = 0; if (double tp = (now() - tabAt) / .28; tp >= 0 && tp < 1 && !g_still) { double e = 1 - std::pow(1 - tp, 3); hdX = tabDir * (1 - e) * 40; cairo_translate(c, hdX, 0); A = a * e; } // 탭 넘김: 0.28초 밀리며 나타남
  bool devSide = n == "term" || n == "dev" || n == "info"; if (devSide) { backF = [up = &u] { setupTab(*up, "dev"); }; backL = tr("개발자", "Developer"); } // 개발자 쪽 판: ‹ 는 설정 › 개발자로
  if (n == "apps") drawApps(u, c, b); else if (n == "info") drawInfo(u, c, b); else if (n == "timer") drawTimer(u, c, b); else if (n == "alarm") drawAlarm(u, c, b);
  else if (n == "memo") drawMemo(u, c, b); else if (n == "todo") drawTodo(u, c, b); else if (n == "cal") drawCal(u, c, b); else if (n == "music") drawMusic(u, c, b);
  else if (n == "photo") drawPhoto(u, c, b); else if (n == "mail") drawMail(u, c, b); else if (n == "drive") drawDrive(u, c, b); else if (n == "web") drawWeb(u, c, b);
  else if (n == "setup") drawSetup(u, c, b); else if (n == "calc") drawCalc(u, c, b); else if (n == "weather") drawWeather(u, c, b); else if (n == "focus") drawFocus(u, c, b);
  else if (n == "clock") drawClock(u, c, b); else if (n == "conv") drawConv(u, c, b); else if (n == "pick") drawPick(u, c, b); else if (n == "dev") drawDev(u, c, b); else if (n == "dday") drawDday(u, c, b); else if (n == "home") drawHome(u, c, b); else if (n == "ring") drawRing(u, c, b);
  else if (n == "term") { double yy = header(u, c, b, tr("터미널", "Terminal"), ""), kh = BTN2_H(), ky = y + h - 12 - kh, kw = (w - 24 - 4 * 8) / 5; termDraw(u, c, x + 12, yy, w - 24, ky - 8 - yy, a); // 특수 키 다섯은 판 머리(작은 글 단추)에서 빼서 아래 한 줄에 같은 크기 단추로
    static const char* TK[5][2] = {{"Esc", "\x1b"}, {"Tab", "\t"}, {"Ctrl+C", "\x03"}, {"↑", "\x1b[A"}, {"↓", "\x1b[B"}};
    for (int i = 0; i < 5; i++) { const char* sq = TK[i][1]; btn(u, c, x + 12 + i * (kw + 8), ky, kw, kh, std::string("tk") + TK[i][0], TK[i][0], false, [sq] { termSend(sq); }, A); } }
  if (devSide) backF = nullptr;
  if (n != "setup") alertDraw(u, c, b); // 설정은 스스로(스크롤 위에)
  A = 1;
}
void appOpened(Ui& u, const std::string& s) { // 판을 열 때 새로 받아 올 것. s = 이름[:세부](세부는 화면 찍기용)
  std::string n = s.substr(0, s.find(':')), d = s.find(':') == std::string::npos ? "" : s.substr(s.find(':') + 1);
  if (u.sy.count("apps")) g_appsY = u.sy["apps"]; u.sy.clear(); if (n == "apps") { if (g_backApps) u.sy["apps"] = g_appsY; else g_appsY = 0; } g_backApps = false; // ‹ 로 서랍에 돌아오면 내려 둔 자리 그대로(맨 위로 가서 매번 다시 내렸다)
  listEdit = false; delArm.clear(); editing = nullptr; alOn = false;
  if (n != "ring" && ringOn) { alarmAt = -1; ringOn = false; ringPrev.clear(); } // 울리는 중에 다른 판을 열면(아래 막대 [앱] 등) 끈다
  if (n == "ring" && d.rfind("med:", 0) == 0) { d = d.substr(4); ringCtx = json{{"key", "a"}, {"kind", "med"}, {"msg", d.substr(d.find('|') + 1)}, {"t", "08:00"}}; ringCtxAt = now(); } // 화면 찍기: app:ring:med:오전 8시|혈압약 = 약 울림
  if (n == "ring" && !d.empty()) { size_t k = d.find('|'); ringBig = d.substr(0, k); ringSub = k == std::string::npos ? "" : d.substr(k + 1); ringMsg = ringBig.empty() ? ringSub : ringBig; if (ringBig.empty()) ringSub.clear(); ringOn = true; alarmAt = now(); } // 화면 찍기: app:ring:오전 7:00|약 먹기 · app:ring:|3분 됐어요!
  if (n == "memo") storeLoad("memo", [](const json& j) { if (j.is_array()) memos = j; });
  if (n == "todo") { if (G.empty()) storeLoad("todo", [](const json& j) { if (j.is_array()) todo = j; }); else taskLoad(); }
  if (n == "alarm") storeLoad("alarms", [](const json& j) { if (j.is_array()) alarms = j; });
  if (n == "cal") { if (!cy_) { tm t = local(); cy_ = t.tm_year + 1900; cm_ = t.tm_mon; csel = ymd(t); } calSync(u); }
  if (n == "mail") mailPoll(u);
  if (n == "drive" && !dfiles.is_array()) driveLoad(u, dqs);
  if (hmLink) homeLinkOff(); // 스마트홈 연결 QR 도 판을 떠나면 닫는다
  if (n == "music" || n == "photo") { lists(u); if (d == "share") shareOn(u); } else shareOff(); // 다른 판으로 가면 올리기도 닫는다
  if (n == "home") { hmAt = -99; hmFresh = true; hmDemo = d == "linkdemo"; hmLink = d == "link" || hmDemo; if (hmDemo) { hm = json{{"linked", false}}; share = json{{"on", true}, {"url", "http://192.168.0.24:8793/demo"}}; shareOpen = true; } else if (hmLink) shareOn(u); } // 세부(link·linkdemo)는 화면 찍기용
  if (n == "dev" && !d.empty()) { dvTool = d[0] - '0'; dvDir = 0; dvf.mode = ENG; dvf.set(d.substr(2)); } // 화면 찍기: app:dev:<도구번호>:<입력>
  if (n == "photo") { autoPhoto = false; if (!pCur) photoShow(u, 0); }
  if (n == "info" || n == "weather") { sysAt = -99; weather(u); }
  if (n == "web" && !d.empty()) browse(u, d);
  if (n == "setup") { if (d == "lock" || d == "lockgen") { u.setup["lock"] = true; lockOpen = d == "lock" ? 0 : now() + 600; if (d == "lockgen") adminSet = 1; } tabGo(u, d == "lock" ? "" : d == "lockgen" ? "safe" : d == "nethide" ? "net" : d); if (d == "lockgen") u.sy["sp"] = 1e4; if (d == "nethide") { u.selHide = true; for (char ch : std::string("Office-5F")) u.ssidF.h.key(ch); focusOn(u, &u.ssidF); } gstatSoon(); } // 화면 찍기: app:setup:lock = 잠긴 설정 · lockgen = 일반 탭의 잠금 줄(켜짐)
}
// ---- 말로 바꾸는 설정: "vol 30" "vol -20" "bri +20" "place 부산" "name 지수" "bot 콩이" "sleep 23:00" "wake 07:00"
static std::string trim(std::string v) { while (!v.empty() && isspace((unsigned char)v[0])) v.erase(0, 1); while (!v.empty() && isspace((unsigned char)v.back())) v.pop_back(); return v; }
static void setDo(Ui& u, const std::string& a) {
  std::string s = trim(a); size_t i = s.find(' '); std::string k = s.substr(0, i), v = i == std::string::npos ? "" : trim(s.substr(i + 1)); Ui* up = &u;
  auto num = [&](int cur, int lo, int hi) { int n = atoi(v.c_str()); return std::clamp(v[0] == '+' || v[0] == '-' ? cur + n : n, lo, hi); };
  if (v.empty()) return;
  if (k == "vol" && (isdigit((unsigned char)v[0]) || v[0] == '+' || v[0] == '-')) u.setup["vol"] = num(u.setup.value("vol", 100), 0, 100);
  else if (k == "bri" && (isdigit((unsigned char)v[0]) || v[0] == '+' || v[0] == '-')) u.setup["bri"] = num(u.setup.value("bri", 100), 10, 100);
  else if (k == "font" && (isdigit((unsigned char)v[0]) || v[0] == '+' || v[0] == '-')) u.setup["font"] = num(u.setup.value("font", 1), 0, 3); // 글자 크기 0~3("글자 크게 해 줘")
  else if (k == "name") u.setup["name"] = cut8(v, 60);
  else if (k == "speech") u.setup["speech"] = v == "casual" ? "casual" : "polite"; // "반말해"·"존댓말 해": 서버(srv/heart.mjs)가 정하고 계정과 맞춘다
  else if (k == "bot") { u.setup["bot"] = cut8(v, 40); u.botf.set(u.setup["bot"]); botLabel(u); }
  else if ((k == "sleep" || k == "wake") && v == "off") { u.setup.erase("sleep"); u.setup.erase("wake"); } // 잘 시간 없음(설정의 "정하지 않음"과 같음): 웹·AI 의 "밤 모드 꺼 줘"
  else if (k == "sleep" || k == "wake") { std::string hm = v == "24:00" ? "00:00" : parseHm(v); if (hm.empty()) return; u.setup[k] = hm; if (!u.setup.contains(k == "sleep" ? "wake" : "sleep")) u.setup[k == "sleep" ? "wake" : "sleep"] = k == "sleep" ? "07:00" : "23:00"; } // 둘 다 있어야 잠든다
  else if (k == "talk" && (v == "need" || v == "often" || v == "rare")) u.setup["talk"] = v; // 먼저 말 걸기(설정 › 먼저 말 걸기와 같은 값)
  else if ((k == "sub" || k == "frame" || k == "calm" || k == "h24") && (v == "true" || v == "false")) u.setup[k] = v == "true"; // 자막 · 사진 액자 · 움직임 줄이기 · 24시간
  else if (k == "off" && isdigit((unsigned char)v[0])) u.setup["off"] = std::clamp(atoi(v.c_str()), 0, 60); // 안 만지면 화면 끄기(분, 0 = 안 끔)
  else if (k == "tone" && (v == "beep" || v == "bell" || v == "soft")) u.setup["tone"] = v; // 알람 소리
  else if (k == "lang" && (v == "ko" || v == "en")) langSet(u, v); // 화면·목소리 언어
  else if (k == "dvoice" && (v == "auto" || v == "en")) u.setup["dvoice"] = v; // 말로 하는 답의 언어(웹·ESP 와 같은 setup.dvoice): en 이면 말로 물은 것에 영어로 답하고 영어 목소리로(한국어 목소리가 아직 없다, 11-22)
  else if (k == "eye" && (v == "default" || (v.size() == 7 && v[0] == '#' && v.find_first_not_of("0123456789abcdefABCDEF", 1) == std::string::npos))) { if (v == "default") u.setup.erase("eye"); else { std::string h = v; for (auto& ch : h) ch = tolower((unsigned char)ch); u.setup["eye"] = h; } } // 눈 색(웹·ESP 와 같은 setup.eye). prefs 가 칠한다
  else if (k == "place") { // 동네 이름 -> 첫 번째로 찾은 곳(설정의 지역 찾기와 같은 곳에 묻는다)
    bg([up, v] { Http r = http("GET", std::string("https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=") + acceptLang() + "&limit=1&q=" + enc(v)); json j; try { j = json::parse(r.body); } catch (...) {}
      later([up, j, v] { if (!j.is_array() || j.empty()) return say(*up, isEn() ? "I couldn't find '" + v + "'. Please pick a place in Settings." : "'" + v + "' 지역을 못 찾았어요. 설정에서 골라 주세요.", "sad");
        json p = j[0]; up->setup["loc"] = {{"name", p.value("name", v)}, {"lat", std::round(atof(p.value("lat", "0").c_str()) * 1000) / 1000}, {"lon", std::round(atof(p.value("lon", "0").c_str()) * 1000) / 1000}};
        setupSave(*up); weather(*up, true); }); });
    return;
  } else return;
  setupSave(u); prefs(u);
}
// ---- 매일 할 일: 알람 목록에 {ai:true}. "08:00 날씨 알려 주기" · "평일 07:30 …" · "주말 …" · "-단서"(지우기) · "0"(다 지우기)
static void routineDo(const std::string& a0) {
  std::string a = trim(a0); auto pre = [&](const char* w) { std::string p = w; if (strncasecmp(a.c_str(), p.c_str(), p.size())) return false; a = trim(a.substr(p.size())); return true; };
  if (a == "0") { json n = json::array(); for (auto& x : alarms) if (!x.value("ai", false)) n.push_back(x); alarms = n; }
  else if (a[0] == '-') {
    std::string k = trim(a.substr(1)); int all = 0, hit = 0; for (auto& x : alarms) if (x.value("ai", false)) { all++; hit += !k.empty() && x.value("msg", "").find(k) != std::string::npos; }
    json n = json::array(); for (auto& x : alarms) if (!(x.value("ai", false) && (hit ? x.value("msg", "").find(k) != std::string::npos : all == 1))) n.push_back(x); alarms = n; // 단서가 안 맞아도 하나뿐이면 그것
  } else {
    std::string d = pre("평일") || pre("weekdays") || pre("weekday") ? "wd" : pre("주말") || pre("weekends") || pre("weekend") ? "we" : (pre("매일") || pre("daily") || pre("every day"), ""); size_t i = a.find(' ');
    if (parseHm(a.substr(0, i)).empty() && i != std::string::npos && !parseHm(a.substr(i + 1, a.find(' ', i + 1) - i - 1)).empty()) { a = trim(a.substr(i + 1)); i = a.find(' '); } // "일요일 08:00 …"처럼 앞에 붙은 말은 버리고 매일로
    std::string hm = parseHm(a.substr(0, i)), msg = i == std::string::npos ? "" : trim(a.substr(i + 1)); if (hm.empty() || msg.empty()) return;
    for (auto& x : alarms) if (x.value("ai", false) && x.value("t", "") == hm && x.value("days", "") == d) { x["msg"] = cut8(msg, 200); x["on"] = true; storeSave("alarms", alarms); return; } // 같은 시각이면 바꾼다
    alarms.push_back({{"t", hm}, {"msg", cut8(msg, 200)}, {"on", true}, {"ai", true}, {"days", d}});
  }
  storeSave("alarms", alarms);
}
std::function<void()> appDo(Ui& u, const std::string& t, const std::string& a) { // AI 가 붙인 일 -> 화면(app.js DO + apps.js)
  Ui* up = &u;
  if (t == "open") { if (a == "welcome") { u.step = 0; u.hello0 = u.t; open(u, "welcome"); } else if (a == "web") browserOpen(u); else if (appKnown(a)) open(u, a); return nullptr; }
  if (t == "close") { open(u, ""); return nullptr; }
  if (t == "sleep") { open(u, ""); return [up] { up->brain.idle = 1e4; }; }
  if (t == "music") { if (hwHas("speaker", true)) musicDo(u, a); return nullptr; }
  if (t == "photo") { cameraShot(u); return nullptr; }
  if (t == "timer") { timerSet(u, a); return nullptr; }
  if (t == "alarm") { alarmAdd(a); return nullptr; }
  if (t == "routine") { routineDo(a); return nullptr; }
  if (t == "mailsent") { alOn = false; return nullptr; } // 말로 보냈거나 취소했으면 미리 보기 창을 닫는다
  if (t == "tasked") { taskAt = -99; return nullptr; } // 맡긴 일: 곧 목록을 받는다
  if (t == "set") { setDo(u, a); return nullptr; }
  if (t == "note") { memoAdd(a); if (u.card == "memo") storeLoad("memo", [](const json& j) { if (j.is_array()) memos = j; }); return nullptr; }
  if (t == "todo") { todoDo(u, a); return nullptr; }
  if (t == "event") { calDo(u, a); return nullptr; }
  if (t == "drive") { driveDo(u, a); return nullptr; }
  if (t == "search") { browse(u, a); return nullptr; }
  if (t == "run") { open(u, "term"); return nullptr; }
  if (t == "read") { if (!pages.empty()) open(u, "web"); return nullptr; }
  if (t == "mail") { open(u, "mail"); return nullptr; }
  return nullptr;
}
// ---- 맡긴 일(서버 agent.mjs): 10초마다 목록을 받아, 끝났거나 멈춘 일을 말로 알린다
static void taskTick(Ui& u) {
  bool live = false; for (auto& t : tasks) live |= t.value("status", "") == "run" || t.value("status", "") == "wait";
  if (taskBusy || now() - taskAt < (live ? 5 : 15)) return; taskAt = now(); taskBusy = true; Ui* up = &u;
  bg([up] { Http r = http("GET", "/api/tasks"); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, j] { taskBusy = false; if (!j.is_array()) return; tasks = j; Ui& u = *up;
      for (auto& t : tasks) { std::string st = t.value("status", ""); if (t.value("seen", true) || (st != "done" && st != "fail" && st != "ask")) continue;
        if (u.talking || Voice::listening() || u.card == "welcome") return; // 말하는 중이면 다음에
        std::string id = t.value("id", ""), msg = t.value("result", ""); bg([id] { http("POST", "/api/tasks", json{{"seen", id}}.dump(-1, ' ', false, json::error_handler_t::replace)); }); t["seen"] = true;
        u.brain.event("pet"); u.still = 0; remember(u, "assistant", msg); if (st == "ask") open(u, "term"); say(u, msg, st == "done" ? "proud" : st == "ask" ? "curious" : "sad"); return; } }); });
}
void appResult(Ui& u, const std::string& t, const json& r) {
  if ((t == "send" || t == "reply") && r.contains("draft") && r["draft"].is_object()) { // 보내기 전에 미리 보기: [보내기]를 누르거나 "응, 보내"라고 해야 간다
    json d = r["draft"]; std::string b = d.value("body", ""); if (ulen(b) > 220) { size_t k = 0; for (int n = 0; k < b.size() && n < 220; n++) { unsigned char ch = b[k]; k += ch < 0x80 ? 1 : ch < 0xE0 ? 2 : ch < 0xF0 ? 3 : 4; } b = b.substr(0, k) + "…"; }
    Ui* up = &u; std::string id = d.value("id", "");
    alert(u, {tr("메일 보낼까요?", "Send this email?"), trs("받는 사람: ", "To: ") + (d.value("name", "").empty() ? d.value("to", "") : d.value("name", "") + " <" + d.value("to", "") + ">") + trs("\n제목: ", "\nSubject: ") + d.value("subject", "") + "\n\n" + b, tr("보내기", "Send"), false, nullptr,
      [up, id] { bg([up, id] { Http s = http("POST", "/api/mailsend", json{{"id", id}}.dump(-1, ' ', false, json::error_handler_t::replace)); json k; try { k = json::parse(s.body); } catch (...) {}
        later([up, s, k] { if (s.code == 200 && k.contains("text")) { remember(*up, "assistant", k["text"]); say(*up, k["text"], "happy"); } else say(*up, friendly(s), "sad"); }); }); }});
  }
  if (t == "doc" && r.contains("read")) reading = r["read"];
  if ((t == "memo" || t == "save") && u.card == "drive") driveLoad(u, dqs); // 메모·저장 뒤 드라이브 판이 열려 있으면 새로
}
std::string appFast(Ui& u, const std::string& q) { // 문서를 한 단락씩: "계속"이라고 할 때마다
  if (!reading.is_object() || q.size() > 30) return "";
  std::string ql = q; for (auto& ch : ql) ch = tolower((unsigned char)ch);
  for (auto w : {"계속", "이어서", "다음", "continue", "go on", "keep going", "keep reading", "next"}) if (ql.find(w) != std::string::npos) {
    int i = reading.value("i", 0); json& p = reading["paras"]; if (!p.is_array() || i >= int(p.size())) { reading = nullptr; return ""; }
    std::string t = p[i]; reading["i"] = i + 1; if (i + 1 >= int(p.size())) { reading = nullptr; t += tr(" … 끝까지 읽었어요.", " … That's the end."); } return t;
  }
  return "";
}
json appState(Ui& u) { // AI 에게 알려 줄 화면 상태(srv/chat.mjs ctx)
  json o = {{"card", u.card.empty() ? json(nullptr) : json(u.card)}, {"name", u.setup.value("name", "")}, {"bot", u.setup.value("bot", "")}, {"place", loc(u).value("name", tr("서울", "Seoul"))}, {"vol", u.setup.value("vol", 100)}, {"bri", u.setup.value("bri", 100)}, {"lang", isEn() ? "en" : "ko"}};
  if (!hwHas("speaker", true)) o["vol"] = nullptr; // 스피커가 없으면 소리 크기는 없는 값
  if (!pages.empty()) { o["page"] = pages.back().title; o["url"] = pages.back().url; }
  if (wx.ok) { std::string f = wxText(u); // 예보까지: "내일 비 와?" "우산 챙겨?"
    if (!wx.hr.empty()) { f += isEn() ? " · Hourly from now (hour, temp, rain chance):" : " · 앞으로 시간별(시 기온 비 확률):"; for (size_t i = 0; i < wx.hr.size(); i++) f += (i ? ", " : " ") + std::to_string(wx.hr[i][0]) + trs("시 ", ":00 ") + std::to_string(wx.hr[i][1]) + "° " + std::to_string(wx.hr[i][3]) + "%"; }
    if (wx.days.size() > 1) { f += isEn() ? " · Coming days:" : " · 며칠:"; for (size_t i = 1; i < wx.days.size() && i < 5; i++) { auto& d = wx.days[i]; tm dt = dayOf(d.d);
      f += (i > 1 ? ", " : " ") + (i == 1 ? trs("내일", "tomorrow") : i == 2 ? trs("모레", "the day after tomorrow") : std::to_string(dt.tm_mon + 1) + "/" + std::to_string(dt.tm_mday)) + "(" + WD[dt.tm_wday] + ") " + std::to_string(d.lo) + "~" + std::to_string(d.hi) + "° " + wxDesc(d.code) + trs(" 비 ", " rain ") + std::to_string(d.pop) + "%"; } }
    o["weather"] = f; }
  o["tracks"] = tracks.size(); o["playing"] = music::playing(); o["track"] = ti >= 0 && ti < int(tracks.size()) ? tracks[ti] : "";
  std::string s; for (auto& t : timerList()) { if (t.contains("pause")) { s += (s.empty() ? "" : ", ") + std::string(isEn() ? "\"" + t.value("msg", "") + "\" (paused)" : "\"" + t.value("msg", "") + "\" (멈춤)"); continue; } long long left = (t["at"].get<long long>() - nowMs()) / 1000; std::string tm_ = t.value("msg", ""); s += (s.empty() ? "" : ", ") + (isEn() ? (left >= 86400 ? "\"" + tm_ + "\" on " + whenK(t["at"]) : "\"" + tm_ + "\" at " + clockK(local(t["at"])) + " (" + std::to_string(left / 60) + " min " + std::to_string(left % 60) + " sec left)")
      : left >= 86400 ? whenK(t["at"]) + "에 \"" + tm_ + "\"" : clockK(local(t["at"])) + "에 \"" + tm_ + "\" (" + std::to_string(left / 60) + "분 " + std::to_string(left % 60) + "초 남음)"); } o["timers"] = s;
  s.clear(); for (auto& a : alarms) if (a.value("on", true)) s += (s.empty() ? "" : ", ") + std::string(a.value("days", "") == "wd" ? tr("평일 ", "weekdays ") : a.value("days", "") == "we" ? tr("주말 ", "weekends ") : a.value("days", "") == "1" ? tr("한 번 ", "once ") : tr("매일 ", "daily ")) + a.value("t", "") + (a.value("ai", false) ? tr(" [로봇이 할 일]", " [robot task]") : "") + (a.value("msg", "").empty() ? "" : " " + a.value("msg", "")); o["alarm"] = s;
  s.clear(); for (size_t i = 0; i < memos.size() && i < 5; i++) s += (i ? " / " : "") + memos[i].value("t", ""); o["memo"] = s;
  s.clear(); for (auto& i : tl()) if (i.value("t", "") != "") s += (s.empty() ? "" : ", ") + std::string(i.value("done", false) ? tr("(끝남) ", "(done) ") : "") + i.value("t", ""); o["todo"] = s;
  std::string today = ymd(local()), end = addDays(today, 14); std::vector<json> ev; for (auto& e : G.empty() ? cal : gsoon) if (e.value("d", "") >= today && e.value("d", "") <= end) ev.push_back(e);
  std::sort(ev.begin(), ev.end(), [](auto& a, auto& b) { return ekey(a) < ekey(b); });
  s.clear(); for (auto& e : ev) { std::string d = e.value("d", ""); s += (s.empty() ? "" : ", ") + d.substr(5) + "(" + WD[dayOf(d).tm_wday] + ")" + (e.value("t", "").empty() ? "" : " " + e.value("t", "")) + " " + e.value("title", ""); } o["cal"] = s;
  if (!G.empty()) { s.clear(); for (size_t i = 0; i < mails.size() && i < 5; i++) s += (i ? ", " : "") + who(mails[i].value("from", "")) + " \"" + mails[i].value("subject", "") + "\" (" + when(mails[i].value("at", 0LL)) + ")"; o["mail"] = mails.empty() ? tr("없음", "none") : isEn() ? std::to_string(mailN) + " unread — recent: " + s : std::to_string(mailN) + "통 — 최근 " + s; }
  else if (GI.contains("url")) o["mail"] = tr("모름 — 구글이 연결 안 됨(설정에서 연결)", "unknown — Google isn't linked (link it in Settings)");
  s.clear(); if (dfiles.is_array() && !dfiles.empty()) { s = (dqs.empty() ? std::string(tr("최근 파일", "Recent files")) : isEn() ? "Results for \"" + dqs + "\"" : "\"" + dqs + "\" 찾은 것") + ": "; for (size_t i = 0; i < dfiles.size() && i < 5; i++) s += (i ? ", " : "") + std::to_string(i + 1) + ". " + dfiles[i].value("name", "") + "(" + dkind(dfiles[i].value("mimeType", "")) + ")"; }
  if (reading.is_object()) s += (s.empty() ? "" : " / ") + (isEn() ? "reading \"" + reading.value("name", "") + "\" aloud (paragraph " + std::to_string(reading.value("i", 0)) + "/" + std::to_string(reading["paras"].size()) + ")"
                                                          : "\"" + reading.value("name", "") + "\" 소리 내어 읽는 중(" + std::to_string(reading.value("i", 0)) + "/" + std::to_string(reading["paras"].size()) + "단락)");
  o["drive"] = s; o["google"] = !G.empty() ? G + tr(" 연결됨", " (linked)") : GI.contains("url") ? tr("연결 안 됨(설정에서 연결)", "not linked (link it in Settings)") : "";
  return o;
}

// ---- 잠: 설정한 시각에 자고 일어난다. 자는 동안 온 메일은 모았다가 아침 인사 때
static bool night(Ui& u) { std::string s = u.setup.value("sleep", ""), w = u.setup.value("wake", ""), t = hhmm(local()); return !s.empty() && !w.empty() && s != w && (s < w ? t >= s && t < w : t >= s || t < w); }
static void morning(Ui& u) { // 아침 인사: 이름 + 날씨 + 오늘 일정 + 밤사이 메일
  u.brain.event("pet"); std::string today = ymd(local()), n = u.setup.value("name", ""); std::vector<json> ev; for (auto& e : G.empty() ? cal : gsoon) if (e.value("d", "") == today) ev.push_back(e);
  std::sort(ev.begin(), ev.end(), [](auto& a, auto& b) { return ekey(a) < ekey(b); });
  bool en = isEn(); std::string s = en ? "Good morning" + (n.empty() ? "" : ", " + n) + "!" : "좋은 아침이에요" + (n.empty() ? "" : ", " + n + "님") + "!";
  if (wx.ok) s += en ? " Weather in " + loc(u).value("name", "Seoul") + " today: " + wx.d + ", high of " + std::to_string(wx.hi) + "°C." : " 오늘 " + loc(u).value("name", "서울") + " 날씨는 " + wx.d + ", 최고 " + std::to_string(wx.hi) + "도예요.";
  if (ev.empty()) s += tr(" 오늘은 일정이 없어요.", " You have nothing on your calendar today."); else { s += en ? " You have " + std::to_string(ev.size()) + " " + pl(ev.size(), "event", "events") + " today: " : " 오늘 일정은 " + std::to_string(ev.size()) + "개 있어요. "; for (size_t i = 0; i < ev.size() && i < 3; i++) s += (i ? ", " : "") + (ev[i].value("t", "").empty() ? "" : kt(ev[i]["t"]) + " ") + ev[i].value("title", ""); s += ev.size() > 3 ? tr(" 등.", " and more.") : "."; }
  if (nightMail) s += en ? " You got " + std::to_string(nightMail) + " new " + pl(nightMail, "email", "emails") + " overnight." : " 밤사이 메일이 " + std::to_string(nightMail) + "통 왔어요.";
  nightMail = 0; Ui* up = &u; after(1.5, [up, s] { say(*up, s, "happy"); });
}
static void gchanged(Ui& u) { gtasks = nullptr; terr.clear(); gmon = json::array(); gmonK.clear(); gsoon = json::array(); rungInit = false; mails = json::array(); mailSeen0 = false; dfiles = nullptr; dqs.clear(); reading = nullptr;
  if (G.empty()) return; calSync(u); taskLoad(); mailPoll(u); }

// 맞추기(기기 서버 srv/sync.mjs, 30초마다)로 계정에서 온 목록: 폰·웹·기기 Lumi 에서 넣은 알람·타이머·일정을 다시 읽는다(5초마다 파일 때만 본다).
// 전엔 켤 때 한 번만 읽어서 웹에서 넣은 알람이 다시 켤 때까지 안 울렸고, 로봇이 울린 뒤 옛 목록을 저장하며 웹에서 넣은 것을 지웠다
static json stamps; static double stampAt = -99; static bool stampBusy = false;
// 맞추기로 바뀐 설정(웹·폰·AI 가 바꿈, 11-22 한몸): 켤 때 읽은 것처럼 받아들인다. 전엔 켤 때 한 번만 읽어서 웹에서 바꾼 글자 크기·잘 시간·이름·눈 색이 화면에 안 보였고,
// 화면이 다음에 저장할 때(소리만 바꿔도) 옛 설정으로 덮어써 웹에서까지 되돌아갔다. storeLoad 는 그사이 화면이 저장했으면 버린다(화면에서 방금 고친 것이 이긴다)
static void setupTake(Ui& u, const json& j) {
  if (!u.setupOk || !j.is_object() || j.empty() || j == u.setup) return;
  try { json was = u.setup; u.setup = j;
    if (was.value("done", false) && !j.contains("done")) u.setup["done"] = true; // 처음 설정을 다시 묻지 않는다
    std::string l = j.contains("lang") && j["lang"].is_string() ? j["lang"].get<std::string>() : ""; if ((l == "ko" || l == "en") && l != (isEn() ? "en" : "ko")) langSet(u, l);
    if (u.focus != &u.name && j.contains("name") && j["name"].is_string()) u.name.set(j["name"].get<std::string>());
    if (u.focus != &u.botf && j.contains("bot") && j["bot"].is_string()) u.botf.set(j["bot"].get<std::string>());
    botLabel(u); prefs(u); if (was.value("loc", json()) != u.setup.value("loc", json())) weather(u, true);
  } catch (const std::exception& x) { fprintf(stderr, "setupTake: %s\n", x.what()); }
}
static void stampPoll(Ui& u) {
  if (stampBusy || now() - stampAt < 5) return; stampBusy = true; stampAt = now(); Ui* up = &u;
  bg([up] { Http r = http("GET", "/api/data/stamp"); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j] { stampBusy = false; if (r.code != 200 || !j.is_object()) return; json was = stamps; stamps = j; if (!was.is_object()) return; // 처음엔 때만 기억(켤 때 읽었다)
      auto ch = [&](const char* n) { return j.value(n, 0LL) != was.value(n, 0LL); };
      if (ch("timers")) storeLoad("timers", [](const json& l) { if (l.is_array()) { timers = json::array(); for (auto& t : l) if (t.value("at", 0LL) > nowMs() - 5000) timers.push_back(t); } });
      if (ch("alarms")) storeLoad("alarms", [](const json& l) { if (l.is_array()) alarms = l; });
      if (ch("setup")) storeLoad("setup", [up](const json& l) { setupTake(*up, l); });
      if (ch("cal")) storeLoad("cal", [](const json& l) { if (l.is_array()) { cal = l; long long n = nowMs(); for (auto& e : cal) if (e.value("t", "") != "" && localMs(e["d"], e["t"]) <= n - 600000) rung.insert(ekey(e) + e.value("title", "")); } }); // 10분 넘게 지난 건 울린 것으로
    }); });
}
// ---- 한몸(서버 srv/link.mjs): 계정(웹 ai.avenpa.com)이 이 로봇을 다룬다. 서버가 먼저 말을 걸 길이 없어서 0.5초마다 묻는다: 제 상태(듣는 중·말하는 중·소리·밝기)를 알리고 쌓인 명령을 받아 간다.
// 명령: face(표정 몇 초) look(그쪽 보기) vol·bri(설정과 같은 값) set(설정 하나: k·v, setDo 와 같은 키) talk(듣기 시작) say(말하기) web(웹 대화 중 눈: typing·thinking·reply·idle, 글 없이 눈만). 하던 대화·알람·처음 설정은 끊지 않는다
static double linkAt = -99, webEnd = 0, pendT = 0; static bool linkBusy = false, linkOn = false; static std::shared_ptr<Clip> webClip; static json pendSay;
static bool linkFree(Ui& u) { return !Voice::listening() && !u.talking && !ringOn && u.card.empty(); } // 대화·알람·열린 앱은 끊지 않는다. 혼자 하는 잔동작(두리번)은 덮는다: 전엔 그 2초 동안 온 명령을 버리고 웹엔 'true' 였다
static void linkWake(Ui& u) { u.still = 0; u.brain.idle = 0; } // 잠든 눈·꺼진 화면을 깨운다: 전엔 혼자 5분이면 눈이 잠들어 웹 메시지를 다 버렸고 10분이면 화면이 꺼져 있었다(평소 거의 안 보임)
static void webHold(Ui& u, const std::string& ex, double secs) { webClip = u.brain.hold(ex); webEnd = now() + secs; }
static void webRelease(Ui& u) { if (webClip && u.brain.clip == webClip) u.brain.clip = nullptr; webClip = nullptr; }
static void linkSay(Ui& u, const json& c) { std::string m = c.value("mood", "neutral"); say(u, c.value("text", ""), isExpr(m) ? m : "neutral"); }
static bool sayOk(Ui& u) { return !Voice::listening() && !ringOn && u.card != "welcome" && !u.talking; }
static void linkDo(Ui& u, const json& c) {
  std::string t = c.value("t", "");
  if (t == "vol") setDo(u, "vol " + std::to_string(c.value("v", 100)));
  else if (t == "bri") setDo(u, "bri " + std::to_string(c.value("v", 100)));
  else if (t == "set") { // 웹·AI 가 바꾸는 설정(srv/link.mjs SETS 와 같은 키), 화면에서 고칠 때와 같은 길(setDo -> 저장). 설정을 아직 못 읽었으면 안 한다(빈 설정을 저장해 다 지우지 않게)
    static const std::set<std::string> K = {"font", "off", "calm", "h24", "frame", "sub", "lang", "tone", "speech", "talk", "bot", "name", "sleep", "wake", "eye", "place", "dvoice"};
    std::string k = c.value("k", ""); if (!u.setupOk || !u.setup.is_object() || !K.count(k) || !c.contains("v")) return;
    const json& v = c["v"]; setDo(u, k + " " + (v.is_string() ? v.get<std::string>() : v.dump())); }
  else if (t == "talk") { if (Voice::listening() || u.talking || ringOn || u.card == "welcome" || !hwHas("mic", false)) return; webRelease(u); if (!u.card.empty()) open(u, ""); talkNow(u); }
  else if (t == "say") { if (sayOk(u)) { webRelease(u); linkSay(u, c); } else { pendSay = c; pendT = now() + 30; } } // 지금 말하는 중이면 끝난 뒤(30초 안에)
  else if (t == "face") { std::string x = c.value("x", ""); if (isExpr(x) && linkFree(u)) { linkWake(u); webHold(u, x, 8); } } // 시킨 것: 잘 시간에도
  else if (t == "look") { if (linkFree(u)) { linkWake(u); webHold(u, "look:" + std::to_string(c.value("x", 0)) + ":" + std::to_string(c.value("y", 0)), 8); } }
  else if (t == "web") {
    std::string w = c.value("what", "");
    if (w == "idle") { webRelease(u); return; }
    if (!linkFree(u) || u.night) return; // 잘 시간엔 웹에서 써도 깨우지 않는다
    linkWake(u);
    if (w == "typing") webHold(u, "listen", 6); // 웹에서 쓰는 중: 귀 기울임(다시 오면 연장)
    else if (w == "thinking") webHold(u, "think", 60);
    else if (w == "reply") { std::string m = c.value("mood", "smile"); webHold(u, isExpr(m) ? m : "smile", 4); } // 답 글은 안 온다(개인정보): 눈만
  }
}
static void linkTick(Ui& u) {
  if (webClip && (u.brain.clip != webClip || now() > webEnd)) webRelease(u); // 내가 건 눈이 끝났거나 다른 눈이 들어옴
  if (pendT > 0 && sayOk(u)) { pendT = 0; json c = pendSay; linkSay(u, c); } else if (pendT > 0 && now() > pendT) pendT = 0;
  double every = linkOn ? 0.5 : 5; if (linkBusy || now() - linkAt < every) return; linkBusy = true; linkAt = now();
  std::string s = Voice::listening() ? "listening" : u.talking ? "speaking" : "idle";
  std::string q = "/api/link/poll?s=" + s + "&vol=" + (hwHas("speaker", true) ? std::to_string(u.setup.value("vol", 100)) : std::string("null")) + "&bri=" + std::to_string(u.setup.value("bri", 100)) + (u.card.empty() ? "" : "&app=1") + (u.offA > 0.5 || u.brain.asleep() ? "&dark=1" : ""); Ui* up = &u; // app·dark: 웹이 눈을 못 바꾸는 까닭을 바르게 말하게(srv/link.mjs)
  bg([up, q] { Http r = http("GET", q); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j] { linkBusy = false; linkOn = r.code == 200 && j.is_object() && j.value("on", false); if (!linkOn || !j.contains("cmds") || !j["cmds"].is_array()) return; for (auto& c : j["cmds"]) if (c.is_object()) linkDo(*up, c); }); });
}
void appTick(Ui& u, double dt) { // 화면 스레드에서 매 프레임
  static bool started = false; static double sec = 0; static int wasNight = -1;
  if (lockOpen > 0 && u.card.empty()) lockOpen = 0; // 설정 잠금: 얼굴로 돌아가면 다시 잠근다
  if (!started) { started = true; // 켜질 때 한 번
    storeLoad("timers", [](const json& j) { if (j.is_array()) { timers = json::array(); for (auto& t : j) if (t.value("at", 0LL) > nowMs()) timers.push_back(t); } });
    storeLoad("alarms", [](const json& j) { if (j.is_array()) alarms = j; }); storeLoad("memo", [](const json& j) { if (j.is_array()) memos = j; });
    storeLoad("todo", [](const json& j) { if (j.is_array()) todo = j; });
    storeLoad("cal", [](const json& j) { if (j.is_array()) { cal = j; long long n = nowMs(); for (auto& e : cal) if (e.value("t", "") != "" && localMs(e["d"], e["t"]) <= n) rung.insert(ekey(e) + e.value("title", "")); } });
    lists(u); prefs(u); Ui* up = &u; music::onEnd([up] { playAt(*up, rep1 ? ti : nextI()); });
    hwLoad(); extApps(); // 설치한 앱 목록을 미리 읽어 둔다: 서랍을 처음 여는 순간(열리는 움직임 중)에 폴더·apt 기록을 읽느라 멈칫하지 않게
  }
  for (size_t i = 0; i < soon.size();) if (now() >= soon[i].first) { auto f = soon[i].second; soon.erase(soon.begin() + i); f(); } else i++;
  if (u.card == "photo") { if (pLoad < 0 && !photos.empty() && (!pCur || (!pStop && now() - pAt > 8))) photoShow(u, pCur ? pi + 1 : 0); } // 8초마다 다음(목록이 늦게 와도 첫 장)
  else if (autoPhoto) autoPhoto = false;
  if ((sec += dt) < 0.25) return; sec = 0; termIdle(u); hwLoad(); // 아래는 1초에 네 번이면 된다
  if (wx.ok) wx.d = wxDesc(wx.code); // 언어가 바뀌면 날씨 말도 따라 바뀐다
  weather(u); focusTick(u); taskTick(u);
  { static std::string prepDay; tm t0 = local(); std::string d0 = ymd(t0), sl = u.setup.value("sleep", "23:00"); int pm = std::min(20 * 60, (atoi(sl.c_str()) * 60 + atoi(sl.c_str() + 3) + 1440 - 120) % 1440); // 내일 준비: 저녁 8시(잘 시간 2시간 전이 더 이르면 그때) 하루 한 번
    if (prepDay != d0 && t0.tm_hour * 60 + t0.tm_min >= pm && t0.tm_hour * 60 + t0.tm_min < pm + 60) { prepDay = d0; thinkWhy = tr("내일 준비: 내일 일정·날씨를 보고 필요한 게 있는지", "Prep for tomorrow: look at tomorrow's schedule and weather for anything to take care of"); } }
  if (now() - gAt > (u.card == "setup" || u.card == "welcome" ? 3 : 60)) gstat(u); // 설정·처음 설정(QR)이 떠 있으면 3초마다
  if (now() - tsAt > (termsNeed(u) ? 15 : 60)) termsLoad(u); // 동의 상태: 1분마다(서버가 www 에서 새 버전을 받아 오면 곧 동의 판이 뜬다)
  if (!G.empty() && now() - mailAt > 120) mailPoll(u);
  stampPoll(u); linkTick(u);
  long long n = nowMs(); tm t = local(); std::string hm = hhmm(t), day = ymd(t);
  for (size_t i = 0; i < timers.size(); i++) if (timers[i].value("at", 0LL) <= n && !timers[i].contains("pause")) { std::string m = timers[i].value("msg", tr("시간 됐어요!", "Time's up!")), ag = timers[i].value("again", "");
    long long at = timers[i].value("at", 0LL); json c = {{"key", "t" + std::to_string(at)}, {"kind", ag == "med" ? "med" : "timer"}, {"msg", m == tr("시간 됐어요!", "Time's up!") || m == tr("다시 알림", "Reminder") ? "" : m}, {"at", at}}; // 울림 이름은 계정과 같게(t + 시각)
    if (!ag.empty()) c["again"] = ag; if (ag == "med" && !timers[i].value("t", "").empty()) c["t"] = timers[i]["t"]; // "10분만" 뒤 다시: 그 약으로(먹었어 하면 그 시각 약에 적힌다)
    timers.erase(timers.begin() + i); storeSave("timers", timers); ring(u, m, "", "", c); break; }
  for (auto& a : alarms) if (a.value("on", true) && a.value("t", "") == hm && a.value("last", "") != day && (a.value("days", "") == "" || a.value("days", "") == "1" || (a.value("days", "") == "we") == (t.tm_wday % 6 == 0))) { // 매일·평일·주말·한 번
    a["last"] = day; if (a.value("days", "") == "1") a["on"] = false; storeSave("alarms", alarms); // 한 번: 울리고 끈다(다시 켜면 다음 그 시각에 또 한 번) u.brain.event("pet");
    if (a.value("ai", false)) { std::string d = a.value("days", ""), q = isEn() ? "(" + std::string(d == "wd" ? "Weekday" : d == "we" ? "Weekend" : "Daily") + " " + a.value("t", "") + " routine) " + a.value("msg", "") : "(" + std::string(d == "wd" ? "평일" : d == "we" ? "주말" : "매일") + " " + a.value("t", "") + "에 하기로 한 일) " + a.value("msg", ""); // 매일 할 일: 부탁받은 것처럼 AI 가 한다
      u.still = 0; Ui* up = &u; after(0.2, [up, q] { ask(*up, q, false); }); continue; }
    json c = {{"key", "a" + kstDay() + a.value("t", "") + a.value("msg", "")}, {"kind", a.value("med", false) ? "med" : "alarm"}, {"msg", a.value("msg", "")}, {"t", a.value("t", "")}, {"at", n}}; // 약 알람은 약으로(먹었어요 단추·약 기록)
    ring(u, isEn() ? nmS(u, "Alarm! " + kt(a.value("t", "")) + (a.value("msg", "").empty() ? "" : ", " + a.value("msg", ""))) : nm(u) + "알람이에요. " + kt(a.value("t", "")) + (a.value("msg", "").empty() ? "" : ", " + a.value("msg", "")) + ".", kt(a.value("t", "")), a.value("msg", ""), c);
  }
  if (alarmAt > 0) { if (now() - alarmAt > 120) alarmAt = -1; else if (now() > alarmNext && !u.talking && !Voice::listening()) { alarmNext = now() + 5; if (hwHas("speaker", true)) chime(tone(u)); medDone(u); } } // 소리는 5초마다 2분까지(판은 끌 때까지 남는다). 말하거나 대답을 듣는 동안은 쉰다(종소리가 말을 덮고, 마이크에 들어갔다). 약은 다른 데서 먹었다고 했으면 끈다
  for (auto& e : G.empty() ? cal : gsoon) { // 일정 시각(10분 넘게 지난 건 조용히: 기기가 꺼져 있었다)
    if (e.value("t", "").empty()) continue; std::string k = G.empty() ? ekey(e) + e.value("title", "") : e.value("id", "") + e.value("d", ""); long long at = localMs(e["d"], e["t"]);
    if (at > n && at - n <= 600000 && (G.empty() || rungInit) && rung10.insert(k).second && at - n > 300000) ring(u, isEn() ? e.value("title", "") + " starts in 10 minutes." : "10분 뒤에 " + e.value("title", "") + " 일정이 있어요."); // 10분 전 알림(켤 때 5분도 안 남았으면 시각에만)
    if (at > n || rung.count(k) || (!G.empty() && !rungInit)) continue; rung.insert(k); if (n - at < 600000) ring(u, isEn() ? "It's time for " + e.value("title", "") + "!" : e.value("title", "") + " 시간이에요!", "", "", json{{"key", "e" + e.value("d", "") + e.value("t", "") + e.value("title", "")}, {"kind", "event"}, {"msg", e.value("title", "")}, {"t", e.value("t", "")}, {"at", at}});
  }
  int nt = night(u); u.night = nt; if (wasNight < 0 || !u.setup.value("done", false)) wasNight = nt; // 켤 때·처음 설정 중엔 지금 상태만 기억: 밤에 설정하다 잘 시간 칸이 채워지면 "잘 자요"가 설정 판을 닫아 끝내지도 못하고 막대도 없는 얼굴에 갇혔다(18차). 설정을 마친 그 밤엔 바로 재우지 않는다
  else if (nt != wasNight) { wasNight = nt; Ui* up = &u; if (nt) { say(u, nmS(u, tr("잘 자요!", "Good night!")), "sleepy", [up] { open(*up, ""); up->brain.idle = 1e4; }); bg([] { http("POST", "/api/think", json{{"why", "night"}, {"lang", isEn() ? "en" : "ko"}}.dump(-1, ' ', false, json::error_handler_t::replace)); }); } else morning(u); } // 잘 시간엔 하루 정리(기억 고르기 + 생각 일기)
  if (!u.card.empty() && u.card != "photo" && u.card != "welcome" && u.still > 600 && !u.talking && !Voice::listening()) { u.still = 0; open(u, ""); } // 10분 안 만진 판은 닫는다(밝은 판이 한자리에 오래 남으면 번인). 액자는 그대로
  { std::string l = u.hist.empty() ? "" : u.hist.back().value("content", ""); if (l != talkLast) { talkLast = l; talkAt = now(); } } // 대화가 끝나고 2분 뒤 한 번 생각(약속·살 것 적기)
  if (talkAt > 0 && now() - talkAt > 120 && !u.talking && !Voice::listening()) { talkAt = 0; if (thinkWhy.empty()) thinkWhy = tr("대화가 끝남", "Conversation ended"); }
  if (!nt && (u.card.empty() || u.card == "photo") && !u.talking && !Voice::listening() && !u.focus && !u.brain.asleep() && !thinkBusy && now() - thinkAt > (thinkWhy.empty() ? 600 : 90)) { // 혼자 생각하기: 10분마다, 일이 생기면 바로. 무엇을 할지·말할지는 서버가
    thinkAt = now(); thinkBusy = true; Ui* up = &u; json b = {{"ui", appState(u)}, {"still", u.still}, {"why", thinkWhy}, {"talk", u.setup.value("talk", "need")}, {"lang", isEn() ? "en" : "ko"}}; thinkWhy.clear();
    bg([up, b] { Http r = http("POST", "/api/think", b.dump(-1, ' ', false, json::error_handler_t::replace)); json k; try { k = json::parse(r.body); } catch (...) {}
      later([up, r, k] { thinkBusy = false; Ui& u = *up; if (r.code != 200 || !k.is_object()) return; if (k.contains("mood") && k["mood"].is_string()) u.brain.base = k["mood"];
        for (auto& a : k.value("acts", json::array())) if (a.is_object()) if (auto f = appDo(u, a.value("type", ""), a.value("arg", ""))) f();
        if (k.contains("text") && !u.talking && !Voice::listening()) { std::string t = k["text"]; remember(u, "assistant", t); talkLast = t; say(u, t, k.value("emo", "happy")); } }); }); // 제 말로 "대화 끝" 생각이 또 돌지 않게
  }
  if (u.card.empty() && u.still > 120 && !u.talking && !Voice::listening() && !photos.empty() && !nt && t.tm_hour >= 7 && t.tm_hour < 22 && u.focus == nullptr && u.setup.value("frame", true)) { autoPhoto = true; u.still = 0; open(u, "photo"); autoPhoto = true; } // 가만히 두면 액자로
}
double appNext(Ui& u) { // 판 내용이 다음에 바뀌는 시각. 받는 결과는 runLater 가, 누름은 입력이 다시 그리게 하니 여기선 시간으로 바뀌는 것만
  double t = now(), never = t + 1e9; const std::string& d = u.drawn;
  if (t - tabAt < 0.3 || (alOn && t - alAt < 0.22) || t - alOff < 0.2 || t < animUntil) return t; // 탭 넘기는 중 · 알림 창이 뜨거나 사라지는 중 · 스위치·탭 칸이 움직이는 중
  if (d == "ring") return alarmAt > 0 ? t + 0.05 : never; // 울리는 동안 종이 움직인다
  if (d == "focus") return fRun ? t + 0.25 : never;
  if (d == "clock") return t + 1; if (d == "pick") return pkUntil > 0 ? t + 0.06 : never; if (d == "conv" || d == "dday" || d == "dev") return shareOpen ? t + 1 : never;
  if (d == "apps" || d == "calc" || d == "weather" || d == "memo" || d == "todo" || d == "cal" || d == "alarm" || d == "mail" || d == "drive" || d == "web" || d == "setup" || d == "term") return shareOpen ? t + 1 : never;
  if (d == "timer") { if (swRun) return t; for (auto& x : timers) if (!x.contains("pause")) return t + 0.1; return never; } // 스톱워치는 0.1초 자리까지 보여서 계속. 멈춘 타이머만 있으면 그대로
  if (d == "welcome") return never; // 처음 설정: 바뀌는 것(찾은 Wi‑Fi·QR)은 받는 결과(runLater)가 깨운다. 첫 장 인사는 ui.cpp 가 따로(hiCap). 전에는 '모르는 판'이라 늘 그렸다(쉬는 CPU 55~68%, 14차)
  if (d == "info") return t + 1 - std::fmod(nowMs() / 1000.0, 1.0); // 시계: 다음 초에
  if (d == "home") return t + 1; // 5초마다 상태를 다시 읽는다(벽 스위치로 켠 불도 보이게)
  if (d == "music") return shareOpen ? t + 1 : music::playing() ? t + 0.25 : never;
  if (d == "photo") return shareOpen ? t + 1 : pOld && pFade < 0.99 ? t : never; // 넘기는 페이드 동안만
  return t; // 모르는 판(설치한 앱 등): 늘 그린다
}
void appFace(Ui& u, cairo_t* c, double a) { // 얼굴 위 가장 가까운 타이머
  auto l = timerList(); while (!l.empty() && l.back()["at"].get<long long>() - nowMs() >= 864e5) l.pop_back(); bool fc = l.empty() && fRun; // 며칠 뒤 알림은 칩에 안 띄운다
  if (l.empty() && !fc && a >= 0.05) for (auto& t : tasks) if (t.value("status", "") == "run") { // 맡긴 일 하는 중: "일하는 중 · 부산 여행 계획 3/10"
    std::string g = t.value("goal", ""); if (ulen(g) > 40) { size_t k = 0; for (int n = 0; k < g.size() && n < 40; n++) { unsigned char ch = g[k]; k += ch < 0x80 ? 1 : ch < 0xE0 ? 2 : ch < 0xF0 ? 3 : 4; } g = g.substr(0, k) + "…"; }
    std::string s = trs("일하는 중  ", "Working  ") + g + " " + std::to_string(t.value("step", 0)) + "/" + std::to_string(t.value("max", 10)); double mw = u.W * 0.86 - 28; Txt tx(c, s, 15, 500, -0.01, mw); pango_layout_set_height(tx.l, -2); pango_layout_set_ellipsize(tx.l, PANGO_ELLIPSIZE_END);
    double w = std::min(u.W * 0.86, tx.w + 28), h = std::max(40.0, tx.h + 16), x = (u.W - w) / 2, y = 12; rr(c, x, y, w, h, std::min(20.0, h / 2)); src(c, hex(0xffffff, .09), a); cairo_fill(c); tx.draw(c, x + 14, y + (h - tx.h) / 2, DINK, a); return; } // 칩 글 15, 두 줄까지(전엔 13.5 한 줄을 칩 끝에서 잘랐다)
  if ((l.empty() && !fc) || a < 0.05) return; double oa = A; A = a; // 타이머가 없으면 도는 집중
  long long left = fc ? (long long)std::ceil(fRemain()) : (l[0]["at"].get<long long>() - nowMs() + 999) / 1000; std::string nm = fc ? fBreak ? tr("쉬는 시간", "Break") : tr("집중", "Focus") : timerName(l[0].value("msg", "")); /* 알림 글("Your 10 min timer is up!")이 아니라 이름("10 min timer"): 아주 크게에서 "Your 10 min ti…"로 잘렸다(16차) */ if (ulen(nm) > 14) { size_t k = 0; for (int n = 0; k < nm.size() && n < 14; n++) { unsigned char ch = nm[k]; k += ch < 0x80 ? 1 : ch < 0xE0 ? 2 : ch < 0xF0 ? 3 : 4; } nm = nm.substr(0, k) + "…"; }
  std::string s = (nm.empty() ? "" : nm + "  ") + fmt(left) + tr(" 남음", " left"); // "빨래  54:38 남음": 숫자만 먼저 나오면 무슨 숫자인지 몰랐다
  if (left < 60 && !fc) s += tr(", 곧 끝나요", ", almost done"); // 1분 안 남음
  double mw = (u.card.empty() ? u.W * 0.86 : u.W * 0.7) - (14 + 18 + 8 + 14); Txt t(c, s, 15, 500, -0.01, mw); pango_layout_set_height(t.l, -2); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END); // 이름 + 남은 시간을 줄이거나 자르지 않고 두 줄까지(전엔 13.5pt 한 줄을 칩 끝에서 잘랐다)
  double w = t.w + 14 + 18 + 8 + 14, h = std::max(40.0, t.h + 16), x = (u.W - w) / 2, y = 12;
  rr(c, x, y, w, h, std::min(20.0, h / 2)); src(c, hex(0xffffff, u.press == "tchip" ? .16 : .09), a); cairo_fill(c); icon(c, "O12 13 8M12 9v4l2.5 2.5M9 2h6", x + 14, y + h / 2 - 9, 18, DINK, 1.7);
  t.draw(c, x + 14 + 18 + 8, y + (h - t.h) / 2, DINK, a);
  hit(u, x, y - 4, w, std::max(h + 8, 48.0), "tchip", [&u, fc] { open(u, fc ? "focus" : "timer"); }); A = oa;
}
bool appTouch(Ui& u) {
  if (u.card == "setup" && lockOpen > now()) lockOpen = now() + 120; // 설정 잠금: 만지는 동안은 열어 둔다
  if (ringOn && u.card == "ring") return false; // 울림 판: 판의 빈 곳·단추가 받는다
  if (alarmAt > 0 || ringOn) { alarmAt = -1; ringOn = false; ringPrev.clear(); return true; } // 판 없이 울리는 중(처음 설정 중 등): 누르면 끄기
  if (autoPhoto && u.card == "photo") { autoPhoto = false; open(u, ""); return true; } // 저절로 뜬 액자는 누르면 얼굴로
  return false;
}
void appLink(Ui& u, const json& c) { linkDo(u, c); }
void appSetupTake(Ui& u, const json& j) { setupTake(u, j); }
