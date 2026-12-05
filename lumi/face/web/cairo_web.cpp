// cairo for the web (web/shim/cairo.h): keeps the state (transform, path, source, clip) here and only hands painting to canvas.js (browser Canvas 2D).
// The path is collected in device coordinates (like cairo). A source is bound to the transform in effect when it was set (like cairo).
// A surface = one canvas + pixel memory (only when needed). After pixels are edited (mark_dirty) they are uploaded to the canvas next time; reading pixels after drawing on the canvas downloads them.
#include <cairo.h>
#include <emscripten.h>
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>

// ---- calling canvas.js (window.LC)
EM_JS(int, lc_make, (int w, int h, int fmt), { return LC.make(w, h, fmt); });
EM_JS(void, lc_free, (int id), { LC.free(id); });
EM_JS(void, lc_save, (int id), { LC.save(id); });
EM_JS(void, lc_restore, (int id), { LC.restore(id); });
EM_JS(void, lc_clip, (int id, const double* p, int n), { LC.clip(id, p, n); });
EM_JS(void, lc_fill_solid, (int id, const double* p, int n, double r, double g, double b, double a), { LC.fillSolid(id, p, n, r, g, b, a); });
EM_JS(void, lc_fill_linear, (int id, const double* p, int n, double x0, double y0, double x1, double y1, const double* st, int ns, double a), { LC.fillLinear(id, p, n, x0, y0, x1, y1, st, ns, a); });
EM_JS(void, lc_stroke, (int id, const double* p, int n, const double* m, double lw, int cap, int join, double r, double g, double b, double a), { LC.stroke(id, p, n, m, lw, cap, join, r, g, b, a); });
EM_JS(void, lc_image, (int id, const double* p, int n, int src, const double* m, double a, int smooth), { LC.image(id, p, n, src, m, a, smooth); });
EM_JS(void, lc_mask, (int id, int mask, double x, double y, double r, double g, double b, double a), { LC.mask(id, mask, x, y, r, g, b, a); });
EM_JS(void, lc_text_path, (int id, const char* s, double size, int weight, const double* m, double r, double g, double b, double a), { LC.textPath(id, UTF8ToString(s), size, weight, m, r, g, b, a); });
EM_JS(void, lc_upload, (int id, const unsigned char* d, int w, int h, int stride, int fmt), { LC.upload(id, d, w, h, stride, fmt); });
EM_JS(void, lc_download, (int id, unsigned char* d, int w, int h, int stride, int fmt), { LC.download(id, d, w, h, stride, fmt); });
EM_JS(void, lc_blur, (int id, double x0, double y0, double x1, double y1, const double* p, int n, double a), { LC.blur(id, x0, y0, x1, y1, p, n, a); });

namespace {
typedef cairo_matrix_t M;
// b after a (point -> a -> b)
M mul(const M& a, const M& b) {
  return {a.xx * b.xx + a.yx * b.xy, a.xx * b.yx + a.yx * b.yy, a.xy * b.xx + a.yy * b.xy, a.xy * b.yx + a.yy * b.yy, a.x0 * b.xx + a.y0 * b.xy + b.x0, a.x0 * b.yx + a.y0 * b.yy + b.y0};
}
M inv(const M& m) {
  double d = m.xx * m.yy - m.yx * m.xy; if (std::abs(d) < 1e-12) return {1, 0, 0, 1, 0, 0};
  double xx = m.yy / d, yx = -m.yx / d, xy = -m.xy / d, yy = m.xx / d; return {xx, yx, xy, yy, -(m.x0 * xx + m.y0 * xy), -(m.x0 * yx + m.y0 * yy)};
}
inline void ap(const M& m, double& x, double& y) { double X = m.xx * x + m.xy * y + m.x0, Y = m.yx * x + m.yy * y + m.y0; x = X; y = Y; }
const M I = {1, 0, 0, 1, 0, 0};
}

struct TextOp { std::string s; double size; int weight; M m; };
// d: 0 x y (move) · 1 x y (line) · 2 x1 y1 x2 y2 x3 y3 (curve) · 3 (close)
struct _cairo_path { std::vector<double> d; std::vector<TextOp> t; };
struct _cairo_surface {
  int ref = 1, type = CAIRO_SURFACE_TYPE_IMAGE, fmt = CAIRO_FORMAT_ARGB32, w = 0, h = 0, stride = 0, cid = 0; bool screen = false, cpuNewer = false, gpuNewer = false;
  unsigned char* data = nullptr; std::map<const void*, std::pair<void*, cairo_destroy_func_t>> ud;
  // recording surface: painted extent (device coordinates)
  double ink[4] = {1e18, 1e18, -1e18, -1e18};
};
struct _cairo_pattern {
  // 0 color · 1 linear · 2 radial · 3 surface
  int ref = 1, kind = 0;
  double c[4] = {0, 0, 0, 1}, g[6] = {}; std::vector<double> stops; cairo_surface_t* s = nullptr; double sx = 0, sy = 0; int filter = CAIRO_FILTER_GOOD, extend = CAIRO_EXTEND_NONE;
};
struct St { M m = I, srcM = I; cairo_pattern_t* src = nullptr; double lw = 2; int cap = 0, join = 0; double clip[4]; double fsize = 10; int fweight = 400; };
struct _cairo {
  cairo_surface_t* tg; St st; std::vector<St> stack; _cairo_path path; bool cur = false; double cx = 0, cy = 0, sx = 0, sy = 0;
};

// make sure the canvas exists and holds the latest pixel memory
static void need(cairo_surface_t* s) {
  if (s->type != CAIRO_SURFACE_TYPE_IMAGE) return;
  if (!s->cid) s->cid = lc_make(s->w, s->h, s->fmt);
  if (s->cpuNewer && s->data) { lc_upload(s->cid, s->data, s->w, s->h, s->stride, s->fmt); s->cpuNewer = false; }
}
static cairo_pattern_t* solid(double r, double g, double b, double a) { auto* p = new _cairo_pattern; p->c[0] = r; p->c[1] = g; p->c[2] = b; p->c[3] = a; return p; }
static void setSrc(cairo_t* c, cairo_pattern_t* p) { if (c->st.src) cairo_pattern_destroy(c->st.src); c->st.src = p; c->st.srcM = c->st.m; }
static bool rec(cairo_t* c) { return c->tg->type == CAIRO_SURFACE_TYPE_RECORDING; }
static void inkAdd(cairo_t* c, double x0, double y0, double x1, double y1) {
  x0 = std::max(x0, c->st.clip[0]); y0 = std::max(y0, c->st.clip[1]); x1 = std::min(x1, c->st.clip[2]); y1 = std::min(y1, c->st.clip[3]); if (x1 <= x0 || y1 <= y0) return;
  double* k = c->tg->ink; k[0] = std::min(k[0], x0); k[1] = std::min(k[1], y0); k[2] = std::max(k[2], x1); k[3] = std::max(k[3], y1);
}
// device extent of the path (curves include control points: generous)
static void bbox(const _cairo_path& p, double b[4]) {
  b[0] = b[1] = 1e18; b[2] = b[3] = -1e18; auto add = [&](double x, double y) { b[0] = std::min(b[0], x); b[1] = std::min(b[1], y); b[2] = std::max(b[2], x); b[3] = std::max(b[3], y); };
  for (size_t i = 0; i < p.d.size();) { int op = int(p.d[i]); int n = op == 2 ? 6 : op == 3 ? 0 : 2; for (int j = 0; j < n; j += 2) add(p.d[i + 1 + j], p.d[i + 2 + j]); i += 1 + n; }
  for (auto& t : p.t) { double w = t.size * 0.62 * std::max<size_t>(1, t.s.size()), X[4] = {0, w, 0, w}, Y[4] = {-t.size * 0.8, -t.size * 0.8, t.size * 0.25, t.size * 0.25}; for (int j = 0; j < 4; j++) { ap(t.m, X[j], Y[j]); add(X[j], Y[j]); } }
}
// device extent -> user-space extent
static void toUser(cairo_t* c, double b[4]) {
  if (b[2] < b[0]) { b[0] = b[1] = b[2] = b[3] = 0; return; }
  M v = inv(c->st.m); double X[4] = {b[0], b[2], b[0], b[2]}, Y[4] = {b[1], b[1], b[3], b[3]}; b[0] = b[1] = 1e18; b[2] = b[3] = -1e18;
  for (int j = 0; j < 4; j++) { ap(v, X[j], Y[j]); b[0] = std::min(b[0], X[j]); b[1] = std::min(b[1], Y[j]); b[2] = std::max(b[2], X[j]); b[3] = std::max(b[3], Y[j]); }
}
static double lwDev(cairo_t* c) { return c->st.lw * std::sqrt(std::abs(c->st.m.xx * c->st.m.yy - c->st.m.yx * c->st.m.xy)); }

extern "C" {
// ---- create and destroy
cairo_t* cairo_create(cairo_surface_t* t) {
  auto* c = new _cairo; c->tg = cairo_surface_reference(t); c->st.src = solid(0, 0, 0, 1);
  bool r = t->type == CAIRO_SURFACE_TYPE_RECORDING; c->st.clip[0] = r ? -1e18 : 0; c->st.clip[1] = r ? -1e18 : 0; c->st.clip[2] = r ? 1e18 : t->w; c->st.clip[3] = r ? 1e18 : t->h;
  if (!r) { need(t); lc_save(t->cid); }
  return c;
}
void cairo_destroy(cairo_t* c) {
  if (!c) return;
  if (!rec(c)) for (size_t i = 0; i <= c->stack.size(); i++) lc_restore(c->tg->cid);
  for (auto& s : c->stack) if (s.src) cairo_pattern_destroy(s.src);
  if (c->st.src) cairo_pattern_destroy(c->st.src); cairo_surface_destroy(c->tg); delete c;
}
void cairo_save(cairo_t* c) { c->stack.push_back(c->st); if (c->st.src) cairo_pattern_reference(c->st.src); if (!rec(c)) lc_save(c->tg->cid); }
void cairo_restore(cairo_t* c) {
  if (c->stack.empty()) return;
  if (c->st.src) cairo_pattern_destroy(c->st.src); c->st = c->stack.back(); c->stack.pop_back(); if (!rec(c)) lc_restore(c->tg->cid);
}
cairo_surface_t* cairo_get_target(cairo_t* c) { return c->tg; }
cairo_surface_t* cairo_get_group_target(cairo_t* c) { return c->tg; }

// ---- transform
void cairo_translate(cairo_t* c, double tx, double ty) { c->st.m = mul({1, 0, 0, 1, tx, ty}, c->st.m); }
void cairo_scale(cairo_t* c, double sx, double sy) { c->st.m = mul({sx, 0, 0, sy, 0, 0}, c->st.m); }
void cairo_rotate(cairo_t* c, double a) { double s = std::sin(a), k = std::cos(a); c->st.m = mul({k, s, -s, k, 0, 0}, c->st.m); }
void cairo_identity_matrix(cairo_t* c) { c->st.m = I; }
void cairo_get_matrix(cairo_t* c, cairo_matrix_t* m) { *m = c->st.m; }
void cairo_set_matrix(cairo_t* c, const cairo_matrix_t* m) { c->st.m = *m; }
void cairo_user_to_device(cairo_t* c, double* x, double* y) { ap(c->st.m, *x, *y); }
void cairo_device_to_user(cairo_t* c, double* x, double* y) { ap(inv(c->st.m), *x, *y); }

// ---- path
void cairo_new_path(cairo_t* c) { c->path.d.clear(); c->path.t.clear(); c->cur = false; }
void cairo_new_sub_path(cairo_t* c) { c->cur = false; }
static void devMove(cairo_t* c, double x, double y) { c->path.d.insert(c->path.d.end(), {0, x, y}); c->cur = true; c->cx = c->sx = x; c->cy = c->sy = y; }
static void devLine(cairo_t* c, double x, double y) { if (!c->cur) { devMove(c, x, y); return; } c->path.d.insert(c->path.d.end(), {1, x, y}); c->cx = x; c->cy = y; }
void cairo_move_to(cairo_t* c, double x, double y) { ap(c->st.m, x, y); devMove(c, x, y); }
void cairo_line_to(cairo_t* c, double x, double y) { ap(c->st.m, x, y); devLine(c, x, y); }
void cairo_curve_to(cairo_t* c, double x1, double y1, double x2, double y2, double x3, double y3) {
  ap(c->st.m, x1, y1); ap(c->st.m, x2, y2); ap(c->st.m, x3, y3); if (!c->cur) devMove(c, x1, y1);
  c->path.d.insert(c->path.d.end(), {2, x1, y1, x2, y2, x3, y3}); c->cx = x3; c->cy = y3;
}
static void arcSeg(cairo_t* c, double xc, double yc, double r, double a1, double a2, bool first) {
  double x0 = xc + r * std::cos(a1), y0 = yc + r * std::sin(a1);
  if (first) { if (c->cur) cairo_line_to(c, x0, y0); else cairo_move_to(c, x0, y0); }
  double k = 4.0 / 3.0 * std::tan((a2 - a1) / 4);
  cairo_curve_to(c, x0 - k * r * std::sin(a1), y0 + k * r * std::cos(a1), xc + r * std::cos(a2) + k * r * std::sin(a2), yc + r * std::sin(a2) - k * r * std::cos(a2), xc + r * std::cos(a2), yc + r * std::sin(a2));
}
void cairo_arc(cairo_t* c, double xc, double yc, double r, double a1, double a2) {
  while (a2 < a1) a2 += 2 * M_PI;
  if (r <= 0) { cairo_line_to(c, xc, yc); return; }
  int n = std::max(1, int(std::ceil((a2 - a1) / (M_PI / 2) - 1e-9))); double d = (a2 - a1) / n;
  if (a2 == a1) { double x = xc + r * std::cos(a1), y = yc + r * std::sin(a1); if (c->cur) cairo_line_to(c, x, y); else cairo_move_to(c, x, y); return; }
  for (int i = 0; i < n; i++) arcSeg(c, xc, yc, r, a1 + d * i, a1 + d * (i + 1), i == 0);
}
void cairo_arc_negative(cairo_t* c, double xc, double yc, double r, double a1, double a2) {
  while (a2 > a1) a2 -= 2 * M_PI;
  if (r <= 0) { cairo_line_to(c, xc, yc); return; }
  int n = std::max(1, int(std::ceil((a1 - a2) / (M_PI / 2) - 1e-9))); double d = (a2 - a1) / n;
  if (a2 == a1) { double x = xc + r * std::cos(a1), y = yc + r * std::sin(a1); if (c->cur) cairo_line_to(c, x, y); else cairo_move_to(c, x, y); return; }
  for (int i = 0; i < n; i++) arcSeg(c, xc, yc, r, a1 + d * i, a1 + d * (i + 1), i == 0);
}
void cairo_rectangle(cairo_t* c, double x, double y, double w, double h) { cairo_move_to(c, x, y); cairo_line_to(c, x + w, y); cairo_line_to(c, x + w, y + h); cairo_line_to(c, x, y + h); cairo_close_path(c); }
void cairo_close_path(cairo_t* c) { if (!c->cur) return; c->path.d.push_back(3); c->cx = c->sx; c->cy = c->sy; c->path.d.insert(c->path.d.end(), {0, c->sx, c->sy}); }
// to user space
cairo_path_t* cairo_copy_path(cairo_t* c) {
  auto* p = new _cairo_path(*&c->path); M v = inv(c->st.m);
  for (size_t i = 0; i < p->d.size();) { int op = int(p->d[i]); int n = op == 2 ? 6 : op == 3 ? 0 : 2; for (int j = 0; j < n; j += 2) ap(v, p->d[i + 1 + j], p->d[i + 2 + j]); i += 1 + n; }
  for (auto& t : p->t) t.m = mul(t.m, v);
  return p;
}
void cairo_append_path(cairo_t* c, const cairo_path_t* p) {
  for (size_t i = 0; i < p->d.size();) {
    int op = int(p->d[i]); double* q = const_cast<double*>(&p->d[i + 1]);
    if (op == 0) cairo_move_to(c, q[0], q[1]); else if (op == 1) cairo_line_to(c, q[0], q[1]); else if (op == 2) cairo_curve_to(c, q[0], q[1], q[2], q[3], q[4], q[5]); else cairo_close_path(c);
    i += 1 + (op == 2 ? 6 : op == 3 ? 0 : 2);
  }
  for (auto t : p->t) { t.m = mul(t.m, c->st.m); c->path.t.push_back(t); }
}
void cairo_path_destroy(cairo_path_t* p) { delete p; }
void cairo_select_font_face(cairo_t* c, const char*, cairo_font_slant_t, cairo_font_weight_t w) { c->st.fweight = w == CAIRO_FONT_WEIGHT_BOLD ? 700 : 400; }
void cairo_set_font_size(cairo_t* c, double s) { c->st.fsize = s; }
// the canvas cannot build a glyph path: draw the text itself when filling (fill only)
void cairo_text_path(cairo_t* c, const char* s) {
  double x = c->cur ? c->cx : 0, y = c->cur ? c->cy : 0; M m = c->st.m; m.x0 = x; m.y0 = y;
  c->path.t.push_back({s, c->st.fsize, c->st.fweight, m});
}

// ---- source and stroke
void cairo_set_source_rgb(cairo_t* c, double r, double g, double b) { setSrc(c, solid(r, g, b, 1)); }
void cairo_set_source_rgba(cairo_t* c, double r, double g, double b, double a) { setSrc(c, solid(r, g, b, a)); }
void cairo_set_source(cairo_t* c, cairo_pattern_t* p) { setSrc(c, cairo_pattern_reference(p)); }
void cairo_set_source_surface(cairo_t* c, cairo_surface_t* s, double x, double y) { auto* p = new _cairo_pattern; p->kind = 3; p->s = cairo_surface_reference(s); p->sx = x; p->sy = y; setSrc(c, p); }
cairo_pattern_t* cairo_get_source(cairo_t* c) { return c->st.src; }
void cairo_set_line_width(cairo_t* c, double w) { c->st.lw = w; }
double cairo_get_line_width(cairo_t* c) { return c->st.lw; }
void cairo_set_line_cap(cairo_t* c, cairo_line_cap_t k) { c->st.cap = k; }
cairo_line_cap_t cairo_get_line_cap(cairo_t* c) { return cairo_line_cap_t(c->st.cap); }
void cairo_set_line_join(cairo_t* c, cairo_line_join_t j) { c->st.join = j; }
cairo_line_join_t cairo_get_line_join(cairo_t* c) { return cairo_line_join_t(c->st.join); }

// ---- painting
// two points of a linear gradient -> device coordinates (so the gradient direction stays right under stretch and skew)
static void linearDev(cairo_t* c, double out[4]) {
  const M& m = c->st.srcM; const double* g = c->st.src->g; double x0 = g[0], y0 = g[1], x1 = g[2], y1 = g[3], vx = x1 - x0, vy = y1 - y0;
  double d0x = x0, d0y = y0, d1x = x1, d1y = y1; ap(m, d0x, d0y); ap(m, d1x, d1y);
  double wx = m.xx * -vy + m.xy * vx, wy = m.yx * -vy + m.yy * vx, nx = wy, ny = -wx, L = std::hypot(nx, ny);
  if (L < 1e-12) { out[0] = d0x; out[1] = d0y; out[2] = d1x; out[3] = d1y; return; }
  nx /= L; ny /= L; double t = (d1x - d0x) * nx + (d1y - d0y) * ny; out[0] = d0x; out[1] = d0y; out[2] = d0x + nx * t; out[3] = d0y + ny * t;
}
static M srcToDev(cairo_t* c) { cairo_pattern_t* p = c->st.src; return mul({1, 0, 0, 1, p->sx, p->sy}, c->st.srcM); }
static void doFill(cairo_t* c, const _cairo_path& path, double alpha) {
  cairo_pattern_t* p = c->st.src; cairo_surface_t* t = c->tg;
  if (rec(c)) { double b[4]; bbox(path, b); inkAdd(c, b[0], b[1], b[2], b[3]); return; }
  const double* d = path.d.data(); int n = int(path.d.size());
  if (p->kind == 0 || p->kind == 2) { if (n) lc_fill_solid(t->cid, d, n, p->c[0], p->c[1], p->c[2], p->c[3] * alpha); }
  else if (p->kind == 1) { double g[4]; linearDev(c, g); if (n) lc_fill_linear(t->cid, d, n, g[0], g[1], g[2], g[3], p->stops.data(), int(p->stops.size() / 5), alpha); }
  else if (p->kind == 3 && p->s) { need(p->s); M m = srcToDev(c); if (n) lc_image(t->cid, d, n, p->s->cid, &m.xx, alpha, p->filter != CAIRO_FILTER_NEAREST && p->filter != CAIRO_FILTER_FAST); }
  double col[4] = {p->c[0], p->c[1], p->c[2], p->c[3] * alpha}; if (p->kind == 1 && p->stops.size() >= 5) { col[0] = p->stops[1]; col[1] = p->stops[2]; col[2] = p->stops[3]; col[3] = p->stops[4] * alpha; }
  for (auto& tx : path.t) lc_text_path(t->cid, tx.s.c_str(), tx.size, tx.weight, &tx.m.xx, col[0], col[1], col[2], col[3]);
  t->gpuNewer = true;
}
void cairo_fill_preserve(cairo_t* c) { doFill(c, c->path, 1); }
void cairo_fill(cairo_t* c) { doFill(c, c->path, 1); cairo_new_path(c); }
void cairo_stroke_preserve(cairo_t* c) {
  cairo_pattern_t* p = c->st.src; cairo_surface_t* t = c->tg;
  if (rec(c)) { double b[4]; bbox(c->path, b); double h = lwDev(c) / 2; inkAdd(c, b[0] - h, b[1] - h, b[2] + h, b[3] + h); return; }
  if (c->path.d.empty()) return;
  // line width is in user space under the current transform: map the path back to user space, apply the transform, then stroke
  std::vector<double> u(c->path.d); M v = inv(c->st.m);
  for (size_t i = 0; i < u.size();) { int op = int(u[i]); int n = op == 2 ? 6 : op == 3 ? 0 : 2; for (int j = 0; j < n; j += 2) ap(v, u[i + 1 + j], u[i + 2 + j]); i += 1 + n; }
  double col[4] = {p->c[0], p->c[1], p->c[2], p->c[3]}; if (p->kind == 1 && p->stops.size() >= 5) { col[0] = p->stops[1]; col[1] = p->stops[2]; col[2] = p->stops[3]; col[3] = p->stops[4]; }
  lc_stroke(t->cid, u.data(), int(u.size()), &c->st.m.xx, c->st.lw, c->st.cap, c->st.join, col[0], col[1], col[2], col[3]); t->gpuNewer = true;
}
void cairo_stroke(cairo_t* c) { cairo_stroke_preserve(c); cairo_new_path(c); }
void cairo_paint_with_alpha(cairo_t* c, double a) {
  _cairo_path all; if (rec(c)) { if (c->st.src->kind == 3 && c->st.src->s) { M m = srcToDev(c); double X[4] = {0, double(c->st.src->s->w), 0, double(c->st.src->s->w)}, Y[4] = {0, 0, double(c->st.src->s->h), double(c->st.src->s->h)}, b[4] = {1e18, 1e18, -1e18, -1e18}; for (int j = 0; j < 4; j++) { ap(m, X[j], Y[j]); b[0] = std::min(b[0], X[j]); b[1] = std::min(b[1], Y[j]); b[2] = std::max(b[2], X[j]); b[3] = std::max(b[3], Y[j]); } inkAdd(c, b[0], b[1], b[2], b[3]); } else inkAdd(c, -1e17, -1e17, 1e17, 1e17); return; }
  double x0 = c->st.clip[0], y0 = c->st.clip[1], x1 = c->st.clip[2], y1 = c->st.clip[3]; all.d = {0, x0, y0, 1, x1, y0, 1, x1, y1, 1, x0, y1, 3};
  doFill(c, all, a);
}
void cairo_paint(cairo_t* c) { cairo_paint_with_alpha(c, 1); }
void cairo_clip_preserve(cairo_t* c) {
  double b[4]; bbox(c->path, b); double* k = c->st.clip; k[0] = std::max(k[0], b[0]); k[1] = std::max(k[1], b[1]); k[2] = std::min(k[2], b[2]); k[3] = std::min(k[3], b[3]);
  if (k[2] < k[0]) k[2] = k[0]; if (k[3] < k[1]) k[3] = k[1];
  if (!rec(c)) lc_clip(c->tg->cid, c->path.d.data(), int(c->path.d.size()));
}
void cairo_clip(cairo_t* c) { cairo_clip_preserve(c); cairo_new_path(c); }
void cairo_reset_clip(cairo_t*) {}
void cairo_mask_surface(cairo_t* c, cairo_surface_t* s, double x, double y) {
  cairo_pattern_t* p = c->st.src; M m = mul({1, 0, 0, 1, x, y}, c->st.m);
  if (rec(c)) { double X = 0, Y = 0, X2 = s->w, Y2 = s->h; ap(m, X, Y); ap(m, X2, Y2); inkAdd(c, std::min(X, X2), std::min(Y, Y2), std::max(X, X2), std::max(Y, Y2)); return; }
  // translation only (the glyph cache relies on that)
  need(s); lc_mask(c->tg->cid, s->cid, m.x0, m.y0, p->c[0], p->c[1], p->c[2], p->c[3]); c->tg->gpuNewer = true;
}
void cairo_fill_extents(cairo_t* c, double* x1, double* y1, double* x2, double* y2) { double b[4]; bbox(c->path, b); toUser(c, b); *x1 = b[0]; *y1 = b[1]; *x2 = b[2]; *y2 = b[3]; }
void cairo_stroke_extents(cairo_t* c, double* x1, double* y1, double* x2, double* y2) { double h = c->st.lw / 2; cairo_fill_extents(c, x1, y1, x2, y2); *x1 -= h; *y1 -= h; *x2 += h; *y2 += h; }
void cairo_clip_extents(cairo_t* c, double* x1, double* y1, double* x2, double* y2) { double b[4] = {c->st.clip[0], c->st.clip[1], c->st.clip[2], c->st.clip[3]}; toUser(c, b); *x1 = b[0]; *y1 = b[1]; *x2 = b[2]; *y2 = b[3]; }

// ---- patterns
cairo_pattern_t* cairo_pattern_create_linear(double x0, double y0, double x1, double y1) { auto* p = new _cairo_pattern; p->kind = 1; p->g[0] = x0; p->g[1] = y0; p->g[2] = x1; p->g[3] = y1; return p; }
// radial is not used: approximated with linear
cairo_pattern_t* cairo_pattern_create_radial(double cx0, double cy0, double r0, double cx1, double cy1, double r1) { auto* p = new _cairo_pattern; p->kind = 1; p->g[0] = cx0; p->g[1] = cy0; p->g[2] = cx1 + r1; p->g[3] = cy1; (void)r0; return p; }
cairo_pattern_t* cairo_pattern_reference(cairo_pattern_t* p) { if (p) p->ref++; return p; }
void cairo_pattern_add_color_stop_rgba(cairo_pattern_t* p, double o, double r, double g, double b, double a) { p->stops.insert(p->stops.end(), {o, r, g, b, a}); }
void cairo_pattern_add_color_stop_rgb(cairo_pattern_t* p, double o, double r, double g, double b) { cairo_pattern_add_color_stop_rgba(p, o, r, g, b, 1); }
void cairo_pattern_set_extend(cairo_pattern_t* p, cairo_extend_t e) { p->extend = e; }
void cairo_pattern_set_filter(cairo_pattern_t* p, cairo_filter_t f) { p->filter = f; }
void cairo_pattern_destroy(cairo_pattern_t* p) { if (!p || --p->ref > 0) return; if (p->s) cairo_surface_destroy(p->s); delete p; }

// ---- surfaces
cairo_surface_t* cairo_image_surface_create(cairo_format_t f, int w, int h) {
  auto* s = new _cairo_surface; s->fmt = f; s->w = std::max(0, w); s->h = std::max(0, h); s->stride = f == CAIRO_FORMAT_A8 ? (s->w + 3) & ~3 : s->w * 4; return s;
}
cairo_surface_t* cairo_web_screen_surface(int id, int w, int h) { auto* s = new _cairo_surface; s->fmt = CAIRO_FORMAT_RGB24; s->w = w; s->h = h; s->stride = w * 4; s->cid = id; s->screen = true; return s; }
int cairo_web_canvas_id(cairo_surface_t* s) { need(s); return s->cid; }
cairo_surface_t* cairo_recording_surface_create(cairo_content_t, const cairo_rectangle_t*) { auto* s = new _cairo_surface; s->type = CAIRO_SURFACE_TYPE_RECORDING; return s; }
void cairo_recording_surface_ink_extents(cairo_surface_t* s, double* x, double* y, double* w, double* h) {
  if (s->ink[2] < s->ink[0]) { *x = *y = *w = *h = 0; return; } *x = s->ink[0]; *y = s->ink[1]; *w = s->ink[2] - s->ink[0]; *h = s->ink[3] - s->ink[1];
}
cairo_surface_t* cairo_surface_reference(cairo_surface_t* s) { if (s) s->ref++; return s; }
void cairo_surface_destroy(cairo_surface_t* s) {
  if (!s || --s->ref > 0) return;
  for (auto& [k, v] : s->ud) if (v.second) v.second(v.first);
  if (s->cid && !s->screen) lc_free(s->cid); free(s->data); delete s;
}
cairo_surface_type_t cairo_surface_get_type(cairo_surface_t* s) { return cairo_surface_type_t(s->type); }
void cairo_surface_flush(cairo_surface_t*) {}
void cairo_surface_mark_dirty(cairo_surface_t* s) { s->cpuNewer = true; }
unsigned char* cairo_image_surface_get_data(cairo_surface_t* s) {
  if (s->type != CAIRO_SURFACE_TYPE_IMAGE) return nullptr;
  if (!s->data) s->data = (unsigned char*)calloc(size_t(s->stride) * s->h + 4, 1);
  if (s->gpuNewer && s->cid) { lc_download(s->cid, s->data, s->w, s->h, s->stride, s->fmt); s->gpuNewer = false; }
  // the receiver may edit pixels (so they are uploaded even if mark_dirty is forgotten)
  s->cpuNewer = true;
  return s->data;
}
int cairo_image_surface_get_width(cairo_surface_t* s) { return s->w; }
int cairo_image_surface_get_height(cairo_surface_t* s) { return s->h; }
int cairo_image_surface_get_stride(cairo_surface_t* s) { return s->stride; }
cairo_format_t cairo_image_surface_get_format(cairo_surface_t* s) { return cairo_format_t(s->fmt); }
void* cairo_surface_get_user_data(cairo_surface_t* s, const cairo_user_data_key_t* k) { auto it = s->ud.find(k); return it == s->ud.end() ? nullptr : it->second.first; }
cairo_status_t cairo_surface_set_user_data(cairo_surface_t* s, const cairo_user_data_key_t* k, void* d, cairo_destroy_func_t f) { s->ud[k] = {d, f}; return CAIRO_STATUS_SUCCESS; }
cairo_status_t cairo_surface_status(cairo_surface_t*) { return CAIRO_STATUS_SUCCESS; }
cairo_font_options_t* cairo_font_options_create(void) { return new cairo_font_options_t{0}; }
void cairo_font_options_destroy(cairo_font_options_t* o) { delete o; }
void cairo_font_options_set_hint_metrics(cairo_font_options_t* o, cairo_hint_metrics_t h) { o->hint = h; }

// ---- blur behind: blur the current picture inside a rounded rect (x, y, w, h, r: user space)
void cairo_web_blur(cairo_t* c, double x, double y, double w, double h, double r, double a) {
  if (rec(c) || a <= 0.01) return;
  cairo_new_path(c); cairo_new_sub_path(c);
  cairo_arc(c, x + w - r, y + r, r, -M_PI / 2, 0); cairo_arc(c, x + w - r, y + h - r, r, 0, M_PI / 2); cairo_arc(c, x + r, y + h - r, r, M_PI / 2, M_PI); cairo_arc(c, x + r, y + r, r, M_PI, 3 * M_PI / 2); cairo_close_path(c);
  double b[4]; bbox(c->path, b); lc_blur(c->tg->cid, b[0], b[1], b[2], b[3], c->path.d.data(), int(c->path.d.size()), a); cairo_new_path(c); c->tg->gpuNewer = true;
}
}

// used by the pango text drawing (pango_web.cpp): current transform, color and position; for a recording surface only the extent
EM_JS(void, lc_text, (int id, int lid, const double* m, double x, double y, double r, double g, double b, double a), { LC.text(id, lid, m, x, y, r, g, b, a); });
void webShowLayout(cairo_t* c, int lid, const double ext[4]) {
  // current position (user space)
  double x = c->cur ? c->cx : 0, y = c->cur ? c->cy : 0; ap(inv(c->st.m), x, y);
  if (rec(c)) { double X[4] = {x + ext[0], x + ext[0] + ext[2], x + ext[0], x + ext[0] + ext[2]}, Y[4] = {y + ext[1], y + ext[1], y + ext[1] + ext[3], y + ext[1] + ext[3]}, b[4] = {1e18, 1e18, -1e18, -1e18};
    for (int j = 0; j < 4; j++) { ap(c->st.m, X[j], Y[j]); b[0] = std::min(b[0], X[j]); b[1] = std::min(b[1], Y[j]); b[2] = std::max(b[2], X[j]); b[3] = std::max(b[3], Y[j]); } inkAdd(c, b[0], b[1], b[2], b[3]); return; }
  cairo_pattern_t* p = c->st.src; double col[4] = {p->c[0], p->c[1], p->c[2], p->c[3]}; if (p->kind == 1 && p->stops.size() >= 5) { col[0] = p->stops[1]; col[1] = p->stops[2]; col[2] = p->stops[3]; col[3] = p->stops[4]; }
  lc_text(c->tg->cid, lid, &c->st.m.xx, x, y, col[0], col[1], col[2], col[3]); c->tg->gpuNewer = true;
}
