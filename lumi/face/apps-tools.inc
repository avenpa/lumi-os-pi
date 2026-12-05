// apps.cpp 가 그대로 끼워 넣는 조각: 탭 + 도구 앱(계산기·날씨·집중·세계 시계·단위 변환·뽑기·디데이)
// ---- 고르기 칸(여럿 중 하나): 밝은 통 하나에 담고, 고른 칸은 판 머리의 고른 탭과 같게 한 톤 어두운 칸 + 굵은 먹 글씨(새 칸으로 미끄러진다). 먹색으로 채운 칸은 탭과 표시가 달라 "고른 것"이 두 가지 모양이었다
// 글을 줄이지 않는다(전엔 칸에 넘치면 10pt 까지 같이 줄였다). 두 줄로 넘기고 칸 높이를 늘린다. 두 줄로도 안 되면 두 줄 칸(2x2 처럼)으로 나눈다. 고른 칸 = 먹색 칸 + 밝은 글(ui.h: 먹색 칸 = 고른 값). 돌려줌 = 쓴 높이
static double seg(Ui& u, cairo_t* c, double x, double y, double w, double h, const std::vector<std::string>& ls, int sel, const std::string& id, std::function<void(int)> f) {
  int n = ls.size(); if (!n) return 0; h = std::max(h, BTN2_H()); double in = 3, rg = 3;
  auto need = [&](int cols, int& maxL) { double cw = (w - in * 2) / cols, nh = 0; maxL = 1; for (auto& l : ls) { Txt t(c, l, 15, 600, -0.01, cw - 16, PANGO_ALIGN_CENTER); nh = std::max(nh, t.h); maxL = std::max(maxL, pango_layout_get_line_count(t.l)); } return nh; };
  int cols = n, ml = 1; double nh = need(cols, ml); if (ml > 2 && n >= 3) { cols = (n + 1) / 2; nh = need(cols, ml); } // 세 줄 넘게 꺾이면 두 줄 칸으로
  int rows = (n + cols - 1) / cols; double cw = (w - in * 2) / cols, ch = std::max(h - in * 2, nh + 16), H = rows * ch + (rows - 1) * rg + in * 2;
  char key[64]; snprintf(key, sizeof key, "sg:%s:%.0f:%.0f:%d", id.c_str(), x, y, n); double sp = anim(u, key, sel, 17); if (rows > 1) sp = sel; // 두 줄 칸은 미끄러지지 않고 바로
  rr(c, x, y, w, H, std::min(eyeR(h), 16.0)); src(c, hex(0, .09), A); cairo_fill(c);
  double sx = x + in + std::fmod(sp, cols) * cw, sy = y + in + int(sp / cols) * (ch + rg); if (sel >= 0 && sel < n) { if (g_lint) lintAdd(lintSurf, c, sx, sy, cw, ch, ""); rr(c, sx, sy, cw, ch, std::min(eyeR(ch), 13.0)); src(c, ACC, A); cairo_fill(c); }
  for (int i = 0; i < n; i++) {
    double bx = x + in + (i % cols) * cw, by = y + in + (i / cols) * (ch + rg); std::string k = id + std::to_string(i); int j = i; bool on = j == sel; double near = rows > 1 ? (on ? 1 : 0) : clamp01(1 - std::abs(i - sp)); /* 먹색 칸이 얼마나 덮었나 -> 글 색 */
    if (!on && pressed(u, k)) { rr(c, bx + 1, by + 1, cw - 2, ch - 2, std::min(eyeR(ch), 13.0)); src(c, PRESS, A); cairo_fill(c); }
    Txt t(c, ls[i], 15, on ? 600 : 500, -0.01, cw - 16, PANGO_ALIGN_CENTER); t.draw(c, bx + 8, by + (ch - t.h) / 2, near > .5 ? ONACC : INK, A);
    hit(u, bx, by, cw, ch, k, [f, j] { f(j); });
  }
  return H;
}

// ---- 계산기: 식은 숫자와 + - * / %(보이는 건 × ÷ −). = 을 누른 것은 기록에 남는다
std::string calcEval(const std::string& e) { // 틀린 식·0 으로 나누기 = ""
  size_t i = 0; bool bad = false;
  std::function<double()> fac = [&]() -> double {
    if (i < e.size() && e[i] == '-') { i++; return -fac(); }
    size_t j = i; while (i < e.size() && (isdigit((unsigned char)e[i]) || e[i] == '.')) i++;
    if (j == i || std::count(e.begin() + j, e.begin() + i, '.') > 1) { bad = true; return 0; }
    double v = atof(e.substr(j, i - j).c_str()); while (i < e.size() && e[i] == '%') { v /= 100; i++; } return v; };
  auto term = [&] { double v = fac(); while (!bad && i < e.size() && (e[i] == '*' || e[i] == '/')) { char o = e[i++]; double r = fac(); if (o == '/' && r == 0) bad = true; else v = o == '*' ? v * r : v / r; } return v; };
  double v = term(); while (!bad && i < e.size() && (e[i] == '+' || e[i] == '-')) { char o = e[i++]; double r = term(); v = o == '+' ? v + r : v - r; }
  if (bad || i != e.size() || !std::isfinite(v)) return "";
  char b[64]; snprintf(b, sizeof b, "%.10g", std::abs(v) < 1e-12 ? 0.0 : v); std::string s = b; if (s.find('e') != std::string::npos) return s;
  size_t st = s[0] == '-', end = std::min(s.find('.'), s.size()); for (int k = int(end) - 3; k > int(st); k -= 3) s.insert(k, ","); // 1,234,567.5
  return s;
}
static std::string cExpr, cLast; static bool cDone = false; static std::vector<std::pair<std::string, std::string>> cHist;
static std::string cShow(const std::string& e) { std::string o; for (char ch : e) o += ch == '*' ? "×" : ch == '/' ? "÷" : ch == '-' ? "−" : std::string(1, ch); return o; }
static void calcKey(const std::string& k) {
  auto op = [](char ch) { return ch == '+' || ch == '-' || ch == '*' || ch == '/'; }; char last = cExpr.empty() ? 0 : cExpr.back();
  if (k == "AC" || k == "지움") { cExpr.clear(); cDone = false; return; }
  if (k == "⌫") { if (cDone) cExpr.clear(); else if (!cExpr.empty()) cExpr.pop_back(); cDone = false; return; }
  if (k == "=") { std::string r = calcEval(cExpr); bool plain = cExpr.find_first_of("+*/%", 1) == std::string::npos && cExpr.find('-', 1) == std::string::npos;
    if (r.empty() || plain) return; cHist.insert(cHist.begin(), {cShow(cExpr), r}); if (cHist.size() > 30) cHist.pop_back();
    cLast = cShow(cExpr); cExpr = r; cExpr.erase(std::remove(cExpr.begin(), cExpr.end(), ','), cExpr.end()); cDone = true; return; }
  if (cExpr.size() >= 40) return;
  char ch = k == "×" ? '*' : k == "÷" ? '/' : k == "−" ? '-' : k[0];
  if (op(ch)) { cDone = false; if (cExpr.empty() && ch != '-') return; if (op(last)) cExpr.pop_back(); if (!cExpr.empty() || ch == '-') cExpr += ch; return; }
  if (cDone) { cExpr.clear(); cDone = false; last = 0; }
  if (ch == '%') { if (isdigit((unsigned char)last)) cExpr += ch; return; }
  if (ch == '.') { size_t a = cExpr.find_last_of("+-*/%"); std::string cur = a == std::string::npos ? cExpr : cExpr.substr(a + 1); if (cur.find('.') != std::string::npos) return; if (cur.empty()) cExpr += '0'; }
  if (last == '%') return; cExpr += ch;
}
static void drawCalc(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("계산기", "Calculator"), ""), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12, kw = std::min(340.0, w * 0.56), lw = w - kw - 16;
  // 왼쪽: 화면 + 기록
  double dh = 104; listBg(c, x, y, lw, dh); std::string pv = cDone ? "" : calcEval(cExpr), top = cDone ? cLast + " =" : pv.empty() || (cExpr.find_first_of("+*/%", 1) == std::string::npos && cExpr.find('-', 1) == std::string::npos) ? "" : "= " + pv;
  std::string big = cDone ? calcEval(cExpr) : cExpr.empty() ? "0" : cShow(cExpr);
  for (int k = 0; k < 2; k++) { // 긴 식은 앞을 … 로(끝이 보이게)
    Txt t(c, k ? big : top, k ? (ulen(big) > 14 ? 26 : 38) : 16, k ? 300 : 450, -0.01, -1, PANGO_ALIGN_LEFT, 0, false, 11 + k); pango_layout_set_width(t.l, int((lw - 32) * PANGO_SCALE)); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_START);
    pango_layout_set_alignment(t.l, PANGO_ALIGN_RIGHT); t.draw(c, x + 16, k ? y + dh - 14 - t.h : y + 14, k ? INK : FAINT, A); }
  double hy = y + dh + 10; hy += h3(c, tr("기록", "History"), x, hy);
  if (cHist.empty()) text(c, tr("아직 없어요", "Nothing yet"), x + 16, hy + 4, 15, 400, INK2); // 뽑기의 빈 기록과 같은 한 줄(세 줄 설명이 글쇠판 옆을 채웠다)
  else { double rh = 48; scrollBegin(u, c, "ch", x, hy, lw, bot - hy); listBg(c, x, hy, lw, rh * cHist.size());
    for (size_t i = 0; i < cHist.size(); i++) { double ry = hy + i * rh; std::string id = "chx" + std::to_string(i), r = cHist[i].second; if (i) sep(c, x, ry, lw); rowPress(u, c, id, x, ry, lw, rh);
      double rw = textW(c, r, 16.5, 600); line(c, cHist[i].first, x + 16, ry + rh / 2, lw - rw - 44, 15, 400, INK2); line(c, r, x + lw - 16 - rw - 2, ry + rh / 2, rw + 2, 16.5, 600, INK);
      hit(u, x, ry, lw, rh, id, [r] { std::string v = r; v.erase(std::remove(v.begin(), v.end(), ','), v.end()); if (cDone || cExpr.empty()) cExpr = v; else if (cExpr.size() + v.size() < 40) { if (isdigit((unsigned char)cExpr.back()) || cExpr.back() == '%') cExpr += '*'; cExpr += v; } cDone = false; }); }
    scrollEnd(u, c, "ch", rh * cHist.size()); }
  // 오른쪽: 단추 4 x 5(0 은 두 칸)
  static const char* K[5][4] = {{"AC", "%", "⌫", "÷"}, /* 지움·⌫ 사이에 % (붙어 있으면 잘못 눌렀다: 14차) */ {"7", "8", "9", "×"}, {"4", "5", "6", "−"}, {"1", "2", "3", "+"}, {"0", "", ".", "="}};
  double kx = x + w - kw, g = 6, bw = (kw - 3 * g) / 4, bh = (bot - y - 4 * g) / 5;
  for (int r = 0; r < 5; r++) for (int q = 0; q < 4; q++) {
    std::string k = K[r][q]; if (k.empty()) continue; if (k == "AC" && !isEn()) k = "지움"; /* "AC" 를 에어컨으로 읽거나 뜻을 몰랐다(네 판 연달아) */ double bx = kx + q * (bw + g), by = y + r * (bh + g), ww = k == "0" ? bw * 2 + g : bw; bool on = pressed(u, "ck" + k);
    bool opk = q == 3, eq = k == "=", fn = r == 0 && q < 3; surface(c, bx, by, ww, bh, eyeR(bh), A, eq ? (on ? ORG2 : ORG) : opk || fn ? (on ? CALCP : TILE2) : on ? TILE2 : SURF); // 눈 모양 글쇠: 숫자는 밝게, 연산·기능은 한 톤 어둡게, = 만 주황(먹색 연산 줄은 이 화면에서 주황보다 무거웠다)
    if (k == "⌫") icon(c, "M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1zM17.5 9.5l-5 5M12.5 9.5l5 5", bx + (ww - 22) / 2, by + (bh - 22) / 2, 22, INK, 1.7);
    else { Txt t(c, k, opk ? 24 : 21, opk ? 400 : 500, 0); t.draw(c, bx + (ww - t.w) / 2, by + (bh - t.h) / 2, eq ? ONLT : INK, A); }
    hit(u, bx, by, ww, bh, "ck" + k, [k] { calcKey(k); });
  }
}

// ---- 날씨: 지금 + 12시간 + 7일(open-meteo, 지역은 설정 > 일반 > 지역)
static void drawWeather(Ui& u, cairo_t* c, const Box& b) {
  Ui* up = &u; weather(u);
  double y = header(u, c, b, tr("날씨", "Weather"), "", {{tr("지역", "Location"), [up] { open(*up, "setup"); places = nullptr; placeMsg.clear(); pq.h.clear(); tabGo(*up, "loc"); }}}), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12;
  if (!wx.ok) { if (now() - wxAt < 600) emptyAct(tr("다시 불러오기", "Try again"), [&u] { wxAt = -99; weather(u, true); }); emptyBox(c, x, y, w, now() - wxAt < 600 ? tr("날씨를 못 불러왔어요", "Couldn't load the weather") : tr("날씨 불러오는 중…", "Loading weather…")); return; }
  int hr = local().tm_hour; bool day = hr >= 6 && hr < 19; double lw = (w - 16) * 0.52, rx = x + lw + 16, rw = w - lw - 16;
  // 왼쪽: 지금
  text(c, loc(u).value("name", tr("서울", "Seoul")), x + 4, y - 4, 15, 600, INK2);
  icon(c, wxIcon(wx.code, day), x + 2, y + 30, 50, INK, 1.6); double tw = numText(c, std::to_string(wx.t) + "°", x + 66, y + 18, 54, 250, INK);
  text(c, wxDesc(wx.code), x + 66 + tw + 12, y + 34, 16, 600, INK); text(c, isEn() ? "High " + std::to_string(wx.hi) + "°  Low " + std::to_string(wx.lo) + "°" : "최고 " + std::to_string(wx.hi) + "°  최저 " + std::to_string(wx.lo) + "°", x + 66 + tw + 12, y + 57, 15, 450, INK2);
  char b1[96]; snprintf(b1, sizeof b1, isEn() ? "Feels like %d°  Humidity %d%%  Wind %.1f m/s" : "체감 %d°  습도 %d%%  바람 %.1fm/s", wx.feel, wx.hum, wx.wind);
  double dh = text(c, b1, x + 4, y + 92, 15, 400, INK2, lw - 8), one = Txt(c, "A", 15, 400, -0.01).h; // 폭 안에서 줄을 바꾼다: 영어는 길어서 "Wind 1.8 m" 가 오른쪽 7일 칸 밑으로 들어갔다
  auto hl = [](int h0) { return isEn() ? std::to_string(h0 % 12 ? h0 % 12 : 12) + (h0 < 12 ? "am" : "pm") : std::to_string(h0) + "시"; };
  double hy = y + 124 + std::max(0.0, dh - one), hh = bot - hy; listBg(c, x, hy, lw, hh); int n = std::min<int>(wx.hr.size(), 8);
  { double mw = 0; for (int i = 1; i < n; i++) mw = std::max(mw, textW(c, hl(wx.hr[i][0]), 13, 450)); while (n > 4 && mw + 8 > lw / n) n--; } // 시각 글이 칸보다 넓으면 시간 수를 줄인다("10am11am" 처럼 붙었다)
  double cw = lw / std::max(n, 1);
  for (int i = 0; i < n; i++) { auto& h = wx.hr[i]; double cx = x + (i + .5) * cw;
    Txt a(c, i ? hl(h[0]) : trs("지금", "Now"), 13, i ? 450 : 600); a.draw(c, cx - a.w / 2, hy + 12, i ? INK2 : INK, A);
    icon(c, wxIcon(h[2], h[0] >= 6 && h[0] < 19), cx - 11, hy + hh / 2 - 13, 22, INK2, 1.6);
    if (h[3] >= 30) { Txt p(c, std::to_string(h[3]) + "%", 13, 600); p.draw(c, cx - p.w / 2, hy + hh / 2 + 10, INK2, A); }
    Txt t(c, std::to_string(h[1]) + "°", 15, 600); t.draw(c, cx - t.w / 2 + 2, hy + hh - 12 - t.h, INK, A); }
  // 오른쪽: 7일(iOS 처럼 그 주의 가장 낮은~높은 기온 위에 하루 막대)
  int lo = 99, hi = -99; for (auto& d : wx.days) { lo = std::min(lo, d.lo); hi = std::max(hi, d.hi); } double rh = std::min(40.0, (bot - y) / std::max<size_t>(wx.days.size(), 1));
  listBg(c, rx, y, rw, rh * wx.days.size());
  for (size_t i = 0; i < wx.days.size(); i++) { auto& d = wx.days[i]; double ry = y + i * rh, cy = ry + rh / 2; if (i) sep(c, rx, ry, rw);
    // 칸 폭은 실제 글 폭으로(글자 크기 설정을 따라): 고정 폭이면 아주 크게에서 강수 확률이 "99…"로 잘렸다(14차, 둘)
    double nw = std::max(textW(c, tr("오늘", "Today"), 14.5, 600), textW(c, isEn() ? "Wed" : "수", 14.5, 500)) + 4, pw = textW(c, "100%", 13, 600) + 2, lw = textW(c, "-10°", 14, 500) + 2, hw = textW(c, "30°", 14, 600) + 2;
    double ix = rx + 14 + nw, px = ix + 24, lx = px + pw + 4;
    line(c, i ? WD[dayOf(d.d).tm_wday] : tr("오늘", "Today"), rx + 14, cy, nw, 14.5, i ? 500 : 600, INK); icon(c, wxIcon(d.code), ix, cy - 10, 20, INK2, 1.6);
    if (d.pop >= 30) line(c, std::to_string(d.pop) + "%", px, cy, pw, 13, 600, INK2);
    double bx = lx + lw + 8, bw = std::max(16.0, rw - (bx - rx) - hw - 14); line(c, std::to_string(d.lo) + "°", lx, cy, lw, 14, 500, FAINT, true); line(c, std::to_string(d.hi) + "°", bx + bw + 8, cy, hw, 14, 600, INK);
    rr(c, bx, cy - 2, bw, 4, 2); src(c, TRACK, A); cairo_fill(c);
    double k0 = hi > lo ? double(d.lo - lo) / (hi - lo) : 0, k1 = hi > lo ? double(d.hi - lo) / (hi - lo) : 1; cairo_pattern_t* gp = cairo_pattern_create_linear(bx, 0, bx + bw, 0);
    cairo_pattern_add_color_stop_rgba(gp, 0, INK2.r, INK2.g, INK2.b, .45 * A); cairo_pattern_add_color_stop_rgba(gp, 1, INK2.r, INK2.g, INK2.b, .8 * A); /* 먹 한 가지(옅음→짙음). 파랑·초록·주황 띠는 "주황 말고 색 금지"에 어긋났다(16차) */
    rr(c, bx + bw * k0, cy - 2, std::max(4.0, bw * (k1 - k0)), 4, 2); cairo_set_source(c, gp); cairo_fill(c); cairo_pattern_destroy(gp);
    if (!i && hi > lo) { double tx = bx + bw * std::clamp(double(wx.t - lo) / (hi - lo), 0.0, 1.0); cairo_arc(c, tx, cy, 3.6, 0, 2 * M_PI); src(c, hex(0xffffff), A); cairo_fill_preserve(c); src(c, hex(0, .25), A); cairo_set_line_width(c, 1); cairo_stroke(c); } } // 지금 기온
}

// ---- 집중(뽀모도로): 정한 만큼 집중 → 끝나면 로봇이 알리고 5분 쉬기. 판을 닫아도 돈다(얼굴 위 작은 칩)
static int fLen = 25, fDone = 0, fMin = 0; static bool fRun = false, fBreak = false; static double fEnd = 0, fLeft = 25 * 60; static std::string fDay;
static double fTotal() { return fBreak ? 300 : fLen * 60; }
static double fRemain() { return fRun ? std::max(0.0, fEnd - now()) : fLeft; }
static void focusTick(Ui& u) {
  if (!fRun || now() < fEnd) return; std::string d = ymd(local()); if (d != fDay) { fDay = d; fDone = fMin = 0; }
  if (!fBreak) { fDone++; fMin += fLen; fBreak = true; fEnd = now() + 300; ring(u, isEn() ? nmS(u, "Focus time is over! Nice work for " + std::to_string(fLen) + " minutes. Take a 5 minute break.") : nm(u) + "집중 끝! " + std::to_string(fLen) + "분 잘했어요. 5분 쉬어요."); }
  else { fBreak = false; fRun = false; fLeft = fLen * 60; ring(u, tr("쉬는 시간이 끝났어요.", "Break's over.")); }
}
static void drawFocus(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("집중", "Focus"), ""), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12, lw = (w - 16) * 0.5, rx = x + lw + 16, rw = w - lw - 16;
  if (ymd(local()) != fDay) { fDay = ymd(local()); fDone = fMin = 0; }
  double R = std::min((bot - y) / 2 - 8, lw / 2 - 10), cx = x + lw / 2, cy = (y + bot) / 2, rem = fRemain(), fr = rem / fTotal(); bool idle = !fRun && !fBreak && rem >= fTotal();
  cairo_set_line_width(c, 4); cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND); cairo_arc(c, cx, cy, R, 0, 2 * M_PI); src(c, TRACK, A); cairo_stroke(c); // 가는 고리(7pt 먹색 고리가 판에서 가장 무거운 덩어리였다)
  if (fr > 0.001) { cairo_arc(c, cx, cy, R, -M_PI / 2, -M_PI / 2 + 2 * M_PI * fr); src(c, fBreak ? GRN : ACC, A); cairo_stroke(c); } // 남은 만큼
  Txt l(c, fBreak ? tr("쉬는 시간", "Break") : fRun ? tr("집중", "Focus") : idle ? tr("끝나면 5분 쉬어요", "Then a 5-minute break") : tr("멈춤", "Paused"), 15, 500); l.draw(c, cx - l.w / 2, cy - 58, INK2, A); // 쉬고 있을 땐 탭 이름을 되풀이하지 않고 다음에 올 일을 적는다
  numText(c, fmt(std::ceil(rem)), cx - R, cy - 32, 52, 250, INK, true, R * 2); // 남은 시간 큰 글
  // 오른쪽: 시간 고르기 · 시작/멈춤 · 오늘
  double yy = y; scrollBegin(u, c, "fc", rx, y, rw, bot - y); /* 큰 글자에선 오른쪽이 판보다 길어 밀어 본다 */ yy += h3(c, tr("집중 시간", "Focus length"), rx, yy);
  static const int L[] = {15, 25, 50}; int sel = fLen == 15 ? 0 : fLen == 50 ? 2 : 1;
  yy += seg(u, c, rx, yy, rw, BTN_H(), {tr("15분", "15 min"), tr("25분", "25 min"), tr("50분", "50 min")}, sel, "fl", [](int i) { fLen = L[i]; if (!fRun && !fBreak) fLeft = fLen * 60; }) + 12;
  double bw = (rw - 8) * 0.6, bw2 = rw - 8 - bw; bool on = pressed(u, "fgo"); const double FH = BTN_H(); // 시작 60%·초기화 40%, 높이 56
  (void)on; (void)idle; iconBtn(u, c, rx, yy, bw, FH, "fgo", fRun ? IC_PAUSE : IC_PLAY, true, fRun ? ACC : ORG, fRun ? ONACC : ONLT, [] { if (fRun) { fLeft = fRemain(); fRun = false; } else { fEnd = now() + fLeft; fRun = true; } }, fRun ? tr("멈춤", "Pause") : tr("시작", "Start")); // 주황 ▶ 시작 · 먹색 ❚❚ 멈춤(글 대신 그림)
  iconBtn(u, c, rx + bw + 8, yy, bw2, FH, "fre", fBreak ? IC_SKIP : IC_REDO, fBreak, SURF, INK, [] { fRun = false; fBreak = false; fLeft = fLen * 60; }, fBreak ? tr("건너뛰기", "Skip") : tr("초기화", "Reset")); yy += FH + 12; // ↺ 처음으로 · 쉬는 중엔 ⏭ 건너뛰기
  double rh = ROW_H(); listBg(c, rx, yy, rw, rh); // 오늘 한 줄: 몇 번 · 얼마나(이름표 둘 + 값 둘이던 것)
  row(u, c, rx, yy, rw, rh, tr("오늘 집중", "Today"), (isEn() ? std::to_string(fDone) + " " + pl(fDone, "session", "sessions") + ", " : std::to_string(fDone) + "번  ") + (isEn() ? (fMin >= 60 ? std::to_string(fMin / 60) + " hr" + (fMin % 60 ? " " + std::to_string(fMin % 60) + " min" : "") : std::to_string(fMin) + " min")
    : fMin >= 60 ? std::to_string(fMin / 60) + "시간 " + (fMin % 60 ? std::to_string(fMin % 60) + "분" : "") : std::to_string(fMin) + "분"), "", nullptr, false, IC_CLOCK); yy += rh; scrollEnd(u, c, "fc", yy - y);
}

// ---- 세계 시계: 여기 시각 + 다른 도시(기기 tzdata, 서머타임 포함)
static const std::pair<const char*, const char*> CITY[] = {{"뉴욕", "America/New_York"}, {"로스앤젤레스", "America/Los_Angeles"}, {"런던", "Europe/London"}, {"파리", "Europe/Paris"},
  {"두바이", "Asia/Dubai"}, {"방콕", "Asia/Bangkok"}, {"베이징", "Asia/Shanghai"}, {"도쿄", "Asia/Tokyo"}, {"시드니", "Australia/Sydney"}};
static const char* const CITY_EN[] = {"New York", "Los Angeles", "London", "Paris", "Dubai", "Bangkok", "Beijing", "Tokyo", "Sydney"}; // CITY 와 같은 차례
#ifdef __EMSCRIPTEN__
long webTzOff(const char* zone); // web/web.cpp
#endif
static void drawClock(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("세계 시계", "World clock"), ""), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12, lw = (w - 16) * 0.42, rx = x + lw + 16, rw = w - lw - 16; tm t = local();
  double y0 = (y + bot) / 2 - (52 * 1.2 + 8 + 20) / 2; numText(c, clockK(t), x, y0, 52, 250, INK, true, lw);
  Txt d(c, isEn() ? std::string(WD[t.tm_wday]) + ", " + monD(t) + "  " + loc(u).value("name", "Seoul") : std::to_string(t.tm_mon + 1) + "월 " + std::to_string(t.tm_mday) + "일 " + WD[t.tm_wday] + "요일  " + loc(u).value("name", "서울"), 15, 400); d.draw(c, x + (lw - d.w) / 2, y0 + 52 * 1.2 + 8, INK2, A);
  double rh = grow(72), n = sizeof CITY / sizeof *CITY; scrollBegin(u, c, "wc", rx, y, rw, bot - y); listBg(c, rx, y, rw, rh * n);
  for (int i = 0; i < n; i++) {
    double ry = y + i * rh; if (i) sep(c, rx, ry, rw); long off;
#ifdef __EMSCRIPTEN__
    off = webTzOff(CITY[i].second); if (off == -999999) continue; // 웹: 브라우저(Intl)의 시간대
#else
    try { off = std::chrono::locate_zone(CITY[i].second)->get_info(std::chrono::system_clock::now()).offset.count(); } catch (...) { continue; } // tzdata 가 없으면 그 줄은 비운다
#endif
    time_t s = time(nullptr) + off; tm ct; gmtime_r(&s, &ct); long dh = (off - t.tm_gmtoff) / 60; int dd = (ct.tm_year - t.tm_year) * 400 + ct.tm_yday - t.tm_yday; // 해 넘김은 부호만 맞으면 된다
    std::string df = std::to_string(std::abs(dh) / 60) + (std::abs(dh) % 60 ? ":" + two(std::abs(dh) % 60) : "") + (isEn() ? std::string(std::abs(dh) == 60 ? " hour" : " hours") + (dh >= 0 ? " ahead" : " behind") : std::string(dh >= 0 ? "시간 빠름" : "시간 느림")); if (!isEn()) df = "여기보다 " + df; /* "14시간 느림"만으로는 어디보다인지 몰랐다 */ std::string day = dd > 0 ? tr("내일", "Tomorrow") : dd < 0 ? tr("어제", "Yesterday") : "";
    std::string sub = dh == 0 ? tr("같은 시각", "Same time") : df; // 어제·내일은 시각 바로 앞에("어제, 14시간 느림"은 셋이 헷갈렸다: 무엇이 어제인지)
    Txt tt(c, clockK(ct), 22, 400, -0.01), dy(c, day, 15, 500); tt.draw(c, rx + rw - 16 - tt.w, ry + (rh - tt.h) / 2, INK, A); if (!day.empty()) dy.draw(c, rx + rw - 16 - tt.w - 7 - dy.w, ry + (rh - tt.h) / 2 + tt.h - dy.h - 4, INK2, A); double nw = rw - 32 - tt.w - 12 - (day.empty() ? 0 : dy.w + 7); // 두 줄(도시 · 시차)을 줄 한가운데에 모아 위아래를 비운다
    line(c, isEn() ? CITY_EN[i] : CITY[i].first, rx + 16, ry + rh / 2 - grow(11), nw, 16.5, 500, INK); line(c, sub, rx + 16, ry + rh / 2 + grow(13), nw, 15, 400, INK); // 줄 72, 부연 15 먹색
  }
  scrollEnd(u, c, "wc", rh * n);
}

// ---- 단위 변환: 칸에 값을 넣으면 같은 갈래의 모든 단위로. 줄을 누르면 그 단위로 바꿔 넣는다
struct Unit { const char* n; double f; const char* e = nullptr; }; // e = 영어 이름(없으면 n 그대로) f = 기준(m·kg·m²·L)에 곱할 값. 온도는 따로
static const std::vector<std::vector<Unit>> UNITS = {
  {{"mm", .001}, {"cm", .01}, {"m", 1}, {"km", 1000}, {"인치", .0254, "inch"}, {"피트", .3048, "ft"}, {"야드", .9144, "yd"}, {"마일", 1609.344, "mile"}, {"자", 10 / 33.0, "ja (Korean)"}},
  {{"g", .001}, {"kg", 1}, {"톤", 1000, "ton"}, {"온스", .028349523125, "oz"}, {"파운드", .45359237, "lb"}, {"근", .6, "geun (Korean)"}, {"돈", .00375, "don (Korean)"}},
  {{"°C", 0}, {"°F", 0}, {"K", 0}},
  {{"m²", 1}, {"평", 400 / 121.0, "pyeong (Korean)"}, {"ft²", .09290304}, {"에이커", 4046.8564224, "acre"}, {"ha", 1e4}, {"km²", 1e6}},
  {{"mL", .001}, {"L", 1}, {"컵", .2, "cup"}, {"갤런(미)", 3.785411784, "gal (US)"}, {"되", 1.8039, "doe (Korean)"}}};
static const char* UCAT[] = {"길이", "무게", "온도", "넓이", "부피"}, *UCAT_EN[] = {"Length", "Weight", "Temp", "Area", "Volume"};
static const char* uname(const Unit& u) { return isEn() && u.e ? u.e : u.n; }
double unitConv(int cat, int from, int to, double v) { // 온도: 섭씨를 거쳐서
  if (cat != 2) return v * UNITS[cat][from].f / UNITS[cat][to].f;
  double cdeg = from == 0 ? v : from == 1 ? (v - 32) * 5 / 9 : v - 273.15; return to == 0 ? cdeg : to == 1 ? cdeg * 9 / 5 + 32 : cdeg + 273.15;
}
static std::string numK(double v, int sig = 8) { if (std::abs(v) < 1e-12) v = 0; else if (sig < 8) { double m = std::pow(10.0, sig - 1 - std::floor(std::log10(std::abs(v)))); v = std::round(v * m) / m; } char s[40]; snprintf(s, 40, sig < 8 ? "%.12g" : "%.8g", v); /* sig: 유효 숫자(단위 변환은 5: "6.6138679 lb" 가 길었다, 15차) */ std::string r = s; if (r.find('e') != std::string::npos) return r; std::string k = calcEval(r); return k.empty() ? r : k; } // 1,234.5
static Field cvf; static int cvCat = 0, cvFrom = 2;
static void drawConv(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("단위 변환", "Convert"), ""), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12, lw = (w - 16) * 0.4, rx = x + lw + 16, rw = w - lw - 16; Ui* up = &u;
  y += seg(u, c, x, y, w, BTN2_H(), isEn() ? std::vector<std::string>{UCAT_EN, UCAT_EN + 5} : std::vector<std::string>{UCAT, UCAT + 5}, cvCat, "cvc", [up](int i) { cvCat = i; cvFrom = i == 0 ? 2 : i == 1 ? 1 : 0; cvf.h.clear(); up->sy["cv"] = 0; }) + 12; double ly = y + 2; // 갈래 다섯은 판 폭 가득(왼쪽 반에 넣으면 글이 칸에 꽉 찼다)
  const auto& U = UNITS[cvCat]; cvf.mode = NUM; cvf.max = 14; cvf.ph = "1"; cvf.go = tr("완료", "Done"); cvf.enter = [up] { kbHide(*up); };
  std::string raw = cvf.text(); raw.erase(std::remove(raw.begin(), raw.end(), ','), raw.end()); char* e = nullptr; double v = raw.empty() ? 1 : strtod(raw.c_str(), &e); bool ok = raw.empty() || (e && !*e);
  { std::string hint = tr("오른쪽에서 단위를 누르면 그 단위로 바꿔 넣어요.", "Tap a unit on the right to convert from it."); Txt ht(c, hint, 13, 400, -0.01, lw - 32, PANGO_ALIGN_LEFT, 1.5); double hh = fsz(13) * 1.4 + 9 + 38, full = hh + 11 + ht.h; bool showHint = false; (void)full; // 설명은 뺐다(고른 줄이 어둡게 보이고, 눌러 보면 안다)
    (void)hh; /* 이름표·칸은 오른쪽 "1 m =" 줄·첫 칸과 같은 높이에서 시작한다(가운데쯤에 두니 두 단이 어긋나 보였다) */
    ly += h3(c, tr("바꿀 값", "Convert from"), x, ly); field(u, c, cvf, x, ly, lw, 54, 16.5, 12, false, A); line(c, uname(U[cvFrom]), x + lw - 110, ly + 27, 96, 16.5, 600, INK2, true); ly += 54 + 14; // 입력칸 54 /* 단위는 칸 안 오른쪽에: "값 (m)" 은 어느 쪽이 넣는 곳인지 몰랐다 */
    if (showHint) foot(c, hint, x, ly - 12, lw); } // 큰 숫자 되풀이(칸 · 큰 글 · 목록에 같은 값이 세 번)는 뺐다. 자리가 없으면 설명도 뺀다
  y += h3(c, (raw.empty() || !ok ? std::string("1") : numK(v)) + " " + uname(U[cvFrom]) + " =", rx, y + 2) + 2; // 오른쪽 목록이 결과라는 걸 한 줄로
  double rh = grow(54); scrollBegin(u, c, "cv", rx, y, rw, bot - y); listBg(c, rx, y, rw, rh * U.size());
  for (size_t i = 0; i < U.size(); i++) {
    double ry = y + i * rh; if (i) sep(c, rx, ry, rw); bool me = int(i) == cvFrom; std::string id = "cvu" + std::to_string(i), val = ok ? numK(unitConv(cvCat, cvFrom, i, v), 5) : "";
    if (me) { cairo_save(c); rr(c, rx, y, rw, rh * U.size(), 14); cairo_clip(c); rr(c, rx, ry + (i ? 1.5 : 0), rw, rh - (i ? 1.5 : 0) - (i + 1 < U.size() ? 1.5 : 0), 6); src(c, hex(0, .13), A); cairo_fill(c); cairo_restore(c); } // 고른 단위 = 한 톤 어두운 줄(판 머리의 고른 탭과 같은 표시. 굵은 글만으로는 약했다)
    rowPress(u, c, id, rx, ry, rw, rh); line(c, uname(U[i]), rx + 16, ry + rh / 2, 112, 16.5, me ? 600 : 400, me ? ACC : INK);
    line(c, val, rx + 132, ry + rh / 2, rw - 148, 16.5, me ? 600 : 400, me ? ACC : INK, true);
    int j = i; hit(u, rx, ry, rw, rh, id, [val, j, ok] { if (!ok) return; std::string s = val; s.erase(std::remove(s.begin(), s.end(), ','), s.end()); cvFrom = j; cvf.set(s == "1" ? "" : s); });
  }
  scrollEnd(u, c, "cv", rh * U.size());
}

// ---- 뽑기: 주사위 둘 · 동전 · 숫자(1~100). 누르면 0.6초 굴린 뒤 멈춘다
static int pkMode = 0, pkA = 1, pkB = 1; static double pkUntil = 0; static std::vector<std::string> pkHist;
static std::string pkText() { return pkMode == 0 ? std::to_string(pkA) + " + " + std::to_string(pkB) + " = " + std::to_string(pkA + pkB) : pkMode == 1 ? (pkA ? tr("앞면", "Heads") : tr("뒷면", "Tails")) : std::to_string(pkA); }
static void pkRoll() { pkA = pkMode == 0 ? 1 + rand() % 6 : pkMode == 1 ? rand() % 2 : 1 + rand() % 100; pkB = 1 + rand() % 6; }
static void die(cairo_t* c, double x, double y, double s, int n) { // 주사위 눈
  surface(c, x, y, s, s, s * .3, A, SELC); static const int P[7][6][2] = {{}, {{1, 1}}, {{0, 0}, {2, 2}}, {{0, 0}, {1, 1}, {2, 2}}, {{0, 0}, {2, 0}, {0, 2}, {2, 2}}, {{0, 0}, {2, 0}, {1, 1}, {0, 2}, {2, 2}}, {{0, 0}, {2, 0}, {0, 1}, {2, 1}, {0, 2}, {2, 2}}};
  for (int i = 0; i < n; i++) { cairo_arc(c, x + s * (.27 + P[n][i][0] * .23), y + s * (.27 + P[n][i][1] * .23), s * .085, 0, 2 * M_PI); src(c, INK, A); cairo_fill(c); }
}
static void drawPick(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("뽑기", "Random"), ""), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12, lw = (w - 16) * 0.62, rx = x + lw + 16, rw = w - lw - 16; bool rolling = now() < pkUntil;
  if (!rolling && pkUntil > 0) { pkUntil = 0; pkHist.insert(pkHist.begin(), pkText()); if (pkHist.size() > 20) pkHist.pop_back(); } // 멈춘 순간 기록
  if (rolling) pkRoll();
  double pkh = seg(u, c, x, y, lw, BTN2_H(), {tr("주사위", "Dice"), tr("동전", "Coin"), tr("숫자 1~100", "1–100")}, pkMode, "pkm", [](int i) { if (now() < pkUntil) return; pkMode = i; pkA = pkB = 1; pkHist.clear(); });
  double top = y + pkh + 10, by = bot - BTN_H() - 2, mid = (top + by) / 2, cx = x + lw / 2;
  if (pkMode == 0) { double s = std::min(96.0, by - top - 40); die(c, cx - s - 10, mid - s / 2 - 12, s, pkA); die(c, cx + 10, mid - s / 2 - 12, s, pkB);
    Txt t(c, rolling ? " " : (isEn() ? "Sum " : "합 ") + std::to_string(pkA + pkB), 16.5, 500); t.draw(c, cx - t.w / 2, mid + s / 2 - 2, INK2, A); }
  else if (pkMode == 1) { double r = std::min(54.0, (by - top) / 2 - 8); surface(c, cx - r, mid - r, r * 2, r * 2, r, A, pkA ? ORG : SURF);
    Txt t(c, pkA ? tr("앞", "Heads") : tr("뒤", "Tails"), isEn() ? 22 : 34, 600); t.draw(c, cx - t.w / 2, mid - t.h / 2, pkA ? ONLT : INK, A); }
  else numText(c, std::to_string(pkA), x, mid - 36, 60, 250, INK, true, lw);
  btn(u, c, x + lw / 2 - std::min(lw, 280.0) / 2, by + 2, std::min(lw, 280.0), BTN_H(), "pkgo", pkMode == 0 ? tr("굴리기", "Roll") : pkMode == 1 ? tr("던지기", "Flip") : tr("뽑기", "Pick"), true, [] { if (now() >= pkUntil) pkUntil = now() + 0.6; }, A);
  double yy = y; yy += h3(c, tr("기록", "History"), rx, yy);
  if (pkHist.empty()) { text(c, tr("아직 없어요", "Nothing yet"), rx + 16, yy + 4, 15, 400, INK2); return; }
  double rh = 48, n = std::min<double>(pkHist.size(), std::floor((bot - yy) / rh)); listBg(c, rx, yy, rw, rh * n);
  for (int i = 0; i < n; i++) { if (i) sep(c, rx, yy + i * rh, rw); line(c, pkHist[i], rx + 16, yy + i * rh + rh / 2, rw - 32, 16.5, i ? 400 : 600, i ? INK2 : INK); }
}

// ---- 디데이: setup.dday = [{n 이름, d "YYYY-MM-DD"}] (기기 설정 파일에 같이 둔다)
std::string ddParse(const std::string& s, const std::string& today) { // "12-25"·"1225" = 다가오는 그날, "2026-12-25"·"20261225" = 그 날. 틀리면 ""
  std::vector<std::string> p; std::string cur; for (char ch : s + " ") if (isdigit((unsigned char)ch)) cur += ch; else if (!cur.empty()) { p.push_back(cur); cur.clear(); }
  if (p.size() == 1 && p[0].size() == 4) p = {p[0].substr(0, 2), p[0].substr(2)}; else if (p.size() == 1 && p[0].size() == 8) p = {p[0].substr(0, 4), p[0].substr(4, 2), p[0].substr(6)};
  bool md = p.size() == 2; if (md) p.insert(p.begin(), today.substr(0, 4)); if (p.size() != 3 || p[0].size() != 4) return "";
  auto mk = [&](int y) -> std::string { using namespace std::chrono; int m = atoi(p[1].c_str()), d = atoi(p[2].c_str()); if (!std::chrono::year_month_day{std::chrono::year{y}, std::chrono::month(m), std::chrono::day(d)}.ok()) return "";
    char b[40]; snprintf(b, 40, "%04d-%02d-%02d", y, m, d); return b; };
  std::string r = mk(atoi(p[0].c_str())); return md && !r.empty() && r < today ? mk(atoi(p[0].c_str()) + 1) : r; // 월·일만 적었는데 올해 지났으면 내년
}
static int ddDays(const std::string& d, const std::string& today) { using namespace std::chrono; auto f = [](const std::string& s) { return sys_days(std::chrono::year_month_day{std::chrono::year{atoi(s.c_str())}, std::chrono::month(atoi(s.c_str() + 5)), std::chrono::day(atoi(s.c_str() + 8))}); }; return int((f(d) - f(today)).count()); }
static Field ddD, ddN;
static void drawDday(Ui& u, cairo_t* c, const Box& b) {
  json& L = u.setup["dday"]; if (!L.is_array()) L = json::array(); Ui* up = &u; std::string today = ymd(local());
  Acts acts; editAct(acts, !L.empty()); double y = header(u, c, b, tr("디데이", "Countdown"), "", acts), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12;
  ddD.mode = NUM; ddD.max = 10; ddD.ph = "12-25"; ddN.ph = tr("이름", "Name"); ddN.max = 30;
  auto add = [up] { std::string d = ddParse(ddD.text(), ymd(local())); if (d.empty()) { focusOn(*up, &ddD); return say(*up, tr("예: 12-25, 2026-12-25", "e.g. 12-25, 2026-12-25"), "curious"); }
    ddN.h.commit(); std::string n = ddN.text(); up->setup["dday"].push_back({{"n", n.empty() ? tr("디데이", "Countdown") : n}, {"d", d}}); setupSave(*up); ddD.h.clear(); ddN.h.clear(); kbHide(*up); };
  double ah = addRow(u, c, x, y, w, ddN, tr("추가", "Add"), add, 0, &ddD, 110, tr("새 디데이", "New countdown")); ddD.go = tr("다음", "Next"); ddD.enter = [up] { focusOn(*up, &ddN); };
  y += ah + 12; std::vector<json> l(L.begin(), L.end()); std::sort(l.begin(), l.end(), [&](auto& a, auto& b) { return a.value("d", "") < b.value("d", ""); });
  if (l.empty()) { emptyBox(c, x, y, w, tr("디데이가 없어요", "No countdowns yet")); return; }
  // 줄 높이 grow(56) 이상, 이름은 두 줄까지(줄이지 않는다), 7일 이하는 굵게, 오늘도 주황 없이 먹색 굵게
  double rmin = grow(56), tot = 0; std::vector<double> rhs, bws; std::vector<std::string> bigs;
  for (auto& a : l) { int n = ddDays(a.value("d", ""), today); std::string big = n == 0 ? tr("오늘", "Today") : isEn() ? std::to_string(std::abs(n)) + (std::abs(n) == 1 ? " day" : " days") + (n > 0 ? " left" : " ago") : std::to_string(std::abs(n)) + (n > 0 ? "일 남음" : "일 지남"); /* "D+46"·"D-4" 는 넷이 뜻을 몰랐다 */
    double bw = textW(c, big, 19, n >= 0 && n <= 7 ? 700 : 400), nh = wrap2(c, a.value("n", ""), 0, 0, w - 32 - bw - 16, 16.5, 500, INK, false); double rh = std::max(rmin, nh + fsz(15) * 1.3 + 20); rhs.push_back(rh); bigs.push_back(big); bws.push_back(bw); tot += rh; }
  scrollBegin(u, c, "dd", x, y, w, bot - y); listBg(c, x, y, w, tot); double ry = y;
  for (size_t i = 0; i < l.size(); i++) {
    double rh = rhs[i]; if (i) sep(c, x, ry, w); json a = l[i]; std::string d = a.value("d", ""); int n = ddDays(d, today);
    tm dt{}; dt.tm_year = atoi(d.c_str()) - 1900; dt.tm_mon = atoi(d.c_str() + 5) - 1; dt.tm_mday = atoi(d.c_str() + 8); dt.tm_hour = 12; mktime(&dt);
    double nw = w - 32 - bws[i] - 16, dh = fsz(15) * 1.3, nh = wrap2(c, a.value("n", ""), 0, 0, nw, 16.5, 500, INK, false), top = ry + (rh - nh - dh) / 2;
    wrap2(c, a.value("n", ""), x + 16 + ind(), top + nh / 2, nw, 16.5, 500, INK); text(c, ymdK(dt), x + 16 + ind(), top + nh + 2, 15, 400, INK2);
    Txt t(c, bigs[i], 19, n >= 0 && n <= 7 ? 700 : 400, -0.01); // 7일 이하·오늘은 굵게(색은 먹, 주황 없음)
    if (!listEdit) t.draw(c, x + w - 16 - t.w, ry + (rh - t.h) / 2, n > 0 ? ACC : n == 0 ? INK : INK2, A);
    delRow(u, c, x, ry, w, rh, "dd" + d + a.value("n", ""), [up, a] { json n = json::array(); for (auto& x : up->setup["dday"]) if (x != a) n.push_back(x); up->setup["dday"] = n; setupSave(*up); }); ry += rh;
  }
  scrollEnd(u, c, "dd", tot);
}


// ---- 개발 도구: 칸에 넣은 글을 바로 바꿔 보여 준다(Base64·URL·JSON·SHA-256·시간·진법·색·UUID). 계산은 devConv 하나(기기 밖에서도 시험)
static std::string sha256(const std::string& m) {
  static const uint32_t K[64] = {0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
  uint32_t h[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
  std::string p = m; p += char(0x80); while (p.size() % 64 != 56) p += char(0); uint64_t bits = uint64_t(m.size()) * 8; for (int i = 7; i >= 0; i--) p += char(bits >> (i * 8));
  auto rt = [](uint32_t x, int n) { return (x >> n) | (x << (32 - n)); };
  for (size_t o = 0; o < p.size(); o += 64) {
    uint32_t w[64]; for (int i = 0; i < 16; i++) w[i] = uint32_t((unsigned char)p[o + i * 4]) << 24 | uint32_t((unsigned char)p[o + i * 4 + 1]) << 16 | uint32_t((unsigned char)p[o + i * 4 + 2]) << 8 | (unsigned char)p[o + i * 4 + 3];
    for (int i = 16; i < 64; i++) { uint32_t s0 = rt(w[i - 15], 7) ^ rt(w[i - 15], 18) ^ (w[i - 15] >> 3), s1 = rt(w[i - 2], 17) ^ rt(w[i - 2], 19) ^ (w[i - 2] >> 10); w[i] = w[i - 16] + s0 + w[i - 7] + s1; }
    uint32_t a = h[0], b2 = h[1], c2 = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (int i = 0; i < 64; i++) {
      uint32_t t1 = hh + (rt(e, 6) ^ rt(e, 11) ^ rt(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i], t2 = (rt(a, 2) ^ rt(a, 13) ^ rt(a, 22)) + ((a & b2) ^ (a & c2) ^ (b2 & c2));
      hh = g; g = f; f = e; e = d + t1; d = c2; c2 = b2; b2 = a; a = t1 + t2; }
    h[0] += a; h[1] += b2; h[2] += c2; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  char o[72]; for (int i = 0; i < 8; i++) snprintf(o + i * 8, 9, "%08x", h[i]); return o;
}
static const char* B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
static std::string b64enc(const std::string& s) {
  std::string o; for (size_t i = 0; i < s.size(); i += 3) { uint32_t n = (unsigned char)s[i] << 16 | (i + 1 < s.size() ? (unsigned char)s[i + 1] << 8 : 0) | (i + 2 < s.size() ? (unsigned char)s[i + 2] : 0);
    o += B64[n >> 18 & 63]; o += B64[n >> 12 & 63]; o += i + 1 < s.size() ? B64[n >> 6 & 63] : '='; o += i + 2 < s.size() ? B64[n & 63] : '='; } return o;
}
static bool b64dec(const std::string& s, std::string& o) { // 공백·줄바꿈은 건너뛰고, -_ 도 받는다(URL 안전형). 틀리면 false
  uint32_t n = 0; int bits = 0; o.clear(); size_t pad = 0;
  for (char ch : s) { if (isspace((unsigned char)ch)) continue; if (ch == '=') { pad++; continue; } if (pad) return false; const char* p = strchr(B64, ch == '-' ? '+' : ch == '_' ? '/' : ch); if (!p || !ch) return false;
    n = n << 6 | uint32_t(p - B64); bits += 6; if (bits >= 8) { bits -= 8; o += char(n >> bits & 255); } }
  return bits < 6 && pad < 3; // 남은 비트 6 이상 = 글자 하나가 모자람
}
static bool validUtf8(const std::string& s) { size_t i = 0; while (i < s.size()) { unsigned char c0 = s[i]; int n = c0 < 0x80 ? 0 : (c0 >> 5) == 6 ? 1 : (c0 >> 4) == 14 ? 2 : (c0 >> 3) == 30 ? 3 : -1; if (n < 0) return false;
  for (int k = 1; k <= n; k++) if (i + k >= s.size() || (s[i + k] & 0xC0) != 0x80) return false; i += n + 1; } return true; }
static std::string trimS(const std::string& s) { size_t a = s.find_first_not_of(" \t\r\n"), b = s.find_last_not_of(" \t\r\n"); return a == std::string::npos ? "" : s.substr(a, b - a + 1); }
static bool parseNum(std::string s, long long& v) { // 10진 · 0x16진 · 0b2진 · 0o8진 (음수·밑줄·쉼표 허용)
  s = trimS(s); std::string t; for (char ch : s) if (ch != ',' && ch != '_' && ch != ' ') t += ch; bool neg = !t.empty() && t[0] == '-'; if (neg) t.erase(0, 1);
  int base = 10; if (t.size() > 2 && t[0] == '0' && (t[1] == 'x' || t[1] == 'X')) { base = 16; t.erase(0, 2); } else if (t.size() > 2 && t[0] == '0' && (t[1] == 'b' || t[1] == 'B')) { base = 2; t.erase(0, 2); } else if (t.size() > 2 && t[0] == '0' && (t[1] == 'o' || t[1] == 'O')) { base = 8; t.erase(0, 2); }
  if (t.empty() || t.size() > 18) return false; unsigned long long r = 0; for (char ch : t) { int d = isdigit((unsigned char)ch) ? ch - '0' : isalpha((unsigned char)ch) ? tolower(ch) - 'a' + 10 : 99; if (d >= base) return false; r = r * base + d; }
  v = neg ? -(long long)r : (long long)r; return true;
}
static std::string toBase(long long v, int base, const char* pre) { bool neg = v < 0; unsigned long long u2 = neg ? -(unsigned long long)v : v; std::string s; do { s += "0123456789abcdef"[u2 % base]; u2 /= base; } while (u2); std::reverse(s.begin(), s.end()); return (neg ? "-" : "") + std::string(pre) + s; }
bool devColor(const std::string& in, int& r, int& g, int& b) { // #RGB · #RRGGBB · rgb(1,2,3) · "1 2 3"
  std::string s = trimS(in); if (s.empty()) return false;
  if (s[0] == '#' || (s.size() == 6 && std::all_of(s.begin(), s.end(), [](char ch) { return isxdigit((unsigned char)ch); })) || (s.size() == 3 && std::all_of(s.begin(), s.end(), [](char ch) { return isxdigit((unsigned char)ch); }))) {
    if (s[0] == '#') s.erase(0, 1); if (s.size() == 3) s = std::string{s[0], s[0], s[1], s[1], s[2], s[2]}; if (s.size() != 6 || !std::all_of(s.begin(), s.end(), [](char ch) { return isxdigit((unsigned char)ch); })) return false;
    long v = strtol(s.c_str(), nullptr, 16); r = v >> 16 & 255; g = v >> 8 & 255; b = v & 255; return true; }
  std::vector<int> n; std::string cur; for (char ch : s + " ") if (isdigit((unsigned char)ch)) cur += ch; else if (!cur.empty()) { if (cur.size() > 3) return false; n.push_back(atoi(cur.c_str())); cur.clear(); }
  if (n.size() != 3 || n[0] > 255 || n[1] > 255 || n[2] > 255) return false; r = n[0]; g = n[1]; b = n[2]; return true;
}
static long long daysFromCivil(int y, int m, int d) { using namespace std::chrono; return sys_days{std::chrono::year{y} / m / d}.time_since_epoch().count(); }
static const char* DEV_NAME[8] = {"Base64", "URL 인코딩", "JSON", "SHA-256", "시간", "진법", "색", "UUID"}, *DEV_NAME_EN[8] = {"Base64", "URL encode", "JSON", "SHA-256", "Time", "Number base", "Color", "UUID"};
static const char* DEV_HINT[8] = {"바꿀 글", "바꿀 글", "{\"a\":1}", "바꿀 글", "1700000000 / 2026-11-09 12:00", "255 / 0xff / 0b1010", "#ff8800 / 255 136 0", ""}, *DEV_HINT_EN[8] = {"Text to convert", "Text to convert", "{\"a\":1}", "Text to convert", "1700000000 / 2026-11-09 12:00", "255 / 0xff / 0b1010", "#ff8800 / 255 136 0", ""};
static const char* DEV_DIR[8][2] = {{"인코딩", "디코딩"}, {"인코딩", "디코딩"}, {"정리", "압축"}, {"", ""}, {"→ 날짜", "→ 초"}, {"", ""}, {"", ""}, {"", ""}};
static const char* DEV_DIR_EN[8][2] = {{"Encode", "Decode"}, {"Encode", "Decode"}, {"Pretty", "Minify"}, {"", ""}, {"→ Date", "→ Sec"}, {"", ""}, {"", ""}, {"", ""}};
// 결과 글. 비면 틀린 입력(입력이 빈 것은 부른 쪽이 가린다). dir = 위 DEV_DIR 의 첫째·둘째
std::string devConv(int tool, int dir, const std::string& raw) {
  const std::string& in = raw;
  switch (tool) {
  case 0: { if (dir == 0) return b64enc(in); std::string o; if (!b64dec(in, o) || !validUtf8(o)) return ""; return o; }
  case 1: { std::string o; if (dir == 0) { for (unsigned char ch : in) { if (isalnum(ch) || strchr("-_.~", ch)) o += char(ch); else { char b[4]; snprintf(b, 4, "%%%02X", ch); o += b; } } return o; }
    for (size_t i = 0; i < in.size(); i++) { if (in[i] == '%') { if (i + 2 >= in.size() || !isxdigit((unsigned char)in[i + 1]) || !isxdigit((unsigned char)in[i + 2])) return ""; o += char(strtol(in.substr(i + 1, 2).c_str(), nullptr, 16)); i += 2; } else o += in[i]; }
    return validUtf8(o) ? o : ""; }
  case 2: { auto j = nlohmann::json::parse(in, nullptr, false); if (j.is_discarded()) return ""; return j.dump(dir == 0 ? 2 : -1, ' ', false, nlohmann::json::error_handler_t::replace); }
  case 3: return in.empty() ? "" : sha256(in);
  case 4: { std::string s = trimS(in); long long v; using namespace std::chrono;
    auto fmt = [](long long t) { time_t tt = (time_t)t; struct tm k; gmtime_r(&tt, &k); char b[40]; strftime(b, 40, "%Y-%m-%d %H:%M:%S", &k); return std::string(b); };
    if (dir == 0) { if (!parseNum(s, v) || v < 0) return ""; bool ms = s.size() >= 13; long long t = ms ? v / 1000 : v; if (t > 253402300799LL) return ""; return (isEn() ? "Korea  " : "한국  ") + fmt(t + 9 * 3600) + "\nUTC   " + fmt(t); }
    int Y, M, D, h = 0, mi = 0, se = 0; int n = sscanf(s.c_str(), "%d-%d-%d %d:%d:%d", &Y, &M, &D, &h, &mi, &se); if (n < 3 || Y < 1970 || Y > 9999 || h > 23 || mi > 59 || se > 59) return "";
    if (!std::chrono::year_month_day{std::chrono::year{Y}, std::chrono::month(M), std::chrono::day(D)}.ok()) return "";
    long long loc = daysFromCivil(Y, M, D) * 86400 + h * 3600 + mi * 60 + se; return isEn() ? "As Korea time\n" + std::to_string(loc - 9 * 3600) + "\n(milliseconds " + std::to_string((loc - 9 * 3600) * 1000) + ")" : "한국 시각 기준\n" + std::to_string(loc - 9 * 3600) + "\n(밀리초 " + std::to_string((loc - 9 * 3600) * 1000) + ")"; }
  case 5: { long long v; if (!parseNum(in, v)) return ""; return isEn() ? "Decimal  " + std::to_string(v) + "\nHex  " + toBase(v, 16, "0x") + "\nBinary  " + toBase(v, 2, "0b") + "\nOctal  " + toBase(v, 8, "0o") : "10진  " + std::to_string(v) + "\n16진  " + toBase(v, 16, "0x") + "\n2진  " + toBase(v, 2, "0b") + "\n8진  " + toBase(v, 8, "0o"); }
  case 6: { int r, g, b; if (!devColor(in, r, g, b)) return ""; double rf = r / 255.0, gf = g / 255.0, bf = b / 255.0, mx = std::max({rf, gf, bf}), mn = std::min({rf, gf, bf}), l = (mx + mn) / 2, d = mx - mn, hh = 0, ss = 0;
    if (d > 0) { ss = d / (1 - std::abs(2 * l - 1)); hh = mx == rf ? std::fmod((gf - bf) / d, 6) : mx == gf ? (bf - rf) / d + 2 : (rf - gf) / d + 4; hh *= 60; if (hh < 0) hh += 360; }
    char b2[160]; snprintf(b2, sizeof b2, "#%02X%02X%02X\nrgb(%d, %d, %d)\nhsl(%d, %d%%, %d%%)", r, g, b, r, g, b, int(std::lround(hh)), int(std::lround(ss * 100)), int(std::lround(l * 100))); return b2; }
  }
  return "";
}
static std::string uuid4() { unsigned char r[16]; FILE* f = fopen("/dev/urandom", "rb"); if (!f || fread(r, 1, 16, f) != 16) for (auto& x : r) x = rand(); if (f) fclose(f); r[6] = (r[6] & 0x0f) | 0x40; r[8] = (r[8] & 0x3f) | 0x80;
  char b[40]; snprintf(b, 40, "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x", r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10], r[11], r[12], r[13], r[14], r[15]); return b; }
static Field dvf; static int dvTool = 0, dvDir = 0; static std::string dvId;
static void drawDev(Ui& u, cairo_t* c, const Box& b) {
  double y = header(u, c, b, tr("개발 도구", "Developer tools"), ""), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12, lw = (w - 16) * 0.6, rx = x + lw + 16, rw = w - lw - 16; Ui* up = &u;
  if (dvId.empty()) { dvId = uuid4(); dvf.mode = ENG; }
  bool gen = dvTool == 7, hasDir = DEV_DIR[dvTool][0][0]; double ly = y;
  dvf.max = 600; dvf.ph = isEn() ? DEV_HINT_EN[dvTool] : DEV_HINT[dvTool]; dvf.go = tr("완료", "Done"); dvf.enter = [up] { kbHide(*up); };
  if (!gen) { field(u, c, dvf, x, ly, lw, ROW_H(), 16.5, 12, false, A); ly += ROW_H() + 12; } // 입력칸 56
  if (hasDir) { ly += seg(u, c, x, ly, std::min(lw, 260.0), BTN2_H(), {(isEn() ? DEV_DIR_EN : DEV_DIR)[dvTool][0], (isEn() ? DEV_DIR_EN : DEV_DIR)[dvTool][1]}, dvDir, "dvd", [](int i) { dvDir = i; }) + 12; }
  std::string in = dvf.text(), out; bool bad = false, empty = !gen && in.empty();
  if (gen) out = dvId; else if (!empty) { out = devConv(dvTool, dvDir, in); bad = out.empty(); }
  double oh = std::max(40.0, bot - ly - (gen ? BTN_H() + 8 : 0)); surface(c, x, ly, lw, oh, 14, A);
  scrollBegin(u, c, "dv", x, ly, lw, oh);
  if (empty) text(c, tr("결과", "Result"), x + 16, ly + 14, 15, 500, INK2); // 빈 결과 칸엔 이름표만(위 칸의 안내 글과 설명 문장이 겹쳤다)
  else if (bad) text(c, dvTool == 2 ? tr("JSON 모양이 맞지 않아요.", "That isn't valid JSON.") : dvTool == 3 ? "" : tr("이 입력은 바꿀 수 없어요.", "Can't convert this input."), x + 16, ly + 14, 14, 400, INK2, lw - 32);
  else {
    double ty = ly + 14; if (dvTool == 6) { int r, g, bl; if (devColor(in, r, g, bl)) { rr(c, x + 16, ty, lw - 32, 34, 10); cairo_set_source_rgb(c, r / 255.0, g / 255.0, bl / 255.0); cairo_fill(c); ty += 34 + 12; } }
    double th = text(c, out, x + 16, ty, gen ? 16.5 : 15, gen || dvTool == 3 ? 500 : 400, INK, lw - 32, PANGO_ALIGN_LEFT, 1.4); scrollEnd(u, c, "dv", ty - ly + th + 14); }
  if (empty || bad) scrollEnd(u, c, "dv", 60);
  double rh = ROW_H(); double ry0 = y; scrollBegin(u, c, "dvl", rx, ry0, rw, bot - ry0); listBg(c, rx, ry0, rw, rh * 8);
  for (int i = 0; i < 8; i++) {
    double ry = ry0 + i * rh; if (i) sep(c, rx, ry, rw); bool me = i == dvTool; std::string id = "dvt" + std::to_string(i); rowPress(u, c, id, rx, ry, rw, rh);
    line(c, (isEn() ? DEV_NAME_EN : DEV_NAME)[i], rx + 16, ry + rh / 2, rw - 32, 16.5, me ? 600 : 400, me ? ACC : INK); int j = i; // 목록 줄 56, 글 16.5
    hit(u, rx, ry, rw, rh, id, [j] { dvTool = j; dvDir = 0; dvf.h.clear(); dvf.mode = ENG; if (j == 7) dvId = uuid4(); });
  }
  scrollEnd(u, c, "dvl", rh * 8);
  if (gen) btn(u, c, x + lw / 2 - std::min(lw, 240.0) / 2, bot - BTN_H(), std::min(lw, 240.0), BTN_H(), "dvnew", tr("새로 만들기", "Generate new"), true, [] { dvId = uuid4(); }, A);
}
