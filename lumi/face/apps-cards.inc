// Piece included as is by apps.cpp: drawing of the app panels (info, timer, alarm, memo, to-do, calendar, music, photos, mail, drive, browser)
// English timer length: "3 min" · "1 min 30 sec"
static std::string enDur(long long s) { return s % 60 ? std::to_string(s / 60) + " min " + std::to_string(s % 60) + " sec" : std::to_string(s / 60) + " min"; }
// ---- info: clock + weather + device status
static void drawInfo(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("기기 정보", "Device info"), ""), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12; tm t = local(); sysLoad(); weather(u);
  std::vector<std::pair<std::string, std::string>> L;
  if (sys.is_object()) {
    auto na = [&](const char* k, std::function<std::string(double)> f) { return sys[k].is_number() ? f(sys[k].get<double>()) : std::string("-"); };
    char b1[32]; double hr = sys.value("uptime", 0.0) / 3600;
    // a device without a battery or temperature sensor has no such cell (not left as "-")
    if (sys["battery"].is_number()) L.push_back({tr("배터리", "Battery"), na("battery", [](double v) { return std::to_string(int(v)) + "%"; })});
    if (sys["temp"].is_number()) L.push_back({tr("CPU 온도", "CPU temp"), na("temp", [&](double v) { snprintf(b1, 32, "%.1f°C", v); return std::string(b1); })});
    for (auto& kv : std::vector<std::pair<std::string, std::string>>{
         {tr("부하", "Load"), na("load", [&](double v) { snprintf(b1, 32, isEn() ? "%.1f / %d cores" : "%.1f / %d코어", v, std::max(1, sys.value("cpus", 1))); return std::string(b1); })} /* load with one decimal + core count instead of a percentage */, {tr("메모리", "RAM"), na("mem", [](double v) { return std::to_string(int(std::lround(v * 100))) + "%"; })},
         {tr("켜진 지", "Uptime"), [&] { int d = int(hr / 24), hh = int(hr) % 24; if (d) snprintf(b1, 32, isEn() ? "%dd %dh" : "%d일 %d시간", d, hh); else if (hr >= 1) snprintf(b1, 32, isEn() ? "%d h" : "%d시간", hh); else snprintf(b1, 32, isEn() ? "%d min" : "%d분", int(hr * 60)); return std::string(b1); }()}, {tr("버전", "Version"), sys.value("version", "-")}, {"IP", sys["ip"].is_string() ? sys["ip"].get<std::string>() : "-"}}) L.push_back(kv);
  }
  // One vertical list instead of the two-column cell computation (name left, value right, row ROW_H, no cell fill or press, values not shrunk). The clock and weather scroll up together as one panel
  double rowH = ROW_H(), gp = 8, tot = 44 * 1.2 + 4 + 20 + 6 + 20 + 12; bool wxFail = !wx.ok && now() - wxAt < 600; if (wxFail) tot += BTN2_H() + 12; tot += L.size() * (rowH + gp);
  double y0 = y; if (bot - y < 24) return; scrollBegin(u, c, "inf", x, y, w, bot - y);
  // shrink the clock so the list is visible at once
  numText(c, clockK(t), x, y0, 44, 250, INK, true, w); y0 += 44 * 1.2 + 4;
  Txt d(c, dateFull(t), 15, 400); d.draw(c, x + (w - d.w) / 2, y0, INK2, A); y0 += 20 + 6;
  Txt wl(c, wx.ok ? loc(u).value("name", tr("서울", "Seoul")) + " " + wxText(u) : wxFail ? tr("날씨를 못 불러왔어요", "Couldn't load the weather") : tr("날씨 불러오는 중…", "Loading weather…"), 15, wx.ok ? 500 : 400); wl.draw(c, x + (w - wl.w) / 2, y0, wx.ok ? INK : INK2, A); y0 += 20 + 12;
  // weather failure: an ink button to reload
  if (wxFail) { std::string rl = tr("다시 불러오기", "Try again"); double bw = std::min(w, std::max(200.0, pillW(c, rl, BTN2_H()))); btn(u, c, x + (w - bw) / 2, y0, bw, BTN2_H(), "wxre", rl, true, [up = &u] { wxAt = -99; weather(*up, true); }, A); y0 += BTN2_H() + 12; }
  for (size_t i = 0; i < L.size(); i++) {
    // the value stays at the right end (not shrunk, two lines if the width is short), the name at the left
    double ty = y0 + i * (rowH + gp);
    double vw = std::min(textW(c, L[i].second, 16.5, 600) + 2, w * 0.6); Txt v(c, L[i].second, 16.5, 600, 0, vw, PANGO_ALIGN_RIGHT, 1.25); v.draw(c, x + w - 16 - vw, ty + (rowH - v.h) / 2, INK, A);
    Txt nm(c, L[i].first, 15, 500, 0, w - 32 - vw - 12, PANGO_ALIGN_LEFT, 1.25); nm.draw(c, x + 16, ty + (rowH - nm.h) / 2, INK2, A);
  }
  scrollEnd(u, c, "inf", tot);
}

// ---- timers + stopwatch
// delete one timer (shared by the row's × and the delete in edit mode)
static void timerDel(long long at) { json n = json::array(); for (auto& t : timers) if (t["at"] != at) n.push_back(t); timers = n; storeSave("timers", timers); }
// paused timer: at is pushed to the year 2100 (web and sync see a far-off notification and do not ring it) and the remaining ms is kept in pause
static const long long PAUSED_AT = 4102444800000LL;
// pressing again continues with what remained
static void timerPause(long long at) { for (auto& t : timers) if (t["at"] == at) { if (t.contains("pause")) { t["at"] = nowMs() + t["pause"].get<long long>(); t.erase("pause"); } else { t["pause"] = std::max(1000LL, at - nowMs()); t["at"] = PAUSED_AT + (at % 1000); } } storeSave("timers", timers); }
static std::string timerName(const std::string& m) { /* "10분 됐어요!" -> "10분 타이머", "Your 10 min timer is up!" -> "10 min timer" (shared by the list and the chip above the face) */ const std::string ko = " 됐어요!", en0 = "Your ", en1 = " timer is up!";
    if (m == "시간 됐어요!") return "타이머"; if (m == "Time's up!") return "Timer";
    if (m.size() > ko.size() && m.compare(m.size() - ko.size(), ko.size(), ko) == 0) return m.substr(0, m.size() - ko.size()) + " 타이머";
    if (m.rfind(en0, 0) == 0 && m.size() > en0.size() + en1.size() && m.compare(m.size() - en1.size(), en1.size(), en1) == 0) return m.substr(en0.size(), m.size() - en0.size() - en1.size()) + " timer";
    return m; }
static void drawTimer(Ui& u, cairo_t* c, const Box& b) {
  // One full-width column. Quick-set at the top (five full-width cells, 3+2 if they overflow), below that timer cards (name in 2 lines + big remaining time + pause and delete 48x48) · the stopwatch, all scrolled as one panel. Tapping the row body is not used.
  Acts acts; editAct(acts, !timers.empty()); double y = header(u, c, b, tr("타이머", "Timer"), "", acts), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12;
  auto tn = timerName; Ui* up = &u; const double AH = BTN2_H(), BH = BTN_H();
  static Field tf; bool typing = u.focus == &tf || !tf.text().empty(), tiny = bot - y < 170;
  // the tab already says "Timer", so the subheading is dropped (vertical space)
  y += 4;
  tf.mode = NUM; tf.max = 8; tf.ph = tr("분 (예: 5, 2:30)", "Minutes (e.g. 5, 2:30)"); tf.go = tr("시작", "Start");
  // 5 = 5 minutes, 1:30 = 1 min 30 s
  tf.enter = [up] { std::string v = tf.text(); size_t k = v.find(':'); long s = k == std::string::npos ? atol(v.c_str()) * 60 : atol(v.c_str()) * 60 + atol(v.c_str() + k + 1);
    if (s <= 0 || s > 2000000) return say(*up, tr("예: 5, 1:30", "e.g. 5, 1:30"), "curious");
    tf.h.clear(); kbHide(*up); timerSet(*up, std::to_string(s) + " " + (isEn() ? "Your " + enDur(s) + " timer is up!" : (s % 60 ? std::to_string(s / 60) + "분 " + std::to_string(s % 60) + "초" : std::to_string(s / 60) + "분") + " 됐어요!")); };
  if (typing) { std::string go = tr("시작", "Start"); double gw = pillW(c, go, AH); field(u, c, tf, x, y, w - gw - 12, AH, 15, 12, false, A); pill(u, c, x + w - gw, y, AH, go, "tgo", true, tf.enter); y += AH + 12; }
  else { std::vector<std::pair<std::string, std::function<void()>>> q; const char* cu = tr("직접", "Custom");
    for (auto [s, lb] : std::vector<std::pair<int, const char*>>{{60, tr("1분", "1m")}, {180, tr("3분", "3m")}, {300, tr("5분", "5m")}, {600, tr("10분", "10m")}}) { std::string a = std::to_string(s) + " " + (isEn() ? "Your " + enDur(s) + " timer is up!" : std::string(lb) + " 됐어요!"); q.push_back({lb, [up, a] { timerSet(*up, a); }}); }
    q.push_back({cu, [up] { focusOn(*up, &tf); }}); double w5 = (w - 4 * 12) / 5, need = 0; for (auto& e : q) need = std::max(need, textW(c, e.first, 16.5, 600) + 24);
    // if the text fills the cell, 3+2 in two rows (text is not shrunk)
    size_t per = need <= w5 ? 5 : 3; for (size_t i = 0; i < q.size(); i += per) { size_t n = std::min(per, q.size() - i); if (per == 3 && q.size() - i == 5) n = 3; double bw = (w - (n - 1) * 12) / n;
      for (size_t k = 0; k < n; k++) btn(u, c, x + k * (bw + 12), y, bw, AH, "pre" + q[i + k].first, q[i + k].first, false, q[i + k].second, A); y += AH + 12; } }
  if (tiny && typing) return;
  double ly = y, lh = bot - ly; if (lh < 60) return; auto l = timerList(); double cy0 = ly;
  scrollBegin(u, c, "tl", x, ly, w, lh); double tot = 0;
  if (l.empty()) { text(c, tr("타이머가 없어요", "No timers"), x + 16, cy0 + 8, 15, 400, INK2); cy0 += 8 + 20 + 16; tot += 8 + 20 + 16; }
  else {
    double rh0 = grow(72); std::vector<double> hs, nhs; Txt tp(c, "0:00", 28, 400); double nwid = w - 32 - ind() - 48 - 12 - 48 - 12;
    for (auto& t : l) { long long at = t["at"]; std::string m = tn(t.value("msg", "")); double nh = (at - nowMs() >= 864e5 && !t.contains("pause")) || m.empty() ? 0 : wrap2(c, m, 0, 0, nwid, 15, 500, INK, false, 2); nhs.push_back(nh); hs.push_back(std::max(rh0, nh ? 12 + nh + 2 + tp.h + 12 : 0.0)); tot += hs.back(); }
    listBg(c, x, cy0, w, tot); double ry = cy0;
    for (size_t i = 0; i < l.size(); ry += hs[i], i++) {
      double rh = hs[i], nh = nhs[i]; if (i) sep(c, x, ry, w); long long at = l[i]["at"]; bool pz = l[i].contains("pause"); long long left = pz ? l[i]["pause"].get<long long>() : at - nowMs();
      // pause and delete on the right 48x48, gap 12
      double bx2 = x + w - 16 - 48, bx1 = bx2 - 12 - 48, by = ry + (rh - 48) / 2;
      // notification more than a day away
      if (!pz && left >= 864e5) { text(c, whenK(at), x + 16 + ind(), ry + 12, 15, 500, INK2); line(c, l[i].value("msg", ""), x + 16 + ind(), ry + rh - 24, nwid, 15, 400, INK); }
      else { double ty = nh ? ry + 12 + nh + 2 : ry + (rh - tp.h) / 2; if (nh) wrap2(c, tn(l[i].value("msg", "")), x + 16 + ind(), ry + 12 + nh / 2, nwid, 15, 500, INK, true, 2);
        double tw = numText(c, fmt((left + 999) / 1000), x + 16 + ind(), ty, 28, 400, pz ? INK2 : INK); Txt pl(c, pz ? tr("멈춤", "paused") : tr("남음", "left"), 15, 500); pl.draw(c, x + 16 + ind() + tw + 8, ty + tp.h - pl.h - 4, INK2, A);
        if (indV < 0.5) { std::string pid = "tp" + std::to_string(at); surface(c, bx1, by, 48, 48, 24, A * (1 - indV * 2), pressed(u, pid) ? SURF2 : TILE2); Col ik = INK; ik.a *= A * (1 - indV * 2); icon(c, pz ? IC_PLAY : IC_PAUSE, bx1 + 12, by + 12, 24, ik, 2); hit(u, bx1, by, 48, 48, pid, [at] { timerPause(at); }); } }
      if (indV < 0.5) { std::string xid = "tx" + std::to_string(at), msg = tn(l[i].value("msg", "")); surface(c, bx2, by, 48, 48, 24, A * (1 - indV * 2), pressed(u, xid) ? SURF2 : TILE2); Col ik = INK; ik.a *= A * (1 - indV * 2); icon(c, "M6 6l12 12M18 6L6 18", bx2 + 12, by + 12, 24, ik, 2);
        hit(u, bx2, by, 48, 48, xid, [up = &u, at, msg] { alert(*up, {tr("타이머를 지울까요?", "Delete this timer?"), msg, tr("지우기", "Delete"), true, nullptr, [at] { timerDel(at); }}); }); }
      delRow(u, c, x, ry, w, rh, "t" + std::to_string(at), [at] { timerDel(at); });
    }
    cy0 += tot; }
  // stopwatch: the second block under the list
  cy0 += 20; tot += 20; { double hh = h3(c, tr("스톱워치", "Stopwatch"), x - 16, cy0); cy0 += hh; tot += hh; }
  numText(c, swf(swNow()), x, cy0, 44, 250, INK, true, w); cy0 += 44 * 1.25 + 8; tot += 44 * 1.25 + 8;
  double bw = (w - 12) / 2;
  // orange ▶ start · ink ❚❚ stop
  iconBtn(u, c, x, cy0, bw, BH, "swgo", swRun ? IC_PAUSE : IC_PLAY, true, swRun ? ACC : ORG, swRun ? ONACC : ONLT, [] { if (swRun) swAcc = swNow(); else swT0 = now(); swRun = !swRun; }, swRun ? tr("멈춤", "Pause") : tr("시작", "Start"));
  auto swReset = [] { swAcc = 0; swLap = 0; laps.clear(); };
  // while running a flag (lap), when stopped ↺ (asks once if there are records)
  iconBtn(u, c, x + bw + 12, cy0, bw, BH, "swre", swRun ? IC_FLAG : IC_REDO, false, SURF, INK, [up, swReset] { if (swRun) { double t = swNow(); laps.insert(laps.begin(), {int(laps.size()) + 1, t - swLap}); swLap = t; } else if (laps.empty()) swReset(); else alert(*up, {tr("기록을 지울까요?", "Clear the laps?"), "", tr("지우기", "Delete"), true, nullptr, swReset}); }, swRun ? tr("랩", "Lap") : tr("초기화", "Reset"));
  cy0 += BH + 12; tot += BH + 12; double rh = 48;
  if (!laps.empty()) { listBg(c, x, cy0, w, rh * laps.size());
    for (size_t i = 0; i < laps.size(); i++) { double yy = cy0 + i * rh; if (i) sep(c, x, yy, w); text(c, (isEn() ? "Lap " : "랩 ") + std::to_string(laps[i].first), x + 16, yy + (rh - 22) / 2, 15, 400, INK2); numText(c, swf(laps[i].second), x + w - 116, yy + (rh - 22) / 2, 16.5, 500, INK); }
    tot += rh * laps.size(); }
  scrollEnd(u, c, "tl", tot);
}

// ---- alarm
// alRex: the alarm whose repeat chooser is expanded (time + name)
static Field alT, alQ; static std::string alRex;
// Ringing panel (when an alarm or timer rings, ring()): stays until dismissed. The empty area or [Off] silences it, and [In 5 min] rings again as a 5-minute timer
static void drawRing(Ui& u, cairo_t* c, const Box& b) {
  Ui* up = &u; hit(u, b.x, b.y, b.w, b.h, "ringoff", [up] { ringOff(*up); });
  double x = b.x + 24, w = b.w - 48, bh = BTN_H(), by = b.y + b.h - 16 - bh, top = b.y + 16;
  // while ringing the bell swells and shrinks like breathing (visible from afar even without sound)
  double pr = alarmAt > 0 ? 0.5 + 0.5 * std::sin(now() * 2 * M_PI * 1.2) : 0, isz = 52 + 8 * pr;
  bool al = !ringBig.empty(); std::string big = al ? ringBig : ringMsg;
  double bs = al ? 56 : 34, h1 = Txt(c, big, bs, 600, -0.02, w, PANGO_ALIGN_CENTER).h, h2 = ringSub.empty() ? 0 : Txt(c, ringSub, 24, 500, -0.01, w, PANGO_ALIGN_CENTER).h + 8;
  double blk = 68 + 14 + h1 + h2, y = top + std::max(0.0, (by - 16 - top - blk) / 2);
  icon(c, "O12 13 7.5M12 9v4l2.6 1.8M5.5 3.2L2.8 5.8M18.5 3.2l2.7 2.6", b.x + b.w / 2 - isz / 2, y + (68 - isz) / 2, isz, ORG, 2); y += 68 + 14;
  y += text(c, big, x, y, bs, 600, INK, w, PANGO_ALIGN_CENTER) + 8;
  if (!ringSub.empty()) text(c, ringSub, x, y, 24, 500, INK2, w, PANGO_ALIGN_CENTER);
  // text for the 5-minute-later panel (the whole alarm sentence was cut off in the timer chip)
  double gw = (w - 12) / 2; std::string m = al ? tr("다시 알림", "Snoozed alarm") + (ringSub.empty() ? "" : " · " + ringSub) : ringMsg;
  std::string k = ringCtx.is_object() ? ringCtx.value("kind", "") : "";
  // medicine: [In 10 min] [Taken]. Same path as saying "taken" or "10 minutes" (medicine log, the same notification on the phone closes). Simply silencing is the empty area of the panel
  if (k == "med") {
    btn(u, c, x, by, gw, bh, "ringsn", tr("10분 뒤", "In 10 min"), false, [up] { ringAct(*up, "snooze", 10); }, A, true);
    btn(u, c, x + gw + 12, by, gw, bh, "ringok", tr("먹었어요", "Took it"), true, [up] { ringAct(*up, "took", 0); }, A);
    return;
  }
  btn(u, c, x, by, gw, bh, "ringsn", tr("5분 뒤 다시", "Again in 5 min"), false, [up, m, k] { if (!k.empty()) return ringAct(*up, "snooze", 5); timerSet(*up, "300 " + m); ringOff(*up); }, A, true);
  btn(u, c, x + gw + 12, by, gw, bh, "ringok", tr("끄기", "Stop"), true, [up] { ringOff(*up); }, A);
}
static void drawAlarm(Ui& u, cairo_t* c, const Box& b) {
  Acts acts; editAct(acts, !alarms.empty()); double y = header(u, c, b, tr("알람", "Alarm"), "", acts), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12; Ui* up = &u;
  alT.mode = NUM; alT.max = 5; alT.ph = tr("시:분", "hh:mm"); /* the value "07:00" was put in and it was treated as an existing value to clear */ alQ.ph = tr("이름", "Label"); alQ.max = 30;
  // 0630 -> 06:30 (typed without a colon it was unclear if it meant 6:30)
  { std::string t = alT.text(); if (t.size() == 4 && std::all_of(t.begin(), t.end(), ::isdigit) && !parseHm(t).empty()) alT.set(parseHm(t)); }
  // if the field is empty, move to the time field and show an example (so [Add] does not fail silently)
  auto add = [up] { std::string hm = parseHm(alT.text());
    if (hm.empty()) { focusOn(*up, &alT); return say(*up, tr("예: 07:30", "e.g. 07:30"), "curious"); }
    // lower the keyboard after adding: otherwise it stayed and half-covered the row just added
    alQ.h.commit(); alarmAdd(hm + " " + alQ.text(), "1"); if (!alarms.empty() && alarms.back().value("t", "") == hm) alRex = hm + alarms.back().value("msg", ""); /* expand the daily / weekdays / weekends / once chooser of the added row right away */ /* a new alarm starts as "once" (like phone alarms) */ alT.h.clear(); alQ.h.clear(); kbHide(*up); };
  alT.enter = [up] { focusOn(*up, &alQ); }; alT.go = tr("다음", "Next");
  // the height is what addRow returned
  y += addRow(u, c, x, y, w, alQ, tr("추가", "Add"), add, 0, &alT, 84, tr("새 알람", "New alarm")) + 10; alT.go = tr("다음", "Next"); alT.enter = [up] { focusOn(*up, &alQ); };
  std::vector<json> l(alarms.begin(), alarms.end()); std::sort(l.begin(), l.end(), [](auto& a, auto& b) { return a.value("t", "") < b.value("t", ""); });
  if (l.empty()) { emptyBox(c, x, y, w, tr("알람이 없어요", "No alarms")); return; }
  // row 72, repeat is a tappable chip + a 4-cell chooser (it does not repeat silently), on/off text beside the switch, one line for the next ring
  double rh0 = grow(72), tot = 0, ry = y, tw0 = 0; scrollBegin(u, c, "al", x, y, w, bot - y); std::vector<double> hs, h1; std::vector<std::string> lb, rl; std::string& rex = alRex;
  // The time uses the same notation as the other panels' clocks (follows the 24-hour setting in settings: this one was always 07:30). AM/PM small next to the number
  auto tm12 = [&](const std::string& hm, double tx, double cy, Col k, bool draw) { int h = atoi(hm.c_str()), m = atoi(hm.c_str() + 3); std::string num = g_h24 ? std::to_string(h) + ":" + two(m) : std::to_string(h % 12 ? h % 12 : 12) + ":" + two(m), ap = g_h24 ? "" : isEn() ? (h < 12 ? "AM" : "PM") : (h < 12 ? "오전" : "오후");
    double aw = ap.empty() ? 0 : textW(c, ap, 15, 500) + 5, nw = numText(c, num, 0, 0, 22, 400, k, false, 0, false, false); if (!draw) return aw + nw;
    if (isEn()) { numText(c, num, tx, cy - 14, 22, 400, k); if (!ap.empty()) line(c, ap, tx + nw + 5, cy + 3, aw, 15, 500, k); } else { if (!ap.empty()) line(c, ap, tx, cy + 3, aw, 15, 500, k); numText(c, num, tx + aw, cy - 14, 22, 400, k); } return aw + nw; };
  auto nextFire = [&](const json& a) -> std::string { std::string hm = a.value("t", ""), rp = a.value("days", ""); if (hm.size() < 5) return ""; long long n0 = nowMs();
    for (int d = 0; d < 8; d++) { tm t = local(n0 + d * 86400000LL); t.tm_hour = atoi(hm.c_str()); t.tm_min = atoi(hm.c_str() + 3); t.tm_sec = 0; t.tm_isdst = -1; long long at = (long long)mktime(&t) * 1000; bool wk = t.tm_wday >= 1 && t.tm_wday <= 5; if (at <= n0 || (rp == "wd" && !wk) || (rp == "we" && wk)) continue; return whenK(at); } return ""; };
  for (auto& a : l) tw0 = std::max(tw0, tm12(a.value("t", ""), 0, 0, INK, false));
  // the chip width is the longest of the four, the same on every row
  double cwid = 0; for (const char* rr_ : {tr("매일", "Daily"), tr("평일", "Weekdays"), tr("주말", "Weekends"), tr("한 번", "Once")}) cwid = std::max(cwid, textW(c, rr_, 15, 600) + 28);
  // right: chip · switch (tap area 72x48)
  double rw0 = 16 + 65 + 14 + cwid + 12, segH = BTN2_H() + 12;
  for (auto& a : l) { std::string rp = a.value("days", ""), r = rp == "wd" ? tr("평일", "Weekdays") : rp == "we" ? tr("주말", "Weekends") : rp == "1" ? tr("한 번", "Once") : tr("매일", "Daily"), msg = a.value("msg", "");
    lb.push_back((a.value("ai", false) ? tr("로봇이 할 일: ", "Robot task: ") : "") + msg); rl.push_back(r); bool two_ = !lb.back().empty();
    h1.push_back(two_ ? wrap2(c, lb.back(), 0, 0, w - ind() - tw0 - 14 - rw0 - 16, 15, 500, INK, false, 2) : 0); hs.push_back(std::max(rh0, h1.back() + fsz(15) * 1.3 + 3 + 24) + ((rex == a.value("t", "") + a.value("msg", "")) ? segH : 0)); tot += hs.back(); }
  listBg(c, x, y, w, tot);
  for (size_t i = 0; i < l.size(); ry += hs[i], i++) {
    // rb = top of the row (below the chooser when it is expanded)
    double rh = hs[i]; if (i) sep(c, x, ry, w); json a = l[i]; bool on = a.value("on", true); std::string k = a.value("t", "") + a.value("msg", ""), rp = a.value("days", ""); bool ex = rex == k; double rb = rh - (ex ? segH : 0);
    double ix = x + 16 + ind(), lx = ix + tw0 + 14, lw2 = w - 16 - ind() - tw0 - 14 - rw0; tm12(a.value("t", ""), ix, ry + rb / 2, on ? INK : INK2, true);
    // one line of status and next ring under the name
    std::string sub = on ? (nextFire(a).empty() ? tr("켜짐", "On") : tr("다음 울림 ", "Next ") + nextFire(a)) : tr("꺼짐", "Off"); double sh = fsz(15) * 1.3, th = (h1[i] ? h1[i] + 3 : 0) + sh, ty = ry + (rb - th) / 2;
    if (h1[i]) wrap2(c, lb[i], lx, ty + h1[i] / 2, lw2, 15, 500, on ? INK : INK2, true, 2);
    Txt st(c, sub, 15, 400, 0, lw2, PANGO_ALIGN_LEFT, 1.2); st.draw(c, lx, ty + (h1[i] ? h1[i] + 3 : 0), INK2, A);
    // alarm switch 65x38
    toggle(u, c, x + w - 16 - 65, ry + rb / 2, on, "at" + k, [a] { for (auto& x : alarms) if (x == a) x["on"] = !a.value("on", true); storeSave("alarms", alarms); }, 1.25);
    if (!listEdit) { std::string cid = "arc" + k; double cx0 = x + w - 16 - 65 - 14 - cwid, chh = BTN2_H(); surface(c, cx0, ry + rb / 2 - chh / 2, cwid, chh, eyeR(chh), A, ex || pressed(u, cid) ? SURF2 : TILE2); Txt ct_(c, rl[i], 15, 600); ct_.draw(c, cx0 + (cwid - ct_.w) / 2, ry + rb / 2 - ct_.h / 2, INK, A);
      // tapping the chip expands the four repeat cells below
      hit(u, cx0, ry + rb / 2 - 24, cwid, 48, cid, [k] { rex = rex == k ? "" : k; }); }
    if (ex && !listEdit) { int sel = rp == "wd" ? 1 : rp == "we" ? 2 : rp == "1" ? 3 : 0; static const char* DV[4] = {"", "wd", "we", "1"};
      seg(u, c, x + 16, ry + rb, w - 32, BTN2_H(), {tr("매일", "Daily"), tr("평일", "Weekdays"), tr("주말", "Weekends"), tr("한 번", "Once")}, sel, "arseg" + k, [a, k](int j) { for (auto& x : alarms) if (x == a) { if (j) x["days"] = DV[j]; else x.erase("days"); } storeSave("alarms", alarms); rex.clear(); }); }
    delRow(u, c, x, ry, w, rh, "a" + k, [a] { json n = json::array(); for (auto& x : alarms) if (x != a) n.push_back(x); alarms = n; storeSave("alarms", alarms); });
  }
  scrollEnd(u, c, "al", tot);
}

// ---- memo
static Field nq;
static void drawMemo(Ui& u, cairo_t* c, const Box& b) {
  Acts acts; editAct(acts, !memos.empty()); double y = header(u, c, b, tr("메모", "Notes"), memos.empty() ? "" : isEn() ? std::to_string(memos.size()) + " " + pl(memos.size(), "note", "notes") : "메모 " + std::to_string(memos.size()) + "개", acts), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12; Ui* up = &u;
  // emptying what was being edited and closing just ends it
  static long long ed = 0; if (ed && u.focus != &nq && nq.text().empty()) ed = 0;
  nq.ph = tr("새 메모", "New note"); nq.max = 500; double ah = addRow(u, c, x, y, w, nq, ed ? tr("저장", "Save") : tr("추가", "Add"), [up] { nq.h.commit(); std::string t = nq.text(); nq.h.clear();
    if (!ed) memoAdd(t); else if (!t.empty()) { for (auto& m : memos) if (m.value("at", 0LL) == ed) { m["t"] = t; m["d"] = false; } storeSave("memo", memos); } ed = 0; kbHide(*up); });
  // the add row height is what addRow returned
  y += ah + 10; if (memos.empty()) { emptyBox(c, x, y, w, tr("메모가 없어요", "No notes")); return; }
  double o = scrollBegin(u, c, "nl", x, y, w, bot - y), yy = y; (void)o; std::vector<double> hs;
  // row 56 or more
  for (auto& m : memos) { Txt t(c, m.value("t", ""), 15, 400, -0.01, w - 190, PANGO_ALIGN_LEFT, 1.45, false, 41); pango_layout_set_height(t.l, -3); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END); { PangoRectangle lg; pango_layout_get_extents(t.l, nullptr, &lg); t.h = lg.height / double(PANGO_SCALE); } hs.push_back(std::max(ROW_H(), t.h + 26)); }
  double tot = 0; for (double h : hs) tot += h; listBg(c, x, y, w, tot);
  for (size_t i = 0; i < memos.size(); i++) {
    json m = memos[i]; if (i) sep(c, x, yy, w); bool d = m.value("d", false); long long at = m.value("at", 0LL);
    // tap to edit
    if (!listEdit) { std::string id = "ne" + std::to_string(at); rowPress(u, c, id, x, yy, w - 150, hs[i]); hit(u, x, yy, w - 150, hs[i], id, [up, m, at] { ed = at; nq.set(m.value("t", "")); focusOn(*up, &nq); }); }
    Txt t(c, m.value("t", ""), 15, 400, -0.01, w - 190, PANGO_ALIGN_LEFT, 1.45, false, 41); pango_layout_set_height(t.l, -3); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END); { PangoRectangle lg; pango_layout_get_extents(t.l, nullptr, &lg); t.h = lg.height / double(PANGO_SCALE); } /* a long memo shows up to three lines (tapping shows all of it in the field) */ t.draw(c, x + 16 + ind(), yy + (hs[i] - t.h) / 2, ed == at ? FAINT : INK, A);
    double r = x + w - 8;
    // append to the drive 'robot memo' document
    if (!G.empty() && !d) { std::string dv = tr("드라이브", "Drive"); double bw = pillW(c, dv, BTN2_H()); r -= bw + 4; pill(u, c, r, yy + hs[i] / 2 - BTN2_H() / 2, BTN2_H(), dv, "nd" + std::to_string(at), false, [up, m, at] {
        bg([up, m, at] { Http r = http("POST", "/api/memo", json{{"q", m.value("t", "")}}.dump(-1, ' ', false, json::error_handler_t::replace)); later([up, r, at] { if (r.code != 200) return say(*up, friendly(r), "sad"); for (auto& x : memos) if (x.value("at", 0LL) == at) x["d"] = true; storeSave("memo", memos); say(*up, tr("드라이브에 적었어요.", "Saved to Drive."), "happy"); }); }); }); }
    // time text 15 · INK2 (a faint 12.5 was unreadable)
    else { Txt wt(c, when(at) + (d ? tr("  드라이브", "  Drive") : ""), 15, 400); wt.draw(c, r - wt.w - 4, yy + (hs[i] - wt.h) / 2, INK2, A); }
    delRow(u, c, x, yy, w, hs[i], "n" + std::to_string(at), [at] { json n = json::array(); for (auto& x : memos) if (x.value("at", 0LL) != at) n.push_back(x); memos = n; storeSave("memo", memos); });
    yy += hs[i];
  }
  scrollEnd(u, c, "nl", tot);
}

// ---- to-do
static Field tq;
static void drawTodo(Ui& u, cairo_t* c, const Box& b) {
  json& l = tl(); int left = 0; bool anyDone = false; for (auto& i : l) { if (i.value("t", "") == "") continue; if (i.value("done", false)) anyDone = true; else left++; }
  Ui* up = &u; Acts acts; editAct(acts, left || anyDone); int nDone = 0; for (auto& i : l) if (i.value("t", "") != "" && i.value("done", false)) nDone++;
  double y = header(u, c, b, tr("할 일", "To-do"), l.empty() ? "" : isEn() ? std::to_string(left) + " left" : std::to_string(left) + "개 남음", acts), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12;
  // lower the keyboard after adding (same as the alarm)
  tq.ph = G.empty() ? tr("새 할 일", "New to-do") : tr("Google Tasks에 추가", "Add to Google Tasks"); tq.max = 200; double ah = addRow(u, c, x, y, w, tq, tr("추가", "Add"), [up] { tq.h.commit(); std::string t = tq.text(); tq.h.clear(); kbHide(*up); if (!t.empty()) tdo(*up, "add", nullptr, t); });
  y += ah + 10; std::vector<json> v; for (auto& i : l) if (i.value("t", "") != "") v.push_back(i);
  // finished ones go to the bottom
  std::stable_partition(v.begin(), v.end(), [](const json& i) { return !i.value("done", false); });
  if (v.empty()) { emptyBox(c, x, y, w, !G.empty() && !gtasks.is_array() ? (terr.empty() ? tr("Google Tasks 불러오는 중…", "Loading Google Tasks…") : tr("연결이 안 돼요. 다시 열어 봐요", "Can't connect. Try again")) : tr("할 일이 없어요", "Nothing to do")); return; }
  double rh0 = ROW_H(), tot = 0, ry = y; scrollBegin(u, c, "tl2", x, y, w, bot - y); std::vector<double> hs;
  // row 56, text 15, a long to-do up to 8 lines (not cut)
  for (auto& it : v) { hs.push_back(std::max(rh0, wrap2(c, it.value("t", ""), 0, 0, w - 68 - ind(), 15, 400, INK, false, 8) + 22)); tot += hs.back(); }
  listBg(c, x, y, w, tot);
  for (size_t i = 0; i < v.size(); ry += hs[i], i++) {
    double rh = hs[i]; if (i) sep(c, x, ry, w); json it = v[i]; bool d = it.value("done", false); std::string k = it.value("id", "") + it.value("t", "");
    double ix = x + ind(); chk(u, c, ix + 26, ry + rh / 2, d, "tc" + k, [up, it, d] { tdo(*up, d ? "undo" : "done", it); });
    // finished ones faint
    wrap2(c, it.value("t", ""), ix + 48, ry + rh / 2, w - 68 - ind(), 15, 400, d ? FAINT : INK, true, 8);
    // the whole row is the checkbox (except in edit mode)
    if (!listEdit) { std::string rid = "tr" + k; rowPress(u, c, rid, ix + 50, ry, w - ind() - 50, rh); hit(u, ix + 50, ry, w - ind() - 50, rh, rid, [up, it, d] { tdo(*up, d ? "undo" : "done", it); }); }
    delRow(u, c, x, ry, w, rh, "t2" + k, [up, it] { tdo(*up, "del", it); });
  }
  // clearing finished items is right under the finished rows (next to the header's [Edit] in one block it was easy to press by mistake). Pressing asks once more
  if (anyDone && !listEdit) { std::string cl = isEn() ? "Clear " + std::to_string(nDone) + " done" : "끝낸 것 " + std::to_string(nDone) + "개 지우기";
    pill(u, c, x, ry + 10, BTN2_H(), cl, "tclr", false, [up] { alert(*up, {tr("끝낸 일을 지울까요?", "Clear finished items?"), "", tr("지우기", "Delete"), true, nullptr, [up] { tdo(*up, "clean"); }}); }); tot += 10 + BTN2_H() + 4; }
  scrollEnd(u, c, "tl2", tot);
}

// ---- calendar
static Field ct, cq;
static void month(Ui& u, int d) { cm_ += d; if (cm_ < 0) { cm_ = 11; cy_--; } if (cm_ > 11) { cm_ = 0; cy_++; } calSync(u); }
static void drawCal(Ui& u, cairo_t* c, const Box& b) {
  Ui* up = &u; if (!cy_) { tm t = local(); cy_ = t.tm_year + 1900; cm_ = t.tm_mon; csel = ymd(t); }
  json all = evs(); bool mine = false; for (auto& e : all) if (e.value("d", "") == csel && !e.value("ro", false)) mine = true;
  Acts acts{{tr("오늘", "Today"), [up] { tm t = local(); cy_ = t.tm_year + 1900; cm_ = t.tm_mon; csel = ymd(t); calSync(*up); }}, {"‹", [up] { month(*up, -1); }}, {"›", [up] { month(*up, 1); }}}; editAct(acts, mine);
  std::string mt = monthK(cy_, cm_);
  double y = header(u, c, b, mt, "", acts), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12; std::set<std::string> has; for (auto& e : all) has.insert(e.value("d", ""));
  // The calendar grows to full-width 7 columns with cells of 52, the new-event row sits full-width at the top, the chosen day's events are below the calendar and the whole panel scrolls. Today is marked with an ink outlined circle instead of orange.
  ct.mode = NUM; ct.max = 5; ct.ph = tr("시각", "Time"); ct.go = tr("다음", "Next"); ct.enter = [up] { focusOn(*up, &cq); }; cq.ph = tr("새 일정", "New event"); cq.max = 200;
  y += addRow(u, c, x, y, w, cq, tr("추가", "Add"), [up] { cq.h.commit(); std::string t = cq.text(), hm = parseHm(ct.text()); if (t.empty()) return focusOn(*up, &cq);
    cq.h.clear(); ct.h.clear(); evAdd(*up, csel, hm, t); }, 0, &ct, 66, tr("새 일정", "New event")) + 10;
  if (bot - y < 24) return; scrollBegin(u, c, "cal", x, y, w, bot - y); double cy0 = y, cw = (w - 8) / 7, ch = grow(52);
  // weekday names are all in the ink family (red Sunday and blue Saturday would be two more colors)
  for (int i = 0; i < 7; i++) { Txt t(c, WD[i], 15, 600); t.draw(c, x + 4 + i * cw + (cw - t.w) / 2, cy0 + 4, INK2, A); } cy0 += 30;
  tm f{}; f.tm_year = cy_ - 1900; f.tm_mon = cm_; f.tm_mday = 1; f.tm_hour = 12; f.tm_isdst = -1; mktime(&f); int start = f.tm_wday, days = 31;
  for (; days > 28; days--) { tm z = f; z.tm_mday = days; mktime(&z); if (z.tm_mon == cm_) break; }
  int rows = (start + days + 6) / 7; double gh = rows * ch + 8; surface(c, x, cy0, w, gh, 14, A);
  std::string today = ymd(local());
  for (int dd = 1; dd <= days; dd++) {
    int k = start + dd - 1; double cx = x + 4 + (k % 7 + 0.5) * cw, cyy = cy0 + 4 + (k / 7 + 0.5) * ch; std::string ds = std::to_string(cy_) + "-" + two(cm_ + 1) + "-" + two(dd);
    bool sel = ds == csel, tdy = ds == today; double rad = std::min(cw, ch) / 2 - 4;
    // chosen day is an ink circle (eye gray on the dark panel)
    if (sel) { cairo_arc(c, cx, cyy, rad, 0, 2 * M_PI); src(c, ACC, A); cairo_fill(c); }
    // today is an ink outlined circle (orange only for on and start)
    else if (tdy) { cairo_arc(c, cx, cyy, rad - 1, 0, 2 * M_PI); src(c, INK, A); cairo_set_line_width(c, 2); cairo_stroke(c); }
    Txt t(c, std::to_string(dd), 15, tdy || sel ? 700 : 500); t.draw(c, cx - t.w / 2, cyy - t.h / 2 - (has.count(ds) ? 3 : 0), sel ? ONACC : INK, A);
    if (has.count(ds)) { cairo_arc(c, cx, cyy + 10, 2.2, 0, 2 * M_PI); src(c, sel ? ONACC : INK2, A); cairo_fill(c); }
    hit(u, cx - cw / 2, cyy - ch / 2, cw, ch, "cd" + ds, [ds] { csel = ds; });
  }
  cy0 += gh + 16; double tot = cy0 - y;
  text(c, dayK(csel), x + 8, cy0, 15, 650, INK); cy0 += 30; tot += 30;
  std::vector<json> l; for (auto& e : all) if (e.value("d", "") == csel) l.push_back(e); std::sort(l.begin(), l.end(), [](auto& a, auto& b) { return ekey(a) < ekey(b); });
  if (l.empty()) {
    if (G.empty() && all.empty()) { std::string gl = tr("구글 연결하기", "Link Google"); text(c, tr("구글을 연결하면 일정도 보여요", "Link Google to see your events"), x + 8, cy0, 15, 400, INK2, w - 16, PANGO_ALIGN_LEFT, 1.4); cy0 += 32;
      // connect button when Google is not linked
      double bw = std::min(w, std::max(200.0, pillW(c, gl, BTN_H()))); btn(u, c, x, cy0, bw, BTN_H(), "empty:" + gl, gl, true, [up] { setupTab(*up, "g"); }, A); tot += 32 + BTN_H() + 12; }
    else { text(c, !cerr.empty() ? cerr : !G.empty() && gmonK != mkey() ? tr("구글 캘린더 불러오는 중…", "Loading Google Calendar…") : tr("일정이 없어요", "No events"), x + 8, cy0, 15, 400, INK2, w - 16, PANGO_ALIGN_LEFT, 1.4); tot += 40; }
  } else {
    std::vector<double> hs, tws; double rt = 0; for (auto& e : l) { std::string tt = e.value("t", "").empty() ? tr("하루 종일", "All day") : isEn() ? kt(e.value("t", "")) : e.value("t", ""); double tw = textW(c, tt, 15, 600) + 8; tws.push_back(tw);
      double ix = e.value("ro", false) ? 0 : ind(); double th = wrap2(c, e.value("title", ""), 0, 0, w - ix - 22 - tw - 14, 15, 400, INK, false, 2); hs.push_back(std::max(ROW_H(), th + 22)); rt += hs.back(); }
    listBg(c, x, cy0, w, rt); double ry = cy0;
    for (size_t i = 0; i < l.size(); ry += hs[i], i++) { double rh = hs[i]; if (i) sep(c, x, ry, w); json e = l[i];
      // event: bar at the left
      double ix = x + (e.value("ro", false) ? 0 : ind()); rr(c, ix + 12, ry + 10, 3, rh - 20, 1.5); src(c, ACC, A); cairo_fill(c);
      std::string tt = e.value("t", "").empty() ? tr("하루 종일", "All day") : isEn() ? kt(e.value("t", "")) : e.value("t", ""); Txt tx(c, tt, 15, 600); tx.draw(c, ix + 22, ry + (rh - tx.h) / 2, INK, A);
      // title up to two lines (not cut with …)
      wrap2(c, e.value("title", ""), ix + 22 + tws[i] + 6, ry + rh / 2, w - (ix - x) - 22 - tws[i] - 14, 15, 400, INK, true, 2);
      if (!e.value("ro", false)) delRow(u, c, x, ry, w, rh, "c" + std::to_string(i) + ekey(e), [up, e] { evDel(*up, e); }); }
    tot += rt;
  }
  scrollEnd(u, c, "cal", tot + 12);
}

// ---- music
static void drawMusic(Ui& u, cairo_t* c, const Box& b) {
  Ui* up = &u; double y = header(u, c, b, tr("음악", "Music"), tracks.empty() ? "" : isEn() ? std::to_string(tracks.size()) + " " + pl(tracks.size(), "song", "songs") : std::to_string(tracks.size()) + "곡", {{shareOpen ? tr("올리기 닫기", "Close upload") : tracks.empty() ? "" : tr("폰에서 올리기", "Upload from phone"), [up] { if (shareOpen) shareOff(); else shareOn(*up); }}}), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12, cw = (w - 16) * 0.48;
  if (shareOpen) return sharePane(u, c, x, y, w, bot - y);
  if (tracks.empty()) { if (tracksOk && !shareOpen) emptyAct(tr("폰에서 가져오기", "Add from phone"), [up] { shareOn(*up); }); emptyBox(c, x, y, w, tracksOk ? tr("음악이 없어요", "No music yet") : tr("불러오는 중…", "Loading…")); return; }
  std::string name = ti >= 0 ? tracks[ti] : tr("목록에서 곡을 고르세요", "Pick a song from the list"); size_t dot = name.rfind('.'); if (ti >= 0 && dot != std::string::npos) name.resize(dot);
  // album slot: eye-shaped cell + note. In one row shuffle, previous, play, next, repeat, five with 56 tap areas (exactly fitting the column width)
  double as = 64, my = y + std::max(0.0, (bot - y - (as + 26 + 44 + 56)) / 2);
  { double pp = anim(u, "mplay", music::playing() ? 1 : 0, 10); surface(c, x + 4, my, as, as, eyeR(as), A, TILE2); if (pp > 0.01) surface(c, x + 4, my, as, as, eyeR(as), A * pp, ORG);
    icon(c, "M9 18V5l11-2v13O6 18 3O17 16 3", x + 4 + as / 2 - 15, my + as / 2 - 15, 30, pp > .5 ? ONLT : INK, 1.8); }
  Txt t(c, name, 16.5, 600, -0.02, cw - as - 20, PANGO_ALIGN_LEFT, 1.3, false, 5); pango_layout_set_height(t.l, -2); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END); t.draw(c, x + as + 18, my + as / 2 - t.h / 2 - (ti >= 0 ? 8 : 0), INK, A);
  if (ti >= 0) text(c, std::to_string(ti + 1) + " / " + std::to_string(tracks.size()) + (shuf ? tr("  섞어 듣기", "  Shuffle") : "") + (rep1 ? tr("  한 곡 반복", "  Repeat one") : ""), x + as + 18, my + as / 2 + t.h / 2 - 6, 15, 450, INK2);
  my += as + 26;
  double d = music::dur(), p = music::pos();
  slider(u, c, x + 4, my, cw - 8, d > 0 ? p / d : 0, "seek", [d](double v, bool fin) { if (d > 0 && fin) music::seek(v * d); });
  numText(c, fmt(p), x, my + 12, 15, 450, INK2); Txt dt2(c, fmt(d), 15, 450); dt2.draw(c, x + cw - dt2.w, my + 12, INK2, A); my += 44;
  // cell width sl (usually 56)
  double cx = x + cw / 2; bool pl = music::playing(), cwide = cw >= 280; double sl = cwide ? 56 : cw / 5;
  // tap area 56x56
  { double px = cx - sl - 28; roundBtn(u, c, px, my - 3, 56, "prev", nullptr, "", [up] { playAt(*up, ti - 1); }); icon(c, "M18 19L9 12l9-7z", px + 17, my - 3 + 17, 22, INK, 1.6, true); icon(c, "M6 5v14", px + 17, my - 3 + 17, 22, INK, 1.8); }
  // ▶ means "start", so it stays orange
  cairo_arc(c, cx, my + 25, pressed(u, "play") ? 26 : 27, 0, 2 * M_PI); src(c, ORG, A); cairo_fill(c);
  if (pl) icon(c, "M9 6v12M15 6v12", cx - 12, my + 13, 24, PANEL, 2.4); else icon(c, "M8 5l11 7-11 7z", cx - 10, my + 13, 24, PANEL, 1.6, true);
  hit(u, cx - sl / 2, my - 3, sl, 56, "play", [up] { if (music::playing()) music::pause(); else if (ti < 0 || !music::loaded()) playAt(*up, std::max(0, ti)); else music::resume(); });
  { double nx = cx + sl - 28; roundBtn(u, c, nx, my - 3, 56, "next", nullptr, "", [up] { playAt(*up, nextI()); }); icon(c, "M6 5l9 7-9 7z", nx + 17, my - 3 + 17, 22, INK, 1.6, true); icon(c, "M18 5v14", nx + 17, my - 3 + 17, 22, INK, 1.8); }
  for (int k = 0; k < 2; k++) { bool on = k ? rep1 : shuf; double bx = k ? cx + sl * 2 - 28 : cx - sl * 2 - 28; std::string id = k ? "rep" : "shuf"; double by = my - 3;
    // an active one is an ink cell (not orange)
    if (on) { surface(c, bx + 4, by + 4, 48, 48, 24, A, ACC); } else if (pressed(u, id)) { surface(c, bx + 4, by + 4, 48, 48, 24, A, SURF2); }
    icon(c, k ? "M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3" : "M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5", bx + 17, by + 17, 22, on ? ONACC : INK2, 1.8);
    if (k && on) { Txt o(c, "1", 13, 700); o.draw(c, bx + 28 - o.w / 2, by + 28 - o.h / 2, ONACC, A); }
    hit(u, bx, by, 56, 56, id, [k] { (k ? rep1 : shuf) = !(k ? rep1 : shuf); }); }
  // right: track list
  double rx = x + cw + 16, rw = w - cw - 16, rh = ROW_H(); scrollBegin(u, c, "ml", rx, y, rw, bot - y); listBg(c, rx, y, rw, rh * tracks.size());
  // only the playing row is an ink cell + light text
  for (size_t i = 0; i < tracks.size(); i++) { double ry = y + i * rh; bool cur = int(i) == ti; if (i) sep(c, rx, ry, rw); if (cur) surface(c, rx + 4, ry + 4, rw - 8, rh - 8, 10, A, ACC); else rowPress(u, c, "tr" + std::to_string(i), rx, ry, rw, rh);
    std::string n = tracks[i]; size_t k = n.rfind('.'); if (k != std::string::npos) n.resize(k);
    Txt nu(c, std::to_string(i + 1), 15, 450); nu.draw(c, rx + 14, ry + (rh - nu.h) / 2, cur ? ONACC : INK2, A); line(c, n, rx + 46, ry + rh / 2, rw - 60, 15, cur ? 700 : 400, cur ? ONACC : INK);
    int j = i; hit(u, rx, ry, rw, rh, "tr" + std::to_string(i), [up, j] { playAt(*up, j); }); }
  scrollEnd(u, c, "ml", rh * tracks.size());
}

// ---- photo frame
// The photo is scaled once to the cell's screen pixel size and attached to that photo (freed when the photo is removed). Otherwise two photos would be rescaled every frame during the 1 s transition.
struct Fit { cairo_surface_t* s = nullptr; int w = 0, h = 0, ww = 0, wh = 0; ~Fit() { if (s) cairo_surface_destroy(s); } };
static void cover(cairo_t* c, cairo_surface_t* s, double x, double y, double w, double h, double a) {
  static cairo_user_data_key_t K; Fit* f = (Fit*)cairo_surface_get_user_data(s, &K); if (!f) { f = new Fit; cairo_surface_set_user_data(s, &K, f, [](void* p) { delete (Fit*)p; }); }
  cairo_matrix_t m; cairo_get_matrix(c, &m); double sc = std::sqrt(std::abs(m.xx * m.yy - m.xy * m.yx)), iw = cairo_image_surface_get_width(s), ih = cairo_image_surface_get_height(s), k = std::max(w / iw, h / ih);
  int pw = int(std::lround(w * sc)), ph = int(std::lround(h * sc)); bool fit = f->s && f->w == pw && f->h == ph;
  if (!fit && f->ww == pw && f->wh == ph && pw > 0 && ph > 0) { /* only made once the cell size is the same for two frames in a row (so it is not rebuilt every frame while the panel grows) */
    if (f->s) cairo_surface_destroy(f->s); f->s = cairo_image_surface_create(CAIRO_FORMAT_RGB24, pw, ph); f->w = pw; f->h = ph; fit = true;
    cairo_t* t = cairo_create(f->s); cairo_scale(t, sc, sc); cairo_translate(t, (w - iw * k) / 2, (h - ih * k) / 2); cairo_scale(t, k, k); cairo_set_source_surface(t, s, 0, 0); cairo_pattern_set_filter(cairo_get_source(t), CAIRO_FILTER_GOOD); cairo_paint(t); cairo_destroy(t); }
  f->ww = pw; f->wh = ph; cairo_save(c); rr(c, x, y, w, h, 12); cairo_clip(c);
  if (fit) { cairo_translate(c, x, y); cairo_scale(c, 1 / sc, 1 / sc); cairo_get_matrix(c, &m); m.x0 = std::round(m.x0); m.y0 = std::round(m.y0); cairo_set_matrix(c, &m); /* move to exact screen pixels as they are */
    cairo_set_source_surface(c, f->s, 0, 0); cairo_pattern_set_filter(cairo_get_source(c), CAIRO_FILTER_NEAREST); }
  else { cairo_translate(c, x + (w - iw * k) / 2, y + (h - ih * k) / 2); cairo_scale(c, k, k); cairo_set_source_surface(c, s, 0, 0); cairo_pattern_set_filter(cairo_get_source(c), CAIRO_FILTER_GOOD); }
  cairo_paint_with_alpha(c, a); cairo_restore(c);
}
static void drawPhoto(Ui& u, cairo_t* c, const Box& b) {
  Ui* up = &u; double y = header(u, c, b, tr("사진", "Photos"), photos.empty() ? "" : std::to_string(std::max(pi, 0) + 1) + " / " + std::to_string(photos.size()), {{shareOpen || !hwHas("camera", false) || !hwHas("cameraTool", false) ? "" : tr("찍기", "Take"), [up] { cameraShot(*up); }}, {shareOpen ? tr("올리기 닫기", "Close upload") : "", [up] { shareOff(); }}}), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12;
  if (shareOpen) return sharePane(u, c, x, y, w, bot - y);
  if (photos.empty()) { if (photosOk && !shareOpen) emptyAct(tr("폰에서 가져오기", "Add from phone"), [up] { shareOn(*up); }); emptyBox(c, x, y, w, photosOk ? tr("사진이 없어요", "No photos yet") : tr("불러오는 중…", "Loading…")); return; }
  // one line under the photo = paging dots, below that two buttons (height 56, half each)
  double BH = BTN_H(), pb = bot - BH - 12 - 26;
  rr(c, x, y, w, pb - y, 12); src(c, hex(0, .08), A); cairo_fill(c);
  pFade = approach(pFade, 1, 3, u.dt);
  if (pOld && pFade < 0.99) cover(c, pOld, x, y, w, pb - y, A); if (pCur) cover(c, pCur, x, y, w, pb - y, A * (pOld ? pFade : 1));
  // left 1/3 previous, the rest next
  hit(u, x, y, w / 3, pb - y, "pprev", [up] { photoShow(*up, pi - 1); }); hit(u, x + w / 3, y, w * 2 / 3, pb - y, "pnext", [up] { photoShow(*up, pi + 1); });
  { size_t n = photos.size(); double dy = pb + 13; if (n <= 10) { for (size_t i = 0; i < n; i++) { double dx = x + w / 2 + (double(i) - (n - 1) / 2.0) * 18; cairo_arc(c, dx, dy, 5, 0, 2 * M_PI); src(c, int(i) == pi ? INK : INK2, A * (int(i) == pi ? 1 : .35)); cairo_fill(c); } } else { Txt pt(c, std::to_string(std::max(pi, 0) + 1) + " / " + std::to_string(n), 15, 500); pt.draw(c, x + (w - pt.w) / 2, dy - pt.h / 2, INK2, A); } }
  // both are panel-stone buttons (two ink cells side by side feel heavy)
  double bw = (w - 12) / 2; btn(u, c, x, bot - BH, bw, BH, "pstop", pStop ? tr("자동 넘김", "Play slideshow") : tr("넘기기 멈추기", "Pause slideshow"), false, [] { pStop = !pStop; pAt = now(); }, A);
  btn(u, c, x + bw + 12, bot - BH, bw, BH, "pup", tr("폰에서 올리기", "Upload from phone"), false, [up] { shareOn(*up); }, A);
}

// ---- mail
static void drawMail(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("메일", "Mail"), G.empty() ? "" : trs("Gmail 기본함", "Gmail Inbox") + (mails.empty() ? std::string() : isEn() ? "  " + std::to_string(mailN) + " unread" : "  " + std::to_string(mailN) + "통")), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12; Ui* up = &u;
  if (mails.empty()) { if (G.empty()) emptyAct(tr("구글 연결하기", "Link Google"), [up] { setupTab(*up, "g"); }); else emptyAct(tr("다시 확인", "Check again"), [up] { mailPoll(*up); }); /* if empty or failed, check again */ emptyBox(c, x, y, w, G.empty() ? tr("구글을 연결하면 메일이 보여요", "Link Google to see your mail") : !merr.empty() ? merr : !mailSeen0 ? tr("불러오는 중…", "Loading…") : tr("새 메일이 없어요", "No new mail")); return; }
  double rh = grow(64); scrollBegin(u, c, "mls", x, y, w, bot - y); listBg(c, x, y, w, rh * mails.size());
  for (size_t i = 0; i < mails.size(); i++) { double ry = y + i * rh; json m = mails[i]; std::string id = "mm" + m.value("id", ""); if (i) sep(c, x, ry, w); rowPress(u, c, id, x, ry, w, rh);
    // row 64, text 15 · INK2 (FAINT was unreadable)
    line(c, who(m.value("from", "")), x + 16, ry + rh * 0.32, w - 170, 15, 600, INK); line(c, when(m.value("at", 0LL)), x + w - 144, ry + rh * 0.32, 130, 15, 400, INK2, true);
    line(c, m.value("subject", ""), x + 16, ry + rh * 0.7, w - 32, 15, 400, INK2);
    hit(u, x, ry, w, rh, id, [up, m] { job(*up, isEn() ? "Read my email \"" + m.value("subject", "") + "\" from " + who(m.value("from", "")) : who(m.value("from", "")) + "님의 \"" + m.value("subject", "") + "\" 메일 읽어 줘", "/api/mail", {{"q", m.value("id", "")}}); }); }
  scrollEnd(u, c, "mls", rh * mails.size());
}

// ---- drive
static Field dq;
static void drawDrive(Ui& u, cairo_t* c, const Box& b) {
  json l = dfiles.is_array() ? dfiles : json::array(); Ui* up = &u;
  double y = header(u, c, b, tr("드라이브", "Drive"), G.empty() ? "" : !dqs.empty() ? "\"" + dqs + "\" " + (dfiles.is_array() ? isEn() ? std::to_string(l.size()) + " " + pl(l.size(), "file", "files") : std::to_string(l.size()) + "개" : tr("찾는 중…", "Searching…")) : trs("최근 파일", "Recent files")), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12;
  // QR to open on the phone
  if (!dqr.empty()) {
    hit(u, b.x, b.y, b.w, b.h, "dqr", [] { dqr.clear(); }); double s = std::min(150.0, bot - y - 50), qy = y + (bot - y - s - 44) / 2;
    rr(c, x + (w - s) / 2 - 10, qy - 10, s + 20, s + 20, 12); src(c, hex(0xffffff), A); cairo_fill(c); qrDraw(c, dqr, x + (w - s) / 2, qy, s, QRINK);
    Txt t(c, tr("폰 카메라로 찍기", "Scan with your phone"), 13.5, 450); t.draw(c, x + (w - t.w) / 2, qy + s + 20, INK2, A); return;
  }
  dq.ph = tr("파일 이름이나 내용", "File name or content"); dq.max = 100; addRow(u, c, x, y, w, dq, tr("찾기", "Search"), [up] { dq.h.commit(); kbHide(*up); driveLoad(*up, dq.text()); });
  y += 48; if (l.empty()) { if (G.empty()) emptyAct(tr("구글 연결하기", "Link Google"), [&u] { setupTab(u, "g"); }); else if (dfiles.is_array() && (!derr.empty() || !dqs.empty())) emptyAct(tr("다시 찾기", "Try again"), [up] { driveLoad(*up, dqs); }); emptyBox(c, x, y, w, G.empty() ? tr("구글을 연결하면 파일을 찾아요", "Link Google to find your files") : !dfiles.is_array() ? tr("불러오는 중…", "Loading…") : !derr.empty() ? derr : !dqs.empty() ? tr("못 찾았어요", "Nothing found") : tr("파일이 없어요", "No files")); return; }
  std::vector<double> hs; for (auto& f : l) hs.push_back(f.value("id", "") == dsel ? grow(64) + 8 + 2 * BTN_H() + 8 + 12 : grow(64)); double tot = 0; for (double h : hs) tot += h;
  scrollBegin(u, c, "dl", x, y, w, bot - y); listBg(c, x, y, w, tot); double ry = y;
  for (size_t i = 0; i < l.size(); i++) {
    json f = l[i]; std::string id = f.value("id", ""), n = f.value("name", ""); if (i) sep(c, x, ry, w); rowPress(u, c, "df" + id, x, ry, w, grow(64));
    // row 64, text 15 · INK2
    line(c, n, x + 16, ry + grow(64) * 0.32, w - 32, 15, 600, INK); line(c, dkind(f.value("mimeType", "")) + "  " + when(isoMs(f.value("modifiedTime", ""))), x + 16, ry + grow(64) * 0.7, w - 32, 15, 400, INK2);
    hit(u, x, ry, w, grow(64), "df" + id, [id] { dsel = dsel == id ? "" : id; });
    if (id == dsel) {
      // buttons in a 2x2 grid (height 56), delete at the bottom right
      double gx = x + 16, gy = ry + grow(64) + 8, gw = (w - 32 - 8) / 2, gh = BTN_H();
      btn(u, c, gx, gy, gw, gh, "ds" + id, tr("요약", "Summarize"), false, [up, f] { job(*up, isEn() ? "Summarize \"" + f.value("name", "") + "\"" : "\"" + f.value("name", "") + "\" 요약해 줘", "/api/doc", {{"id", f.value("id", "")}, {"read", false}}); }, A);
      btn(u, c, gx + gw + 8, gy, gw, gh, "dr" + id, tr("읽기", "Read"), false, [up, f] { job(*up, isEn() ? "Read \"" + f.value("name", "") + "\" aloud" : "\"" + f.value("name", "") + "\" 읽어 줘", "/api/doc", {{"id", f.value("id", "")}, {"read", true}}, [](const json& k) { if (k.contains("read")) reading = k["read"]; }); }, A);
      btn(u, c, gx, gy + gh + 8, gw, gh, "do" + id, tr("폰으로 열기", "Open on phone"), false, [up, f] { std::string l = f.value("webViewLink", ""); l = l.substr(0, l.find('?')); if (l.empty()) say(*up, tr("열 수 있는 주소가 없어요.", "There's no link to open."), "sad"); else dqr = l; }, A);
      btn(u, c, gx + gw + 8, gy + gh + 8, gw, gh, "dd" + id, tr("지우기", "Delete"), false, [up, f] { trashAsk(*up, f); }, A);
    }
    ry += hs[i];
  }
  scrollEnd(u, c, "dl", tot);
}

// ---- browser (reader mode)
static void drawWeb(Ui& u, cairo_t* c, const Box& b) {
  double y0 = b.y + 8, x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12; Ui* up = &u; double hx = b.x + 4;
  { std::string bl = tr("앱", "Apps"); double lw = textW(c, bl, 14.5, 550) + 10, cy = y0 + HB / 2, l = hx + 6; bool on = pressed(u, "back"); /* the same "‹ Apps" as the other app screens */
    surface(c, l, cy - HB / 2, HB + lw, HB, eyeR(HB), A, on ? TILE2 : SURF); icon(c, I_BACK, l + 6, cy - 11, 22, INK, 2.1); Txt bt(c, bl, 14.5, 550, -0.01); bt.draw(c, l + 30, cy - bt.h / 2, INK, A); hit(u, l - 4, cy - HB / 2 - 4, HB + lw + 8, HB + 8, "back", [up] { open(*up, "apps"); }); hx += 6 + HB + lw + 6; }
  // page back
  if (pages.size() > 1) hx += navBtn(u, c, hx, y0 + HB / 2, tr("이전", "Back"), "pback", false, [up] { pages.pop_back(); wq.set(pages.back().url); up->sy["page"] = 0; });
  closeBtn(u, c, b.x + b.w - 8, y0 + HB / 2);
  wq.ph = tr("검색어나 주소", "Search or address"); wq.cap = 0; wq.max = 300; wq.go = tr("이동", "Go"); wq.enter = [up] { wq.h.commit(); kbHide(*up); browse(*up, wq.text()); };
  // search field 52, an iOS-style address bar
  wq.find = true; field(u, c, wq, hx + 2, y0 + HB / 2 - 26, b.x + b.w - 8 - HB - hx - 6, 52, 15, 10, false, A);
  double y = y0 + HB + 8;
  if (pageBusy && pages.empty()) { emptyBox(c, x, y, w, tr("불러오는 중…", "Loading…")); return; }
  if (!pageErr.empty()) { emptyBox(c, x, y, w, pageErr); return; }
  // three example cells on the empty screen (full width 64, tapping runs that search)
  if (pages.empty()) { scrollBegin(u, c, "webe", x, y, w, bot - y); double ey = y + 6; ey += text(c, tr("검색하면 글과 링크만 보여요", "Pages open as text and links only"), x + 8, ey, 15, 400, INK2, w - 16, PANGO_ALIGN_LEFT, 1.4) + 12;
    for (auto [lb, q] : std::vector<std::pair<std::string, std::string>>{{tr("오늘 날씨", "Today's weather"), tr("오늘 날씨", "today's weather")}, {tr("뉴스", "News"), tr("뉴스", "news")}, {tr("요리법", "Recipes"), tr("요리법", "recipes")}}) { double rh = grow(64); std::string id = "wex" + lb;
      surface(c, x, ey, w, rh, 14, A, pressed(u, id) ? SURF2 : SURF); Txt t(c, lb, 16.5, 600); t.draw(c, x + 20, ey + (rh - t.h) / 2, INK, A); hit(u, x, ey, w, rh, id, [up, q] { wq.set(q); browse(*up, q); }); ey += rh + 12; }
    scrollEnd(u, c, "webe", ey - y); return; }
  Page& p = pages.back(); double yy = y; scrollBegin(u, c, "page", x, y, w, bot - y);
  if (!p.title.empty()) yy += text(c, p.title, x + 2, yy, 17, 600, INK, w - 4, PANGO_ALIGN_LEFT, 1.3) + 10;
  int n = 0;
  for (auto& bl : p.blocks) {
    // far below the screen only the height is estimated
    if (yy > u.sy["page"] + y + (bot - y) + 400) { yy += 30; continue; }
    if (bl.contains("h")) yy += text(c, bl["h"], x + 2, yy + 6, 15.5, 600, INK, w - 4, PANGO_ALIGN_LEFT, 1.35) + 12;
    else if (bl.contains("p")) yy += text(c, bl["p"], x + 2, yy, 14.5, 400, INK2, w - 4, PANGO_ALIGN_LEFT, 1.55) + 10;
    else if (bl.contains("a")) {
      std::string href = bl.value("u", ""), id = "wl" + std::to_string(n++), host = href.substr(href.find("//") + 2); host = host.substr(0, host.find('/'));
      // up to three lines
      Txt t(c, bl.value("a", ""), 14.5, 500, -0.01, w - 40, PANGO_ALIGN_LEFT, 1.4, false, 6); pango_layout_set_height(t.l, -3); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END);
      PangoRectangle lg; pango_layout_get_extents(t.l, nullptr, &lg); t.h = lg.height / double(PANGO_SCALE); double h = t.h + 26;
      rr(c, x, yy, w, h - 4, 10); src(c, pressed(u, id) ? SURF2 : SURF, A); cairo_fill(c);
      t.draw(c, x + 12, yy + 5, SAT, A); line(c, host, x + 12, yy + t.h + 12, w - 40, 11.5, 400, FAINT); icon(c, I_GO, x + w - 24, yy + (h - 4) / 2 - 8, 16, FAINT, 1.6);
      hit(u, x, yy, w, h - 4, id, [up, href] { wq.set(href); go(*up, href); }); yy += h;
    }
  }
  if (pageBusy) { yy += text(c, tr("불러오는 중…", "Loading…"), x + 2, yy + 4, 13, 400, FAINT) + 8; }
  scrollEnd(u, c, "page", yy - y + 8);
}

