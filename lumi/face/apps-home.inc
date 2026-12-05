// ---- 스마트홈(Home Assistant): 방마다 기기 칸 둘씩. 칸을 누르면 켜고 끈다(밝기·온도·커튼은 칸 안에서). 연결은 폰에서(QR -> 주소·토큰). 서버 /api/home, 설명 ../srv/home.mjs · docs/SMART-HOME.md
static json hm; static double hmAt = -99, hmMsgAt = -9; static bool hmBusy = false, hmLink = false, hmDemo = false, hmFresh = false; static std::string hmMsg;
static void hmLoad(bool fresh = false) { if (hmBusy) return; hmBusy = true; hmAt = now(); bool en = isEn();
  bg([fresh, en] { Http r = http("GET", std::string("/api/home?lang=") + (en ? "en" : "ko") + (fresh ? "&fresh=1" : "")); json j; try { j = json::parse(r.body); } catch (...) {}
    later([r, j] { hmBusy = false; if (r.code == 200 && j.is_object()) hm = j; else if (!hm.is_object() || !hm.value("linked", false)) hm = json{{"linked", true}, {"error", friendly(r)}, {"items", json::array()}, {"scenes", json::array()}}; }); }); }
static void hmSay(const std::string& s) { hmMsg = s; hmMsgAt = now(); }
static void hmDo(const std::string& id, const std::string& what, double v = -1e9) { // 화면은 먼저 바꾸고(칸에서) 서버에 알린다. 안 되면 머리글에 한 줄로 알리고 목록을 다시 읽는다
  json b = {{"id", id}, {"do", what}, {"lang", isEn() ? "en" : "ko"}}; if (v > -1e8) b["v"] = v; std::string s = b.dump(-1, ' ', false, json::error_handler_t::replace);
  bg([s] { Http r = http("POST", "/api/home", s); json j; try { j = json::parse(r.body); } catch (...) {}
    later([r, j] { if (r.code != 200) hmSay(j.is_object() && j.contains("error") && j["error"].is_string() ? j["error"].get<std::string>() : friendly(r)); hmAt = now() - 4.2; }); }); }
static void hmUnlink(Ui& u) { alert(u, {tr("스마트홈 연결을 끊을까요?", "Unlink smart home?"), tr("주소와 토큰을 로봇에서 지워요.", "Removes the address and token from the robot."), tr("끊기", "Unlink"), true, nullptr, [] {
  hm = json{{"linked", false}}; bg([] { http("POST", "/api/home", "{\"unlink\":true}"); later([] { hmAt = -99; }); }); }}); }
static std::string hmNum(double v) { char s[16]; snprintf(s, 16, std::abs(v - std::round(v)) < 0.05 ? "%.0f" : "%.1f", v); return s; }
static const char* hmIcon(const std::string& k) {
  return k == "light" ? "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" : k == "climate" ? "M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0zM12 9v6"
    : k == "cover" ? "M4 4h16M6 4v15M18 4v15M6 9h12M6 14h12M4 19h16" : k == "fan" ? "O12 12 9O12 12 2M12 10V5M13.7 13l4.3 2.5M10.3 13L6 15.5" : k == "humidifier" ? "M12 3.5c3.5 4.2 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0c0-3 2-5.8 5.5-10z"
    : k == "vacuum" ? "O12 12 9O12 12 3M12 3v3" : "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"; }
static void homeTile(Ui& u, cairo_t* c, double x, double y, double w, double h, size_t i) {
  json& e = hm["items"][i]; std::string id = e.value("id", ""), kind = e.value("kind", ""), tid = "hm" + id; bool ok = e.value("ok", false), on = ok && e.value("on", false), cover = kind == "cover";
  surface(c, x, y, w, h, 14, A, on ? SELC : pressed(u, tid) ? TILE2 : SURF); // 켜진 기기 = 흰 칸(색은 스위치의 주황 하나)
  { Col ik = on ? INK : INK2; ik.a *= A * (ok ? 1 : .55); icon(c, hmIcon(kind), x + 14, y + 10, 22, ik, 1.8); }
  double r1 = y + 24, r2 = y + h - 26, nw = w - 46 - (ok && !cover ? 74 : 14);
  bool nowT = ok && kind == "climate" && e.contains("temp") && e["temp"].is_number() && e.contains("cur") && e["cur"].is_number(); // 지금 온도는 이름 줄 오른쪽에: 둘째 줄에 "설정 − 24° +" 와 나란히 두면 맞춘 온도와 섞여 보였다(8·9차)
  if (nowT) { std::string cur = tr("지금 ", "Now ") + hmNum(e["cur"].get<double>()) + "°"; double tw = std::min(textW(c, cur, 15, 400) + 10, nw - 60); line(c, cur, x + 46 + nw - tw, r1, tw, 15, 400, INK2, true); nw -= tw; }
  line(c, e.value("name", ""), x + 46, r1, nw, 16.5, 600, ok ? INK : INK2);
  auto st = [&](const std::string& s, double rw) { line(c, s, x + 46, r2, rw, 15, 400, INK2); }; // 상태 글 15
  if (!ok) { st(tr("응답 없음", "Offline"), w - 60); return; }
  auto at = [id, i]() -> json* { if (!hm.is_object() || !hm.contains("items") || i >= hm["items"].size()) return nullptr; json& e = hm["items"][i]; return e.value("id", "") == id ? &e : nullptr; }; // 그 사이 목록이 바뀌었으면 안 건드린다
  auto step = [&](double sx, const std::string& sid, const char* ic, std::function<void()> f) { surface(c, sx, r2 - 22, 52, 44, 11, A, pressed(u, sid) ? TILE2 : on ? SURF : TRACK); icon(c, ic, sx + 15, r2 - 11, 22, INK, 2); hit(u, sx - 2, r2 - 25, 56, 50, sid, f); }; // 온도 ± 52x44, 누름 56x50 /* 36x26 은 엄지로 누르기 작았다: 커튼의 [열기]와 같은 높이 30 */
  if (!cover) { auto flip = [id, at] { json* e = at(); if (!e) return; bool on = e->value("on", false); (*e)["on"] = !on; hmDo(id, on ? "off" : "on"); };
    bool ctl = (kind == "light" && on && e.value("dim", false)) || (kind == "climate" && e.contains("temp") && e["temp"].is_number()); // 둘째 줄에 막대·단추가 있으면 칸 누름은 첫 줄만(겹치지 않게)
    hit(u, x, y, w - 72, ctl ? r2 - 22 - y : h, tid, flip); toggle(u, c, x + w - 66, r1, on, "tg" + tid, flip); } // 스위치만이 아니라 이름 쪽을 눌러도 켜고 끈다(스위치만 누르게 하면 과녁이 작다)
  if (kind == "light") {
    if (on && e.value("dim", false)) { int bri = e.value("bri", 50);
      slider(u, c, x + 46, r2, w - 46 - 90, bri / 100.0, "sl" + tid, [id, at](double v, bool fin) { json* e = at(); if (!e) return; int p = std::max(1, int(std::lround(v * 100))); (*e)["bri"] = p; if (fin) hmDo(id, "bri", p); else hmAt = now(); }); // 끄는 동안엔 목록을 새로 읽지 않는다(손잡이가 튄다)
      line(c, std::to_string(bri) + "%", x + w - 62, r2, 48, 15, 500, INK2, true); }
    else st(on ? tr("켜짐", "On") : tr("꺼짐", "Off"), w - 60);
  } else if (kind == "climate") {
    bool hasT = e.contains("temp") && e["temp"].is_number(); std::string cur = e.contains("cur") && e["cur"].is_number() ? tr("지금 ", "Now ") + hmNum(e["cur"].get<double>()) + "°" : on ? tr("켜짐", "On") : tr("꺼짐", "Off");
    if (!hasT) st(cur, w - 60); else if (!nowT) line(c, cur, x + 222, r2, w - 238, 15, 400, INK2, true); // 맞춘 온도(− 24° +)는 이름 아래 왼쪽에. 지금 온도를 모르면 켜짐·꺼짐을 오른쪽 끝에
    if (hasT) { double t = e["temp"].get<double>(), bx = x + 46 + 52 + 8 + 50 + 8 + 0; line(c, tr("설정", "Set"), x + 14, r2, 34, 15, 500, INK2); /* 24° 가 맞춘 온도인지 지금 온도인지 셋이 헷갈렸다 */
      auto mv = [id, at](int d) { json* e = at(); if (!e) return; double t = e->value("temp", 24.0) + d * e->value("step", 1.0); t = std::max(e->value("min", 16.0), std::min(e->value("max", 30.0), t)); (*e)["temp"] = t; hmDo(id, "temp", t); };
      step(bx, "tp" + tid, "M12 6v12M6 12h12", [mv] { mv(1); }); line(c, hmNum(t) + "°", bx - 58, r2, 50, 16.5, 600, INK, true); step(bx - 58 - 52, "tm" + tid, "M6 12h12", [mv] { mv(-1); }); }
  } else if (cover) {
    bool mv = e.value("moving", false); int pos = e.contains("pos") && e["pos"].is_number() ? int(std::lround(e["pos"].get<double>())) : -1;
    std::string o = tr("열기", "Open"), cl = tr("닫기", "Close"), sp = tr("멈춤", "Stop"); double wc = pillW(c, cl, 44, 12), wo = pillW(c, mv ? sp : o, 44, 12), bx = x + w - 14 - wc; // 열기·닫기 높이 44
    st(mv ? tr("움직이는 중", "Moving") : !on ? tr("닫힘", "Closed") : pos > 0 && pos < 100 ? (isEn() ? "Open " : "열림 ") + std::to_string(pos) + "%" : tr("열림", "Open"), bx - 8 - wo - x - 54);
    pill(u, c, bx, r2 - 22, 44, cl, "cc" + tid, false, [id, at] { if (json* e = at()) (*e)["on"] = false; hmDo(id, "close"); }, 12);
    if (mv) pill(u, c, bx - 8 - wo, r2 - 22, 44, sp, "cs" + tid, false, [id] { hmDo(id, "stop"); }, 12); else pill(u, c, bx - 8 - wo, r2 - 22, 44, o, "co" + tid, false, [id, at] { if (json* e = at()) (*e)["on"] = true; hmDo(id, "open"); }, 12);
  } else st(kind == "vacuum" ? (on ? tr("청소 중", "Cleaning") : tr("쉬는 중", "Docked")) : on ? tr("켜짐", "On") : tr("꺼짐", "Off"), w - 60);
}
static void homeLinkOff();
static void homeLinkPane(Ui& u, cairo_t* c, double x, double y, double w, double h) { // QR: 폰에서 주소·토큰을 넣는다(화면 키보드로 긴 토큰을 칠 수는 없다)
  Ui* up = &u; if (!hmDemo && share.is_object() && share.value("on", false) && now() - shareAt > 1) { shareAt = now(); sharePoll(u); }
  std::string url = share.is_object() ? share.value("url", "") : "", err = share.is_object() ? share.value("error", "") : ""; bool on = share.is_object() && share.value("on", false) && !url.empty(); if (on) url += "/home";
  double s = std::min(220.0, h - 24), tx = x + s + 40, tw = w - s - 40, yy = y + 4;
  rr(c, x + 4, y + 4, s + 16, s + 16, 12); src(c, on ? hex(0xffffff) : SURF, A); cairo_fill(c); if (on) qrDraw(c, url, x + 12, y + 12, s, QRINK);
  yy += text(c, !err.empty() ? err : !share.is_object() ? tr("켜는 중…", "Turning on…") : on ? tr("폰 카메라로 찍기", "Scan with your phone") : tr("닫혔어요", "Closed"), tx, yy, 16, 600, INK, tw, PANGO_ALIGN_LEFT, 1.35) + 10;
  if (on) { yy += text(c, tr("폰 화면에서 이어서 연결해요", "Finish linking on your phone"), tx, yy, 15, 400, INK2, tw, PANGO_ALIGN_LEFT, 1.45) + 6; /* "Home Assistant 주소와 토큰"·긴 주소 줄은 여섯이 벽으로 읽었다: 그 말은 폰 화면에서 한다. 주소엔 토큰이 들어 있어 화면에 안 적는다 */
    yy += text(c, tr("폰과 로봇이 같은 Wi‑Fi에 있어야 해요", "Your phone must be on the same Wi‑Fi"), tx, yy, 15, 400, INK2, tw, PANGO_ALIGN_LEFT, 1.45) + 6; }
  if (!on && share.is_object()) { pill(u, c, tx, yy + 4, BTN_H(), tr("다시 켜기", "Turn on again"), "hmon", true, [up] { shareOn(*up); }); yy += BTN_H() + 16; }
  { double cw = std::min(tw, 200.0); btn(u, c, tx, std::max(yy + 8, y + h - BTN_H() - 4), cw, BTN_H(), "hmcancel", tr("취소", "Cancel"), false, [] { homeLinkOff(); }, A); } // QR 220, 취소 56(‹ 말고도 화면에서 바로 닫는다)
}
static void homeLinkOff() { if (!hmLink) return; hmLink = false; if (hmDemo) { hmDemo = false; shareOpen = false; share = nullptr; } else shareOff(); }
static void drawHome(Ui& u, cairo_t* c, const Box& b) {
  Ui* up = &u; bool linked = hm.is_object() && hm.value("linked", false); std::string err = linked ? hm.value("error", "") : "";
  if (!hmDemo && !hmBusy && now() - hmAt > (hmLink ? 2 : 5)) { hmLoad(hmLink || hmFresh); hmFresh = false; } // 열려 있는 동안 5초마다(연결을 기다릴 땐 2초마다. 기기가 수천 개인 집에선 목록이 크다). 판을 연 첫 번은 새로 읽는다
  if (hmLink && linked && err.empty()) { homeLinkOff(); hmSay(tr("연결됐어요", "Linked")); }
  Acts acts; if (hmLink) { backF = [] { homeLinkOff(); }; backL = tr("스마트홈", "Smart home"); } /* 연결 화면에선 ‹ 가 앞 화면으로("닫기" 단추와 × 가 나란히 있어 닫는 곳이 둘이었다) */ else if (linked && !err.empty()) acts = {{tr("연결 끊기", "Unlink"), [up] { hmUnlink(*up); }}}; // 주소가 틀려 못 붙는 때에도 끊고 다시 할 수 있게
  double y = header(u, c, b, hmLink ? tr("연결하기", "Link") : tr("스마트홈", "Smart home"), now() - hmMsgAt < 3 ? hmMsg : "", acts), x = b.x + 12, w = b.w - 24, bot = b.y + b.h - 12; backF = nullptr;
  if (!hm.is_object()) { emptyBox(c, x, y, w, tr("불러오는 중…", "Loading…")); return; }
  if (!linked) { if (hmLink) return homeLinkPane(u, c, x, y, w, bot - y);
    emptyAct(tr("연결하기", "Link"), [up] { hmLink = true; shareOn(*up); }); emptyBox(c, x, y, w, tr("집의 불·에어컨·플러그를 여기서 켜고 꺼요. 집에 Home\u00a0Assistant가 있어야 해요", "Turn your lights, AC and plugs on and off here. Needs Home\u00a0Assistant at home")); return; }
  if (!err.empty()) { emptyAct(tr("다시 해 보기", "Try again"), [] { hmLoad(true); }); emptyBox(c, x, y, w, err); return; }
  json& items = hm["items"]; const json scenes = hm.value("scenes", json::array());
  if (!items.is_array() || (items.empty() && scenes.empty())) { emptyAct(tr("연결 끊기", "Unlink"), [up] { hmUnlink(*up); }); emptyBox(c, x, y, w, tr("Home Assistant에 켜고 끌 기기가 없어요", "No devices to control in Home Assistant")); return; }
  double th = grow(88), g = 12, tw = (w - g) / 2, yy = y, rh = ROW_H(), ph = 52; /* 기기 칸 grow(88)(셋째 줄까지), 장면 단추 52, 칸 사이 12 */ scrollBegin(u, c, "hm", x, y, w, bot - y);
  int nLight = 0, nOn = 0; for (auto& e : items) if (e.value("kind", "") == "light") { nLight++; if (e.value("on", false) && e.value("ok", true)) nOn++; }
  if (nLight || !scenes.empty()) { double px0 = x, px = px0; // 맨 위 한 줄: [불 모두 끄기] + 장면. 누르면 바로 실행(머리글을 따로 두면 기기 칸이 한 줄밖에 안 보였다)
    if (nLight) { std::string al = tr("불 모두 끄기", "All lights off"); px += pill(u, c, px, yy, ph, al, "hsall", false, [nOn] { if (!nOn) return hmSay(tr("켜진 불이 없어요", "No lights are on")); hmDo("all:light", "off"); for (auto& e : hm["items"]) if (e.value("kind", "") == "light") e["on"] = false; hmSay(isEn() ? "Turned off " + std::to_string(nOn) + (nOn == 1 ? " light" : " lights") : "불 " + std::to_string(nOn) + "개 껐어요"); }, 16) + 8; }
    for (auto& s : scenes) { std::string id = s.value("id", ""), nm = s.value("name", ""); double pw = pillW(c, nm, ph, 16); if (px > px0 && px + pw > x + w) { px = px0; yy += ph + 8; }
      pill(u, c, px, yy, ph, nm, "hs" + id, false, [id, nm] { hmDo(id, "run"); hmSay(isEn() ? "Started " + nm : nm + " 실행했어요"); }, 16); px += pw + 8; }
    yy += ph + 12; }
  bool anyArea = false; for (auto& e : items) if (!e.value("area", "").empty()) anyArea = true;
  std::string cur = "\x01"; int col = 0;
  for (size_t i = 0; i < items.size(); i++) { std::string ar = items[i].value("area", "");
    if (ar != cur) { if (col) { yy += th + g; col = 0; } cur = ar; if (anyArea) { if (i) yy += 6; yy += h3(c, ar.empty() ? tr("그 밖", "Other") : ar, x, yy); } } // 방마다 머리글(방을 안 나눈 집이면 머리글 없이)
    if (!col) { mark(yy, 1); mark(yy + th, 2); }
    if (yy + th >= u.clip0 && yy <= u.clip1) homeTile(u, c, x + col * (tw + g), yy, tw, th, i); // 밀려나 안 보이는 칸은 안 그림
    if (++col == 2) { col = 0; yy += th + g; } }
  if (col) yy += th + g;
  yy += 6; listBg(c, x, yy, w, rh); row(u, c, x, yy, w, rh, tr("연결 끊기", "Unlink"), hm.value("host", ""), "hmun", [up] { hmUnlink(*up); }, true, IC_UNLINK, 0, INK); yy += rh;
  scrollEnd(u, c, "hm", yy - y);
}
