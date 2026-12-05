// Terminal: decodes the device server's shell (/api/term: output as SSE base64, input as POST) with libvterm and draws it cell by cell on the panel.
// Commands given by voice (/api/do) are typed into the same shell, so they show up here. A physical keyboard goes straight to the shell; the on-screen keyboard writes into the field below and runs with [Run].
#include "ui.h"
#include <atomic>
#include <curl/curl.h>
#include <linux/input-event-codes.h>
#include <mutex>
#include <vterm.h>

static VTerm* vt = nullptr; static VTermScreen* scr = nullptr; static int rows = 0, cols = 0;
static std::atomic<bool> want{false}, live{false}; static std::atomic<int> sseGen{0}; static double retryAt = 0; static Field tcmd;
static std::mutex sq; static std::string pendOut; static bool sending = false;
// in typing order: one sender thread sends what has piled up in sequence (a thread per key would scramble the order)
void termSend(const std::string& s) {
  std::lock_guard<std::mutex> l(sq); pendOut += s; if (sending) return; sending = true;
  std::thread([] { for (;;) { std::string b; { std::lock_guard<std::mutex> l(sq); if (pendOut.empty()) { sending = false; return; } b.swap(pendOut); } http("POST", "/api/term", b, "text/plain"); } }).detach();
}
// the terminal answers what the shell asked (cursor position etc.)
static void out(const char* s, size_t n, void*) { termSend(std::string(s, n)); }
// Is the shell empty: after the invisible marker the server emits at each prompt (srv/term.mjs DONE), no newline means empty. Commands tapped in the app drawer are typed only when it is empty (so text does not go into a running program).
static const std::string DONE = "\x1b]777;lumi\x07"; static std::string tail, runQ; static bool idle = false; static double runUntil = 0;
static void watch(const std::string& b, bool reset) {
  if (reset) { tail.clear(); idle = false; }
  std::string s = tail + b; size_t m = s.rfind(DONE);
  if (m != std::string::npos) idle = s.find('\n', m) == std::string::npos; else if (b.find('\n') != std::string::npos) idle = false;
  // when the marker arrives in two pieces
  tail = s.substr(s.size() - std::min(s.size(), DONE.size() - 1));
}
// ^U: erase a half-typed line, then
static void flushRun() { if (!runQ.empty() && idle) { termSend("\x15" + runQ + "\r"); runQ.clear(); idle = false; } }
void termRun(const std::string& cmd) { runQ = cmd; runUntil = now() + 6; flushRun(); }
void termPrefill(const std::string& cmd) { tcmd.set(cmd); }
static void make(int r, int c) {
  if (!vt) { vt = vterm_new(r, c); vterm_set_utf8(vt, 1); scr = vterm_obtain_screen(vt); vterm_screen_enable_altscreen(scr, 1); vterm_screen_reset(scr, 1); vterm_output_set_callback(vt, out, nullptr); }
  else vterm_set_size(vt, r, c);
  rows = r; cols = c;
}
// Output stream: 'event: reset' restarts from the beginning, 'data: <base64>' goes to the screen. On disconnect (the server restarted) retry after 2 s.
struct Sse { std::string buf; bool reset = false; int gen; };
static size_t sseSink(char* p, size_t n, size_t m, void* u) {
  Sse* s = (Sse*)u; s->buf.append(p, n * m);
  for (size_t e; (e = s->buf.find("\n\n")) != std::string::npos;) {
    std::string ev = s->buf.substr(0, e); s->buf.erase(0, e + 2); bool reset = false; std::string data;
    for (size_t a = 0, b; a < ev.size(); a = b + 1) { b = ev.find('\n', a); if (b == std::string::npos) b = ev.size(); std::string l = ev.substr(a, b - a);
      if (l == "event: reset") reset = true; else if (l.rfind("data:", 0) == 0) data += l.substr(l[5] == ' ' ? 6 : 5); }
    std::string bytes = b64dec(data); int g = s->gen;
    later([reset, bytes, g] { if (g != sseGen || !vt) return; if (reset) vterm_screen_reset(scr, 1); if (!bytes.empty()) vterm_input_write(vt, bytes.data(), bytes.size()); watch(bytes, reset); flushRun(); });
  }
  return n * m;
}
// disconnect when the panel is closed
static int sseProgress(void* u, curl_off_t, curl_off_t, curl_off_t, curl_off_t) { return want && ((Sse*)u)->gen == sseGen ? 0 : 1; }
static void connect() {
  live = true; int g = ++sseGen, r = rows, c = cols;
  std::thread([g, r, c] {
    static const std::string base = getenv("LUMI_URL") ? getenv("LUMI_URL") : "http://127.0.0.1:8790";
    CURL* h = curl_easy_init(); Sse s; s.gen = g; std::string url = base + "/api/term?cols=" + std::to_string(c) + "&rows=" + std::to_string(r);
    curl_easy_setopt(h, CURLOPT_URL, url.c_str()); curl_easy_setopt(h, CURLOPT_WRITEFUNCTION, sseSink); curl_easy_setopt(h, CURLOPT_WRITEDATA, &s);
    curl_easy_setopt(h, CURLOPT_NOPROGRESS, 0L); curl_easy_setopt(h, CURLOPT_XFERINFOFUNCTION, sseProgress); curl_easy_setopt(h, CURLOPT_XFERINFODATA, &s); curl_easy_setopt(h, CURLOPT_NOSIGNAL, 1L);
    curl_easy_perform(h); curl_easy_cleanup(h);
    later([g] { if (g == sseGen) { live = false; retryAt = now() + 2; } });
  }).detach();
}
// 16 colors on the light panel (dark like the web xterm light theme)
static Col pal(int i) {
  // ink density instead of color (red and yellow = error and warning only, in a deep orange tone): green prompts and blue folders broke the one-orange-per-screen rule. Boldness is kept.
  static const unsigned P[16] = {0x15181b, 0xb8431c, 0x15181b, 0x8a4a1c, 0x3d4349, 0x4f565d, 0x596067, 0x596067, 0x3d4349, 0xb8431c, 0x15181b, 0x8a4a1c, 0x3d4349, 0x4f565d, 0x596067, 0x737a81};
  // dark panel: the same rule with light densities (error and warning = coral)
  static const unsigned D[16] = {0xeceef0, 0xff8d75, 0xeceef0, 0xffb59f, 0xc4c9ce, 0xaeb4ba, 0x9ba1a8, 0x9ba1a8, 0xc4c9ce, 0xff8d75, 0xeceef0, 0xffb59f, 0xc4c9ce, 0xaeb4ba, 0x9ba1a8, 0x80868d};
  return hex((g_dark ? D : P)[i & 15]);
}
// switching straight to another panel does not call termDraw again: disconnect here so shell output does not keep waking the screen
void termIdle(Ui& u) { if (u.card != "term") want = false; }
void termDraw(Ui& u, cairo_t* c, double x, double y, double w, double h, double a) {
  want = u.card == "term"; Ui* up = &u;
  double ih = 38, th = h - ih - 8; static double cw = 0, chh = 0; static std::string font;
  // monospace font cell size
  if (!cw) {
    PangoLayout* l = pango_cairo_create_layout(c); PangoFontDescription* d = pango_font_description_from_string("DejaVu Sans Mono 12px"); pango_layout_set_font_description(l, d);
    pango_layout_set_text(l, "MMMMMMMMMM", -1); int pw, ph; pango_layout_get_pixel_size(l, &pw, &ph); PangoRectangle lg; pango_layout_get_extents(l, nullptr, &lg); cw = lg.width / double(PANGO_SCALE) / 10; chh = ph * 1.08;
    pango_font_description_free(d); g_object_unref(l);
  }
  int nc = std::max(20, int((w - 16) / cw)), nr = std::max(2, int((th - 12) / chh));
  if (nc != cols || nr != rows) { bool had = vt; make(nr, nc); if (had && live) std::thread([nc, nr] { http("POST", "/api/term/size?cols=" + std::to_string(nc) + "&rows=" + std::to_string(nr), ""); }).detach(); }
  if (want && !live && now() > retryAt) connect();
  // dark panel: cells one tone darker than the panel
  rr(c, x, y, w, th, 12); src(c, g_dark ? hex(0, .35) : hex(0xffffff, .3), a); cairo_fill(c);
  cairo_save(c); rr(c, x, y, w, th, 12); cairo_clip(c);
  // use the shared pango context: a new context searches for the font again on every draw
  PangoLayout* l = pango_layout_new(pangoCtx(c)); PangoFontDescription* d = pango_font_description_from_string("DejaVu Sans Mono, Pretendard 12px"); pango_layout_set_font_description(l, d); pango_font_description_free(d);
  VTermPos cur; vterm_state_get_cursorpos(vterm_obtain_state(vt), &cur); double ox = x + 8, oy = y + 6;
  auto color = [&](VTermColor col, bool fg) -> Col { if (fg ? VTERM_COLOR_IS_DEFAULT_FG(&col) : VTERM_COLOR_IS_DEFAULT_BG(&col)) return fg ? INK : hex(0, 0);
    if (VTERM_COLOR_IS_INDEXED(&col) && col.indexed.idx < 16) return pal(col.indexed.idx); vterm_screen_convert_color_to_rgb(scr, &col); return {col.rgb.red / 255.0, col.rgb.green / 255.0, col.rgb.blue / 255.0, 1}; };
  for (int r = 0; r < rows; r++) {
    // draw runs of the same style at once; wide characters (Hangul) get two cells on their own
    for (int col = 0; col < cols;) {
      VTermScreenCell cell; vterm_screen_get_cell(scr, {r, col}, &cell);
      Col fg = color(cell.fg, true), bgc = color(cell.bg, false); if (cell.attrs.reverse) { Col t = fg; fg = bgc.a ? bgc : PANEL; bgc = t; }
      std::string run; int start = col, bold = cell.attrs.bold;
      auto add = [&](const VTermScreenCell& k) { if (!k.chars[0]) run += ' '; else for (int i = 0; i < VTERM_MAX_CHARS_PER_CELL && k.chars[i]; i++) utf8(run, k.chars[i]); };
      add(cell); int wide = cell.width > 1; col += std::max(1, int(cell.width));
      while (!wide && col < cols) { VTermScreenCell k; vterm_screen_get_cell(scr, {r, col}, &k);
        if (k.width > 1 || k.attrs.bold != cell.attrs.bold || k.attrs.reverse != cell.attrs.reverse || !vterm_color_is_equal(&k.fg, &cell.fg) || !vterm_color_is_equal(&k.bg, &cell.bg)) break; add(k); col++; }
      double px = ox + start * cw, py = oy + r * chh, rw = (col - start) * cw;
      if (bgc.a > 0) { cairo_rectangle(c, px, py, rw, chh); src(c, bgc, a); cairo_fill(c); }
      while (!run.empty() && run.back() == ' ') run.pop_back(); if (run.empty()) continue;
      PangoAttrList* at = pango_attr_list_new(); if (bold) pango_attr_list_insert(at, pango_attr_weight_new(PANGO_WEIGHT_BOLD)); pango_layout_set_attributes(l, at); pango_attr_list_unref(at);
      pango_layout_set_text(l, run.c_str(), -1); src(c, fg, a); cairo_move_to(c, px, py + (chh - chh / 1.08) / 2); pango_cairo_show_layout(c, l);
    }
  }
  g_object_unref(l);
  // cursor
  if (std::fmod(u.t, 1.0) < 0.6 || !u.focus) { cairo_rectangle(c, ox + cur.col * cw, oy + cur.row * chh, cw, chh); src(c, INK, a * (u.focus ? .25 : .45)); cairo_fill(c); }
  cairo_restore(c);
  hit(u, x, y, w, th, "termbox", [up] { kbHide(*up); });
  if (!runQ.empty() && now() > runUntil) { runQ.clear(); sub(u, nullptr, tr("터미널이 다른 일을 하는 중이에요", "The terminal is busy")); u.sayHideAt = now() + 4; }
  std::string ln; for (int i = 0; i < cur.col;) { VTermScreenCell k; vterm_screen_get_cell(scr, {cur.row, i}, &k); if (!k.chars[0]) ln += ' '; else utf8(ln, k.chars[0]); i += std::max(1, int(k.width)); }
  while (!ln.empty() && ln.back() == ' ') ln.pop_back();
  // when sudo asks, hide the on-screen keyboard field
  tcmd.secret = !ln.empty() && ln.back() == ':' && (ln.find("비밀번호") != std::string::npos || ln.find("assword") != std::string::npos);
  tcmd.ph = tcmd.secret ? tr("관리자 비밀번호", "Admin password") : tr("명령", "Command"); tcmd.mode = ENG; tcmd.max = 300; tcmd.go = tr("실행", "Run");
  // ^U: erase a half-typed line, then
  tcmd.enter = [] { tcmd.h.commit(); termSend("\x15" + tcmd.text() + "\r"); tcmd.h.clear(); };
  field(u, c, tcmd, x, y + th + 8, w, ih, 14.5, 12, false, a);
}
bool termKey(Ui& u, int code, bool shift, bool ctrl) {
  if (u.card != "term" || !vt) return false;
  static const std::map<int, std::string> S = {{KEY_ENTER, "\r"}, {KEY_KPENTER, "\r"}, {KEY_BACKSPACE, "\x7f"}, {KEY_TAB, "\t"}, {KEY_ESC, "\x1b"}, {KEY_UP, "\x1b[A"}, {KEY_DOWN, "\x1b[B"},
    {KEY_RIGHT, "\x1b[C"}, {KEY_LEFT, "\x1b[D"}, {KEY_HOME, "\x1b[H"}, {KEY_END, "\x1b[F"}, {KEY_DELETE, "\x1b[3~"}, {KEY_PAGEUP, "\x1b[5~"}, {KEY_PAGEDOWN, "\x1b[6~"}};
  static const char* L = "qwertyuiopasdfghjklzxcvbnm"; static const int LK[] = {KEY_Q, KEY_W, KEY_E, KEY_R, KEY_T, KEY_Y, KEY_U, KEY_I, KEY_O, KEY_P, KEY_A, KEY_S, KEY_D, KEY_F, KEY_G, KEY_H, KEY_J, KEY_K, KEY_L, KEY_Z, KEY_X, KEY_C, KEY_V, KEY_B, KEY_N, KEY_M};
  static const std::map<int, std::pair<char, char>> P = {{KEY_1, {'1', '!'}}, {KEY_2, {'2', '@'}}, {KEY_3, {'3', '#'}}, {KEY_4, {'4', '$'}}, {KEY_5, {'5', '%'}}, {KEY_6, {'6', '^'}}, {KEY_7, {'7', '&'}}, {KEY_8, {'8', '*'}}, {KEY_9, {'9', '('}}, {KEY_0, {'0', ')'}},
    {KEY_MINUS, {'-', '_'}}, {KEY_EQUAL, {'=', '+'}}, {KEY_LEFTBRACE, {'[', '{'}}, {KEY_RIGHTBRACE, {']', '}'}}, {KEY_BACKSLASH, {'\\', '|'}}, {KEY_SEMICOLON, {';', ':'}}, {KEY_APOSTROPHE, {'\'', '"'}},
    {KEY_GRAVE, {'`', '~'}}, {KEY_COMMA, {',', '<'}}, {KEY_DOT, {'.', '>'}}, {KEY_SLASH, {'/', '?'}}, {KEY_SPACE, {' ', ' '}}};
  if (S.count(code)) { termSend(S.at(code)); return true; }
  for (int i = 0; i < 26; i++) if (LK[i] == code) { char ch = L[i]; termSend(std::string(1, ctrl ? char(ch - 'a' + 1) : shift ? char(toupper(ch)) : ch)); return true; }
  if (P.count(code)) { termSend(std::string(1, shift ? P.at(code).second : P.at(code).first)); return true; }
  return false;
}
