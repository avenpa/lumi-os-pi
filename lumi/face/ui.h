// Shared by ui.cpp, apps.cpp, media.cpp and term.cpp: drawing tools (colors, text, rounded rects), screen state (Ui), speaking and opening panels.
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
// never throws on broken characters (a throw on the thread that sends to the server would end the program)
inline std::string jdump(const json& j) { return j.dump(-1, ' ', false, json::error_handler_t::replace); }

// form of address: a name containing "나" must not become "나님"
inline std::string callName(const std::string& n) { return n == "나" || n == "저" || n == "내" || n == "본인" || n == "나야" ? "" : n; }
inline double clamp01(double x) { return std::max(0.0, std::min(1.0, x)); }
inline double ease(double x) { return x * x * (3 - 2 * x); }
// similar to CSS ease
inline double approach(double v, double to, double rate, double dt) { return v + (to - v) * (1 - std::exp(-rate * dt)); }
inline void utf8(std::string& s, char32_t c) {
  if (c < 0x80) s += char(c);
  else if (c < 0x800) { s += char(0xC0 | c >> 6); s += char(0x80 | (c & 63)); }
  else if (c < 0x10000) { s += char(0xE0 | c >> 12); s += char(0x80 | (c >> 6 & 63)); s += char(0x80 | (c & 63)); }
  else { s += char(0xF0 | c >> 18); s += char(0x80 | (c >> 12 & 63)); s += char(0x80 | (c >> 6 & 63)); s += char(0x80 | (c & 63)); }
}
inline size_t ulen(const std::string& s) { size_t n = 0; for (unsigned char ch : s) n += (ch & 0xC0) != 0x80; return n; }
// cut by bytes without splitting a character (broken UTF-8 cannot become json, which would break saving and conversation)
inline std::string cut8(std::string s, size_t n) { if (s.size() <= n) return s; while (n && (s[n] & 0xC0) == 0x80) n--; s.resize(n); return s; }
// cut by character count
inline std::string cutN(const std::string& s, size_t n) { size_t i = 0, k = 0; for (; i < s.size(); i++) if ((s[i] & 0xC0) != 0x80 && k++ == n) break; return s.substr(0, i); }

// ---- drawing tools
struct Col { double r, g, b, a; };
inline Col hex(unsigned v, double a = 1) { return {(v >> 16 & 255) / 255.0, (v >> 8 & 255) / 255.0, (v & 255) / 255.0, a}; }
inline void src(cairo_t* c, Col k, double a = 1) { cairo_set_source_rgba(c, k.r, k.g, k.b, k.a * a); }
// The default is the dark theme (see applyTheme below: panel = body ink color, accent = coral side button, primary button = eye gray). The values right below are the old light theme (LUMI_THEME=light) and the notes on these lines refer to it.
// Robot design: the panel is the enlarged eye itself (eye gray). Cells are a clearly lighter gray than the panel (SURF), the lightest cell (SELC) is for app tiles and confirm dialogs, text is ink, and there is a single accent, orange (on, start, = : about one per screen). Red only for delete.
// No iOS imitation: titles and tabs on the left, groups separated by gaps instead of thin lines, delete as a trash button, confirm dialogs from the bottom. Light cell = tappable, cell darker than the panel = where you are (tab), ink cell = chosen value.
// Lessons from reviews: light gray on gray disappears, many black cells feel heavy (app tiles, settings icons), an ink knob on orange looks like a hole, white pill tabs look like iOS.
// Corners are rounded rects like the eye (about 1/3 of the height). Tones only, no shadows or glass.
inline Col PANEL = hex(0xb4b9bf), INK = hex(0x121417), INK2 = hex(0x2c3136), FAINT = hex(0x363b41), SEP = hex(0, .1), SURF = hex(0xd5d8dc),
           SURF2 = hex(0, .06), PRESS = hex(0, .07), TRACK = hex(0, .16), SELC = hex(0xeceef0), KNOB = hex(0xf7f8f9), DINK = hex(0xeceef0), DINK2 = hex(0xb9bfc5), DFAINT = hex(0x929aa1), DSURF = hex(0xffffff, .08), REC = hex(0xff5c6c),
           // ACC = ink (text buttons, checks, chosen items) · delete · Saturday · GRN/ORG = accent orange (on, start) · TILE2 = function cell
           ACC = hex(0x121417), RED = hex(0xb8281a), SAT = hex(0x2d52b0), GRN = hex(0xff6a3d), ORG = hex(0xff6a3d), TILE2 = hex(0xa4a9b0);
// Colors that change with the theme but are "text on a filled cell", so they must not follow INK: ONACC = text on ink cells (ACC, INK, primary button) · ONLT = text on orange, eye gray and white cells (always ink) · ORG2 = pressed orange · TRACKOFF = off switch track
// ALNO = [Cancel] cell of the confirm dialog · FACEBG/FACEEYE = small robot face on an empty screen · KEYLIT = lit key (shift), open-app button · QRBG/QRINK = QR (ink dots on white even on the dark panel, or phones cannot read it) · CALCP = pressed function key · SHINE = strength of the faint light at the top of the panel
inline Col ONACC = hex(0xeceef0), ONLT = hex(0x121417), ORG2 = hex(0xd9532a), TRACKOFF = hex(0x7c8289), ALNO = hex(0xd0d4d8), FACEBG = hex(0x2c3136), FACEEYE = hex(0xb4b9bf),
           KEYLIT = hex(0xb4b9bf), QRBG = hex(0xeceef0), QRINK = hex(0x121417), CALCP = hex(0x8f949b);
inline double SHINE = .13; inline bool g_dark = false;
// Dark theme: panel = body ink color (one tone lighter than model.js shell 0x1c1d21 to tell it from the LCD black), text = eye gray family, accent = the coral of the side button (model.js coral 0xff8d75), just one.
// Cells are lighter than the panel (SURF); function cells, the chosen tab and pressed states one tone lighter still (TILE2: making them darker than the panel produced many black cells that felt heavy). Chosen item and primary button = eye gray cell (ACC = eye color) with ink text.
inline void applyTheme(bool dark) {
  g_dark = dark; if (!dark) return;
  PANEL = hex(0x232529); SURF = hex(0x303338); SELC = hex(0x3b3e44); TILE2 = hex(0x3e4147); KNOB = hex(0xf2f3f5);
  INK = hex(0xeceef0); INK2 = hex(0xc4c9ce); FAINT = hex(0x9ba1a8); SEP = hex(0xffffff, .08); SURF2 = hex(0xffffff, .06); PRESS = hex(0xffffff, .07); TRACK = hex(0xffffff, .16);
  ACC = hex(0xb4b9bf); RED = hex(0xe5484d); SAT = hex(0x9db2ea); GRN = ORG = hex(0xff8d75); ORG2 = hex(0xe8735c);
  ONACC = hex(0x121417); TRACKOFF = hex(0x50555c); ALNO = hex(0x4a4e55); FACEBG = hex(0x0a0a0c); KEYLIT = hex(0xb4b9bf); QRBG = hex(0xffffff); CALCP = hex(0x4c5057); SHINE = .03;
  g_panelRGB[0] = PANEL.r; g_panelRGB[1] = PANEL.g; g_panelRGB[2] = PANEL.b;
}
// eye-shaped corners
inline double eyeR(double h) { return h * 0.32; }
// Settings > Screen and text: font size (g_fs scale), reduced motion (g_still), 24-hour clock (g_h24). uiFrame reads them from the settings every frame.
// Font size applies fully to body text (up to 18pt) and less to big numbers and titles (from 30pt on it stays, so clock digits do not leave the panel). g_fsOff: turned off where the cell size is fixed, like the keyboard.
inline double g_fs = 1; inline int g_fsOff = 0; inline bool g_still = false, g_h24 = false;
inline double fsz(double s) { if (g_fsOff || g_fs == 1) return s; double k = s <= 18 ? 1 : s >= 30 ? 0 : (30 - s) / 12; return s * (1 + (g_fs - 1) * k); }
// Bundles font sizes and weights: small 12, caption 13, body 15 (titles and big numbers above that stay), weights 300, 400, 500, 600. This avoids a mix of ten sizes between 11 and 16 and nine weights across screens.
// A negative size = not bundled, used as is (text computed to shrink to a cell width)
// small text is one size, 13 (12pt is unreadable at 50 cm)
inline double tsz(double s) { if (s < 0) return -s; return s < 11 ? s : s < 14 ? 13 : s < 16.5 ? 15 : s; }
inline int twt(int w) { return w <= 300 ? 300 : w < 500 ? 400 : w < 600 ? 500 : 600; }
// when the font grows, line and cell heights grow too (otherwise text fills the cell). Unchanged at the default size
inline double grow(double v) { return g_fs > 1 ? std::round(v * (1 + (g_fs - 1) * 0.6)) : v; }
// Size set: primary button 56 · secondary button, picker, chip 48 · list row 56 · tap targets are always at least 48.
// If text does not fit a cell, do not shrink the text: wrap to two lines, enlarge the cell, and if it still overflows scroll the panel.
inline double BTN_H() { return grow(56); } inline double BTN2_H() { return grow(48); } inline double ROW_H() { return grow(56); } static const double GAP = 12, HIT_MIN = 48;
inline void rr(cairo_t* c, double x, double y, double w, double h, double r) {
  r = std::max(0.0, std::min({r, w / 2, h / 2})); cairo_new_sub_path(c);
  cairo_arc(c, x + w - r, y + r, r, -M_PI / 2, 0); cairo_arc(c, x + w - r, y + h - r, r, 0, M_PI / 2);
  cairo_arc(c, x + r, y + h - r, r, M_PI / 2, M_PI); cairo_arc(c, x + r, y + r, r, M_PI, 1.5 * M_PI); cairo_close_path(c);
}
// Fill: a rounded rect in one color (no shadow). tint = fill color (translucent blends with the background)
inline void surface(cairo_t* c, double x, double y, double w, double h, double r, double a = 1, Col tint = SURF, bool = false);
// CSS word-break: keep-all -> no line break inside a Korean word (WORD JOINER between characters)
inline std::string keepAll(const std::string& s) {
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
// Share the pango context for the same transform (scale, rotation): a new context per text redoes font lookup (fontconfig) and font setup every frame.
inline PangoContext* pangoCtx(cairo_t* c) {
  struct E { double m[5]; PangoContext* p; }; static std::vector<E> ctx;
  // font options differ per surface type (recording != image)
  cairo_matrix_t m; cairo_get_matrix(c, &m); double k[5] = {m.xx, m.yx, m.xy, m.yy, double(cairo_surface_get_type(cairo_get_target(c)))};
  for (auto& e : ctx) if (!memcmp(e.m, k, sizeof k)) return e.p;
  // scales that change while animating (press etc.) are not kept long
  if (ctx.size() >= 16) { g_object_unref(ctx.front().p); ctx.erase(ctx.begin()); }
  PangoContext* p = pango_cairo_create_context(c); cairo_font_options_t* fo = cairo_font_options_create(); cairo_font_options_set_hint_metrics(fo, CAIRO_HINT_METRICS_OFF);
  pango_cairo_context_set_font_options(p, fo); cairo_font_options_destroy(fo); ctx.push_back({{k[0], k[1], k[2], k[3], k[4]}, p}); return p;
}
// Text cache: for the same text and look, reuse the lines laid out in the previous frame (font selection and shaping are the most expensive part of drawing a panel). Dropped after 2 s unused.
// Code that adjusts a layout after creating it (width, ellipsis, line count, font features) gets its own tag so it does not mix with others, and everything it adjusts is set again each time.
// +1 per uiFrame
inline unsigned long txtFrame = 0;
struct TxtKey { PangoContext* p; std::string s; double size, ls, width, lh; int weight, al, tag; bool bal;
  bool operator<(const TxtKey& o) const { return std::tie(p, s, size, ls, width, lh, weight, al, tag, bal) < std::tie(o.p, o.s, o.size, o.ls, o.width, o.lh, o.weight, o.al, o.tag, o.bal); } };
struct TxtVal { PangoLayout* l; double w, h; unsigned long used; };
inline std::map<TxtKey, TxtVal> txtCache;
inline void txtSweep() { if (++txtFrame % 60) return; for (auto it = txtCache.begin(); it != txtCache.end();) if (txtFrame - it->second.used > 120) { g_object_unref(it->second.l); it = txtCache.erase(it); } else ++it; }
// Shape cache: redrawing the same shape at the same place with the same transform stamps the coverage (A8 mask) painted the first time, instead of rebuilding the path and anti-aliasing every frame.
// While animating (transform or position differs each time) only what was identical in the previous frame is cached, so no work is wasted. The color (source) is set by the caller. lw > 0 strokes with that width (caps and joins from the current c), 0 fills.
struct ShapeKey { std::string id; double v[10];
  bool operator<(const ShapeKey& o) const { int r = id.compare(o.id); return r ? r < 0 : std::lexicographical_compare(v, v + 10, o.v, o.v + 10); } };
struct ShapeVal { cairo_surface_t* mask; int x, y; unsigned long used; };
inline std::map<ShapeKey, ShapeVal> shapeCache; inline std::map<ShapeKey, unsigned long> shapeSeen;
inline void shape(cairo_t* c, const std::string& id, std::initializer_list<double> args, double lw, const std::function<void(cairo_t*)>& path) {
  if (lw > 0) cairo_set_line_width(c, lw);
  cairo_line_cap_t cap = cairo_get_line_cap(c); cairo_line_join_t join = cairo_get_line_join(c);
  cairo_matrix_t m; cairo_get_matrix(c, &m); ShapeKey k{id, {m.xx, m.yx, m.xy, m.yy, m.x0, m.y0, lw > 0 ? lw + int(cap) * 1e3 + int(join) * 1e4 : 0, 0, 0, 0}}; int i = 7; for (double a : args) if (i < 10) k.v[i++] = a;
#ifdef __EMSCRIPTEN__
  // web: the browser canvas paints (a coverage cache only pays off on devices that draw on the CPU)
  cairo_new_path(c); path(c); lw > 0 ? cairo_stroke(c) : cairo_fill(c); return;
#endif
  auto it = shapeCache.find(k);
  if (it == shapeCache.end()) {
    auto s = shapeSeen.find(k); bool again = s != shapeSeen.end() && s->second + 1 == txtFrame;
    cairo_new_path(c); path(c);
    // first time (or moving): just draw
    if (!again) { shapeSeen[k] = txtFrame; lw > 0 ? cairo_stroke(c) : cairo_fill(c); return; }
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
// Small fills (rounded rects) use the shape cache too: most of the time redrawing a panel goes into repainting rounded rects (anti-aliasing). A fill that stays in place only stamps the coverage painted the first time.
// Layout lint (LUMI_LINT, only when taking screenshots): records the cells and text positions drawn in a frame (screen pixels) and checks whether text leaves its cell, touches an edge or overlaps other text (main.cpp).
struct LintBox { double x, y, w, h; std::string s; bool cut; };
inline bool g_lint = false; inline std::vector<LintBox> lintTxt, lintSurf;
inline void lintAdd(std::vector<LintBox>& v, cairo_t* c, double x, double y, double w, double h, const std::string& s) {
  double cx0, cy0, cx1, cy1; cairo_clip_extents(c, &cx0, &cy0, &cx1, &cy1); double x0 = std::max(x, cx0), y0 = std::max(y, cy0), x1 = std::min(x + w, cx1), y1 = std::min(y + h, cy1);
  if (x1 - x0 < 1 || y1 - y0 < 1) return; bool cut = x1 - x0 < w - 0.5 || y1 - y0 < h - 0.5;
  cairo_user_to_device(c, &x0, &y0); cairo_user_to_device(c, &x1, &y1); v.push_back({x0, y0, x1 - x0, y1 - y0, s, cut});
}
inline void surface(cairo_t* c, double x, double y, double w, double h, double r, double a, Col tint, bool) {
  if (g_lint && a > 0.5) lintAdd(lintSurf, c, x, y, w, h, "");
  // large fills (list background) are faster to just paint (stamping coverage measured 10-20% slower). Only small fills (keys, buttons, icon cells) are cached
  src(c, tint, a); if (w * h > 8000) { rr(c, x, y, w, h, r); cairo_fill(c); return; }
  char id[96]; snprintf(id, sizeof id, "rr%.2f,%.2f,%.2f,%.2f,%.2f", x, y, w, h, r);
  shape(c, id, {}, 0, [=](cairo_t* cc) { rr(cc, x, y, w, h, r); });
}
// same as txtSweep (every 60 frames): drop what was unused for 2 s
inline void shapeSweep() {
  if (txtFrame % 60) return;
  for (auto it = shapeCache.begin(); it != shapeCache.end();) if (txtFrame - it->second.used > 120) { cairo_surface_destroy(it->second.mask); it = shapeCache.erase(it); } else ++it;
  for (auto it = shapeSeen.begin(); it != shapeSeen.end();) if (txtFrame - it->second > 2) it = shapeSeen.erase(it); else ++it;
}
// pango text: size pt, weight, letter spacing (em), line spacing (factor), width (wraps beyond it)
struct Txt {
  PangoLayout* l; double w = 0, h = 0;
  Txt(cairo_t* c, const std::string& s, double size, int weight = 400, double ls = 0, double width = -1, PangoAlignment al = PANGO_ALIGN_LEFT, double lh = 0, bool bal = false, int tag = 0) {
    // Latin text looks cramped when tightened as much as Hangul: tighten the spacing by half
    if (g_en && ls < 0) ls *= 0.5;
    // size and weight bundle -> font size in the settings
    size = fsz(tsz(size)); weight = twt(weight);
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
    // CSS line-height (factor) = font size x lh
    if (lh && n) pango_layout_set_spacing(l, int((lh * size - log.height / double(PANGO_SCALE) / n) * PANGO_SCALE));
    // CSS text-wrap: balance -> the narrowest width with the same line count (no single character left on the last line). For centered text the caller readjusts the width.
    if (bal && width > 0 && n > 1) {
      double lo = width / 2, hi = width;
      for (int i = 0; i < 7; i++) { double m = (lo + hi) / 2; pango_layout_set_width(l, int(m * PANGO_SCALE)); (pango_layout_get_line_count(l) > n ? lo : hi) = m; }
      pango_layout_set_width(l, int(hi * PANGO_SCALE));
    }
    pango_layout_get_extents(l, &ink, &log); w = log.width / double(PANGO_SCALE); h = log.height / double(PANGO_SCALE);
    g_object_ref(l); txtCache.emplace(std::move(k), TxtVal{l, w, h, txtFrame});
  }
  ~Txt() { g_object_unref(l); }
  // hold one reference to the layout each: copying would release twice (SEGV)
  Txt(const Txt&) = delete; Txt& operator=(const Txt&) = delete;
  // when drawing under a different transform than at creation, adjust that context briefly and restore it (so other texts sharing it are unchanged)
  void draw(cairo_t* c, double x, double y, Col k, double a = 1) {
    if (g_lint && a > 0.5) { PangoRectangle ink; pango_layout_get_extents(l, &ink, nullptr); lintAdd(lintTxt, c, x + ink.x / double(PANGO_SCALE), y + ink.y / double(PANGO_SCALE), ink.width / double(PANGO_SCALE), ink.height / double(PANGO_SCALE), pango_layout_get_text(l)); }
    src(c, k, a); cairo_move_to(c, x, y); PangoContext* p = pango_layout_get_context(l);
    // with the same transform the context already matches: setting it (set_matrix) bumps the serial and re-lays out every cached text
    if (p == pangoCtx(c)) { pango_cairo_show_layout(c, l); cairo_new_path(c); return; }
    const PangoMatrix* pm = pango_context_get_matrix(p); PangoMatrix m0 = pm ? *pm : PangoMatrix PANGO_MATRIX_INIT;
    pango_cairo_update_layout(c, l); pango_cairo_show_layout(c, l); cairo_new_path(c);
    if (pango_context_get_matrix(p) && memcmp(pango_context_get_matrix(p), &m0, sizeof m0)) pango_context_set_matrix(p, &m0);
  }
};

// Blur behind: repaints the rounded rect (x, y, w, h) of what has been drawn so far, blurred (behind the notification window). Shrink to 1/4, three box blurs (about Gaussian), then scale up and paste.
// About 240x136 screen pixels, so under 1 ms each time. Does nothing if the surface is not an image surface (e.g. recording).
inline void blurBehind(cairo_t* c, double x, double y, double w, double h, double r, double a = 1) {
#ifdef __EMSCRIPTEN__
  // web: do not read pixels; shrink and enlarge between canvases
  cairo_web_blur(c, x, y, w, h, r, a); return;
#endif
  cairo_surface_t* tg = cairo_get_group_target(c); if (cairo_surface_get_type(tg) != CAIRO_SURFACE_TYPE_IMAGE || a <= 0.01) return;
  double X[4] = {x, x + w, x, x + w}, Y[4] = {y, y, y + h, y + h}, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (int i = 0; i < 4; i++) { cairo_user_to_device(c, &X[i], &Y[i]); x0 = std::min(x0, X[i]); y0 = std::min(y0, Y[i]); x1 = std::max(x1, X[i]); y1 = std::max(y1, Y[i]); }
  int SW = cairo_image_surface_get_width(tg), SH = cairo_image_surface_get_height(tg), ix = std::max(0, int(std::floor(x0))), iy = std::max(0, int(std::floor(y0))), iw = std::min(SW, int(std::ceil(x1))) - ix, ih = std::min(SH, int(std::ceil(y1))) - iy;
  if (iw < 8 || ih < 8) return; const int K = 4; int sw = (iw + K - 1) / K, sh = (ih + K - 1) / K;
  cairo_surface_flush(tg); const uint8_t* sp = cairo_image_surface_get_data(tg); int sst = cairo_image_surface_get_stride(tg);
  cairo_surface_t* sm = cairo_image_surface_create(CAIRO_FORMAT_RGB24, sw, sh); uint8_t* d = cairo_image_surface_get_data(sm); int dst = cairo_image_surface_get_stride(sm);
  // reduce by 4x4 average
  for (int yy = 0; yy < sh; yy++) for (int xx = 0; xx < sw; xx++) {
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
  // the path (clip area) is built with the current transform; pasting is in screen pixels
  cairo_save(c); rr(c, x, y, w, h, r); cairo_clip(c); cairo_identity_matrix(c);
  cairo_translate(c, ix, iy); cairo_scale(c, K, K); cairo_set_source_surface(c, sm, 0, 0); cairo_pattern_set_filter(cairo_get_source(c), CAIRO_FILTER_BILINEAR); cairo_pattern_set_extend(cairo_get_source(c), CAIRO_EXTEND_PAD);
  cairo_paint_with_alpha(c, a); cairo_restore(c); cairo_surface_destroy(sm);
}

// ---- screen state
// drag(x, y, 0 press 1 drag 2 release): sliders etc.
struct Hit { double x, y, w, h; std::string id; std::function<void()> f; std::function<void(double, double, int)> drag; };
struct Ui {
  double W, H; Eyes eyes; Brain brain{eyes}; double t = 0;
  std::vector<Hit> hits; std::string press; double px = 0, py = 0, pt0 = 0, maxD = 0, lastX = 0, revT = 0; int dir = 0, rev = 0; bool pressFace = false, ptt = false;
  // Panel (first-run setup): k = how open (spring), panel position
  std::string card; double k = 0, kv = 0; bool shownCard = false;
  json setup; bool setupOk = false; double setupTry = -9, welcomeAt = -1;
  int step = 0; double sp[10] = {0, 1, 1, 1, 1, 1, 1, 1, 1, 1}, so[10] = {1}, bar = 0, barA = 0;
  // selHide: hidden Wi-Fi (field ssidF to type the name)
  json net; double netAt = -99; bool netBusy = false; std::string sel, netMsg; bool joining = false, selHide = false;
  double hello0 = 0;
  // keyboard and input fields
  Field ask, name, botf, pass, ssidF; Field* focus = nullptr; double kb = 0; bool shift = false; std::string kpress; double kpressAt = 0;
  // captions and speech
  std::string me, mo; double sayA = 0, sayHideAt = -1; bool aiNote = false; std::string helpTail; /* aiNote: the caption is an AI reply, so show a "may be wrong" line below · helpTail: crisis help text (server help), kept as the caption after speech ends */ bool talking = false; int utt = 0; std::shared_ptr<Clip> held;
  double sylT = 0, sylDur = 1, sylAmp = 0; size_t sylI = 0; std::u32string sylS; bool sylGo = false;
  // expression per sentence of the next say() (percent of the speech length, expression): reply() fills it from the AI reply's emos
  std::vector<std::pair<double, std::string>> emos;
  std::vector<json> hist; double dockA = 0, recA = 0, ca = 0, dt = 1 / 60.0, eyeS = 0, eyeCy = 0;
  // App panel: drawn = the panel whose content is drawn (stays while closing). Drag scrolling: the area is registered while drawing, the position is per id.
  // marks: row boundaries inside the current scroll area (0 between rows · 1 above a group · 2 below a group · 3 header) · scRest: when it was last pushed
  struct Mark { double y; int t; }; std::vector<Mark> marks; size_t scHit0 = 0; std::map<std::string, double> scRest;
  std::string drawn; std::vector<Hit> scs; std::map<std::string, double> sy, smax; std::string scId; bool scMoved = false; double scLast = 0, hitDy = 0;
  // list sliding after the finger lifts (id, speed pt/s) · speed while dragging · time of last movement · time the scroll bar was last shown
  std::string flId, scBarId; double flV = 0, scV = 0, scAt = 0, scBarAt = -9;
  // faint light at the top of the panel (appDraw): when the end of a list fades into the panel color, match the panel color at that position
  double shY = 0, shH = 0, shA = 0;
  // talk sequence number: a late old reply is discarded
  int askSeq = 0;
  // voice received sentence by sentence
  struct Speech { std::vector<std::string> text, wav; std::vector<char> got; size_t next = 0; bool busy = false, paged = false; int my = 0; double d = 0; std::function<void()> end; std::shared_ptr<Clip> held; std::vector<std::pair<double, std::string>> emos; }; std::shared_ptr<Speech> speech;
  std::function<void(double, double, int)> drag;
  // slider inside a scroll: wait until it is clear the drag is horizontal (vertical scrolls the list)
  std::function<void(double, double, int)> dragWait;
  int dmg[4] = {0, 0, 0, 0}, eyeR[4] = {0, 0, 0, 0}; std::string calm, quietSig; bool quiet = false, slow = false; double quietUntil = 0; // quiet: unchanged panel (uiQuiet) · changed area (screen pixels) · previous eye surroundings · bottom bar state while only the eyes moved
  double clip0 = -1e9, clip1 = 1e9, still = 0, bri = 1, dim = 1, dimAll = 1, offA = 0; int shx = 0, shy = 0; bool night = false; // clip: scroll area being drawn (buttons pushed outside are not tappable) · still: seconds since last touch · bri: screen brightness (painted darker when no backlight) · dim: brightness of the bottom bar when left alone · dimAll: whole-screen brightness at sleep time · offA: off (black screen = OLED pixels off) · shx, shy: how far the whole screen is shifted to prevent burn-in
};

// Panel color at that height (screen y), including the faint top light (so the list-end fade and the gaps between rows match the panel background)
inline Col panelAt(Ui& u, double y) { double sh = u.shA * clamp01(1 - (y - u.shY) / std::max(1.0, u.shH)); return {PANEL.r + (1 - PANEL.r) * sh, PANEL.g + (1 - PANEL.g) * sh, PANEL.b + (1 - PANEL.b) * sh, 1}; }
// Gap between rows in a group: instead of thin lines a gap in the panel color (3pt) so each row looks like a separate cell (the corners next to the gap are rounded). y = boundary of the two rows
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
// start listening (as if the mic button was pressed)
void talkNow(Ui& u);
// listen once (ends silently if quiet): to receive an answer after ringing
void listenAfter(Ui& u);
// handle a short reply to the alarm or medicine that just rang (true), otherwise false or pass() later
bool ringHeard(Ui& u, const std::string& q, std::function<void()> pass);
void sub(Ui& u, const std::string* me, const std::string& mo);
// test: always redraw the whole screen (to compare with redrawing only the eyes)
extern bool uiWhole;
void remember(Ui& u, const std::string& role, const std::string& text);
// AI reply (speech + acts) -> speak and do the actions
void reply(Ui& u, const json& j, bool byVoice = false, int step = 0);
std::string friendly(const Http& r);
void focusOn(Ui& u, Field* f);
// open a panel ("" = close). Going from one panel to another drops the previous content at once
void open(Ui& u, const std::string& card);
// tap targets (excluding those pushed out of the scroll area)
void hit(Ui& u, double x, double y, double w, double h, const std::string& id, std::function<void()> f, std::function<void(double, double, int)> drag = nullptr);
// bright: make the second button a white cell
void btn(Ui& u, cairo_t* c, double x, double y, double w, double h, const std::string& id, const std::string& label, bool pri, std::function<void()> f, double a = 1, bool bright = false);
void field(Ui& u, cairo_t* c, Field& f, double x, double y, double w, double h, double size, double r, bool dark, double a);
// clip and draw shifted up by the scrolled amount (returned)
double scrollBegin(Ui& u, cairo_t* c, const std::string& id, double x, double y, double w, double h);
void scrollEnd(Ui& u, cairo_t* c, const std::string& id, double contentH);
// Wi-Fi list and password (shared by first-run setup and settings)
void netPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a, bool top = false);
// once per 8 s /api/net -> u.net
void netLoad(Ui& u);
void kbHide(Ui& u);
// ---- apps.cpp: app drawer and apps
// draw an svg path (24 grid)
void icon(cairo_t* c, const char* d, double x, double y, double size, Col k, double lw = 1.5, bool fill = false);
void appDraw(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
void appOpened(Ui& u, const std::string& name);
bool appKnown(const std::string& name);
// work attached by the AI -> screen (returns what to do after speech ends)
std::function<void()> appDo(Ui& u, const std::string& type, const std::string& arg);
// result of awaited work (reading a document etc.)
void appResult(Ui& u, const std::string& type, const json& r);
// words answered directly without AI (reading "continue"). "" if none
std::string appFast(Ui& u, const std::string& q);
json appState(Ui& u);
// test: one one-body command (as if received by linkTick)
void appLink(Ui& u, const json& c);
// test: accept settings changed by pairing
void appSetupTake(Ui& u, const json& j);
// D-day date: "12-25" -> the coming "YYYY-MM-DD", "" if invalid
std::string ddParse(const std::string& s, const std::string& today);
// unit conversion (kind 0 length 1 weight 2 temperature 3 area 4 volume)
double unitConv(int cat, int from, int to, double v);
// developer tools: 0 Base64 1 URL 2 JSON 3 SHA-256 4 time 5 radix 6 color (dir 0|1 = encode|decode etc.), "" if invalid
std::string devConv(int tool, int dir, const std::string& in);
bool devColor(const std::string& in, int& r, int& g, int& b);
// calculator: "1+2*3" -> "7", "" if invalid
std::string calcEval(const std::string& e);
// "7" "730" "0730" "7:30" -> "07:30", "" if invalid
std::string parseHm(std::string s);
// timer, alarm, event time, sleep, photo frame, mail
void appTick(Ui& u, double dt);
// next time the open panel's content changes (relative to now(); now if it keeps moving)
double appNext(Ui& u);
// small items on the face (timer chip)
void appFace(Ui& u, cairo_t* c, double a);
// touch on the screen: silence a ringing alarm, close a photo frame that popped up -> true if the touch is consumed
bool appTouch(Ui& u);
// robot name (chosen in first-run setup) -> text of the talk field
void botLabel(Ui& u);
// reset the input field text and default keyboard (English = Latin) for the current language (setLang)
void langApply(Ui& u);
// change the language ("ko"|"en"): setLang + u.setup["lang"] + langApply (the caller saves with setupSave)
void langSet(Ui& u, const std::string& l);
// save u.setup (name, region, sleep, sound...)
void setupSave(Ui& u);
// attached parts (device server /api/hw: mic, speaker, camera, battery...). dflt while unknown (server not up yet or an old server)
bool hwHas(const char* part, bool dflt);
// screenshots and tests: set the parts
void hwScene(const json& j);
// save to the device server's data/<name>.json (on one line; wait if the server is restarting)
void storeSave(const std::string& name, const json& v);
// receive (discarded if saved in between)
void storeLoad(const std::string& name, std::function<void(const json&)> done);
// settings pieces shared with first-run setup
void placePane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
void sleepPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
void googlePane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a, bool small);
// is consent to the terms of service and privacy policy needed (server GET /api/terms, srv/legal.mjs)
bool termsNeed(Ui& u);
// does the consent panel cover the screen now
bool termsGateOn(Ui& u);
// the consent panel is up or fading out (redraw the whole screen)
bool termsGateBusy(Ui& u);
// consent panel (whole screen, topmost). uiFrame draws it after the keyboard
void termsGate(Ui& u, cairo_t* c);
// screenshots: the consent panel without a server (changed / first time)
void termsScene(Ui& u, bool first);
// speak first (first-run setup)
void talkPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
// admin password (first-run setup)
void adminPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
// has the admin password been set (asks the server the first time)
bool adminReady();
bool googleOn();
// first-run setup by voice: put dictated text into the current page (3 name, 4 area, 5 sleep time, 6 talk) and return the confirmation text (empty = not understood)
std::string setupVoice(Ui& u, int step, const std::string& text);
// ---- media.cpp: sound (chimes, music), photos, QR
void chime(const std::string& tone);
namespace music {
void play(const std::string& name); void pause(); void resume(); void seek(double sec); void stop();
bool playing(); bool loaded(); double pos(); double dur(); std::string cur();
void onEnd(std::function<void()> f);
}
// jpeg, png, gif, webp -> image scaled to fit the screen (EXIF orientation applied). nullptr on failure
cairo_surface_t* imageLoad(const std::string& bytes, int maxW, int maxH);
bool qrDraw(cairo_t* c, const std::string& text, double x, double y, double size, Col k);
// ---- term.cpp: terminal (the device server's shell, drawn with libvterm)
void termDraw(Ui& u, cairo_t* c, double x, double y, double w, double h, double a);
// when the terminal is open, a physical keyboard goes to the shell
bool termKey(Ui& u, int code, bool shift, bool ctrl);
void termSend(const std::string& s);
// when the panel is not the terminal, stop receiving shell output (called by appTick)
void termIdle(Ui& u);
// type when the shell is empty (dropped with a notice if not empty within 6 s). Text app tapped in the app drawer
void termRun(const std::string& cmd);
// only put it into the on-screen keyboard field (the user presses [Run])
void termPrefill(const std::string& cmd);
// ---- ext.cpp: apps installed from a terminal (.desktop, commands installed with sudo apt, ~/.local/bin). Graphical apps hand the screen to cage
struct ExtApp { std::string id, name, exec, icon; bool term = false; };
// called by the drawer. Every 2 s checks whether the folders or the apt history changed and rereads
const std::vector<ExtApp>& extApps();
void extIcon(cairo_t* c, const ExtApp& a, double cx, double cy, double size, double alpha);
void extRun(Ui& u, const ExtApp& a);
// default browser (Cog, Google start page)
void browserOpen(Ui& u, const std::string& url = "https://www.google.com");
// admin password: -1 checking · 0 none · 1 set · -2 OS without one
int adminState();
// check again (before going to Settings > Developer)
void adminCheck();
// open one settings page directly
void setupTab(Ui& u, const std::string& t);
// apt history -> packages the user installed directly
std::vector<std::string> aptMine(const std::string& historyLog);
#if defined(__x86_64__)
// dpkg architecture (for Multi-Arch: same packages: info/<name>:<arch>.list)
inline constexpr const char* DPKG_ARCH = "amd64";
#else
inline constexpr const char* DPKG_ARCH = "arm64";
#endif
