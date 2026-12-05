// 로봇 화면 프로그램(크롬 없이 화면에 직접). 웹(index.html·app.js)과 같은 모양·움직임을 C++ 로 옮긴 것.
// eyes.cpp 눈·두뇌 · ui.cpp 판·자막·키보드·처음 설정 · apps.cpp 앱 서랍과 앱들 · media.cpp 음악·사진·QR · term.cpp 터미널
// talk.cpp 서버·소리 · screen.cpp DRM 화면·터치 · main.cpp 루프. ui.h = 화면 쪽 파일끼리 같이 쓰는 것
#pragma once
#include <cairo.h>
#include <functional>
#include <memory>
#include <string>
#include <vector>
inline double g_panelRGB[3] = {0xb4 / 255.0, 0xb9 / 255.0, 0xbf / 255.0}; // 판 색. 밝은 판 = 눈 회색 그대로(판 = 커진 눈), 어두운 판이면 applyTheme 이 바꾼다

// ---- eyes.cpp: expressions.js · clips.js · eyes.js · brain.js
struct Expr { double w = 64, h = 76, r = 0.8, lidTop = 0, tilt = 0, lidBot = 0, winkR = 0, shut = 0, sL = 1, sR = 1, gap = 84, y = 0, shake = 0, roll = 0, bounce = 0, lx = 0, ly = 0; bool look = false; std::string fx; }; // bounce: 통통 튀기 · look: 그쪽을 본다(lx·ly -1..1)
bool isExpr(const std::string& n);
void eyeColor(const std::string& hex, double out[3] = nullptr); // 눈 색: "#rrggbb" 아니면 기본 회색(setup.eye, 웹·ESP 와 같은 설정)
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
struct Clip { double dur; std::vector<std::pair<double, std::string>> steps; }; // (초, 표정)
struct Brain {
  Eyes& eyes; double v = 0, e = 0.2, idle = 0, ct = 0, spontT, tapT = -9; int taps = 0; size_t si = 0; std::string cur, lastTap, base; std::shared_ptr<Clip> clip; // base: 말 사이 루미의 기분 얼굴(서버 srv/heart.mjs 가 답마다 mood 로 준다, "" = 없음)
  explicit Brain(Eyes& y);
  void play(std::shared_ptr<Clip> c) { clip = c; ct = 0; si = 0; idle = 0; }
  std::shared_ptr<Clip> hold(const std::string& ex) { play(std::make_shared<Clip>(Clip{1e9, {{0, ex}}})); return clip; } // clip = nullptr 로 풀 때까지
  void event(const std::string& name);
  void tap();                       // 얼굴을 톡: 기분·몇 번째인지에 따라 다른 반응(자꾸 누르면 귀찮아한다)
  void feel(const std::string& ex); // 말할 때 지은 표정이 기분에 남는다(좋은 이야기 뒤엔 한동안 밝게)
  bool asleep() const { return cur == "sleep"; }
  void show(const std::string& n) { if (n != cur) { cur = n; eyes.set(n); } }
  std::string mood() const;
  void update(double dt);
};

// ---- ui.cpp
double now(); // 초(단조)
enum Mode { HAN, ENG, NUM, SYM };
struct Hangul { // 두벌식 조합: 낱자 -> 글자. text() = 다 쓴 것 + 쓰는 중인 글자
  std::string done; char32_t cho = 0, jung = 0, jong = 0;
  void key(char32_t j); void back(); void commit(); std::string text() const; void clear() { done.clear(); cho = jung = jong = 0; }
};
struct Field { // 입력 칸. go = 키보드 보내기 글쇠 이름, enter = 그걸 눌렀을 때(없으면 화면이 정한 대로)
  Hangul h; Mode mode = HAN; bool secret = false, find = false; int cap = -1; /* cap: 영어 화면에서 칸 첫 글자·문장 첫 글자를 대문자로(-1 = 처음 누를 때 정함: 처음부터 영문 자판인 칸(비밀번호·명령·키)은 안 함) */ size_t max = 40; std::string ph, go, show; std::function<void()> enter; // show = 안 고를 때 보여 줄 글(빈칸이면 친 글 그대로): 자는 시간 칸의 "오후 11:00"
  std::string text() const { return h.text(); } void set(const std::string& s) { h.clear(); h.done = s; }
};
struct Ui;
struct UiDel { void operator()(Ui*) const; };
std::unique_ptr<Ui, UiDel> uiNew(double W, double H); // 논리 크기(pt). 그리기는 pt 기준(배율은 main 이)
void uiFrame(Ui&, cairo_t*, double dt);
bool uiSlow(Ui&);                                  // 눈이 숨만 쉬는 쉬는 화면: 프레임을 반만 그려도 된다(느린 기기의 쉬는 CPU 를 줄인다)
bool uiQuiet(Ui&);                                 // 판이 다 열려 가만히 있고 바뀔 때가 안 됐다: 이번 프레임은 안 그려도 같다
void uiTick(Ui&, double dt);                       // 안 그리는 동안의 일(시간·설정·알람·타이머)
const int* uiDamage(Ui&);                          // 이번 프레임에 바뀐 곳(화면 픽셀 x0 y0 x1 y1): 그만큼만 화면 버퍼로 옮긴다
void uiPointer(Ui&, int kind, double x, double y); // 0 누름 1 움직임 2 뗌
void uiKey(Ui&, int code, bool shift, bool ctrl = false); // 리눅스 키 번호(실제 키보드)
void uiScene(Ui&, const std::string& s);            // 화면 찍기용: welcome:N · name · wifi · kb · say

// ---- talk.cpp: 서버(server.mjs) 와 소리
struct Http { long code = 0; std::string body; bool slow = false; }; // slow: 기다리다 시간이 다 됐다(서버는 켜져 있다)
extern thread_local size_t httpMax; // http() 가 받는 답의 크기 상한(스레드마다, 기본 없음)
Http http(const std::string& method, const std::string& path, const std::string& body = "", const std::string& type = "application/json", const std::string& extra = ""); // path 가 https:// 면 바깥 주소, extra = 머리 한 줄 더
void later(std::function<void()> f); // 다른 스레드 -> 화면 스레드에서 실행
int runLater();                 // 돌린 것 수(0 이면 받은 게 없음)
int laterFd();                  // later() 가 깨우는 eventfd: 화면이 쉬는 동안(poll) 다른 스레드 결과가 오면 바로 깬다
struct Voice { // 목소리 재생·녹음(PipeWire/PulseAudio). level(): 지금 소리 크기 0..1
  static bool play(const std::string& wav, std::function<void()> done);
  static void stop();
  static double level();
  // 듣기: 말이 끝나면(또는 6초 동안 조용하면) 알아서 멈춘다. done(녹음 wav, 0 들음 · 1 말 없음 · 2 마이크 없음)
  static bool listen(std::function<void(std::string, int)> done);
  static void listenStop();
  static bool listening();
  static inline double vol = 1; // 설정 > 소리(0..1)
};
std::string b64dec(const std::string& s);

// ---- screen.cpp: DRM(화면) + evdev(터치·키보드)
struct Screen {
  int W = 0, H = 0; // 화면 픽셀
  bool open(const char* output);
  cairo_t* begin();          // 뒤 버퍼에 그릴 준비
  void flip(const int* dmg); // 보이기(vsync 를 기다림). dmg = 바뀐 곳만 옮긴다
  void abort();              // begin() 뒤 그리다 실패한 프레임을 버린다(버퍼 차례를 되돌리고 그리기 문맥을 새로)
  bool master();             // 이 프로그램이 화면(DRM master)을 쥐고 있나: 다른 앱이 가져갔으면(고아 cage 등) 그리기를 멈춘다
  void poll(int ms, std::function<void(int kind, double x, double y)> ptr, std::function<void(int code, bool shift, bool ctrl)> key);
  void close();
};
void screenRelease(); // 화면을 다른 프로그램(설치한 앱을 띄우는 cage)에 넘긴다: DRM master 를 놓는다
void screenAcquire(); // 다시 잡는다: 다음 프레임은 처음처럼 전체 modeset
// ---- ext.cpp: 설치한 그림 앱(cage)이 화면을 쓰는 동안(extHolding) main 은 그리지 않고 터치를 extPointer 로(위 끝에서 아래로 길게 쓸면 앱 닫기)
bool extHolding();
void extPointer(int kind, double x, double y);
void extTick(Ui& u, double dt); // 알람·타이머 소리는 계속
