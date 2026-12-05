// 눈 엔진과 두뇌: eyes.js · expressions.js · clips.js · brain.js 를 줄마다 그대로 옮겼다(숫자·순서 같게). 바꿀 땐 JS 와 같이.
#include "face.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <random>
#include <map>
#include <set>

static double FG[3] = {0xb4 / 255.0, 0xb9 / 255.0, 0xbf / 255.0}; static const double SQ = 72; // FG = 눈 색(기본 회색, setup.eye 가 바꾼다)
void eyeColor(const std::string& h, double out[3]) { // "#rrggbb"(웹·ESP 의 눈 색과 같은 설정) 아니면 기본 회색
  static const double D[3] = {0xb4 / 255.0, 0xb9 / 255.0, 0xbf / 255.0}; unsigned v = 0;
  bool ok = h.size() == 7 && h[0] == '#' && h.find_first_not_of("0123456789abcdefABCDEF", 1) == std::string::npos && sscanf(h.c_str() + 1, "%6x", &v) == 1;
  for (int i = 0; i < 3; i++) { FG[i] = ok ? ((v >> (16 - 8 * i)) & 255) / 255.0 : D[i]; if (out) out[i] = FG[i]; }
}
static std::mt19937& gen() { static std::mt19937 g{std::random_device{}()}; return g; }
static double rnd() { return std::uniform_real_distribution<>(0, 1)(gen()); }
void eyesSeed(unsigned s) { gen().seed(s); } // 시험: 같은 움직임을 두 번
static double lerp(double a, double b, double m) { return a + (b - a) * m; }
static double Expr::*const F[] = {&Expr::w, &Expr::h, &Expr::r, &Expr::lidTop, &Expr::tilt, &Expr::lidBot, &Expr::winkR,
                                  &Expr::shut, &Expr::sL, &Expr::sR, &Expr::gap, &Expr::y, &Expr::shake, &Expr::roll, &Expr::bounce};

static const std::set<std::string> NAMES = {"neutral", "boot", "happy", "sad", "angry", "surprised", "sleepy", "sleep", "curious",
                                            "dizzy", "bored", "scared", "wink", "bliss", "listen", "think",
                                            "smile", "love", "excited", "laugh", "shy", "worried", "proud", "annoyed", "confused", "relieved", "cry",
                                            "determined", "yawn", "lookL", "lookR"}; // 둘째 줄부터는 C++ 에만(웹 eyes.js 엔 없음)
bool isExpr(const std::string& n) { return NAMES.count(n); }
Expr expr(const std::string& n) { // expressions.js EXPR
  Expr e;
  if (n.rfind("look:", 0) == 0) { int x = 0, y = 0; sscanf(n.c_str() + 5, "%d:%d", &x, &y); e.look = true; e.lx = std::clamp(x, -100, 100) / 100.0 * 0.95; e.ly = std::clamp(y, -100, 100) / 100.0 * 0.6; return e; } // 한몸: 웹이 "그쪽을 봐"(self.face.look x,y -100..100)
  if (n == "boot") { e.w = 90; e.gap = 30; e.h = 56; e.r = 1; }
  else if (n == "happy") { e.h = 66; e.lidBot = 0.52; }
  else if (n == "sad") { e.lidTop = 0.25; e.tilt = -0.3; e.h = 72; e.y = 6; }
  else if (n == "angry") { e.lidTop = 0.18; e.tilt = 0.3; e.h = 76; e.w = 66; }
  else if (n == "surprised") { e.w = 74; e.h = 96; e.r = 0.9; e.gap = 90; }
  else if (n == "sleepy") { e.lidTop = 0.5; e.y = 6; }
  else if (n == "sleep") { e.lidTop = 0.93; e.h = 70; e.y = 8; e.fx = "zzz"; }
  else if (n == "curious") { e.sL = 0.85; e.sR = 1.25; e.fx = "q"; }
  else if (n == "dizzy") e.fx = "dizzy";
  else if (n == "bored") { e.lidTop = 0.42; e.h = 70; e.y = 4; }
  else if (n == "scared") { e.w = 58; e.h = 80; e.tilt = -0.14; e.lidTop = 0.06; e.shake = 1.4; e.gap = 80; }
  else if (n == "wink") { e.winkR = 1; e.lidBot = 0.2; }
  else if (n == "bliss") e.shut = 1;
  else if (n == "listen") { e.w = 70; e.h = 88; e.gap = 88; }
  else if (n == "think") { e.h = 74; e.sL = 0.96; e.sR = 1.04; e.roll = 1; e.fx = "dots"; }
  else if (n == "smile") { e.h = 70; e.lidBot = 0.28; }                                      // 살짝 웃음(기분 좋을 때 가만히 있는 얼굴)
  else if (n == "love") { e.w = 68; e.h = 74; e.lidBot = 0.34; e.y = 2; }                       // 고마움·애정: 조금 커진 눈으로 포근히 웃음
  else if (n == "excited") { e.w = 70; e.h = 90; e.r = 0.9; e.gap = 90; e.lidBot = 0.12; e.bounce = 1; } // 눈이 커지며 통통(튀는 건 처음에만)
  else if (n == "laugh") { e.h = 62; e.lidBot = 0.55; e.bounce = 1.3; }                        // 깔깔: 웃는 눈으로 들썩
  else if (n == "shy") { e.w = 60; e.h = 66; e.lidBot = 0.3; e.y = 8; e.gap = 78; e.look = true; e.lx = 0.6; e.ly = 0.75; } // 작아진 눈으로 아래 옆을 봄
  else if (n == "worried") { e.lidTop = 0.2; e.tilt = -0.4; e.h = 78; e.y = 3; }  // 안쪽 눈썹이 올라간 걱정
  else if (n == "proud") { e.w = 70; e.h = 72; e.lidTop = 0.32; e.tilt = -0.12; e.lidBot = 0.36; e.y = -8; } // 턱을 들고 흐뭇하게
  else if (n == "annoyed") { e.lidTop = 0.5; e.tilt = 0.05; e.h = 72; e.look = true; e.lx = -0.75; e.ly = 0.1; } // 반쯤 감고 옆 보기(흘겨봄)
  else if (n == "confused") { e.sL = 1.15; e.sR = 0.82; e.lidTop = 0.12; e.look = true; e.lx = 0.45; e.ly = -0.55; } // 짝짝이 눈으로 위 옆을 봄
  else if (n == "relieved") { e.lidTop = 0.22; e.lidBot = 0.38; e.y = 5; e.h = 74; }           // 편안히 반쯤 감음(쓰다듬을 때)
  else if (n == "cry") { e.lidTop = 0.28; e.tilt = -0.34; e.lidBot = 0.14; e.h = 70; e.y = 8; e.shake = 0.5; } // 울먹: 처진 눈이 가늘게 떨림
  else if (n == "determined") { e.w = 70; e.h = 68; e.lidTop = 0.26; e.tilt = 0.24; }
  else if (n == "yawn") { e.w = 76; e.h = 34; e.r = 0.9; e.y = 6; e.lidTop = 0.1; }             // 하품: 꽉 찡그림
  else if (n == "lookL" || n == "lookR") { e.look = true; e.lx = n == "lookL" ? -0.95 : 0.95; e.ly = 0.1; }
  return e;
}
static bool shapeFx(const std::string& f) { return f == "dizzy"; } // 눈 대신 그리는 모양

static void spring(double& x, double tgt, double& v, double k, double dt) { // 임계 감쇠 스프링: 넘치지 않고 스르륵
  double a = k * (tgt - x) - 2 * std::sqrt(k) * v; v += a * dt; x += v * dt;
}

void Eyes::update(double dt) {
  dt = std::min(dt, 0.05); t += dt; const Expr& T = tgt; bool asleep = T.fx == "zzz";
  if (T.fx != fx) { // 하트·소용돌이처럼 모양이 바뀌면 지금 것을 줄이고(0.16초) 바꾼 뒤 키운다(0.22초)
    popShape = popShape || shapeFx(fx) || shapeFx(T.fx);
    if ((pop -= dt / 0.16) <= 0) { pop = 0; fx = T.fx; }
  } else if ((pop += dt / 0.22) >= 1) { pop = 1; popShape = false; }
  if (tgt.bounce > 0) tgt.bounce = std::max(0.0, tgt.bounce - dt * 0.7); // 통통은 표정이 바뀔 때만 잠깐(계속 튀면 어색하다)
  if (T.roll) { rolled = true; gtx = std::sin(t * 0.8) * 0.5; gty = -0.85; } // 생각 중엔 위를 보며 천천히 굴림
  else if (asleep) { gtx = std::sin(t / 47) * 0.6; gty = std::sin(t / 71) * 0.4; } // 자는 동안 몇 분에 걸쳐 천천히 떠돈다(감은 눈 선이 한자리에 남지 않게: 번인)
  else if (rolled) { rolled = false; gtx = gty = 0; nextGaze = 1.5; }
  else if (T.look) { gtx = T.lx; gty = T.ly; nextGaze = 0.8; } // 부끄러움·흘겨보기: 그쪽을 본다
  else if ((nextGaze -= dt) < 0) { // 혼자 두리번(2~5초마다)
    nextGaze = 2 + rnd() * 3;
    bool home = rnd() < 0.4; gtx = home ? 0 : (rnd() * 2 - 1) * 0.8; gty = home ? 0 : (rnd() * 2 - 1) * 0.5;
  }
  for (int n = (int)std::ceil(dt / 0.008), i = 0; i < n; i++) { // 작은 걸음: 프레임이 들쭉날쭉해도 같은 움직임
    for (int k = 0; k < 15; k++) spring(p.*F[k], T.*F[k], vel[k], 110, dt / n); // 표정 약 0.5초
    spring(gx, gtx, gvx, 200, dt / n); spring(gy, gty, gvy, 200, dt / n);     // 시선은 빠르게 휙(약 0.3초: 사람 눈처럼)
  }
  if (!asleep && blinkT < 0 && (nextBlink -= dt) < 0) { blinkT = 0; dbl = rnd() < 0.1; } // 깜빡임 3~7초마다, 가끔 두 번
  if (blinkT >= 0) {
    blinkT += dt; double c = 0.09, o = 0.16, u = blinkT < c ? blinkT / c : std::max(0.0, 1 - (blinkT - c) / o);
    blink = u * u * (3 - 2 * u);
    if (blinkT > c + o) { blinkT = -1; blink = 0; nextBlink = dbl ? 0.12 : 3 + rnd() * 4; dbl = false; }
  }
}

static void rrect(cairo_t* c, double x, double y, double w, double h, double r) { // canvas roundRect: 반지름이 크면 줄인다
  r = std::max(0.0, std::min({r, w / 2, h / 2}));
  cairo_new_sub_path(c);
  cairo_arc(c, x + w - r, y + r, r, -M_PI / 2, 0); cairo_arc(c, x + w - r, y + h - r, r, 0, M_PI / 2);
  cairo_arc(c, x + r, y + h - r, r, M_PI / 2, M_PI); cairo_arc(c, x + r, y + r, r, M_PI, 1.5 * M_PI); cairo_close_path(c);
}
static void fga(cairo_t* c, double a) { cairo_set_source_rgba(c, FG[0], FG[1], FG[2], a); }
static void spiral(cairo_t* c, double cx, double cy, double R, double rot) {
  cairo_save(c); fga(c, 1); cairo_set_line_width(c, 4); cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND); cairo_new_path(c);
  for (double a = 0; a < 6 * M_PI; a += 0.2) { double r = R * a / (6 * M_PI); cairo_line_to(c, cx + std::cos(a + rot) * r, cy + std::sin(a + rot) * r); }
  cairo_stroke(c); cairo_restore(c);
}
static void glyph(cairo_t* c, const char* s, double px, double x, double y) { // canvas fillText('bold Npx sans-serif'), 기준선 x,y
  // 글자 윤곽을 한 번만 뜨고(64px) 그릴 때마다 줄여서 채운다: 자는 눈의 z 는 크기가 매 프레임 달라서, 글꼴로 그리면 프레임마다 새 크기의 글꼴·글리프를 만들었다(느린 기기에서 자는 동안 CPU 를 씀)
  static std::map<std::string, cairo_path_t*> P; auto it = P.find(s);
  if (it == P.end()) { cairo_save(c); cairo_identity_matrix(c); cairo_new_path(c); cairo_select_font_face(c, "Pretendard", CAIRO_FONT_SLANT_NORMAL, CAIRO_FONT_WEIGHT_BOLD); cairo_set_font_size(c, 64);
    cairo_move_to(c, 0, 0); cairo_text_path(c, s); it = P.emplace(s, cairo_copy_path(c)).first; cairo_new_path(c); cairo_restore(c); }
  cairo_save(c); cairo_translate(c, x, y); cairo_scale(c, px / 64, px / 64); cairo_new_path(c); cairo_append_path(c, it->second); cairo_restore(c); cairo_fill(c);
}
bool Eyes::lively() const { // 빨리 움직이는 중인가(깜빡임·표정 바뀜·시선 옮김·말·떨림). 아니면 숨쉬기뿐이라 프레임을 반만 그려도 똑같이 보인다
  if (blinkT >= 0 || pop < 1 || talk > 0.01 || swell > 0.01 || p.shake || p.bounce > 0 || merge > 0 || shapeFx(fx) || fx == "q" || fx == "dots") return true;
  double v = std::fabs(gvx) + std::fabs(gvy); for (double k : vel) v += std::fabs(k) * 0.02; return v > 0.03;
}

void Eyes::draw(cairo_t* c) const {
  double m = merge, G = grow, Fc = 1 - G; const Panel& P = panel; // Fc: 얼굴다움. 판으로 커질수록 움직임·눈꺼풀이 빠진다
  double breathe = 1 + std::sin(t * 1.4) * 0.02 * Fc;
  double dx = (std::sin(t * 0.3) * 1.5 + sway) * Fc, dy = (std::cos(t * 0.23) * 1.5 - bob - std::fabs(std::sin(t * 9)) * p.bounce * 4) * Fc; // 번인 방지 미세 이동 + 통통
  double sh0 = p.shake ? std::sin(t * 60) * p.shake * Fc : 0, sh1 = p.shake ? std::cos(t * 47) * p.shake * Fc : 0;
  double ps = pop * pop * (3 - 2 * pop), shp = popShape ? lerp(ps, 1, G) : 1;
  struct E { int side; double w, h, cx, cy, x0, y0, wink, top; } ey[2];
  for (int i = 0; i < 2; i++) { // 합칠수록(m) 간격 0, 크기·모서리는 둥근 네모로, 커질수록(G) 판 크기·자리로
    int side = i ? 1 : -1;
    double s = lerp(side < 0 ? p.sL : p.sR, 1, m) * (1 + 0.12 * swell * Fc) * shp;
    double w = lerp(lerp(p.w, SQ, m) * s * (1 + 0.06 * talk * Fc), P.w, G), h = lerp(lerp(p.h, SQ, m) * s * breathe * (1 - 0.3 * talk * Fc), P.h, G);
    double cx = lerp(W / 2 + side * p.gap / 2 * (1 - m) + gx * lerp(14, 6, m) + dx + sh0, P.x + P.w / 2, G);
    double cy = lerp(H / 2 + p.y + gy * lerp(10, 5, m) + dy + sh1, P.y + P.h / 2, G);
    ey[i] = {side, w, h, cx, cy, cx - w / 2, cy - h / 2, side > 0 ? p.winkR * Fc : 0, 0};
  }
  if (shapeFx(fx) && G == 0) for (auto& e : ey) spiral(c, e.cx, e.cy, std::min(e.w, e.h) * 0.5, t * 6 * e.side);
  else {
    double tilt = p.tilt * (1 - m), lidBot = p.lidBot * (1 - 0.45 * m) * Fc, base = std::max(p.lidTop, p.shut) * Fc; // 합친 네모는 웃어도 반쪽이 되지 않게
    if (G > 0 && g_panelRGB[0] != FG[0]) cairo_set_source_rgb(c, lerp(FG[0], g_panelRGB[0], G), lerp(FG[1], g_panelRGB[1], G), lerp(FG[2], g_panelRGB[2], G)); // 어두운 판: 커지면서 판 색으로
    else fga(c, 1); // 판 = 커진 눈(같은 색)
    for (auto& e : ey) {
      e.top = std::min(1.0, base + (1 - base) * std::max(blink * Fc, e.wink));
      double rad = lerp(lerp(p.r, 0.6, m) * std::min(e.w, e.h) / 2, P.r, G);
      if (e.top < 0.999) { rrect(c, e.x0, e.y0, e.w, e.h, rad); cairo_fill(c); }
    }
    cairo_set_source_rgb(c, 0, 0, 0); // 눈꺼풀은 두 눈을 다 칠한 뒤 검게 덮는다(이음선 없음). 바탕이 검어서 두 눈 둘레 밖은 칠할 필요가 없다(아래 눈꺼풀 큰 원도)
    double bx0 = std::min(ey[0].x0, ey[1].x0) - 2, by0 = std::min(ey[0].y0, ey[1].y0) - 2, bx1 = std::max(ey[0].x0 + ey[0].w, ey[1].x0 + ey[1].w) + 2, by1 = std::max(ey[0].y0 + ey[0].h, ey[1].y0 + ey[1].h) + 2;
    for (auto& e : ey) {
      if (e.top <= 0 && lidBot <= 0) continue;
      cairo_save(c); cairo_rectangle(c, bx0, by0, bx1 - bx0, by1 - by0); cairo_clip(c);
      double yo = e.y0 + e.top * e.h, yi = e.y0 + std::max(0.0, e.top + tilt) * e.h; // 바깥/안쪽 눈꺼풀 선
      double xl = e.x0 - 2, xr = e.x0 + e.w + 2; int inner = -e.side;                   // inner +1: 안쪽이 오른쪽
      cairo_move_to(c, xl, e.y0 - 2); cairo_line_to(c, xr, e.y0 - 2); cairo_line_to(c, xr, inner > 0 ? yi : yo); cairo_line_to(c, xl, inner > 0 ? yo : yi);
      cairo_close_path(c); cairo_fill(c);
      if (lidBot > 0) { double R = e.w * 3; cairo_arc(c, e.cx, e.y0 + e.h - lidBot * e.h + R, R, 0, 2 * M_PI); cairo_fill(c); } // 아래 눈꺼풀 -> ^ 모양
      cairo_restore(c);
    }
    for (auto& e : ey) { // 다 감은 눈은 선 하나: 윙크는 ‿, 지그시 감기는 ^
      double a = (std::max(e.wink, p.shut * Fc) - 0.75) / 0.25; if (a <= 0) continue;
      int dir = p.shut > e.wink ? -1 : 1;
      fga(c, std::min(1.0, a)); cairo_set_line_width(c, e.h * 0.16); cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND);
      double x0 = e.cx - e.w * 0.3, y0 = e.cy - dir * e.h * 0.05, qx = e.cx, qy = e.cy + dir * e.h * 0.14, x1 = e.cx + e.w * 0.3, y1 = y0;
      cairo_move_to(c, x0, y0); // 2차 곡선 -> 3차
      cairo_curve_to(c, x0 + 2.0 / 3 * (qx - x0), y0 + 2.0 / 3 * (qy - y0), x1 + 2.0 / 3 * (qx - x1), y1 + 2.0 / 3 * (qy - y1), x1, y1);
      cairo_stroke(c);
    }
  }
  if (G > 0) return; // 판 위엔 덧그림 없음
  if (fx == "zzz") for (int i = 0; i < 3; i++) {
    double u = std::fmod(t * 0.35 + i / 3.0, 1); fga(c, (1 - u) * ps); glyph(c, "z", 10 + u * 12, W * 0.72 + u * 20, H * 0.35 + m * 16 - u * 40);
  }
  if (fx == "q") { fga(c, ps); glyph(c, "?", 26, W * 0.82 - m * 12, H * 0.22 + m * 40 + std::sin(t * 4) * 3); }
  if (fx == "dots") for (int i = 0; i < 3; i++) { // 생각 중: 점 3개가 차례로 밝아짐
    fga(c, ps * (0.25 + 0.75 * std::max(0.0, std::sin(t * 4 - i * 0.9))));
    cairo_arc(c, W / 2 - 14 + m * 62 + i * 14, H / 2 + 58 * (1 - m), 3.5, 0, 2 * M_PI); cairo_fill(c);
  }
}

// ---- 두뇌(brain.js): 이벤트 -> 기분(v)·에너지(e) + 클립. 클립이 없으면 기분·방치 시간에 맞는 표정
static std::shared_ptr<Clip> mk(double d, std::vector<std::pair<double, std::string>> s) { return std::make_shared<Clip>(Clip{d, std::move(s)}); }
static const double IDLE_SLEEPY = 120, IDLE_SLEEP = 300; // 혼자 두면 2분 뒤 졸고 5분 뒤 잠
static double clamp1(double x) { return std::max(-1.0, std::min(1.0, x)); }
static std::shared_ptr<Clip> clipOf(const std::string& n) { // clips.js CLIPS (모터·소리는 아직 없음)
  if (n == "shake") return std::make_shared<Clip>(Clip{2.5, {{0, "dizzy"}}});
  if (n == "pet") return mk(2.2, {{0, "relieved"}, {1.2, "smile"}}); // 쓰다듬기·알림 앞: 편안히(눈 감은 ^^ 대신)
  if (n == "wake") return mk(2.4, {{0, "surprised"}, {0.5, "yawn"}, {1.3, "smile"}}); // 깜짝 -> 하품 -> 웃음
  return nullptr;
}
Brain::Brain(Eyes& y) : eyes(y), spontT(8 + rnd() * 12) {}
void Brain::event(const std::string& name) {
  double dv = name == "pet" ? 0.4 : name == "shake" ? -0.3 : 0, de = name == "pet" ? 0.1 : name == "shake" ? 0.3 : 0;
  auto c = clipOf(name); if (!c) return;
  if (asleep()) { e = clamp1(e + 0.4); play(clipOf("wake")); return; } // 자다 깨면 이벤트 대신 기상
  v = clamp1(v + dv); e = clamp1(e + de); play(c);
}
void Brain::tap() { // 톡 누르면: 처음 몇 번은 반갑게(매번 다르게), 자꾸 누르면 어리둥절 -> 귀찮음 -> 화남
  taps = eyes.t - tapT < 2.5 ? taps + 1 : 1; tapT = eyes.t;
  if (asleep()) { e = clamp1(e + 0.4); taps = 0; return play(clipOf("wake")); }
  if (taps >= 9) { v = clamp1(v - 0.15); return play(mk(2.6, {{0, "angry"}, {1.2, "annoyed"}})); }
  if (taps >= 6) { v = clamp1(v - 0.05); return play(mk(1.8, {{0, "annoyed"}})); }
  if (taps >= 4) return play(mk(1.6, {{0, rnd() < 0.5 ? "confused" : "dizzy"}}));
  v = clamp1(v + 0.12); e = clamp1(e + 0.05);
  if (e < -0.4 && rnd() < 0.6) return play(mk(2.2, {{0, "sleepy"}, {0.25, "yawn"}, {1.2, "sleepy"}})); // 졸릴 땐 하품
  static const std::map<std::string, Clip> R = {
    {"giggle", {1.3, {{0, "laugh"}}}}, {"shy", {1.9, {{0, "shy"}}}}, {"surprise", {1.5, {{0, "surprised"}, {0.35, "smile"}}}},
    {"wink", {1.1, {{0, "wink"}}}}, {"excited", {1.4, {{0, "excited"}}}}, {"peek", {1.7, {{0, "lookL"}, {0.45, "lookR"}, {0.9, "smile"}}}},
    {"love", {1.8, {{0, "love"}}}}, {"proud", {1.4, {{0, "proud"}}}}};
  std::vector<std::string> pool = {"giggle", "shy", "surprise", "wink", "peek", "excited"};
  if (v > 0.35) pool.insert(pool.end(), {"love", "love", "proud"}); // 기분이 좋을수록 포근한 눈이 잘 나온다
  std::string k; do k = pool[(int)(rnd() * pool.size()) % pool.size()]; while (k == lastTap);
  lastTap = k; play(std::make_shared<Clip>(R.at(k)));
}
void Brain::feel(const std::string& x) {
  static const std::map<std::string, std::pair<double, double>> D = {{"happy", {0.2, 0.05}}, {"smile", {0.12, 0}}, {"laugh", {0.25, 0.1}}, {"love", {0.3, 0.05}}, {"excited", {0.25, 0.25}},
    {"proud", {0.2, 0.1}}, {"relieved", {0.15, -0.05}}, {"surprised", {0, 0.15}}, {"sad", {-0.25, -0.1}}, {"cry", {-0.3, -0.1}}, {"worried", {-0.15, 0}},
    {"annoyed", {-0.15, 0.05}}, {"angry", {-0.2, 0.1}}, {"sleepy", {0, -0.2}}};
  auto i = D.find(x); if (i != D.end()) { v = clamp1(v + i->second.first); e = clamp1(e + i->second.second); }
}
std::string Brain::mood() const {
  if (v < -0.55 && e > -0.3) return "angry";
  if (e < -0.5) return "sleepy";
  if (!base.empty() && isExpr(base) && std::abs(v) < 0.5) return base; // 루미의 지금 기분(웹 Lumi 와 같은 규칙): 방금 웃거나 속상한 얘기를 했으면 그게 먼저
  if (v > 0.5) return "smile"; // 기분 좋을 땐 살짝 웃는 얼굴(꽉 웃는 ^^ 는 웃을 때만)
  if (v < -0.5) return "sad";
  if (v < -0.2 && e < 0) return "bored";
  return "neutral";
}
void Brain::update(double dt) {
  time_t tt = time(nullptr); int h = localtime(&tt)->tm_hour; bool night = h >= 22 || h < 6;
  v -= v * std::min(1.0, dt * 0.05);                              // 기분은 서서히 평온으로
  e += ((night ? -0.6 : 0.2) - e) * std::min(1.0, dt * 0.03);      // 에너지는 밤엔 낮은 쪽으로
  idle += dt;
  if (clip) {
    ct += dt; auto keep = clip; auto& s = keep->steps;
    while (si < s.size() && s[si].first <= ct) show(s[si++].second);
    if (ct >= keep->dur && clip == keep) clip = nullptr;
    return;
  }
  if ((spontT -= dt) < 0) { // 혼자 하는 잔동작(잠들기 전까지)
    spontT = 14 + rnd() * 20;
    if (idle < IDLE_SLEEPY) { // 혼자 노는 잔동작: 두리번·하품·흥얼·윙크…(기분·에너지에 맞게)
      std::vector<std::shared_ptr<Clip>> l = {mk(1.8, {{0, "curious"}}), mk(2.6, {{0, "lookL"}, {0.9, "lookR"}, {1.8, "neutral"}}), mk(1.2, {{0, "wink"}}), mk(2.5, {{0, "relieved"}})};
      if (e < 0.1) l.push_back(mk(2.4, {{0, "sleepy"}, {0.3, "yawn"}, {1.3, "sleepy"}}));
      if (v > 0.3) { l.push_back(mk(2, {{0, "smile"}})); l.push_back(mk(1.2, {{0, "laugh"}})); }
      if (v < -0.2) l.push_back(mk(2.4, {{0, "bored"}}));
      clip = l[(int)(rnd() * l.size()) % l.size()]; ct = 0; si = 0; return; }
  }
  show(idle > IDLE_SLEEP ? "sleep" : idle > IDLE_SLEEPY ? "sleepy" : mood());
}
