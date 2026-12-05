// ui.cpp · apps.cpp · media.cpp · term.cpp 가 같이 쓰는 것: 그리기 도구(색·글·모서리 둥근 네모), 화면 상태(Ui), 말하기·판 열기
#pragma once
#include "face.h"
#include "i18n.h"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <map>
#include <nlohmann/json.hpp>
#include <pango/pangocairo.h>
#include <thread>
#include <tuple>
using json = nlohmann::json;
inline std::string jdump(const json& j) { return j.dump(-1, ' ', false, json::error_handler_t::replace); } // 깨진 글자가 섞여도 던지지 않는다(서버로 보내는 스레드에서 던지면 프로그램이 끝난다)

inline std::string callName(const std::string& n) { return n == "나" || n == "저" || n == "내" || n == "본인" || n == "나야" ? "" : n; } // 부를 이름: 내 이름에 "나"를 넣으면 "나님"이라 불렀다
inline double clamp01(double x) { return std::max(0.0, std::min(1.0, x)); }
inline double ease(double x) { return x * x * (3 - 2 * x); }
inline double approach(double v, double to, double rate, double dt) { return v + (to - v) * (1 - std::exp(-rate * dt)); } // CSS ease 비슷하게
inline void utf8(std::string& s, char32_t c) {
  if (c < 0x80) s += char(c);
  else if (c < 0x800) { s += char(0xC0 | c >> 6); s += char(0x80 | (c & 63)); }
  else if (c < 0x10000) { s += char(0xE0 | c >> 12); s += char(0x80 | (c >> 6 & 63)); s += char(0x80 | (c & 63)); }
  else { s += char(0xF0 | c >> 18); s += char(0x80 | (c >> 12 & 63)); s += char(0x80 | (c >> 6 & 63)); s += char(0x80 | (c & 63)); }
}
inline size_t ulen(const std::string& s) { size_t n = 0; for (unsigned char ch : s) n += (ch & 0xC0) != 0x80; return n; }
inline std::string cut8(std::string s, size_t n) { if (s.size() <= n) return s; while (n && (s[n] & 0xC0) == 0x80) n--; s.resize(n); return s; } // 바이트 수로 자르되 글자 가운데를 끊지 않는다(끊긴 UTF-8 은 json 으로 못 바꿔 저장·대화가 죽는다)
inline std::string cutN(const std::string& s, size_t n) { size_t i = 0, k = 0; for (; i < s.size(); i++) if ((s[i] & 0xC0) != 0x80 && k++ == n) break; return s.substr(0, i); } // 글자 수로 자르기

// ---- 그리기 도구
struct Col { double r, g, b, a; };
inline Col hex(unsigned v, double a = 1) { return {(v >> 16 & 255) / 255.0, (v >> 8 & 255) / 255.0, (v & 255) / 255.0, a}; }
inline void src(cairo_t* c, Col k, double a = 1) { cairo_set_source_rgba(c, k.r, k.g, k.b, k.a * a); }
// 11-19부터 기본은 어두운 판(아래 applyTheme: 판 = 몸체 먹색, 강조 = 옆 단추 코랄, 주 단추 = 눈 회색). 바로 아래 값은 옛 밝은 판(LUMI_THEME=light)이고 이 줄들의 설명도 밝은 판 기준.
// 로봇 디자인: 판 = 커진 눈 그 자체(눈 회색). 칸은 판보다 또렷하게 밝은 회색(SURF), 가장 밝은 칸(SELC)은 앱 칸·확인 창, 글은 먹색, 강조는 하나 — 포인트 주황(켜짐·시작·= 처럼 한 화면에 하나쯤). 빨강은 지우기에만
// iOS 흉내는 내지 않는다: 제목·탭은 왼쪽, 묶음은 가는 줄 대신 틈으로 나눈 칸, 지우기는 휴지통 단추, 확인 창은 아래에서. 밝은 칸 = 누르는 것, 판보다 어두운 칸 = 지금 있는 곳(탭), 먹색 칸 = 고른 값
// 화면 평가에서 나온 것: 회색 위 옅은 회색은 묻힌다 · 검은 칸을 여럿 놓으면 무겁다(앱 칸·설정 아이콘) · 주황 위 먹색 손잡이는 구멍처럼 보인다 · 흰 알약 탭은 iOS 같다
// 모서리는 눈처럼 둥근 네모(높이의 1/3 쯤). 그림자·유리 없이 톤으로만 나눈다
inline Col PANEL = hex(0xb4b9bf), INK = hex(0x121417), INK2 = hex(0x2c3136), FAINT = hex(0x363b41), SEP = hex(0, .1), SURF = hex(0xd5d8dc),
           SURF2 = hex(0, .06), PRESS = hex(0, .07), TRACK = hex(0, .16), SELC = hex(0xeceef0), KNOB = hex(0xf7f8f9), DINK = hex(0xeceef0), DINK2 = hex(0xb9bfc5), DFAINT = hex(0x929aa1), DSURF = hex(0xffffff, .08), REC = hex(0xff5c6c),
           ACC = hex(0x121417), RED = hex(0xb8281a), SAT = hex(0x2d52b0), GRN = hex(0xff6a3d), ORG = hex(0xff6a3d), TILE2 = hex(0xa4a9b0); // ACC = 먹(글 단추·체크·고른 것) · 지우기 · 토요일 · GRN/ORG = 포인트 주황(켜짐·시작) · TILE2 = 기능 칸
// 테마와 함께 바뀌지만 "칠한 칸 위의 글"이라 INK 를 따라가면 안 되는 색: ONACC = 먹 칸(ACC·INK·주 단추) 위 글 · ONLT = 주황·눈 회색·흰 칸 위 글(늘 먹) · ORG2 = 눌린 주황 · TRACKOFF = 꺼진 스위치 길
// ALNO = 확인 창 [취소] 칸 · FACEBG/FACEEYE = 빈 화면의 작은 로봇 얼굴 · KEYLIT = 켜진 글쇠(⇧)·열린 앱 단추 · QRBG/QRINK = QR(어두운 판에서도 흰 바탕에 먹 점이어야 폰이 읽는다) · CALCP = 눌린 기능 글쇠 · SHINE = 판 위쪽 옅은 빛 세기
inline Col ONACC = hex(0xeceef0), ONLT = hex(0x121417), ORG2 = hex(0xd9532a), TRACKOFF = hex(0x7c8289), ALNO = hex(0xd0d4d8), FACEBG = hex(0x2c3136), FACEEYE = hex(0xb4b9bf),
           KEYLIT = hex(0xb4b9bf), QRBG = hex(0xeceef0), QRINK = hex(0x121417), CALCP = hex(0x8f949b);
inline double SHINE = .13; inline bool g_dark = false;
// 어두운 판: 판 = 몸체 먹색(model.js shell 0x1c1d21 보다 한 톤 밝게, LCD 검정과 갈리게), 글 = 눈 회색 계열, 강조 = 옆 단추 코랄(model.js coral 0xff8d75) 하나.
// 칸은 판보다 밝게(SURF), 기능 칸·고른 탭·눌림은 한 톤 더 밝게(TILE2: 판보다 어둡게 하면 검은 칸이 여럿 생겨 무거웠다). 고른 것·주 단추 = 눈 회색 칸(ACC = 눈 색) + 먹 글
inline void applyTheme(bool dark) {
  g_dark = dark; if (!dark) return;
  PANEL = hex(0x232529); SURF = hex(0x303338); SELC = hex(0x3b3e44); TILE2 = hex(0x3e4147); KNOB = hex(0xf2f3f5);
  INK = hex(0xeceef0); INK2 = hex(0xc4c9ce); FAINT = hex(0x9ba1a8); SEP = hex(0xffffff, .08); SURF2 = hex(0xffffff, .06); PRESS = hex(0xffffff, .07); TRACK = hex(0xffffff, .16);
  ACC = hex(0xb4b9bf); RED = hex(0xe5484d); SAT = hex(0x9db2ea); GRN = ORG = hex(0xff8d75); ORG2 = hex(0xe8735c);
  ONACC = hex(0x121417); TRACKOFF = hex(0x50555c); ALNO = hex(0x4a4e55); FACEBG = hex(0x0a0a0c); KEYLIT = hex(0xb4b9bf); QRBG = hex(0xffffff); CALCP = hex(0x4c5057); SHINE = .03;
  g_panelRGB[0] = PANEL.r; g_panelRGB[1] = PANEL.g; g_panelRGB[2] = PANEL.b;
}
inline double eyeR(double h) { return h * 0.32; } // 눈 모양 모서리
// 설정 › 화면과 글자: 글자 크기(g_fs 배율) · 움직임 줄이기(g_still) · 24시간 시계(g_h24). uiFrame 이 매 프레임 설정에서 읽어 둔다
// 글자 크기는 본문 글(18pt 까지)에 그대로, 큰 숫자·제목은 덜(30pt 부터는 그대로: 시계 숫자가 판 밖으로 안 나가게). g_fsOff: 키보드처럼 칸 크기가 정해진 곳에선 끈다
inline double g_fs = 1; inline int g_fsOff = 0; inline bool g_still = false, g_h24 = false;
inline double fsz(double s) { if (g_fsOff || g_fs == 1) return s; double k = s <= 18 ? 1 : s >= 30 ? 0 : (30 - s) / 12; return s * (1 + (g_fs - 1) * k); }
// 글자 크기·굵기 가짓수를 묶는다: 작은 글 12 · 설명 13 · 본문 15(그 위 제목·큰 숫자는 그대로), 굵기는 300·400·500·600 넷. 화면마다 11~16 사이 열 가지 크기·아홉 가지 굵기가 섞여 있었다.
// 음수 크기 = 묶지 않고 그 크기 그대로(칸 폭에 맞춰 줄여 계산한 글)
inline double tsz(double s) { if (s < 0) return -s; return s < 11 ? s : s < 14 ? 13 : s < 16.5 ? 15 : s; } // 작은 글은 13 하나로(12pt 는 50cm 거리에서 안 읽힌다는 지적이 되풀이됐다)
inline int twt(int w) { return w <= 300 ? 300 : w < 500 ? 400 : w < 600 ? 500 : 600; }
inline double grow(double v) { return g_fs > 1 ? std::round(v * (1 + (g_fs - 1) * 0.6)) : v; } // 글자를 키우면 줄·칸 높이도 같이 큰다(글만 커지면 칸에 꽉 찼다). 기본 크기에선 그대로
// 크기 한 벌: 주 단추 56 · 보조 단추·고르기·칩 48 · 목록 줄 56 · 누르는 칸은 늘 48 이상.
// 글이 칸에 안 들어가면 글을 줄이지 않는다: 두 줄로 넘기고, 칸을 키우고, 그래도 넘치면 판을 스크롤한다
inline double BTN_H() { return grow(56); } inline double BTN2_H() { return grow(48); } inline double ROW_H() { return grow(56); } static const double GAP = 12, HIT_MIN = 48;
inline void rr(cairo_t* c, double x, double y, double w, double h, double r) {
  r = std::max(0.0, std::min({r, w / 2, h / 2})); cairo_new_sub_path(c);
  cairo_arc(c, x + w - r, y + r, r, -M_PI / 2, 0); cairo_arc(c, x + w - r, y + h - r, r, 0, M_PI / 2);
  cairo_arc(c, x + r, y + h - r, r, M_PI / 2, M_PI); cairo_arc(c, x + r, y + r, r, M_PI, 1.5 * M_PI); cairo_close_path(c);
}
// 면: 한 색으로 칠한 둥근 네모(그림자 없음). tint = 면 색(반투명이면 바탕에 섞임)
inline void surface(cairo_t* c, double x, double y, double w, double h, double r, double a = 1, Col tint = SURF, bool = false);
inline std::string keepAll(const std::string& s) { // CSS word-break: keep-all -> 한글 낱말 안에선 줄을 안 바꾼다(글자 사이에 WORD JOINER)
  std::string o; bool prevWord = false, prevHan = false;
  for (size_t i = 0; i < s.size();) {
    unsigned char c0 = s[i]; int n = c0 < 0x80 ? 1 : c0 < 0xE0 ? 2 : c0 < 0xF0 ? 3 : 4; char32_t c = n == 1 ? c0 : c0 & (0x3F >> (n - 1));
    for (int j = 1; j < n && i + j < s.size(); j++) c = c << 6 | (s[i + j] & 63);
    bool han = c >= 0xAC00 && c <= 0xD7A3, word = !(c == ' ' || c == '\n');
    if (prevWord && word && (han || prevHan)) o += "\u2060";
    o.append(s, i, n); prevWord = word; prevHan = han; i += n;
  }
  return o;
}
// 같은 변환(배율·돌림)이면 pango 문맥을 같이 쓴다: 글마다 새 문맥이면 글꼴 찾기(fontconfig)·글꼴 준비를 매 프레임 다시 한다
inline PangoContext* pangoCtx(cairo_t* c) {
  struct E { double m[5]; PangoContext* p; }; static std::vector<E> ctx;
  cairo_matrix_t m; cairo_get_matrix(c, &m); double k[5] = {m.xx, m.yx, m.xy, m.yy, double(cairo_surface_get_type(cairo_get_target(c)))}; // 표면 종류마다 글꼴 옵션이 다르다(녹화 ≠ 그림)
  for (auto& e : ctx) if (!memcmp(e.m, k, sizeof k)) return e.p;
  if (ctx.size() >= 16) { g_object_unref(ctx.front().p); ctx.erase(ctx.begin()); } // 움직이며 바뀌는 배율(눌림 등)은 오래 안 쓴다
  PangoContext* p = pango_cairo_create_context(c); cairo_font_options_t* fo = cairo_font_options_create(); cairo_font_options_set_hint_metrics(fo, CAIRO_HINT_METRICS_OFF);
  pango_cairo_context_set_font_options(p, fo); cairo_font_options_destroy(fo); ctx.push_back({{k[0], k[1], k[2], k[3], k[4]}, p}); return p;
}
// 글 캐시: 같은 글·같은 모양이면 지난 프레임에 짠 줄(글꼴 고르기·모양 잡기 = 판 그리기에서 가장 비싼 일)을 다시 쓴다. 2초 안 쓰면 버린다.
// 만든 뒤 레이아웃을 고치는 곳(폭·말줄임·줄 수·글꼴 기능)은 tag 를 따로 줘서 다른 곳과 안 섞이게 하고, 고칠 것은 매번 다 다시 정한다
inline unsigned long txtFrame = 0; // uiFrame 마다 +1
struct TxtKey { PangoContext* p; std::string s; double size, ls, width, lh; int weight, al, tag; bool bal;
  bool operator<(const TxtKey& o) const { return std::tie(p, s, size, ls, width, lh, weight, al, tag, bal) < std::tie(o.p, o.s, o.size, o.ls, o.width, o.lh, o.weight, o.al, o.tag, o.bal); } };
struct TxtVal { PangoLayout* l; double w, h; unsigned long used; };
inline std::map<TxtKey, TxtVal> txtCache;
inline void txtSweep() { if (++txtFrame % 60) return; for (auto it = txtCache.begin(); it != txtCache.end();) if (txtFrame - it->second.used > 120) { g_object_unref(it->second.l); it = txtCache.erase(it); } else ++it; }
// 모양 캐시: 같은 모양을 같은 자리·같은 변환으로 다시 그리면 처음 칠한 덮임(A8 마스크)을 그대로 찍는다(길 만들기·안티에일리어싱을 매 프레임 안 함).
// 움직이는 동안(변환·자리가 매번 다르면)은 지난 프레임에도 똑같았던 것만 캐시해서 헛수고가 없다. 색(소스)은 부른 쪽이 정해 둔다. lw > 0 이면 그 두께로 긋기(끝·이음은 지금 c 의 것), 0 이면 채우기
struct ShapeKey { std::string id; double v[10];
  bool operator<(const ShapeKey& o) const { int r = id.compare(o.id); return r ? r < 0 : std::lexicographical_compare(v, v + 10, o.v, o.v + 10); } };
struct ShapeVal { cairo_surface_t* mask; int x, y; unsigned long used; };
inline std::map<ShapeKey, ShapeVal> shapeCache; inline std::map<ShapeKey, unsigned long> shapeSeen;
inline void shape(cairo_t* c, const std::string& id, std::initializer_list<double> args, double lw, const std::function<void(cairo_t*)>& path) {
  if (lw > 0) cairo_set_line_width(c, lw);
  cairo_line_cap_t cap = cairo_get_line_cap(c); cairo_line_join_t join = cairo_get_line_join(c);
  cairo_matrix_t m; cairo_get_matrix(c, &m); ShapeKey k{id, {m.xx, m.yx, m.xy, m.yy, m.x0, m.y0, lw > 0 ? lw + int(cap) * 1e3 + int(join) * 1e4 : 0, 0, 0, 0}}; int i = 7; for (double a : args) if (i < 10) k.v[i++] = a;
#ifdef __EMSCRIPTEN__
  cairo_new_path(c); path(c); lw > 0 ? cairo_stroke(c) : cairo_fill(c); return; // 웹: 브라우저 캔버스가 칠한다(덮임 캐시는 CPU 로 그리는 기기에서만 이득)
#endif
  auto it = shapeCache.find(k);
  if (it == shapeCache.end()) {
    auto s = shapeSeen.find(k); bool again = s != shapeSeen.end() && s->second + 1 == txtFrame;
    cairo_new_path(c); path(c);
    if (!again) { shapeSeen[k] = txtFrame; lw > 0 ? cairo_stroke(c) : cairo_fill(c); return; } // 처음(또는 움직이는 중): 그냥 그린다
    shapeSeen.erase(s); double x0, y0, x1, y1; lw > 0 ? cairo_stroke_extents(c, &x0, &y0, &x1, &y1) : cairo_fill_extents(c, &x0, &y0, &x1, &y1); cairo_new_path(c);
    double X[4] = {x0, x1, x0, x1}, Y[4] = {y0, y0, y1, y1}, a = 1e9, b = 1e9, e = -1e9, f = -1e9;
    for (int j = 0; j < 4; j++) { cairo_user_to_device(c, &X[j], &Y[j]); a = std::min(a, X[j]); b = std::min(b, Y[j]); e = std::max(e, X[j]); f = std::max(f, Y[j]); }
    int ix = int(std::floor(a)) - 1, iy = int(std::floor(b)) - 1, w = std::max(1, int(std::ceil(e)) + 1 - ix), h = std::max(1, int(std::ceil(f)) + 1 - iy);
    cairo_surface_t* ms = cairo_image_surface_create(CAIRO_FORMAT_A8, w, h); cairo_t* mc = cairo_create(ms); cairo_matrix_t mm = m; mm.x0 -= ix; mm.y0 -= iy; cairo_set_matrix(mc, &mm);
    if (lw > 0) { cairo_set_line_width(mc, lw); cairo_set_line_cap(mc, cap); cairo_set_line_join(mc, join); }
    path(mc); lw > 0 ? cairo_stroke(mc) : cairo_fill(mc); cairo_destroy(mc);
    it = shapeCache.emplace(std::move(k), ShapeVal{ms, ix, iy, txtFrame}).first;
  }
  it->second.used = txtFrame; cairo_new_path(c);
  cairo_save(c); cairo_identity_matrix(c); cairo_mask_surface(c, it->second.mask, it->second.x, it->second.y); cairo_restore(c);
}
// 작은 면(둥근 네모)도 모양 캐시로: 판을 다시 그릴 때 시간의 대부분이 둥근 네모를 새로 칠하는(안티에일리어싱) 데 든다. 제자리에 있는 면은 처음 칠한 덮임을 찍기만 한다
// 배치 검사(LUMI_LINT, 그림 찍을 때만): 한 프레임에 그린 칸과 글의 자리(화면 픽셀)를 적어 두고, 글이 칸 밖으로 나가거나 가장자리에 붙었는지·글끼리 겹쳤는지 본다(main.cpp)
struct LintBox { double x, y, w, h; std::string s; bool cut; };
inline bool g_lint = false; inline std::vector<LintBox> lintTxt, lintSurf;
inline void lintAdd(std::vector<LintBox>& v, cairo_t* c, double x, double y, double w, double h, const std::string& s) {
  double cx0, cy0, cx1, cy1; cairo_clip_extents(c, &cx0, &cy0, &cx1, &cy1); double x0 = std::max(x, cx0), y0 = std::max(y, cy0), x1 = std::min(x + w, cx1), y1 = std::min(y + h, cy1);
  if (x1 - x0 < 1 || y1 - y0 < 1) return; bool cut = x1 - x0 < w - 0.5 || y1 - y0 < h - 0.5;
  cairo_user_to_device(c, &x0, &y0); cairo_user_to_device(c, &x1, &y1); v.push_back({x0, y0, x1 - x0, y1 - y0, s, cut});
}
inline void surface(cairo_t* c, double x, double y, double w, double h, double r, double a, Col tint, bool) {
  if (g_lint && a > 0.5) lintAdd(lintSurf, c, x, y, w, h, "");
  src(c, tint, a); if (w * h > 8000) { rr(c, x, y, w, h, r); cairo_fill(c); return; } // 큰 면(목록 바탕)은 그냥 칠하는 게 더 빠르다(재 보니 덮임을 찍는 쪽이 10~20% 느림). 작은 면(글쇠·단추·아이콘 칸)만 캐시
  char id[96]; snprintf(id, sizeof id, "rr%.2f,%.2f,%.2f,%.2f,%.2f", x, y, w, h, r);
  shape(c, id, {}, 0, [=](cairo_t* cc) { rr(cc, x, y, w, h, r); });
}
inline void shapeSweep() { // txtSweep 과 같이(60프레임마다): 2초 안 쓴 것 버림
  if (txtFrame % 60) return;
  for (auto it = shapeCache.begin(); it != shapeCache.end();) if (txtFrame - it->second.used > 120) { cairo_surface_destroy(it->second.mask); it = shapeCache.erase(it); } else ++it;
  for (auto it = shapeSeen.begin(); it != shapeSeen.end();) if (txtFrame - it->second > 2) it = shapeSeen.erase(it); else ++it;
}
struct Txt { // pango 글: 크기 pt, 굵기, 자간(em), 줄 간격(배), 폭(넘으면 줄바꿈)
  PangoLayout* l; double w = 0, h = 0;
  Txt(cairo_t* c, const std::string& s, double size, int weight = 400, double ls = 0, double width = -1, PangoAlignment al = PANGO_ALIGN_LEFT, double lh = 0, bool bal = false, int tag = 0) {
    if (g_en && ls < 0) ls *= 0.5; // 영어(라틴 글자)는 한글만큼 좁히면 답답해 보인다: 자간을 반만 줄인다
    size = fsz(tsz(size)); weight = twt(weight); // 크기·굵기 묶음 -> 설정의 글자 크기
    PangoContext* p = pangoCtx(c); TxtKey k{p, s, size, ls, width, lh, weight, int(al), tag, bal};
    if (auto it = txtCache.find(k); it != txtCache.end()) { l = it->second.l; g_object_ref(l); w = it->second.w; h = it->second.h; it->second.used = txtFrame; return; }
    l = pango_layout_new(p);
    PangoFontDescription* d = pango_font_description_new(); pango_font_description_set_family(d, "Pretendard");
    pango_font_description_set_absolute_size(d, size * PANGO_SCALE); pango_font_description_set_weight(d, PangoWeight(weight));
    pango_layout_set_font_description(l, d); pango_font_description_free(d);
    if (width > 0) { pango_layout_set_width(l, int(width * PANGO_SCALE)); pango_layout_set_wrap(l, PANGO_WRAP_WORD_CHAR); }
    pango_layout_set_alignment(l, al);
    if (ls) { PangoAttrList* a = pango_attr_list_new(); pango_attr_list_insert(a, pango_attr_letter_spacing_new(int(ls * size * PANGO_SCALE))); pango_layout_set_attributes(l, a); pango_attr_list_unref(a); }
    pango_layout_set_text(l, width > 0 ? keepAll(s).c_str() : s.c_str(), -1);
    PangoRectangle ink, log; pango_layout_get_extents(l, &ink, &log); int n = pango_layout_get_line_count(l);
    if (lh && n) pango_layout_set_spacing(l, int((lh * size - log.height / double(PANGO_SCALE) / n) * PANGO_SCALE)); // CSS line-height(배) = 글자 크기 x lh
    if (bal && width > 0 && n > 1) { // CSS text-wrap: balance -> 같은 줄 수로 가장 좁게(끝줄에 한 글자만 남지 않게). 가운데 정렬이면 부른 쪽이 폭을 다시 맞춘다
      double lo = width / 2, hi = width;
      for (int i = 0; i < 7; i++) { double m = (lo + hi) / 2; pango_layout_set_width(l, int(m * PANGO_SCALE)); (pango_layout_get_line_count(l) > n ? lo : hi) = m; }
      pango_layout_set_width(l, int(hi * PANGO_SCALE));
    }
    pango_layout_get_extents(l, &ink, &log); w = log.width / double(PANGO_SCALE); h = log.height / double(PANGO_SCALE);
    g_object_ref(l); txtCache.emplace(std::move(k), TxtVal{l, w, h, txtFrame});
  }
  ~Txt() { g_object_unref(l); }
  Txt(const Txt&) = delete; Txt& operator=(const Txt&) = delete; // layout 참조를 하나씩 쥔다: 베끼면 두 번 풀린다(15차 SEGV)
  void draw(cairo_t* c, double x, double y, Col k, double a = 1) { // 만들 때와 다른 변환에서 그리면 그 문맥을 잠깐 맞췄다가 되돌린다(같이 쓰는 다른 글이 안 바뀌게)
    if (g_lint && a > 0.5) { PangoRectangle ink; pango_layout_get_extents(l, &ink, nullptr); lintAdd(lintTxt, c, x + ink.x / double(PANGO_SCALE), y + ink.y / double(PANGO_SCALE), ink.width / double(PANGO_SCALE), ink.height / double(PANGO_SCALE), pango_layout_get_text(l)); }
    src(c, k, a); cairo_move_to(c, x, y); PangoContext* p = pango_layout_get_context(l);
    if (p == pangoCtx(c)) { pango_cairo_show_layout(c, l); cairo_new_path(c); return; } // 같은 변환이면 문맥은 이미 맞다: 맞추면(set_matrix) 일련번호가 올라 캐시한 글을 전부 다시 짠다(c8 이 찾음)
    const PangoMatrix* pm = pango_context_get_matrix(p); PangoMatrix m0 = pm ? *pm : PangoMatrix PANGO_MATRIX_INIT;
    pango_cairo_update_layout(c, l); pango_cairo_show_layout(c, l); cairo_new_path(c);
    if (pango_context_get_matrix(p) && memcmp(pango_context_get_matrix(p), &m0, sizeof m0)) pango_context_set_matrix(p, &m0);
  }
};

// 뒤 흐리기: 지금까지 그린 그림의 (x, y, w, h) 둥근 네모 안을 흐리게 다시 칠한다(알림 창 뒤). 1/4 로 줄여 상자 흐림 3번(가우스 비슷) 뒤 늘려 붙인다.
// 화면 픽셀로 240x136 쯤이라 한 번에 1ms 안쪽. 그림 표면(image surface)이 아니면(녹화 등) 아무것도 안 한다
inline void blurBehind(cairo_t* c, double x, double y, double w, double h, double r, double a = 1) {
#ifdef __EMSCRIPTEN__
  cairo_web_blur(c, x, y, w, h, r, a); return; // 웹: 픽셀을 읽지 않고 캔버스끼리 줄였다 늘린다
#endif
  cairo_surface_t* tg = cairo_get_group_target(c); if (cairo_surface_get_type(tg) != CAIRO_SURFACE_TYPE_IMAGE || a <= 0.01) return;
  double X[4] = {x, x + w, x, x + w}, Y[4] = {y, y, y + h, y + h}, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (int i = 0; i < 4; i++) { cairo_user_to_device(c, &X[i], &Y[i]); x0 = std::min(x0, X[i]); y0 = std::min(y0, Y[i]); x1 = std::max(x1, X[i]); y1 = std::max(y1, Y[i]); }
  int SW = cairo_image_surface_get_width(tg), SH = cairo_image_surface_get_height(tg), ix = std::max(0, int(std::floor(x0))), iy = std::max(0, int(std::floor(y0))), iw = std::min(SW, int(std::ceil(x1))) - ix, ih = std::min(SH, int(std::ceil(y1))) - iy;
  if (iw < 8 || ih < 8) return; const int K = 4; int sw = (iw + K - 1) / K, sh = (ih + K - 1) / K;
  cairo_surface_flush(tg); const uint8_t* sp = cairo_image_surface_get_data(tg); int sst = cairo_image_surface_get_stride(tg);
  cairo_surface_t* sm = cairo_image_surface_create(CAIRO_FORMAT_RGB24, sw, sh); uint8_t* d = cairo_image_surface_get_data(sm); int dst = cairo_image_surface_get_stride(sm);
  for (int yy = 0; yy < sh; yy++) for (int xx = 0; xx < sw; xx++) { // 4x4 평균으로 줄이기
    unsigned s0 = 0, s1 = 0, s2 = 0, n = 0;
    for (int j = 0; j < K && iy + yy * K + j < iy + ih; j++) { const uint8_t* q = sp + (iy + yy * K + j) * sst + (ix + xx * K) * 4; for (int i = 0; i < K && xx * K + i < iw; i++, q += 4, n++) { s0 += q[0]; s1 += q[1]; s2 += q[2]; } }
    uint8_t* o = d + yy * dst + xx * 4; if (!n) n = 1; o[0] = s0 / n; o[1] = s1 / n; o[2] = s2 / n; o[3] = 255;
  }
  std::vector<uint8_t> tmp(size_t(std::max(sw, sh)) * 4);
  auto box = [&](uint8_t* p, int n, int step) { const int R = 2; for (int ch = 0; ch < 3; ch++) { int acc = 0; for (int i = -R; i <= R; i++) acc += p[std::clamp(i, 0, n - 1) * step + ch];
      for (int i = 0; i < n; i++) { tmp[i * 4 + ch] = acc / (2 * R + 1); acc += p[std::min(n - 1, i + R + 1) * step + ch] - p[std::max(0, i - R) * step + ch]; } }
    for (int i = 0; i < n; i++) for (int ch = 0; ch < 3; ch++) p[i * step + ch] = tmp[i * 4 + ch]; };
  for (int pass = 0; pass < 3; pass++) { for (int yy = 0; yy < sh; yy++) box(d + yy * dst, sw, 4); for (int xx = 0; xx < sw; xx++) box(d + xx * 4, sh, dst); }
  cairo_surface_mark_dirty(sm);
  cairo_save(c); rr(c, x, y, w, h, r); cairo_clip(c); cairo_identity_matrix(c); // 길(자를 곳)은 지금 변환으로 만들고, 붙이기는 화면 픽셀 그대로
  cairo_translate(c, ix, iy); cairo_scale(c, K, K); cairo_set_source_surface(c, sm, 0, 0); cairo_pattern_set_filter(cairo_get_source(c), CAIRO_FILTER_BILINEAR); cairo_pattern_set_extend(cairo_get_source(c), CAIRO_EXTEND_PAD);
  cairo_paint_with_alpha(c, a); cairo_restore(c); cairo_surface_destroy(sm);
}

// ---- 화면 상태
struct Hit { double x, y, w, h; std::string id; std::function<void()> f; std::function<void(double, double, int)> drag; }; // drag(x, y, 0 누름 1 끎 2 뗌): 밀대 등
struct Ui {
  double W, H; Eyes eyes; Brain brain{eyes}; double t = 0;
  std::vector<Hit> hits; std::string press; double px = 0, py = 0, pt0 = 0, maxD = 0, lastX = 0, revT = 0; int dir = 0, rev = 0; bool pressFace = false, ptt = false;
  // 판(처음 설정): k 열림 정도(스프링), 판 자리
  std::string card; double k = 0, kv = 0; bool shownCard = false;
  json setup; bool setupOk = false; double setupTry = -9, welcomeAt = -1;
  int step = 0; double sp[10] = {0, 1, 1, 1, 1, 1, 1, 1, 1, 1}, so[10] = {1}, bar = 0, barA = 0;
  json net; double netAt = -99; bool netBusy = false; std::string sel, netMsg; bool joining = false, selHide = false; // selHide: 숨긴 Wi‑Fi(이름을 직접 넣는 칸 ssidF)
  double hello0 = 0;
  // 키보드·입력 칸
  Field ask, name, botf, pass, ssidF; Field* focus = nullptr; double kb = 0; bool shift = false; std::string kpress; double kpressAt = 0;
  // 자막·말
  std::string me, mo; double sayA = 0, sayHideAt = -1; bool aiNote = false; std::string helpTail; /* aiNote: 지금 자막이 AI 답이라 '틀릴 수 있어요' 한 줄을 밑에 · helpTail: 위기 도움말(서버 help), 말이 끝난 뒤 자막으로 남긴다 */ bool talking = false; int utt = 0; std::shared_ptr<Clip> held;
  double sylT = 0, sylDur = 1, sylAmp = 0; size_t sylI = 0; std::u32string sylS; bool sylGo = false;
  std::vector<std::pair<double, std::string>> emos; // 다음 say() 의 문장마다 표정(말 길이에서 몇 % 지점, 표정): reply() 가 AI 답의 emos 로 채운다
  std::vector<json> hist; double dockA = 0, recA = 0, ca = 0, dt = 1 / 60.0, eyeS = 0, eyeCy = 0;
  // 앱 판: drawn = 내용을 그리는 판(닫히는 동안에도 남음). 끌어 올리기(스크롤): 영역은 그리면서 등록, 위치는 id 마다
  struct Mark { double y; int t; }; std::vector<Mark> marks; size_t scHit0 = 0; std::map<std::string, double> scRest; // marks: 지금 스크롤 영역 안의 줄 경계(0 줄 사이 · 1 묶음 위 · 2 묶음 아래 · 3 머리글) · scRest: 마지막으로 밀던 때
  std::string drawn; std::vector<Hit> scs; std::map<std::string, double> sy, smax; std::string scId; bool scMoved = false; double scLast = 0, hitDy = 0;
  std::string flId, scBarId; double flV = 0, scV = 0, scAt = 0, scBarAt = -9; // 손을 뗀 뒤 미끄러지는 목록(id·속도 pt/초) · 끄는 동안의 속도 · 마지막 움직임 시각 · 스크롤 막대를 마지막으로 보인 때
  double shY = 0, shH = 0, shA = 0; // 판 위쪽의 옅은 빛(appDraw): 목록 끝을 판 색으로 흐리게 지울 때 그 자리의 판 색을 맞춘다
  int askSeq = 0; // 말 걸기 순번: 늦게 온 옛 답은 버린다
  struct Speech { std::vector<std::string> text, wav; std::vector<char> got; size_t next = 0; bool busy = false, paged = false; int my = 0; double d = 0; std::function<void()> end; std::shared_ptr<Clip> held; std::vector<std::pair<double, std::string>> emos; }; std::shared_ptr<Speech> speech; // 문장 단위로 나눠 받는 목소리
  std::function<void(double, double, int)> drag;
  std::function<void(double, double, int)> dragWait; // 스크롤 안의 밀대: 가로로 밀기 시작할 때까지 기다린다(세로면 목록 스크롤)
  int dmg[4] = {0, 0, 0, 0}, eyeR[4] = {0, 0, 0, 0}; std::string calm, quietSig; bool quiet = false, slow = false; double quietUntil = 0; // quiet: 그대로인 판(uiQuiet) // 바뀐 곳(화면 픽셀) · 지난 눈 둘레 · 눈만 움직이던 때의 아래 막대 상태
  double clip0 = -1e9, clip1 = 1e9, still = 0, bri = 1, dim = 1, dimAll = 1, offA = 0; int shx = 0, shy = 0; bool night = false; // clip: 지금 그리는 스크롤 영역(밖으로 밀려난 단추는 안 눌림) · still: 마지막으로 만진 뒤 초 · bri: 화면 밝기(백라이트 없을 때 어둡게 칠함) · dim: 가만히 둔 아래 막대 밝기 · dimAll: 잘 시간 화면 전체 밝기 · offA: 꺼짐(검은 화면 = OLED 픽셀 꺼짐) · shx,shy: 번인 막기로 화면 전체를 옮긴 만큼
};

// 그 높이(화면 y)의 판 색: 판 위쪽 옅은 빛까지 섞은 색(목록 끝 지우기·줄 사이 틈이 판 바탕과 같은 색이 되게)
inline Col panelAt(Ui& u, double y) { double sh = u.shA * clamp01(1 - (y - u.shY) / std::max(1.0, u.shH)); return {PANEL.r + (1 - PANEL.r) * sh, PANEL.g + (1 - PANEL.g) * sh, PANEL.b + (1 - PANEL.b) * sh, 1}; }
// 묶음 안 줄 사이: 가는 줄 대신 판 색 틈(3pt)으로 줄마다 따로 떨어진 칸처럼(틈 위아래 귀는 둥글게 깎는다). y = 두 줄의 경계
inline void rowGap(Ui& u, cairo_t* c, double x, double y, double w, double r = 6, double g = 3) {
  if (u.clip0 > -1e8) u.marks.push_back({y, 0});
  src(c, panelAt(u, y - u.hitDy)); double a = y - g / 2, b = y + g / 2; cairo_rectangle(c, x - .5, a, w + 1, g);
  cairo_move_to(c, x - .5, b); cairo_line_to(c, x + r, b); cairo_arc_negative(c, x + r, b + r, r, 1.5 * M_PI, M_PI); cairo_line_to(c, x - .5, b + r); cairo_close_path(c);
  cairo_move_to(c, x + w + .5, b); cairo_line_to(c, x + w - r, b); cairo_arc(c, x + w - r, b + r, r, 1.5 * M_PI, 2 * M_PI); cairo_line_to(c, x + w + .5, b + r); cairo_close_path(c);
  cairo_move_to(c, x - .5, a); cairo_line_to(c, x + r, a); cairo_arc(c, x + r, a - r, r, .5 * M_PI, M_PI); cairo_line_to(c, x - .5, a - r); cairo_close_path(c);
  cairo_move_to(c, x + w + .5, a); cairo_line_to(c, x + w - r, a); cairo_arc_negative(c, x + w - r, a - r, r, .5 * M_PI, 0); cairo_line_to(c, x + w + .5, a - r); cairo_close_path(c);
  cairo_fill(c);
}

// ---- ui.cpp
void say(Ui& u, const std::string& text, std::string emo = "neutral", std::function<void()> then = nullptr);
void ask(Ui& u, std::string q, bool byVoice);
void talkNow(Ui& u);                                       // 듣기 시작(마이크 단추를 누른 것처럼)
void listenAfter(Ui& u);                                  // 한 번 듣기(조용하면 말없이 끝): 울린 뒤 대답을 받으려고
bool ringHeard(Ui& u, const std::string& q, std::function<void()> pass); // 방금 울린 알람·약에 한 짧은 대답이면 처리(true), 아니면 false 또는 나중에 pass()
void sub(Ui& u, const std::string* me, const std::string& mo);
extern bool uiWhole; // 시험: 늘 화면 전체를 다시 그린다(눈만 다시 그리는 것과 같은 그림인지 견줄 때)
void remember(Ui& u, const std::string& role, const std::string& text);
void reply(Ui& u, const json& j, bool byVoice = false, int step = 0); // AI 답(말 + acts) -> 말하고 할 일 하기
std::string friendly(const Http& r);
void focusOn(Ui& u, Field* f);
void open(Ui& u, const std::string& card); // 판 열기("" = 닫기). 판에서 판으로는 앞 판 내용이 바로 사라진다
void hit(Ui& u, double x, double y, double w, double h, const std::string& id, std::function<void()> f, std::function<void(double, double, int)> drag = nullptr); // 누를 곳(스크롤 영역 밖으로 밀려난 건 빼고)
void btn(Ui& u, cairo_t* c, double x, double y, double w, double h, const std::string& id, const std::string& label, bool pri, std::function<void()> f, double a = 1, bool bright = false); // bright: 둘째 단추를 흰 칸으로
void field(Ui& u, cairo_t* c, Field& f, double x, double y, double w, double h, double size, double r, bool dark, double a);
double scrollBegin(Ui& u, cairo_t* c, const std::string& id, double x, double y, double w, double h); // 자르고 밀린 만큼(돌려줌) 올려 그린다
void scrollEnd(Ui& u, cairo_t* c, const std::string& id, double contentH);
void netPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a, bool top = false); // Wi‑Fi 목록·비밀번호(처음 설정·설정 같이)
void netLoad(Ui& u); // 8초에 한 번 /api/net -> u.net
void kbHide(Ui& u);
// ---- apps.cpp: 앱 서랍과 앱들
void icon(cairo_t* c, const char* d, double x, double y, double size, Col k, double lw = 1.5, bool fill = false); // svg path(24 칸) 그리기
void appDraw(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
void appOpened(Ui& u, const std::string& name);
bool appKnown(const std::string& name);
std::function<void()> appDo(Ui& u, const std::string& type, const std::string& arg); // AI 가 붙인 일 -> 화면(말이 끝난 뒤 할 것을 돌려줌)
void appResult(Ui& u, const std::string& type, const json& r); // 기다린 일(문서 읽기 등)의 결과
std::string appFast(Ui& u, const std::string& q); // AI 없이 바로 답할 말("계속" 읽기). 없으면 ""
json appState(Ui& u);
void appLink(Ui& u, const json& c);       // 시험: 한몸 명령 하나(linkTick 이 받은 것처럼)
void appSetupTake(Ui& u, const json& j);  // 시험: 맞추기로 바뀐 설정을 받아들이기
std::string ddParse(const std::string& s, const std::string& today); // 디데이 날짜: "12-25" -> 다가오는 그날 "YYYY-MM-DD", 틀리면 ""
double unitConv(int cat, int from, int to, double v);             // 단위 변환(갈래 0 길이 1 무게 2 온도 3 넓이 4 부피)
std::string devConv(int tool, int dir, const std::string& in);  // 개발 도구: 0 Base64 1 URL 2 JSON 3 SHA-256 4 시간 5 진법 6 색(dir 0|1 = 인코딩|디코딩 등), 틀리면 ""
bool devColor(const std::string& in, int& r, int& g, int& b);
std::string calcEval(const std::string& e);             // 계산기: "1+2*3" -> "7", 틀리면 ""
std::string parseHm(std::string s);                     // "7" "730" "0730" "7:30" -> "07:30", 틀리면 ""
void appTick(Ui& u, double dt);                         // 타이머·알람·일정 시각·잠·사진 액자·메일
double appNext(Ui& u);                                // 열린 판 내용이 다음에 바뀌는 시각(now() 기준, 계속 움직이면 지금)
void appFace(Ui& u, cairo_t* c, double a);              // 얼굴 위 작은 것(타이머 칩)
bool appTouch(Ui& u);                                   // 화면을 누름: 울리는 알람 끄기·저절로 뜬 액자 닫기 -> true 면 그 누름은 끝
void botLabel(Ui& u);                                   // 로봇 이름(처음 설정에서 정함) -> 말 걸기 칸 문구
void langApply(Ui& u);                                  // 지금 언어(setLang)에 맞춰 입력 칸 문구·기본 글자판(영어=영문)을 다시 정한다
void langSet(Ui& u, const std::string& l);              // 언어 바꾸기("ko"|"en"): setLang + u.setup["lang"] + langApply (저장은 부른 쪽이 setupSave)
void setupSave(Ui& u);                                  // u.setup(이름·지역·잠·소리…) 저장
bool hwHas(const char* part, bool dflt);                // 달린 부품(기기 서버 /api/hw: mic·speaker·camera·battery…). 아직 모르면(서버가 안 켜졌거나 옛 서버) dflt
void hwScene(const json& j);                            // 화면 찍기·시험: 부품을 정해 둔다
void storeSave(const std::string& name, const json& v); // 기기 서버 data/<name>.json 에 저장(한 줄로, 서버가 다시 켜지는 중이면 기다렸다가)
void storeLoad(const std::string& name, std::function<void(const json&)> done); // 받기(그사이 저장했으면 버림)
// 처음 설정에서 같이 쓰는 설정 조각
void placePane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
void sleepPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
void googlePane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a, bool small);
bool termsNeed(Ui& u);                                   // 이용약관·개인정보처리방침 동의가 필요한가(서버 GET /api/terms, srv/legal.mjs)
bool termsGateOn(Ui& u);                                 // 동의 판이 지금 화면을 덮는가
bool termsGateBusy(Ui& u);                               // 동의 판이 떠 있거나 사라지는 중(화면 전체를 다시 그린다)
void termsGate(Ui& u, cairo_t* c);                       // 동의 판(화면 전체, 맨 위). uiFrame 이 키보드 다음에 그린다
void termsScene(Ui& u, bool first);                      // 화면 찍기: 서버 없이 동의 판(바뀜 / 처음)
void talkPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);   // 먼저 말 걸기(처음 설정)
void adminPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);  // 관리자 비밀번호(처음 설정)
bool adminReady();                                          // 관리자 비밀번호를 정했나(처음 물으면 서버에 확인)
bool googleOn();
std::string setupVoice(Ui& u, int step, const std::string& text); // 처음 설정을 말로: 받아쓴 글을 지금 장(3 이름·4 동네·5 잘 시간·6 말 걸기)에 넣고 확인 글(빈 글 = 못 알아들음)
// ---- media.cpp: 소리(알림음·음악)·사진·QR
void chime(const std::string& tone);
namespace music {
void play(const std::string& name); void pause(); void resume(); void seek(double sec); void stop();
bool playing(); bool loaded(); double pos(); double dur(); std::string cur();
void onEnd(std::function<void()> f);
}
cairo_surface_t* imageLoad(const std::string& bytes, int maxW, int maxH); // jpeg·png·gif·webp -> 화면에 맞게 줄인 그림(EXIF 방향 반영). 실패하면 nullptr
bool qrDraw(cairo_t* c, const std::string& text, double x, double y, double size, Col k);
// ---- term.cpp: 터미널(기기 서버의 셸, libvterm 으로 화면을 그림)
void termDraw(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
bool termKey(Ui& u, int code, bool shift, bool ctrl); // 터미널이 열려 있으면 실제 키보드는 셸로
void termSend(const std::string& s);
void termIdle(Ui& u);                   // 터미널 판이 아니면 셸 출력 받기를 끊는다(appTick 이 부름)
void termRun(const std::string& cmd);     // 셸이 비었을 때 친다(6초 안에 안 비면 버리고 알림). 앱 서랍에서 누른 글자 앱
void termPrefill(const std::string& cmd); // 화면 키보드 칸에 넣어만 둔다(사용자가 [실행])
// ---- ext.cpp: 터미널로 깐 앱(.desktop · sudo apt 로 깐 명령 · ~/.local/bin). 그림 앱은 cage 에 화면을 넘긴다
struct ExtApp { std::string id, name, exec, icon; bool term = false; };
const std::vector<ExtApp>& extApps(); // 서랍이 부름. 2초마다 폴더·apt 기록이 바뀌었는지 보고 다시 읽음
void extIcon(cairo_t* c, const ExtApp& a, double cx, double cy, double size, double alpha);
void extRun(Ui& u, const ExtApp& a);
void browserOpen(Ui& u, const std::string& url = "https://www.google.com"); // 기본 브라우저(Cog, 구글 첫 화면)
int adminState();                 // 관리자 비밀번호: -1 확인 중 · 0 없음 · 1 있음 · -2 없는 OS
void adminCheck();                // 다시 확인(설정 › 개발자로 가기 전에)
void setupTab(Ui& u, const std::string& t); // 설정의 한 페이지로 바로 열기
std::vector<std::string> aptMine(const std::string& historyLog); // apt 기록 -> 사용자가 직접 깐 꾸러미
#if defined(__x86_64__)
inline constexpr const char* DPKG_ARCH = "amd64"; // dpkg 의 기기 종류(Multi-Arch: same 꾸러미는 info/<이름>:<종류>.list)
#else
inline constexpr const char* DPKG_ARCH = "arm64";
#endif
