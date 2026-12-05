// lumi-demo: renders a scripted sequence (look around -> timer -> event -> to-do -> weather) with the real screen code, no server, for the intro page video.
// Writes raw 30fps frames (bgr0) to stdout:  lumi-demo 1280x726 | ffmpeg -f rawvideo -pix_fmt bgr0 -s 1280x726 -r 30 -i - ...
// Speech and saving fail without a server and fall back to text pacing (drawn in real time).
// Language: env LUMI_LANG or the third argument ("ko" default, "en"), e.g. lumi-demo 1280x726 34 en
#include "ui.h"
#include <curl/curl.h>
#include <unistd.h>

int main(int argc, char** argv) {
  // theme: dark by default like the device (main.cpp); LUMI_THEME=light selects the light theme
  { const char* th = getenv("LUMI_THEME"); applyTheme(!(th && std::string(th) == "light")); }
  std::string size = argc > 1 ? argv[1] : "1280x726"; int W = atoi(size.c_str()), H = atoi(strchr(size.c_str(), 'x') + 1);
  double S = W / 640.0, FPS = 30;
  curl_global_init(CURL_GLOBAL_DEFAULT);
  cairo_surface_t* sf = cairo_image_surface_create(CAIRO_FORMAT_RGB24, W, H); cairo_t* c = cairo_create(sf);
  std::string lang = argc > 3 ? argv[3] : getenv("LUMI_LANG") ? getenv("LUMI_LANG") : "ko"; setLang(lang); bool en = isEn();
  auto ui = uiNew(W / S, H / S); Ui& u = *ui; uiScene(u, "eyes:neutral"); u.setup = json{{"done", true}}; langSet(u, lang); u.brain.clip = nullptr; u.dockA = 1;
  tm d = [] { time_t t = time(nullptr) + 86400; tm r; localtime_r(&t, &r); return r; }(); char tmr[16]; strftime(tmr, sizeof tmr, "%Y-%m-%d", &d);
  auto ask = [&](const std::string& q) { std::string s = q; sub(u, &s, ""); u.brain.hold("think"); };
  auto look = [&](double x, double y) { u.eyes.gtx = x; u.eyes.gty = y; };
  struct Ev { double t; std::function<void()> f; };
  std::vector<Ev> evs = {
    {0.6, [&] { look(-0.8, 0.1); }}, {1.7, [&] { look(0.8, -0.2); }}, {2.7, [&] { look(0.1, -0.5); }}, {3.5, [&] { look(0, 0); u.brain.hold("happy"); }},
    {4.8, [&] { u.brain.clip = nullptr; }},
    {5.4, [&] { ask(tr("3분 타이머 맞춰 줘", "Set a 3 minute timer")); }},
    {6.6, [&] { reply(u, json{{"text", tr("3분 타이머 시작했어요!", "3 minute timer started!")}, {"emo", "happy"}, {"acts", {{{"type", "timer"}, {"arg", en ? "180 Tea" : "180 라면"}}, {{"type", "open"}, {"arg", "timer"}}}}}); }},
    {11.8, [&] { open(u, ""); }},
    {12.6, [&] { ask(tr("내일 오후 3시에 치과 일정 넣어 줘", "Put the dentist on my calendar tomorrow at 3 PM")); }},
    {13.8, [&] { reply(u, json{{"text", tr("내일 오후 3시 치과, 달력에 넣었어요.", "Dentist, added to your calendar.")}, {"emo", "happy"}, {"acts", {{{"type", "event"}, {"arg", std::string(tmr) + (en ? " 15:00 Dentist" : " 15:00 치과")}}}}}); }},
    {19.0, [&] { open(u, ""); }},
    {19.8, [&] { ask(tr("할 일에 우유 사기랑 택배 보내기 넣어 줘", "Add buy milk and send the package to my to-do list")); }},
    {21.0, [&] { reply(u, json{{"text", tr("할 일 두 개를 적어 뒀어요.", "I added two to-dos.")}, {"emo", "happy"}, {"acts", {{{"type", "todo"}, {"arg", en ? "Buy milk;Send the package" : "우유 사기;택배 보내기"}}}}}); }},
    {26.2, [&] { open(u, ""); }},
    {27.0, [&] { ask(tr("오늘 날씨 어때?", "What's the weather like today?")); }},
    {28.2, [&] { reply(u, json{{"text", tr("오늘 서울은 맑고 낮에는 17도까지 올라가요. 산책하기 좋은 날이에요!", "Sunny in Seoul today, up to 63°F (17°C). Perfect for a walk!")}, {"emo", "happy"}}); }},
  };
  double END = argc > 2 ? atof(argv[2]) : 34, t0 = now(); size_t ei = 0;
  for (int i = 0; i < END * FPS; i++) {
    // pace to real time for things like speech end and saving
    double t = i / FPS, w = t0 + t - now(); if (w > 0) usleep(int(w * 1e6));
    while (ei < evs.size() && evs[ei].t <= t) evs[ei++].f();
    // calendar: the event row sits below the calendar, so scroll down as if by hand to show it
    if (t >= 15.4 && t <= 16.5) { double k = std::min(1.0, (t - 15.4) / 1.0); k = k * k * (3 - 2 * k); u.sy["cal"] = k * u.smax["cal"]; }
    u.eyes.nextGaze = 99; runLater();
    cairo_save(c); cairo_scale(c, S, S); uiFrame(u, c, 1 / FPS); cairo_restore(c); cairo_surface_flush(sf);
    unsigned char* p = cairo_image_surface_get_data(sf); int st = cairo_image_surface_get_stride(sf);
    for (int y = 0; y < H; y++) fwrite(p + y * st, 1, W * 4, stdout);
  }
  fflush(nullptr); _exit(0);
}
