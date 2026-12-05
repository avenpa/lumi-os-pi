// Piece included as is by apps.cpp (not compiled separately): state and jobs for time, device server data, Google, weather, timers, alarms, memo, to-do, calendar, mail, drive, browser, music, photos and uploading from the phone
// ---- time
static long long nowMs() { timespec t; clock_gettime(CLOCK_REALTIME, &t); return t.tv_sec * 1000LL + t.tv_nsec / 1000000; }
static tm local(long long ms = -1) { time_t s = (ms < 0 ? nowMs() : ms) / 1000; tm t; localtime_r(&s, &t); return t; }
static std::string two(int n) { char b[16]; snprintf(b, 16, "%02d", n); return b; }
static std::string ymd(const tm& t) { return std::to_string(t.tm_year + 1900) + "-" + two(t.tm_mon + 1) + "-" + two(t.tm_mday); }
static std::string hhmm(const tm& t) { return two(t.tm_hour) + ":" + two(t.tm_min); }
struct WdNames { const char* operator[](int i) const { static const char* K[] = {"일", "월", "화", "수", "목", "금", "토"}, *E[] = {"Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}; return (isEn() ? E : K)[i]; } };
// weekday names (current language): WD[tm_wday]. Korean "일" "월"... (used with "요일" appended), English "Sun" "Mon"...
static const WdNames WD;
static const char* MON_EN[] = {"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"};
static std::string monD(const tm& t) { static const char* S[] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"}; return std::string(S[t.tm_mon]) + " " + std::to_string(t.tm_mday); } // Nov 8
// used for things like Nominatim accept-language
static const char* acceptLang() { return isEn() ? "en" : "ko"; }
// 3:05 PM
static std::string clockK(const tm& t) { if (g_h24) return std::to_string(t.tm_hour) + ":" + two(t.tm_min); /* setting: show 24-hour */ if (isEn()) return std::to_string(t.tm_hour % 12 ? t.tm_hour % 12 : 12) + ":" + two(t.tm_min) + (t.tm_hour < 12 ? " AM" : " PM");
  // 오후 3:05
  return std::string(t.tm_hour < 12 ? "오전 " : "오후 ") + std::to_string(t.tm_hour % 12 ? t.tm_hour % 12 : 12) + ":" + two(t.tm_min); }
static std::string kt(const std::string& hm) { int h = atoi(hm.c_str()), m = atoi(hm.c_str() + 3); if (g_h24) return std::to_string(h) + ":" + two(m); /* setting: show 24-hour */
  if (isEn()) return std::to_string(h % 12 ? h % 12 : 12) + (m ? ":" + two(m) : "") + (h < 12 ? " AM" : " PM"); // 15:30 -> 3:30 PM · 15:00 -> 3 PM
  // 15:30 -> 오후 3시 30분
  return std::string(h < 12 ? "오전 " : "오후 ") + std::to_string(h % 12 ? h % 12 : 12) + "시" + (m ? " " + std::to_string(m) + "분" : ""); }
static std::string when(long long ms) { tm t = local(ms); return ymd(t) == ymd(local()) ? clockK(t) : isEn() ? monD(t) : std::to_string(t.tm_mon + 1) + ". " + std::to_string(t.tm_mday) + "."; }
static std::string fmt(long long s) { s = std::max(0LL, s); return (s >= 3600 ? std::to_string(s / 3600) + ":" + two(s / 60 % 60) : std::to_string(s / 60)) + ":" + two(s % 60); } // 1:02:05 / 2:31
static tm dayOf(const std::string& d) { tm t{}; t.tm_year = atoi(d.c_str()) - 1900; t.tm_mon = atoi(d.c_str() + 5) - 1; t.tm_mday = atoi(d.c_str() + 8); t.tm_hour = 12; t.tm_isdst = -1; mktime(&t); return t; }
// Nov 8 Monday in Korean / Mon, Nov 8
static std::string dayK(const std::string& d) { tm t = dayOf(d); return isEn() ? std::string(WD[t.tm_wday]) + ", " + monD(t) : std::to_string(t.tm_mon + 1) + "월 " + std::to_string(t.tm_mday) + "일 " + WD[t.tm_wday] + "요일"; }
// Date formats (whole per language): monthK = 2026년 11월 / November 2026 · dateFull = 2026년 11월 8일 일요일 / Sunday, November 8 · ymdK = 2026. 11. 8. (일) / Nov 8, 2026 (Sun)
static std::string monthK(int y, int m0) { return isEn() ? std::string(MON_EN[m0 % 12]) + " " + std::to_string(y) : std::to_string(y) + "년 " + std::to_string(m0 + 1) + "월"; }
static std::string dateFull(const tm& t) { static const char* DE[] = {"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"};
  return isEn() ? std::string(DE[t.tm_wday]) + ", " + MON_EN[t.tm_mon] + " " + std::to_string(t.tm_mday) : std::to_string(t.tm_year + 1900) + "년 " + std::to_string(t.tm_mon + 1) + "월 " + std::to_string(t.tm_mday) + "일 " + WD[t.tm_wday] + "요일"; }
static std::string ymdK(const tm& t) { return isEn() ? monD(t) + ", " + std::to_string(t.tm_year + 1900) + " (" + WD[t.tm_wday] + ")" : std::to_string(t.tm_year + 1900) + ". " + std::to_string(t.tm_mon + 1) + ". " + std::to_string(t.tm_mday) + ". (" + WD[t.tm_wday] + ")"; }
static long long localMs(const std::string& d, const std::string& t) { tm x = dayOf(d); x.tm_hour = atoi(t.c_str()); x.tm_min = atoi(t.c_str() + 3); x.tm_sec = 0; x.tm_isdst = -1; return mktime(&x) * 1000LL; }
static std::string addDays(const std::string& d, int n) { tm t = dayOf(d); t.tm_mday += n; mktime(&t); return ymd(t); }
// "7", "730", "0730", "7:30" -> "07:30". "" if invalid
std::string parseHm(std::string s) {
  s.erase(std::remove(s.begin(), s.end(), ' '), s.end()); int h, m = 0; size_t k = s.find(':');
  if (k != std::string::npos) { h = atoi(s.c_str()); m = atoi(s.c_str() + k + 1); if (k == 0 || k > 2 || s.size() - k - 1 != 2) return ""; }
  else if (s.size() <= 2 && !s.empty()) h = atoi(s.c_str()); else if (s.size() == 3 || s.size() == 4) { h = atoi(s.substr(0, s.size() - 2).c_str()); m = atoi(s.c_str() + s.size() - 2); } else return "";
  for (char ch : s) if (!isdigit((unsigned char)ch) && ch != ':') return "";
  return h > 23 || m > 59 ? "" : two(h) + ":" + two(m);
}

// ---- device server data/<name>.json: saves are one line per name (so an old value that arrives late does not overwrite a new one), and a read is discarded if a save happened meanwhile
static std::mutex sm; static std::map<std::string, std::string> pend; static std::set<std::string> busy; static std::map<std::string, int> saves;
void storeSave(const std::string& name, const json& v) {
  std::lock_guard<std::mutex> l(sm); pend[name] = v.dump(-1, ' ', false, json::error_handler_t::replace); saves[name]++; if (busy.count(name)) return; busy.insert(name);
  std::thread([name] {
    for (;;) {
      std::string b; { std::lock_guard<std::mutex> l(sm); auto i = pend.find(name); if (i == pend.end()) { busy.erase(name); return; } b = i->second; pend.erase(i); }
      // if the server is restarting, keep trying until it works (giving up after 30 s would lose a memo or alarm edited meanwhile). Only a rejection by the server (4xx) stops it
      for (int t = 0;; t++) { long code = http("POST", "/api/data/" + name, b).code; if (code == 200 || (code >= 400 && code < 500)) break;
        // if a newer value came meanwhile, send that
        { std::lock_guard<std::mutex> l(sm); if (pend.count(name)) break; }
        std::this_thread::sleep_for(std::chrono::seconds(std::min(t + 1, 10))); }
    }
  }).detach();
}
void storeLoad(const std::string& name, std::function<void(const json&)> done) {
  int at; { std::lock_guard<std::mutex> l(sm); at = saves[name]; }
  std::thread([name, done, at] {
    // read after all saves have finished
    for (;;) { { std::lock_guard<std::mutex> l(sm); if (!busy.count(name)) break; } std::this_thread::sleep_for(std::chrono::milliseconds(50)); }
    Http r = http("GET", "/api/data/" + name); json j; try { if (r.code == 200) j = json::parse(r.body); } catch (...) {}
    later([name, done, at, j, r] { int n; { std::lock_guard<std::mutex> l(sm); n = saves[name]; } if (n == at && (r.code == 200 || r.code == 404)) done(j.is_null() ? json::array() : j); });
  }).detach();
}
// so one uncaught exception does not take down the whole screen; waiting happens on another thread
template <class F> static void bg(F f) { std::thread([f]() mutable { try { f(); } catch (...) {} }).detach(); }

// ---- later work (screen thread, called by appTick)
static std::vector<std::pair<double, std::function<void()>>> soon;
static void after(double s, std::function<void()> f) { soon.push_back({now() + s, f}); }
static std::string tone(Ui& u) { return u.setup.value("tone", "beep"); }
// Ringing (alarm, timer): shows a big "ringing" panel that stays until dismissed (so people who cannot hear it, or are asleep, still see it).
// The sound repeats every 5 s up to 2 minutes. Tapping the empty area or [Off] silences it and returns to the previous panel. big = large text (alarm time), sub = name
static double alarmAt = -1, alarmNext = 0; static std::string ringMsg, ringBig, ringSub, ringPrev; static bool ringOn = false;
// Ring context ctx = {key, kind: med|alarm|timer|event, msg, t, at, again}: the words to say come from the device server srv/ring.mjs,
// with the same rules as the Lumi device (ESP32) (polite/casual form; for medicine "when you take it, say 'taken'"; morning alarm "good morning"), and a short reply after ringing (taken, 10 minutes, OK)
// is handled there without the AI. key is the name the account gives the same ring (ai.avenpa.com push.js rings): answering on the robot closes the same notification on the phone. Things like mail or end of focus have no ctx and work as before
static json ringCtx; static double ringCtxAt = -1; static int ringSeq = 0;
static void ringSpeak(Ui& u, const std::string& fallback);
static void ring(Ui& u, const std::string& msg, const std::string& big = "", const std::string& sub = "", const json& ctx = nullptr) {
  u.still = 0; if (hwHas("speaker", true)) chime(tone(u));
  alarmAt = now(); alarmNext = now() + 5; ringMsg = msg; ringBig = big; ringSub = sub;
  ringCtx = ctx.is_object() ? ctx : json(); ringCtxAt = ctx.is_object() ? now() : -1; ringSeq++;
  // when dismissed, back to the previous panel (except a photo frame that appeared by itself)
  if (!ringOn) ringPrev = u.card == "photo" || u.card == "welcome" ? "" : u.card;
  // during first-run setup do not change the panel (caption and sound only)
  ringOn = true; if (u.card != "welcome") open(u, "ring");
  // voice + caption. Without a speaker the panel text is enough (the caption covered the panel buttons)
  if (hwHas("speaker", true) || u.card == "welcome") ringSpeak(u, msg);
}
static void ringOff(Ui& u) { alarmAt = -1; if (!ringOn) return; ringOn = false; if (u.card == "ring") open(u, ringPrev == "ring" ? "" : ringPrev); ringPrev.clear(); }
// form-of-address prefix: "지수님, " / "Jisu, "
static std::string nm(Ui& u) { std::string n = callName(u.setup.value("name", "")); return n.empty() ? "" : isEn() ? n + ", " : n + "님, "; }
// nm + one sentence: in English it starts lower case after the name ("Jisu, it's your alarm.")
static std::string nmS(Ui& u, std::string s) { if (isEn() && !callName(u.setup.value("name", "")).empty() && !s.empty() && isupper((unsigned char)s[0]) && !(s.size() > 1 && isupper((unsigned char)s[1]))) s[0] = tolower(s[0]); return nm(u) + s; }
// Korean date: the same day as the account's medicine log and ring names (web kday)
static std::string kstDay() { time_t s = time(nullptr) + 9 * 3600; tm g; gmtime_r(&s, &g); return ymd(g); }
// What to say when ringing: with a context, ask the device server (rules only, no AI) and fall back to the plain phrase if it fails. After speaking, medicine, alarm and timer listen briefly (to receive an answer: ends after 6 s of quiet, and with no speech dictation is not even called)
static void ringSpeak(Ui& u, const std::string& fallback) {
  Ui* up = &u; double t0 = now(); int my = ringSeq; json c = ringCtx;
  if (!c.is_object()) { after(0.9, [up, fallback] { say(*up, fallback, "surprised"); }); return; }
  std::string b = jdump(json{{"ring", c}, {"lang", isEn() ? "en" : "ko"}});
  bg([up, b, t0, my, fallback] {
    Http r = http("POST", "/api/ring", b); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j, t0, my, fallback] {
      // something else rang meanwhile
      if (my != ringSeq) return;
      std::string w = r.code == 200 && j.is_object() ? j.value("say", "") : "", mood = w.empty() ? "surprised" : j.value("mood", "surprised");
      // in casual speech do not add "지수님,"
      std::string text = w.empty() ? fallback : up->setup.value("speech", "") == "casual" ? w : nmS(*up, w);
      after(std::max(0.0, 0.9 - (now() - t0)), [up, text, mood, my] {
        if (my != ringSeq) return;
        // what was said at the ring also goes into the conversation: so the AI can pick up lines like "already? what was I supposed to do?" afterwards
        remember(*up, "assistant", text);
        say(*up, text, mood, [up, my] { std::string k = ringCtx.is_object() ? ringCtx.value("kind", "") : "";
          if (my == ringSeq && ringOn && (k == "med" || k == "alarm" || k == "timer") && hwHas("mic", false)) listenAfter(*up); });
      });
    });
  });
}

// ---- Google: G = connected account (email) or "". The path is the Google API path as is ('calendar/v3/...'), reads are GET, changes are POST + x-m (PATCH, DELETE)
static std::string G; static json GI = json::object(); static double gAt = -99; static bool gBusy = false;
bool googleOn() { return !G.empty(); }
// only from other threads
static json gsync(const std::string& p, const std::string& m, const json& body, std::string& err) {
  Http r = m == "GET" ? http("GET", "/api/g/" + p) : http("POST", "/api/g/" + p, body.is_null() ? "" : body.dump(-1, ' ', false, json::error_handler_t::replace), "application/json", "x-m: " + m);
  json j; try { j = json::parse(r.body); } catch (...) {}
  // server off or a reply that is not JSON: j.value() in the caller would throw and kill the program (no place to catch it on another thread)
  if (!j.is_object()) j = json::object();
  if (r.code != 200) err = j.contains("error") && j["error"].is_string() ? j["error"].get<std::string>() : r.code ? trs("구글 오류 ", "Google error ") + std::to_string(r.code) : tr("기기 서버에 닿지 못했어요", "Couldn't reach the device server");
  return j;
}
static std::string enc(const std::string& s) { std::string o; char b[4]; for (unsigned char ch : s) { if (isalnum(ch) || strchr("-_.~", ch)) o += ch; else { snprintf(b, 4, "%%%02X", ch); o += b; } } return o; }
static void gchanged(Ui& u);
// connection state. A connection made on the phone by QR is noticed here too
static void gstat(Ui& u) {
  if (gBusy) return; gBusy = true; Ui* up = &u;
  bg([up] { Http r = http("GET", "/api/google"); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j] { gBusy = false; gAt = now(); if (r.code != 200 || !j.is_object()) return; GI = j; std::string was = G; G = j["email"].is_string() ? j["email"].get<std::string>() : "";
      // when the QR on the robot screen was scanned with the phone to connect
      if (G != was) { gchanged(*up); if (!G.empty() && was.empty() && (up->card == "setup" || up->card == "welcome")) say(*up, trs("구글 연결됐어요! ", "Google connected! ") + G, "happy"); } }); });
}

// ---- weather (open-meteo, no key). The region comes from settings (Nominatim). Also given to the AI as state
struct WxDay { std::string d; int hi, lo, code, pop; };
// hr: hour, temperature, code, rain probability
struct Wx { int t = 0, hum = 0, hi = 0, lo = 0, code = 0, feel = 0; double wind = 0; std::string d; bool ok = false; std::vector<std::array<int, 4>> hr; std::vector<WxDay> days; };
static Wx wx; static double wxAt = -1e9; static bool wxBusy = false;
static json loc(Ui& u) { return u.setup.contains("loc") && u.setup["loc"].is_object() ? u.setup["loc"] : json{{"name", tr("서울", "Seoul")}, {"lat", 37.57}, {"lon", 126.98}}; }
static std::string wxText(Ui& u) { return !wx.ok ? "" : isEn() ? std::to_string(wx.t) + "° " + wx.d + ", high " + std::to_string(wx.hi) + "° Low " + std::to_string(wx.lo) + "°, humidity " + std::to_string(wx.hum) + "%"
  : std::to_string(wx.t) + "° " + wx.d + ", 최고 " + std::to_string(wx.hi) + "° 최저 " + std::to_string(wx.lo) + "°, 습도 " + std::to_string(wx.hum) + "%"; }
static const char* wxDesc(int code) {
  static const struct { int n; const char *ko, *en; } WX[] = {{0, "맑음", "Clear"}, {1, "대체로 맑음", "Mostly clear"}, {2, "구름 조금", "Partly cloudy"}, {3, "흐림", "Overcast"}, {45, "안개", "Fog"}, {51, "이슬비", "Drizzle"}, {61, "비", "Rain"},
    // WMO code ranges
    {71, "눈", "Snow"}, {80, "소나기", "Showers"}, {85, "눈", "Snow"}, {95, "뇌우", "Thunderstorm"}};
  const char* d = tr("맑음", "Clear"); for (auto& x : WX) if (code >= x.n) d = tr(x.ko, x.en); return d;
}
// 24-grid line icon
static const char* wxIcon(int code, bool day = true) {
  if (code >= 95) return "M7 15h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 15zM13 15l-2.5 3.5h3L11 22";
  if ((code >= 71 && code < 80) || code >= 85) return "M7 15h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 15zM8 19v.01M12 18v.01M16 19v.01M10 21.5v.01M14 21.5v.01";
  if (code >= 51) return "M7 15h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 15zM8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5";
  if (code >= 45) return "M4 8h16M6 12h12M4 16h16M8 20h8";
  if (code >= 3) return "M7 19h10a4 4 0 0 0 .4-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 7 19z";
  if (code >= 1) return day ? "M9 3.5v1M3.5 9h1M5.1 5.1l.7.7M12.9 5.1l-.7.7M6.3 11.3a3 3 0 1 1 5.2-3M8 20h9a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 8 20z" : "M8 20h9a3.5 3.5 0 0 0 .3-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 8 20zM13 4.5a4.5 4.5 0 0 0 5.5 5.5 4.5 4.5 0 1 1-5.5-5.5z";
  return day ? "O12 12 4M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" : "M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z";
}
static void weather(Ui& u, bool force = false) {
  if (wxBusy || (!force && now() - wxAt < 600)) return; wxBusy = true; json l = loc(u);
  char url[600]; snprintf(url, sizeof url, "https://api.open-meteo.com/v1/forecast?latitude=%.3f&longitude=%.3f&current=temperature_2m,weather_code,relative_humidity_2m,apparent_temperature,wind_speed_10m"
    "&hourly=temperature_2m,weather_code,precipitation_probability&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&wind_speed_unit=ms&timezone=auto&forecast_days=7", l.value("lat", 37.57), l.value("lon", 126.98));
  std::string U = url;
  bg([U] { Http r = http("GET", U); Wx w; try { auto j = json::parse(r.body); auto& cu = j["current"]; auto& dl = j["daily"]; auto& hl = j["hourly"];
      w.code = cu["weather_code"]; w.d = wxDesc(w.code); w.t = std::lround(cu["temperature_2m"].get<double>()); w.hum = cu["relative_humidity_2m"];
      w.feel = std::lround(cu.value("apparent_temperature", 0.0)); w.wind = cu.value("wind_speed_10m", 0.0);
      w.hi = std::lround(dl["temperature_2m_max"][0].get<double>()); w.lo = std::lround(dl["temperature_2m_min"][0].get<double>());
      for (size_t i = 0; i < dl["time"].size(); i++) { auto num = [&](const char* k) { return dl[k][i].is_number() ? int(std::lround(dl[k][i].get<double>())) : 0; };
        w.days.push_back({dl["time"][i], num("temperature_2m_max"), num("temperature_2m_min"), num("weather_code"), num("precipitation_probability_max")}); }
      // 12 hours from this hour
      std::string h0 = cu.value("time", "").substr(0, 13);
      for (size_t i = 0; i < hl["time"].size() && w.hr.size() < 12; i++) { std::string tt = hl["time"][i]; if (tt.substr(0, 13) < h0) continue;
        w.hr.push_back({atoi(tt.c_str() + 11), int(std::lround(hl["temperature_2m"][i].get<double>())), hl["weather_code"][i].get<int>(), hl["precipitation_probability"][i].is_number() ? hl["precipitation_probability"][i].get<int>() : 0}); }
      w.ok = true; } catch (...) {}
    // if it fails, retry after 1 minute
    later([w] { wxBusy = false; if (w.ok) { wx = w; wxAt = now(); } else wxAt = now() - 540; }); });
}

// ---- timer: the AI sets it with <timer>seconds|HH:MM text</timer> (0 = clear all). The nearest timer shows small above the face
static json timers = json::array(); // [{at(ms), msg}]
static void timerSet(Ui& u, std::string a) {
  while (!a.empty() && isspace((unsigned char)a[0])) a.erase(0, 1);
  auto ltrim = [](std::string& s) { while (!s.empty() && isspace((unsigned char)s[0])) s.erase(0, 1); };
  // even if the date comes as "2026-11-5" or "11-13" it is normalized to YYYY-MM-DD (without a year, the coming such day). Reading only the leading number would turn "11-13 15:00" into an 11-second timer
  { int Y = 0, M = 0, D = 0, k = 0;
    if (sscanf(a.c_str(), "%4d-%2d-%2d%n", &Y, &M, &D, &k) == 3 && Y >= 2000 && k >= 8) a = std::to_string(Y) + "-" + two(M) + "-" + two(D) + a.substr(k);
    else if (sscanf(a.c_str(), "%2d-%2d%n", &M, &D, &k) == 2 && k >= 3 && M >= 1 && M <= 12 && D >= 1 && D <= 31 && (size_t(k) == a.size() || a[k] == ' ')) { tm t = local(); int y = t.tm_year + 1900; if (M - 1 < t.tm_mon || (M - 1 == t.tm_mon && D < t.tm_mday)) y++; a = std::to_string(y) + "-" + two(M) + "-" + two(D) + a.substr(k); } }
  long long at = 0; std::string msg; size_t i = 0; while (i < a.size() && (isdigit((unsigned char)a[i]) || a[i] == ':')) i++;
  std::string n = a.substr(0, i); msg = a.substr(i); ltrim(msg);
  if (n == "0") { timers = json::array(); storeSave("timers", timers); return; }
  // "3 minutes later ramen" "1 hour 30 minutes ..." "90 sec ...": with a unit attached, use that unit (seconds if only a number). "3분 후" is 3 minutes, not 3 seconds.
  if (!n.empty() && n.find(':') == std::string::npos && !(a.size() >= 10 && a[4] == '-' && a[7] == '-')) {
    // unit(s, adj): if s starts with a unit, strip it and return the multiplier in seconds. adj = attached directly to the number; Korean units count only when attached (the '분' in "180 분식집 가기" is not a unit)
    auto unit = [&](std::string& s, bool adj) -> long long { static const std::pair<const char*, int> U[] = {{"시간", 3600}, {"분", 60}, {"초", 1}, {"hours", 3600}, {"hour", 3600}, {"hrs", 3600}, {"hr", 3600}, {"minutes", 60}, {"minute", 60}, {"mins", 60}, {"min", 60}, {"seconds", 1}, {"second", 1}, {"secs", 1}, {"sec", 1}};
      for (auto& [w, k] : U) { size_t L = strlen(w); if (s.compare(0, L, w)) continue; if ((unsigned char)w[0] >= 0x80 ? !adj : (L < s.size() && isalpha((unsigned char)s[L]))) continue; s.erase(0, L); return k; } return 0; };
    long long tot = 0, v = atoll(n.c_str()), k = unit(msg, i < a.size() && !isspace((unsigned char)a[i])); bool any = false;
    while (k) { any = true; tot += v * k; ltrim(msg); size_t j = 0; while (j < msg.size() && isdigit((unsigned char)msg[j])) j++; if (!j) break; std::string rest = msg.substr(j); bool adj2 = !rest.empty() && !isspace((unsigned char)rest[0]); ltrim(rest); long long k2 = unit(rest, adj2); if (!k2) break; v = atoll(msg.c_str()); k = k2; msg = rest; }
    if (any) { ltrim(msg); for (const char* w : {"후에", "뒤에", "후", "뒤", "later", "from now"}) { size_t L = strlen(w); if (!msg.compare(0, L, w) && (msg.size() == L || msg[L] == ' ')) { msg.erase(0, L); break; } } ltrim(msg); n = std::to_string(tot); }
    // if another text is attached to the number, like "3번째 ...", it is not a time
    else if (!msg.empty() && i < a.size() && !isspace((unsigned char)a[i])) return;
  }
  // "2026-11-13 15:00 text" = that day at that time (a reminder that is not today or tomorrow)
  if (a.size() >= 10 && a[4] == '-' && a[7] == '-' && isdigit((unsigned char)a[0])) {
    std::string r = a.substr(10); while (!r.empty() && isspace((unsigned char)r[0])) r.erase(0, 1); size_t k = r.find(' ');
    std::string hm = parseHm(r.substr(0, k)); msg = k == std::string::npos ? "" : r.substr(k + 1); while (!msg.empty() && isspace((unsigned char)msg[0])) msg.erase(0, 1);
    // a date without a time: at 9 AM that day
    if (hm.empty()) { hm = "09:00"; msg = r; }
    tm t{}; t.tm_year = atoi(a.c_str()) - 1900; t.tm_mon = atoi(a.c_str() + 5) - 1; t.tm_mday = atoi(a.c_str() + 8); t.tm_hour = atoi(hm.c_str()); t.tm_min = atoi(hm.c_str() + 3); t.tm_isdst = -1;
    at = mktime(&t) * 1000LL; if (at <= nowMs() || t.tm_mon < 0 || t.tm_mon > 11) return; n = "d";
  }
  // if the time has passed, tomorrow
  if (n.find(':') != std::string::npos) { std::string hm = parseHm(n); if (hm.empty()) return; tm t = local(); t.tm_hour = atoi(hm.c_str()); t.tm_min = atoi(hm.c_str() + 3); t.tm_sec = 0; t.tm_isdst = -1; at = mktime(&t) * 1000LL; if (at <= nowMs()) at += 864e5; }
  // decided above
  else if (n == "d") {}
  else if (!n.empty()) at = nowMs() + std::min(atoll(n.c_str()), 2000000LL) * 1000; else return;
  timers.push_back({{"at", at}, {"msg", msg.empty() ? tr("시간 됐어요!", "Time's up!") : msg}}); storeSave("timers", timers);
}
// Answer to a ring (the device server's /api/ring/answer reply j, for ring c): 10 minutes = a real timer (again: when ringing again, as that medicine or alarm; it also goes to the account via pairing so the phone and devices ring),
// taken = the server already wrote the medicine record. Close the panel and answer briefly
static void ringApply(Ui& u, const json& j, const json& c) {
  std::string act = j.value("act", "");
  if (act == "snooze") { int m = std::max(1, std::min(60, j.value("min", 5))); std::string k = c.value("kind", "timer"), msg = c.value("msg", "");
    json t = {{"at", nowMs() + m * 60000LL}, {"msg", msg.empty() ? tr("다시 알림", "Reminder") : msg}, {"again", k}}; if (k == "med" && !c.value("t", "").empty()) t["t"] = c["t"];
    timers.push_back(t); storeSave("timers", timers); }
  // answered: what follows is normal conversation
  if (ringCtx == c) { ringCtx = json(); ringCtxAt = -1; }
  ringOff(u);
  std::string s = j.value("say", ""); if (!s.empty()) { remember(u, "assistant", s); say(u, s, j.value("mood", "happy")); }
}
// buttons of the ringing panel (taken, in 10 minutes): same path as a spoken answer (medicine log, notice to the account)
static void ringAct(Ui& u, const std::string& act, int min) {
  json c = ringCtx; if (!c.is_object()) return ringOff(u);
  Ui* up = &u; std::string b = jdump(json{{"ring", c}, {"act", act}, {"min", min}, {"lang", isEn() ? "en" : "ko"}});
  bg([up, b, c, act, min] { Http r = http("POST", "/api/ring/answer", b); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j, c, act, min] { ringApply(*up, r.code == 200 && j.is_object() && !j.value("act", "").empty() ? j : json{{"act", act}, {"min", min}}, c); }); });
}
// If what was heard (or typed) is within 90 s of ringing, ask the device server first: a short answer ends here (true), otherwise pass() = normal conversation (AI)
bool ringHeard(Ui& u, const std::string& q, std::function<void()> pass) {
  if (!ringCtx.is_object() || ringCtxAt < 0 || now() - ringCtxAt > 90) return false;
  Ui* up = &u; json c = ringCtx; std::string b = jdump(json{{"ring", c}, {"heard", q}, {"lang", isEn() ? "en" : "ko"}});
  bg([up, b, c, pass] { Http r = http("POST", "/api/ring/answer", b); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j, c, pass] { if (r.code != 200 || !j.is_object() || j.value("pass", false) || j.value("act", "").empty()) return pass(); ringApply(*up, j, c); }); });
  return true;
}
// If the ringing medicine was said to be taken elsewhere (the phone's "taken" or another Lumi device), silence it quietly: when the medicine log arrives by pairing (within 30 s)
static void medDone(Ui& u) {
  if (!ringOn || !ringCtx.is_object() || ringCtx.value("kind", "") != "med" || ringCtx.value("t", "").empty()) return;
  Ui* up = &u; json c = ringCtx;
  storeLoad("meds", [up, c](const json& l) { if (!l.is_array() || !ringOn || ringCtx != c) return; std::string d = kstDay();
    for (auto& m : l) if (m.is_object() && m.value("d", "") == d && m.value("t", "") == c.value("t", "") && m.value("msg", "") == c.value("msg", "") && m.value("ok", false)) { ringCtx = json(); ringCtxAt = -1; ringOff(*up); return; } });
}
// Fri, Nov 13 3:00 PM
static std::string whenK(long long at) { tm t = local(at); return isEn() ? std::string(WD[t.tm_wday]) + ", " + monD(t) + " " + clockK(t) : std::to_string(t.tm_mon + 1) + "월 " + std::to_string(t.tm_mday) + "일(" + WD[t.tm_wday] + ") " + clockK(t); }
static std::vector<json> timerList() { std::vector<json> l(timers.begin(), timers.end()); std::sort(l.begin(), l.end(), [](auto& a, auto& b) { return a["at"].template get<long long>() < b["at"].template get<long long>(); }); return l; }
// stopwatch
static double swAcc = 0, swT0 = 0, swLap = 0; static bool swRun = false; static std::vector<std::pair<int, double>> laps;
static double swNow() { return swAcc + (swRun ? now() - swT0 : 0); }
static std::string swf(double s) { int ms = int(s * 1000); return two(ms / 60000) + ":" + two(ms / 1000 % 60) + "." + std::to_string(ms / 100 % 10); }

// ---- alarm: beeps and speaks at that time every day. Stops when the screen is tapped or after 1 minute
static json alarms = json::array(); // [{t, msg, on, last}]
// AI: "07:00 wake up" · "0" = clear all. days: "" daily · "1" once (an alarm newly made on the screen)
static void alarmAdd(const std::string& a, const std::string& days = "") {
  std::string s = a; while (!s.empty() && isspace((unsigned char)s[0])) s.erase(0, 1);
  // alarms only (what the robot has to do stays)
  if (s == "0") { json n = json::array(); for (auto& x : alarms) if (x.value("ai", false)) n.push_back(x); alarms = n; }
  else { size_t i = s.find(' '); std::string hm = parseHm(s.substr(0, i)), msg = i == std::string::npos ? "" : s.substr(i + 1); if (hm.empty()) return;
    while (!msg.empty() && isspace((unsigned char)msg[0])) msg.erase(0, 1); if (ulen(msg) > 30) msg = cutN(msg, 30);
    for (auto& x : alarms) if (x.value("t", "") == hm && x.value("msg", "") == msg) return;
    json n = {{"t", hm}, {"msg", msg}, {"on", true}}; if (!days.empty()) n["days"] = days; alarms.push_back(n); }
  storeSave("alarms", alarms);
}

// ---- memo: short text written on the device. "Take a memo ..." by voice also lands here (the server turns <memo> into a note)
// [{t, at, d}] newest first
static json memos = json::array();
static void memoAdd(std::string t) { while (!t.empty() && isspace((unsigned char)t[0])) t.erase(0, 1); if (t.empty()) return; t = cut8(t, 1500); memos.insert(memos.begin(), json{{"t", t}, {"at", nowMs()}}); storeSave("memo", memos); }

// ---- to-do: <todo>+buy milk; -homework</todo> (+ add, - done). With Google connected, Google Tasks (the default list) is the source
static json todo = json::array(), gtasks; static std::string terr; static const std::string TL = "tasks/v1/lists/@default/tasks";
static json& tl() { static json none = json::array(); return G.empty() ? todo : gtasks.is_array() ? gtasks : none; }
static void taskLoad(std::function<void()> then = nullptr) {
  bg([then] { std::string e; json j = gsync(TL + "?showCompleted=true&maxResults=100", "GET", nullptr, e), l = json::array();
    if (j.contains("items")) for (auto& x : j["items"]) if (x.value("title", "") != "") l.push_back({{"id", x["id"]}, {"t", x["title"]}, {"done", x.value("status", "") == "completed"}});
    later([e, l, then] { terr = e; if (e.empty()) gtasks = l; if (then) then(); }); });
}
static void tdo(Ui& u, const std::string& op, json it = nullptr, const std::string& t = "") { // op: add·done·undo·del·clean
  if (G.empty()) {
    if (op == "add") todo.push_back({{"t", t}, {"done", false}});
    else { json l = json::array(); for (auto& x : todo) { if (op == "clean" && x.value("done", false)) continue; if (op == "del" && x == it) continue; if ((op == "done" || op == "undo") && x == it) { json y = x; y["done"] = op == "done"; l.push_back(y); continue; } l.push_back(x); } todo = l; }
    return storeSave("todo", todo);
  }
  // so it is visible at once
  if (op != "add" && op != "clean" && gtasks.is_array()) for (auto& x : gtasks) if (x == it) { if (op == "del") x["t"] = ""; else x["done"] = op == "done"; }
  Ui* up = &u; std::string id = it.is_object() ? it.value("id", "") : "";
  bg([up, op, id, t] { std::string e;
    if (op == "add") gsync(TL, "POST", {{"title", t}}, e); else if (op == "del") gsync(TL + "/" + id, "DELETE", nullptr, e);
    else if (op == "clean") gsync("tasks/v1/lists/@default/clear", "POST", nullptr, e);
    else gsync(TL + "/" + id, "PATCH", op == "done" ? json{{"status", "completed"}} : json{{"status", "needsAction"}, {"completed", nullptr}}, e);
    later([up, e] { if (!e.empty()) say(*up, e, "sad"); taskLoad(); }); });
}
static void todoDo(Ui& u, const std::string& arg) {
  open(u, "todo"); std::string s = arg + ";";
  for (size_t a = 0, b; (b = s.find(';', a)) != std::string::npos; a = b + 1) {
    std::string x = s.substr(a, b - a); while (!x.empty() && isspace((unsigned char)x[0])) x.erase(0, 1); while (!x.empty() && isspace((unsigned char)x.back())) x.pop_back();
    if (x.empty()) continue; bool del = x[0] == '-'; std::string t = x[0] == '-' || x[0] == '+' ? x.substr(1) : x; while (!t.empty() && isspace((unsigned char)t[0])) t.erase(0, 1);
    if (t.empty()) continue;
    if (!del) { tdo(u, "add", nullptr, t); continue; }
    for (auto& i : tl()) { std::string it = i.value("t", ""); if (!i.value("done", false) && !it.empty() && (it.find(t) != std::string::npos || t.find(it) != std::string::npos)) { tdo(u, "done", i); break; } }
  }
}

// ---- calendar: the device (data/cal.json) or Google Calendar (all calendars switched on to show). Notifies at the time
// [{d, t, title}] (Google: + id, cal, ro)
static json cal = json::array();
static int cy_ = 0, cm_ = 0; static std::string csel, cerr; static json gmon = json::array(), gsoon = json::array(); static std::string gmonK; static std::set<std::string> rung, rung10; static bool rungInit = false; static int calN = 0;
static std::string mkey() { return std::to_string(cy_) + "-" + std::to_string(cm_); }
static json evs() { return G.empty() ? cal : gmonK == mkey() ? gmon : json::array(); }
static std::string ekey(const json& e) { return e.value("d", "") + e.value("t", ""); }
static long long isoMs(const std::string& s) { // 2026-11-03T15:00:00+09:00 -> ms
  tm t{}; int oh = 0, om = 0; char sg = 0; if (sscanf(s.c_str(), "%d-%d-%dT%d:%d:%d", &t.tm_year, &t.tm_mon, &t.tm_mday, &t.tm_hour, &t.tm_min, &t.tm_sec) < 5) return 0;
  t.tm_year -= 1900; t.tm_mon--; size_t z = s.find_first_of("Z+-", 19); if (z != std::string::npos && s[z] != 'Z') { sg = s[z]; sscanf(s.c_str() + z + 1, "%d:%d", &oh, &om); }
  long long v = timegm(&t) - (sg == '-' ? -1 : 1) * (oh * 3600 + om * 60) * (sg ? 1 : 0); return v * 1000;
}
static std::string tz() { static std::string z = [] { FILE* f = fopen("/etc/timezone", "r"); char b[64] = ""; if (f) { if (!fgets(b, 64, f)) b[0] = 0; fclose(f); } std::string s = b; while (!s.empty() && isspace((unsigned char)s.back())) s.pop_back(); return s.empty() ? std::string("Asia/Seoul") : s; }(); return z; }
// other thread: dates [from, to). Multi-day all-day events once per day
static json gcalGet(const std::string& from, const std::string& to, std::string& err) {
  json out = json::array(), cl = gsync("calendar/v3/users/me/calendarList?maxResults=50", "GET", nullptr, err); if (!err.empty()) return out;
  auto rfc = [](const std::string& d) { tm t = dayOf(d); t.tm_hour = 0; t.tm_isdst = -1; time_t s = mktime(&t); tm g; gmtime_r(&s, &g); char b[32]; strftime(b, 32, "%Y-%m-%dT%H:%M:%SZ", &g); return std::string(b); };
  for (auto& c : cl.value("items", json::array())) {
    if (!c.value("selected", false) && !c.value("primary", false)) continue;
    std::string ro = c.value("accessRole", ""); bool readonly = ro != "owner" && ro != "writer";
    json j = gsync("calendar/v3/calendars/" + enc(c.value("id", "")) + "/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=" + enc(rfc(from)) + "&timeMax=" + enc(rfc(to)), "GET", nullptr, err);
    for (auto& e : j.value("items", json::array())) {
      if (e.value("status", "") == "cancelled") continue;
      json x = {{"id", e.value("id", "")}, {"cal", c.value("id", "")}, {"ro", readonly}, {"title", e.value("summary", tr("(제목 없음)", "(No title)"))}};
      if (e["start"].contains("dateTime")) { tm t = local(isoMs(e["start"]["dateTime"])); x["d"] = ymd(t); x["t"] = hhmm(t); out.push_back(x); continue; }
      std::string d = e["start"].value("date", ""), end = e["end"].value("date", addDays(d, 1)); x["t"] = "";
      for (; d < end; d = addDays(d, 1)) if (d >= from && d < to) { x["d"] = d; out.push_back(x); }
    }
  }
  std::sort(out.begin(), out.end(), [](const json& a, const json& b) { return ekey(a) < ekey(b); });
  return out;
}
// Google: the shown month + the next 15 days (for notifications and the AI). Device: data/cal.json
static void calSync(Ui& u) {
  int n = ++calN;
  if (G.empty()) { storeLoad("cal", [n](const json& j) { if (n == calN && j.is_array()) cal = j; }); return; }
  std::string a = std::to_string(cy_) + "-" + two(cm_ + 1) + "-01", b = cm_ == 11 ? std::to_string(cy_ + 1) + "-01-01" : std::to_string(cy_) + "-" + two(cm_ + 2) + "-01", k = mkey(), t = ymd(local());
  bg([n, a, b, k, t] { std::string e; json ml = gcalGet(a, b, e), sl = e.empty() ? gcalGet(t, addDays(t, 15), e) : json::array();
    later([n, ml, sl, k, e] { if (n != calN) return; cerr = e; if (!e.empty()) return; gmon = ml; gmonK = k; gsoon = sl;
      // what already passed at the first fetch does not ring
      if (!rungInit) { rungInit = true; for (auto& x : sl) if (x.value("t", "") != "" && localMs(x["d"], x["t"]) <= nowMs()) rung.insert(x.value("id", "") + x.value("d", "")); } }); });
}
// changes (other thread) -> fetch again
static void evDo(Ui& u, std::function<void(std::string&)> op) {
  if (G.empty()) { std::string e; op(e); storeSave("cal", cal); return; }
  Ui* up = &u; bg([up, op] { std::string e; op(e); later([up, e] { if (!e.empty()) say(*up, e, "sad"); calSync(*up); }); });
}
static void evAdd(Ui& u, const std::string& d, const std::string& t, const std::string& title) {
  evDo(u, [d, t, title](std::string& e) {
    if (G.empty()) { cal.push_back({{"d", d}, {"t", t}, {"title", title}}); return; }
    // without a time, all day
    if (t.empty()) gsync("calendar/v3/calendars/primary/events", "POST", {{"summary", title}, {"start", {{"date", d}}}, {"end", {{"date", addDays(d, 1)}}}}, e);
    // 1 hour
    else { int h = atoi(t.c_str()) + 1; std::string ed = h > 23 ? addDays(d, 1) : d, et = two(h % 24) + t.substr(2);
      gsync("calendar/v3/calendars/primary/events", "POST", {{"summary", title}, {"start", {{"dateTime", d + "T" + t + ":00"}, {"timeZone", tz()}}}, {"end", {{"dateTime", ed + "T" + et + ":00"}, {"timeZone", tz()}}}}, e); }
  });
}
static void evDel(Ui& u, const json& ev) {
  evDo(u, [ev](std::string& e) {
    if (G.empty()) { json l = json::array(); for (auto& x : cal) if (x != ev) l.push_back(x); cal = l; return; }
    gsync("calendar/v3/calendars/" + enc(ev.value("cal", "primary")) + "/events/" + enc(ev.value("id", "")), "DELETE", nullptr, e);
  });
}
// "2026-11-05 15:00 dentist" · "-dentist" (delete the nearest one)
static void calDo(Ui& u, std::string a) {
  bool del = !a.empty() && a[0] == '-'; if (del) a.erase(0, 1); while (!a.empty() && isspace((unsigned char)a[0])) a.erase(0, 1);
  std::string d, t, title = a; int Y, M, D, h, m; char rest[600] = "";
  // the date is rewritten: cutting "2026-11-5" by character count gives "2026-11-5 1"
  if (sscanf(a.c_str(), "%4d-%2d-%2d %d:%d %599[^\n]", &Y, &M, &D, &h, &m, rest) >= 5) { d = std::to_string(Y) + "-" + two(M) + "-" + two(D); t = two(h) + ":" + two(m); title = rest; }
  else if (sscanf(a.c_str(), "%4d-%2d-%2d %599[^\n]", &Y, &M, &D, rest) >= 3) { d = std::to_string(Y) + "-" + two(M) + "-" + two(D); title = rest; }
  if (!d.empty() && (Y < 2000 || Y > 2200 || M < 1 || M > 12 || D < 1 || D > 31 || (!t.empty() && (h < 0 || h > 23 || m < 0 || m > 59)))) return;
  while (!title.empty() && isspace((unsigned char)title[0])) title.erase(0, 1);
  if (del) {
    json l = G.empty() ? cal : gsoon, best; std::string today = ymd(local());
    if (!G.empty()) for (auto& x : gmon) l.push_back(x);
    for (auto& x : l) { std::string tt = x.value("title", ""); if (x.value("ro", false) || title.empty() || (!d.empty() && x.value("d", "") != d)) continue;
      if (tt.find(title) == std::string::npos && title.find(tt) == std::string::npos) continue;
      if (best.is_null() || (x.value("d", "") >= today && (best.value("d", "") < today || ekey(x) < ekey(best)))) best = x; }
    if (best.is_null()) return; csel = best.value("d", ""); Ui* up = &u;
    // deletion by the AI asks once more
    alert(u, {tr("일정을 지울까요?", "Delete this event?"), best.value("title", "") + ", " + best.value("d", "").substr(5) + (best.value("t", "").empty() ? "" : " " + best.value("t", "")), tr("지우기", "Delete"), true, nullptr, [up, best] { evDel(*up, best); }});
  } else { if (d.empty()) return; csel = d; evAdd(u, d, t, title.empty() ? tr("일정", "Event") : cut8(title, 600)); }
  tm s = dayOf(csel); cy_ = s.tm_year + 1900; cm_ = s.tm_mon; open(u, "cal"); calSync(u);
}

// ---- mail (Gmail inbox, read only): checked every 2 minutes and announces new mail by voice. On tap, the device server (/api/mail) reads the body and the AI summarizes it
static json mails = json::array(); static std::set<std::string> mailSeen; static bool mailSeen0 = false; static int mailN = 0, nightMail = 0; static std::string merr; static double mailAt = -1e9; static bool mailBusy = false;
// "John Doe" <a@b.com> -> John Doe
static std::string who(const std::string& f) {
  size_t lt = f.find('<'); std::string n = lt == std::string::npos ? f : f.substr(0, lt); n.erase(std::remove(n.begin(), n.end(), '"'), n.end());
  while (!n.empty() && isspace((unsigned char)n.back())) n.pop_back(); while (!n.empty() && isspace((unsigned char)n[0])) n.erase(0, 1);
  if (n.empty()) { std::string a = lt == std::string::npos ? f : f.substr(lt + 1); n = a.substr(0, a.find('@')); }
  return n.empty() ? f : n;
}
static bool night(Ui& u);
// list of delegated jobs (taskTick)
static json tasks = json::array(); static double taskAt = -99; static bool taskBusy = false;
// thinking alone (appTick): thinkWhy = reason to think at once
static double thinkAt = 0, talkAt = 0; static bool thinkBusy = false; static std::string thinkWhy, talkLast;
static void mailPoll(Ui& u) {
  if (G.empty() || mailBusy) return; mailBusy = true; mailAt = now(); Ui* up = &u; json had = mails;
  bg([up, had] { std::string e; json j = gsync("gmail/v1/users/me/messages?maxResults=10&q=" + enc("is:unread category:primary"), "GET", nullptr, e), next = json::array();
    if (e.empty()) for (auto& m : j.value("messages", json::array())) {
      std::string id = m.value("id", ""); json found; for (auto& h : had) if (h.value("id", "") == id) found = h;
      if (found.is_null()) { json x = gsync("gmail/v1/users/me/messages/" + id + "?format=metadata&metadataHeaders=From&metadataHeaders=Subject", "GET", nullptr, e); if (!e.empty()) break;
        std::string from, subj; for (auto& h : x["payload"].value("headers", json::array())) { std::string n = h.value("name", ""); for (auto& ch : n) ch = tolower(ch); if (n == "from") from = h.value("value", ""); if (n == "subject") subj = h.value("value", ""); }
        found = {{"id", id}, {"from", from}, {"subject", subj.empty() ? tr("(제목 없음)", "(No subject)") : subj}, {"at", atoll(x.value("internalDate", "0").c_str())}}; }
      next.push_back(found);
    }
    int est = j.value("resultSizeEstimate", 0);
    later([up, e, next, est] { Ui& u = *up; mailBusy = false; merr = e; if (!e.empty()) return;
      // mail that already existed at the first look is not announced
      std::vector<json> fresh; for (auto& m : next) if (mailSeen0 && !mailSeen.count(m.value("id", ""))) fresh.push_back(m);
      // if speaking, a little later
      if (!fresh.empty() && !night(u) && (u.talking || Voice::listening())) { mailAt = now() - 100; return; }
      mails = next; mailN = std::max<int>(est, next.size()); mailSeen.clear(); for (auto& m : next) mailSeen.insert(m.value("id", "")); mailSeen0 = true;
      if (fresh.empty()) return;
      if (night(u)) { nightMail += fresh.size(); return; }
      std::string fw = who(fresh[0]["from"]), fs = fresh[0].value("subject", ""), nf = std::to_string(fresh.size()), nr = std::to_string(fresh.size() - 1);
      thinkWhy = isEn() ? "New mail already announced (don't repeat the notification; only check whether it creates a to-do or an event): " + fw + " \"" + fs + "\""
                        : "새 메일이 와서 이미 알렸어(알림은 되풀이하지 말고, 메일 때문에 할 일·일정이 있는지만): " + fw + " \"" + fs + "\"";
      ring(u, isEn() ? (fresh.size() > 1 ? "You have " + nf + " new emails. The latest is \"" + fs + "\" from " + fw + ", plus " + nr + " more." : "New email from " + fw + ": \"" + fs + "\"")
                     : fresh.size() > 1 ? "새 메일이 " + nf + "통 왔어요. " + fw + "님 메일 \"" + fs + "\" 외 " + nr + "통이에요." : fw + "님한테서 메일이 왔어요. \"" + fs + "\""); }); });
}
// The robot reads and summarizes what was tapped (left in the conversation as if asked by voice, so "what date was that mail?" can follow)
static void job(Ui& u, const std::string& q, const std::string& path, json body, std::function<void(const json&)> then = nullptr) {
  sub(u, &q, ""); u.brain.hold("think"); remember(u, "user", q); body["messages"] = u.hist; body["ui"] = appState(u); body["lang"] = isEn() ? "en" : "ko"; Ui* up = &u;
  bg([up, path, body, then] { Http r = http("POST", path, body.dump(-1, ' ', false, json::error_handler_t::replace)); json k; try { k = json::parse(r.body); } catch (...) {}
    later([up, r, k, then] { if (r.code != 200 || !k.contains("text")) { up->hist.pop_back(); return say(*up, friendly(r), "sad"); } if (then) then(k); reply(*up, k, false, 1); }); });
}

// ---- drive: recent files + search. Tapping offers summary, read, open on the phone (QR), delete (trash, with one more confirmation)
// dfiles: null = loading
static json dfiles; static std::string dqs, dsel, derr, dqr; static int dN = 0; static json reading;
static std::string dkind(const std::string& m) {
  static const std::map<std::string, std::pair<const char*, const char*>> K = {{"document", {"문서", "Doc"}}, {"spreadsheet", {"시트", "Sheet"}}, {"presentation", {"슬라이드", "Slides"}}, {"form", {"설문", "Form"}}, {"pdf", {"PDF", "PDF"}}};
  size_t i = m.find_last_of("./-"); if (i != std::string::npos && K.count(m.substr(i + 1))) return tr(K.at(m.substr(i + 1)).first, K.at(m.substr(i + 1)).second);
  std::string t = m.substr(0, m.find('/')); return t == "image" ? tr("사진", "Photo") : t == "audio" ? tr("소리", "Audio") : t == "video" ? tr("동영상", "Video") : t == "text" ? tr("글", "Text") : tr("파일", "File");
}
// without s, recent files
static void driveLoad(Ui& u, const std::string& s, std::function<void()> then = nullptr) {
  int n = ++dN; dqs = s; dsel = derr = ""; if (G.empty()) { dfiles = json::array(); if (then) then(); return; }
  dfiles = nullptr; std::string e2; for (char ch : s) { if (ch == '\\' || ch == '\'') e2 += '\\'; e2 += ch; }
  std::string q = "trashed=false and mimeType!='application/vnd.google-apps.folder'" + (s.empty() ? "" : " and (name contains '" + e2 + "' or fullText contains '" + e2 + "')");
  std::string p = "drive/v3/files?pageSize=20&fields=" + enc("files(id,name,mimeType,modifiedTime,webViewLink)") + "&q=" + enc(q) + (s.empty() ? "&orderBy=" + enc("modifiedTime desc") : "");
  bg([n, p, then] { std::string e; json j = gsync(p, "GET", nullptr, e); later([n, j, e, then] { if (n != dN) return; dfiles = j.value("files", json::array()); derr = e; if (then) then(); }); });
}
// one more alert window before deleting
static void trashAsk(Ui& u, const json& f) { Ui* up = &u;
  alert(u, {tr("휴지통으로 옮길까요?", "Move to trash?"), "\"" + f.value("name", "") + "\"", tr("휴지통으로", "Move to trash"), true, nullptr, [up, f] { bg([up, f] { std::string e; gsync("drive/v3/files/" + f.value("id", ""), "PATCH", {{"trashed", true}}, e);
    later([up, e, f] { say(*up, e.empty() ? (isEn() ? "Moved \"" + f.value("name", "") + "\" to the trash." : "\"" + f.value("name", "") + "\" 파일을 휴지통으로 옮겼어요.") : e, e.empty() ? "neutral" : "sad"); driveLoad(*up, dqs); }); }); }});
}
// <drive>search text</drive> · <drive>-file</drive>: find and show it; for delete, a confirm button on the top file
static void driveDo(Ui& u, const std::string& a) {
  bool del = !a.empty() && a[0] == '-'; std::string s = del ? a.substr(1) : a; while (!s.empty() && isspace((unsigned char)s[0])) s.erase(0, 1);
  open(u, "drive"); Ui* up = &u;
  driveLoad(u, s, [up, del, s] { json& l = dfiles; if (!l.empty() && del) { dsel = l[0].value("id", ""); trashAsk(*up, l[0]); }
    std::string fn = l.empty() ? "" : l[0].value("name", "");
    say(*up, l.empty() ? (!derr.empty() ? derr : isEn() ? "I couldn't find any file matching \"" + s + "\" in Drive." : "드라이브에서 \"" + s + "\"에 맞는 파일을 못 찾았어요.")
                       : del ? (isEn() ? "Move \"" + fn + "\" to the trash? Please confirm on the screen." : "\"" + fn + "\" 파일을 휴지통으로 옮길까요? 화면에서 눌러 주세요.")
                       : isEn() ? "Found " + std::to_string(l.size()) + " " + pl(l.size(), "file", "files") + ". The top one is \"" + fn + "\"." : std::to_string(l.size()) + "개 찾았어요. 맨 위는 \"" + fn + "\" 파일이에요.", !l.empty() && !del ? "happy" : "curious"); });
}

// ---- browser (reader mode): the device server /api/page splits the page into title, text and links. Search is Naver
struct Page { std::string url, title; json blocks; };
static std::vector<Page> pages; static bool pageBusy = false; static std::string pageErr; static int pageN = 0; static Field wq;
static void go(Ui& u, std::string url, bool push = true) {
  int n = ++pageN; pageBusy = true; pageErr.clear(); u.sy["page"] = 0; Ui* up = &u;
  bg([n, url, push, up] { Http r = http("GET", "/api/page?u=" + enc(url)); json j; try { j = json::parse(r.body); } catch (...) {}
    later([n, r, j, push, up, url] { if (n != pageN) return; pageBusy = false;
      if (r.code != 200 || !j.is_object() || !j.contains("blocks")) { pageErr = friendly(r); return; }
      Page p{j.value("url", url), j.value("title", ""), j["blocks"]}; if (push || pages.empty()) pages.push_back(p); else pages.back() = p; if (pages.size() > 20) pages.erase(pages.begin());
      up->sy["page"] = 0; }); });
}
// open if it is an address, otherwise search
static void browse(Ui& u, std::string q) {
  while (!q.empty() && isspace((unsigned char)q[0])) q.erase(0, 1); while (!q.empty() && isspace((unsigned char)q.back())) q.pop_back(); if (q.empty()) return;
  bool url = q.rfind("http://", 0) == 0 || q.rfind("https://", 0) == 0 || (q.find(' ') == std::string::npos && q.find('.') != std::string::npos && q.find('.') + 1 < q.size() && isalpha((unsigned char)q.back()));
  open(u, "web"); wq.set(q); go(u, url ? (q.find("://") == std::string::npos ? "https://" + q : q) : (isEn() ? "https://html.duckduckgo.com/html/?q=" : "https://m.search.naver.com/search.naver?query=") + enc(q));
}

// ---- music: the device's music/ folder (media.cpp decodes and plays)
static std::vector<std::string> tracks; static int ti = -1; static bool tracksOk = false;
// shuffle · repeat one
static bool shuf = false, rep1 = false;
static void playAt(Ui& u, int i) { if (tracks.empty()) return; ti = (i + int(tracks.size())) % int(tracks.size()); music::play(tracks[ti]); }
// with shuffle, anything but the current track
static int nextI() { int n = tracks.size(); return shuf && n > 1 ? (ti + 1 + rand() % (n - 1)) % n : ti + 1; }
static void musicDo(Ui& u, const std::string& c) {
  if (c == "pause" || c == "stop") return music::pause();
  open(u, "music"); if (tracks.empty()) return;
  if (c == "next") playAt(u, nextI()); else if (c == "prev") playAt(u, ti - 1); else if (ti < 0 || !music::loaded()) playAt(u, std::max(0, ti)); else music::resume();
}

// ---- photo frame: the device's photos/ folder, next every 8 s (fading). By itself after 2 minutes untouched (07-22 h), tapping returns to the face
static std::vector<std::string> photos; static int pi = -1, pLoad = -1; static double pAt = 0, pFade = 1; static bool autoPhoto = false, photosOk = false, pStop = false;
static cairo_surface_t *pCur = nullptr, *pOld = nullptr;
static void photoShow(Ui& u, int i) {
  if (photos.empty() || pLoad >= 0) return; int n = (i % int(photos.size()) + int(photos.size())) % int(photos.size()); pLoad = n; pAt = now();
  std::string name = photos[n]; int W = int(u.W * 1.5), H = int(u.H * 1.5);
  bg([name, n, W, H] { Http r = http("GET", "/photos/" + enc(name)); cairo_surface_t* s = r.code == 200 ? imageLoad(r.body, W, H) : nullptr;
    later([s, n] { pLoad = -1; if (!s) { if (!photos.empty()) photos.erase(photos.begin() + n); return; } if (pOld) cairo_surface_destroy(pOld); pOld = pCur; pCur = s; pi = n; pFade = 0; pAt = now(); }); });
}
// ---- parts: so it runs on any Raspberry Pi robot, the screen adapts to the parts the device server detects (/api/hw). Without a mic the mic button is removed; without a speaker the voice is not fetched (saves AI quota) and it speaks by caption only; with a camera, taking photos appears
static json hw; static double hwAt = -99; static bool hwBusy = false, hwFixed = false;
bool hwHas(const char* part, bool dflt) { if (!hw.is_object() || !hw.contains(part)) return dflt; const json& v = hw[part]; return v.is_boolean() ? v.get<bool>() : v.is_null() ? false : v.is_string() ? !v.get<std::string>().empty() : v.is_array() ? !v.empty() : true; }
void hwScene(const json& j) { hw = j; hwFixed = true; }
// at start + every 30 s (USB mics and cameras get plugged and unplugged). If it fails, keep the last value
static void hwLoad() {
  if (hwFixed || hwBusy || now() - hwAt < 30) return; hwAt = now(); hwBusy = true;
  // if the server is not up yet, retry after 3 s
  bg([] { Http r = http("GET", "/api/hw"); json j; try { j = json::parse(r.body); } catch (...) {} later([r, j] { hwBusy = false; if (r.code == 200 && j.is_object()) hw = j; else if (r.code == 0) hwAt = now() - 27; }); });
}
static void lists(Ui& u);
static bool shotBusy = false;
// taking a photo (device with a camera): the server takes it and puts it in the photos folder -> it shows in the frame at once
static void cameraShot(Ui& u) {
  if (shotBusy) return; if (!hwHas("camera", false) || !hwHas("cameraTool", false)) return say(u, hwHas("camera", false) ? tr("카메라 프로그램이 없어요.", "The camera program is missing.") : tr("카메라가 없어요.", "I don't have a camera."), "sad");
  shotBusy = true; Ui* up = &u; chime("beep");
  bg([up] { Http r = http("POST", "/api/camera", "{}"); json j; try { j = json::parse(r.body); } catch (...) {} std::string name = j.is_object() ? j.value("name", "") : "";
    later([up, r, name] { shotBusy = false; if (r.code != 200 || name.empty()) return say(*up, friendly(r), "sad");
      photos.insert(photos.begin(), name); photosOk = true; pStop = true; open(*up, "photo"); photoShow(*up, 0); say(*up, tr("찍었어요!", "Got it!"), "happy"); }); });
}
// music and photo lists
static void lists(Ui& u) {
  bg([] { Http a = http("GET", "/api/music"), b = http("GET", "/api/photos"); json x, y; try { x = json::parse(a.body); } catch (...) {} try { y = json::parse(b.body); } catch (...) {}
    later([x, y, a, b] { if (a.code == 200 && x.is_array()) { tracks.clear(); for (auto& n : x) { std::string t = n; if (t.size() > 4 && (!strcasecmp(t.c_str() + t.size() - 4, ".m4a") || !strcasecmp(t.c_str() + t.size() - 4, ".aac"))) continue; tracks.push_back(t); } tracksOk = true; } /* m4a and aac do not play on the device (media.cpp: faad2 is GPL). The phone and PC screen (app.js) play them in the browser, so they stay in the list */ if (b.code == 200 && y.is_array()) { photos.clear(); for (auto& n : y) photos.push_back(n); photosOk = true; } }); });
}

// ---- uploading from the phone (music, photos): QR -> the phone on the same Wi-Fi opens the upload page and sends files (srv/share.mjs /api/share). The server closes it if nothing arrives for 10 minutes
static json share; static bool shareOpen = false; static double shareAt = -9; static size_t shareGot = 0;
static void sharePoll(Ui& u) { Ui* up = &u; bg([up] { Http r = http("GET", "/api/share"); json j; try { j = json::parse(r.body); } catch (...) {}
  later([up, r, j] { if (!shareOpen) return; share = r.code == 200 && j.is_object() ? j : json{{"error", friendly(r)}};
    // if more arrived, reload the lists
    size_t n = share.value("got", json::array()).size(); if (n != shareGot) { shareGot = n; lists(*up); } }); }); }
static void shareOn(Ui& u) { Ui* up = &u; share = nullptr; shareOpen = true; shareGot = 0;
  bg([up] { Http r = http("POST", "/api/share", json{{"on", true}}.dump(-1, ' ', false, json::error_handler_t::replace)); later([up, r] { if (!shareOpen) return; if (r.code == 200) sharePoll(*up); else share = json{{"error", friendly(r)}}; }); }); }
static void shareOff() { if (!shareOpen) return; shareOpen = false; bg([] { http("POST", "/api/share", json{{"on", false}}.dump(-1, ' ', false, json::error_handler_t::replace)); }); }
static void sharePane(Ui& u, cairo_t* c, double x, double y, double w, double h) {
  Ui* up = &u; if (share.is_object() && share.value("on", false) && now() - shareAt > 1) { shareAt = now(); sharePoll(u); }
  std::string url = share.is_object() ? share.value("url", "") : "", err = share.is_object() ? share.value("error", "") : ""; bool on = share.is_object() && share.value("on", false) && !url.empty();
  double s = std::min(150.0, h - 24), tx = x + s + 40, tw = w - s - 40, yy = y + 4;
  rr(c, x + 4, y + 4, s + 16, s + 16, 12); src(c, on ? hex(0xffffff) : SURF, A); cairo_fill(c); if (on) qrDraw(c, url, x + 12, y + 12, s, QRINK);
  yy += text(c, !err.empty() ? err : !share.is_object() ? tr("켜는 중…", "Turning on…") : on ? tr("폰 카메라로 찍기", "Scan with your phone") : tr("닫혔어요", "Closed"), tx, yy, 16, 600, INK, tw, PANGO_ALIGN_LEFT, 1.35) + 10;
  if (on) {
    yy += text(c, tr("같은 Wi‑Fi에서만 돼요", "Same Wi‑Fi only"), tx, yy, 13, 400, INK2, tw, PANGO_ALIGN_LEFT, 1.45) + 6;
    line(c, url, tx, yy + 9, tw, 12.5, 400, FAINT); yy += 26;
    if (shareGot) yy += text(c, isEn() ? std::to_string(shareGot) + " " + pl(shareGot, "file", "files") + " received" : "받은 파일 " + std::to_string(shareGot) + "개", tx, yy, 14, 600, ACC) + 8;
  }
  if (!on && share.is_object()) { double bx = tx + pill(u, c, tx, yy + 4, 36, tr("다시 켜기", "Turn on again"), "shon", true, [up] { shareOn(*up); }) + 8; pill(u, c, bx, yy + 4, 36, tr("닫기", "Close"), "shoff", false, [] { shareOff(); }); }
}

// ---- info: clock + weather + device status
static json sys; static double sysAt = -99;
static void sysLoad() { if (now() - sysAt < 5) return; sysAt = now(); bg([] { Http r = http("GET", "/api/sys"); json j; try { j = json::parse(r.body); } catch (...) {} later([j] { if (j.is_object()) sys = j; }); }); }

// ---- numbers use fixed-width digits (tnum): so the clock and timers do not wobble
// right: aligned to the right end of width w (so the : of a number column is in the same place on every row) · with draw = false only the width is measured
static double numText(cairo_t* c, const std::string& s, double x, double y, double size, int weight, Col k, bool center = false, double w = 0, bool right = false, bool draw = true) {
  Txt t(c, s, size, weight, -0.02, -1, PANGO_ALIGN_LEFT, 0, false, 3); PangoAttrList* a = pango_attr_list_new(); pango_attr_list_insert(a, pango_attr_font_features_new("tnum")); pango_layout_set_attributes(t.l, a); pango_attr_list_unref(a);
  PangoRectangle ink, lg; pango_layout_get_extents(t.l, &ink, &lg); double tw = lg.width / double(PANGO_SCALE);
  if (draw) t.draw(c, right ? x + w - tw : center ? x + (w - tw) / 2 : x, y, k, A); return tw;
}

