// Robot screen program (draws directly to the display, no browser). A C++ port of the web version (index.html, app.js): same look and motion.
// eyes.cpp eyes and brain · ui.cpp panels, captions, keyboard, first-run setup · apps.cpp app drawer and apps · media.cpp music, photos, QR · term.cpp terminal
// talk.cpp server and sound · screen.cpp DRM display and touch · main.cpp loop. ui.h = what the display-side files share.
#pragma once
#include <cairo.h>
#include <functional>
#include <memory>
#include <string>
#include <vector>
// panel color. The light panel keeps the eye gray (the panel is the enlarged eye); the dark panel is set by applyTheme
inline double g_panelRGB[3] = {0xb4 / 255.0, 0xb9 / 255.0, 0xbf / 255.0};

// ---- eyes.cpp: expressions.js · clips.js · eyes.js · brain.js
// bounce: hop up and down / look: look that way (lx, ly -1..1)
struct Expr { double w = 64, h = 76, r = 0.8, lidTop = 0, tilt = 0, lidBot = 0, winkR = 0, shut = 0, sL = 1, sR = 1, gap = 84, y = 0, shake = 0, roll = 0, bounce = 0, lx = 0, ly = 0; bool look = false; std::string fx; };
bool isExpr(const std::string& n);
// eye color: "#rrggbb", otherwise default gray (setup.eye, same setting as web and ESP)
void eyeColor(const std::string& hex, double out[3] = nullptr);
Expr expr(const std::string& n);
struct Panel { double x = 0, y = 0, w = 240, h = 160, r = 8; };
void eyesSeed(unsigned s);
struct Eyes {
  double W = 240, H = 160, t = 0, blink = 0, nextBlink = 2, nextGaze = 1, blinkT = -1, pop = 1;
  double bob = 0, sway = 0, talk = 0, swell = 0, merge = 0, grow = 0;
  Expr p, tgt; double vel[15] = {}; double gx = 0, gy = 0, gtx = 0, gty = 0, gvx = 0, gvy = 0;
  std::string fx; bool popShape = false, rolled = false, dbl = false; Panel panel;
  void set(const std::string& e) { tgt = expr(e); }
  void snap() { p = tgt; fx = tgt.fx; pop = 1; }
  void update(double dt);
  void draw(cairo_t* c) const;
  bool lively() const;
};
// (seconds, expression)
struct Clip { double dur; std::vector<std::pair<double, std::string>> steps; };
struct Brain {
  // base: Lumi's mood face between utterances (server srv/heart.mjs sends it as mood with each reply, "" = none)
  Eyes& eyes; double v = 0, e = 0.2, idle = 0, ct = 0, spontT, tapT = -9; int taps = 0; size_t si = 0; std::string cur, lastTap, base; std::shared_ptr<Clip> clip;
  explicit Brain(Eyes& y);
  void play(std::shared_ptr<Clip> c) { clip = c; ct = 0; si = 0; idle = 0; }
  // until released with clip = nullptr
  std::shared_ptr<Clip> hold(const std::string& ex) { play(std::make_shared<Clip>(Clip{1e9, {{0, ex}}})); return clip; }
  void event(const std::string& name);
  // poke the face: reaction depends on mood and how many times (annoyed if poked repeatedly)
  void tap();
  // the expression made while speaking stays in the mood (brighter for a while after a good story)
  void feel(const std::string& ex);
  bool asleep() const { return cur == "sleep"; }
  void show(const std::string& n) { if (n != cur) { cur = n; eyes.set(n); } }
  std::string mood() const;
  void update(double dt);
};

// ---- ui.cpp
// seconds (monotonic)
double now();
enum Mode { HAN, ENG, NUM, SYM };
// 2-set Hangul composition: jamo -> syllable. text() = finished text + the syllable in progress
struct Hangul {
  std::string done; char32_t cho = 0, jung = 0, jong = 0;
  void key(char32_t j); void back(); void commit(); std::string text() const; void clear() { done.clear(); cho = jung = jong = 0; }
};
// input field. go = name of the keyboard send key, enter = what pressing it does (screen default if none)
struct Field {
  // show = text to show when nothing is chosen (empty = show typed text), e.g. "11:00 PM" in the sleep time field
  Hangul h; Mode mode = HAN; bool secret = false, find = false; int cap = -1; /* cap: capitalize the first letter of the field and of each sentence on the English screen (-1 = decided on the first press: fields that are Latin from the start (password, command, key) are not capitalized) */ size_t max = 40; std::string ph, go, show; std::function<void()> enter;
  std::string text() const { return h.text(); } void set(const std::string& s) { h.clear(); h.done = s; }
};
struct Ui;
struct UiDel { void operator()(Ui*) const; };
// logical size (pt). Drawing is in pt (main applies the scale)
std::unique_ptr<Ui, UiDel> uiNew(double W, double H);
void uiFrame(Ui&, cairo_t*, double dt);
// idle screen where the eyes only breathe: drawing only half the frames is fine (saves idle CPU on slow devices)
bool uiSlow(Ui&);
// the panel is fully open, still, and nothing is due to change: skipping this frame looks the same
bool uiQuiet(Ui&);
// work done while not drawing (time, settings, alarms, timers)
void uiTick(Ui&, double dt);
// area changed this frame (screen pixels x0 y0 x1 y1): only that is copied to the screen buffer
const int* uiDamage(Ui&);
// 0 press 1 move 2 release
void uiPointer(Ui&, int kind, double x, double y);
// Linux key code (physical keyboard)
void uiKey(Ui&, int code, bool shift, bool ctrl = false);
// for screenshots: welcome:N, name, wifi, kb, say
void uiScene(Ui&, const std::string& s);

// ---- talk.cpp: server and sound
// slow: the wait timed out (the server is up)
struct Http { long code = 0; std::string body; bool slow = false; };
// cap on the reply size http() accepts (per thread, none by default)
extern thread_local size_t httpMax;
// an https:// path means an external address; extra = one more header line
Http http(const std::string& method, const std::string& path, const std::string& body = "", const std::string& type = "application/json", const std::string& extra = "");
// run on the screen thread from another thread
void later(std::function<void()> f);
// number run (0 = nothing received)
int runLater();
// eventfd that later() signals: wakes the screen at once when another thread's result arrives while it idles in poll
int laterFd();
// voice playback and recording (PipeWire/PulseAudio). level(): current volume 0..1
struct Voice {
  static bool play(const std::string& wav, std::function<void()> done);
  static void stop();
  static double level();
  // Listening: stops by itself when speech ends (or after 6 s of quiet). done(recorded wav, 0 heard · 1 no speech · 2 no microphone)
  static bool listen(std::function<void(std::string, int)> done);
  static void listenStop();
  static bool listening();
  // Settings > Sound (0..1)
  static inline double vol = 1;
};
std::string b64dec(const std::string& s);

// ---- screen.cpp: DRM (display) + evdev (touch, keyboard)
struct Screen {
  // screen pixels
  int W = 0, H = 0;
  bool open(const char* output);
  // get ready to draw into the back buffer
  cairo_t* begin();
  // show (waits for vsync). dmg = copy only the changed area
  void flip(const int* dmg);
  // discard a frame that failed after begin() (roll back the buffer order and make a new drawing context)
  void abort();
  // does this program hold the display (DRM master)? If another app took it (an orphaned cage etc.), stop drawing
  bool master();
  void poll(int ms, std::function<void(int kind, double x, double y)> ptr, std::function<void(int code, bool shift, bool ctrl)> key);
  void close();
};
// hand the display to another program (cage launching an installed app): release DRM master
void screenRelease();
// take it back: the next frame does a full modeset like the first
void screenAcquire();
// ---- ext.cpp: while an installed graphical app (cage) owns the display (extHolding) main does not draw and passes touches to extPointer (a long swipe down from the top closes the app)
bool extHolding();
void extPointer(int kind, double x, double y);
// alarm and timer sounds continue
void extTick(Ui& u, double dt);
