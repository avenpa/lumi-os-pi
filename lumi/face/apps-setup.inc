// apps.cpp 가 그대로 끼워 넣는 조각: 설정(처음 설정과 같이 쓰는 조각 + 설정 판)
// ---- 설정 조각(처음 설정과 같이 쓴다)
static Field pq, fs, fw, sname, sbot, xkey; static json places; static bool placeBusy = false, placeOpen = false; static std::string placeMsg;
static void findPlace(Ui& u, const std::string& q) { // OSM Nominatim(한글 이름이 잘 찾아진다)
  if (q.empty() || placeBusy) return; placeBusy = true; placeMsg = tr("찾는 중…", "Searching…"); places = nullptr; std::string al = acceptLang(); // 결과 이름도 화면 언어로
  bg([q, al] { Http r = http("GET", "https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&accept-language=" + al + "&limit=5&q=" + enc(q)); json j; try { j = json::parse(r.body); } catch (...) {}
    later([j, r] { placeBusy = false; places = j.is_array() ? j : json::array(); placeMsg = !j.is_array() ? tr("찾지 못했어요", "Search failed") : j.empty() ? tr("못 찾았어요", "Nothing found") : ""; }); });
}
void placePane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a) {
  double oa = A; A = a; gU = &u; Ui* up = &u; pq.ph = tr("지역 이름 (예: 수원)", "Town or city"); pq.max = 40;
  int n = places.is_array() ? std::min<int>(4, places.size()) : 0; double rh = 42, tot = 38 + 10 + (n ? rh * n : placeMsg.empty() ? 0 : 50) + 4 + rh, yy = y + std::max(0.0, (h - tot) / 2);
  yy += addRow(u, c, x, yy, w, pq, tr("찾기", "Search"), [up] { pq.h.commit(); kbHide(*up); findPlace(*up, pq.text()); }) + 10;
  if (n) { listBg(c, x, yy, w, rh * n);
    for (int i = 0; i < n; i++) { json p = places[i]; double ry = yy + i * rh; if (i) sep(c, x, ry, w); std::string id = "pl" + std::to_string(i), name = p.value("name", pq.text()); rowPress(u, c, id, x, ry, w, rh);
      json ad = p.value("address", json::object()); std::string area; for (auto k : {"city", "town", "county", "borough", "state", "province"}) if (ad.contains(k) && ad[k].get<std::string>() != name && area.find(ad[k].get<std::string>()) == std::string::npos) area += (area.empty() ? "" : ", ") + ad[k].get<std::string>();
      line(c, name, x + 16, ry + rh / 2, w * 0.45, 14.5, 500, INK); line(c, area, x + w * 0.45 + 20, ry + rh / 2, w * 0.55 - 36, 12.5, 400, FAINT, true);
      hit(u, x, ry, w, rh, id, [up, p, name] { up->setup["loc"] = {{"name", name}, {"lat", std::round(atof(p.value("lat", "0").c_str()) * 1000) / 1000}, {"lon", std::round(atof(p.value("lon", "0").c_str()) * 1000) / 1000}};
        setupSave(*up); places = nullptr; pq.h.clear(); placeOpen = false; weather(*up, true); }); }
    yy += rh * n + 8;
  } else if (!placeMsg.empty()) { yy += text(c, placeMsg, x + 4, yy + 4, 13.5, 400, INK2, w - 8) + 14; }
  { double ry = yy + 4; listBg(c, x, ry, w, rh); Col ik = INK; ik.a *= A * .82; icon(c, IC_PIN, x + 14, ry + rh / 2 - 10, 20, ik, 1.7); // 지금 지역 = 고른 줄(옅은 "지금: 서울" 한 줄은 눈에 안 띄었다)
    std::string pn = loc(u).value("name", tr("서울", "Seoul")); double pnw = std::min(w * 0.5, textW(c, pn, 14.5, 600) + 2); line(c, pn, x + 46, ry + rh / 2, pnw, 14.5, 600, INK);
    if (wx.ok) { std::string ws = std::to_string(wx.t) + "° " + wx.d, w2 = std::to_string(wx.t) + "°"; double room = w - 46 - pnw - 12 - 44; // 지금 기온·날씨만(긴 문장이 "11° 이…"로 잘려 무슨 말인지 몰랐다, 14차). 자리가 모자라면 기온만
      if (textW(c, ws, 13, 400) > room) ws = w2; if (textW(c, ws, 13, 400) <= room) line(c, ws, x + w - 44 - room, ry + rh / 2, room, 13, 400, INK2, true); }
    icon(c, "M5 12.5l4.5 4.5L19 7.5", x + w - 36, ry + rh / 2 - 10, 20, INK, 2.2); }
  A = oa;
}
static void timeSync(Ui& u, Field& f, const char* k) { // 시각 칸: 다 쓰고 나가면 저장(틀리면 원래대로)
  f.mode = NUM; f.max = 5; f.ph = "00:00"; std::string v = u.setup.value(k, "");
  if (u.focus == &f) return; std::string hm = parseHm(f.text());
  if (!hm.empty() && hm != v) { u.setup[k] = hm; setupSave(u); v = hm; }
  if (f.text() != v) f.set(v);
}
// 먼저 말 걸기(setup.talk): need 필요할 때만(기본) · often 자주 · rare 거의 안 함 -> 서버 혼자 생각하기(/api/think)가 말할지 정한다
static const char* TALKS_EN[][2] = {{"Only when needed", "Events, important mail, finished tasks"}, {"Often", "Check-ins and suggestions too"}, {"Rarely", "Alarms and task results only"}}; // 영어 이름·풀이(TALKS 와 같은 차례). 풀이는 문장 말고 명사 몇 개로
static const char* TALKS[][3] = {{"need", "필요할 때만", "일정, 중요한 메일, 맡긴 일 결과"}, {"often", "자주", "인사와 권하는 말도"}, {"rare", "거의 안 함", "알람과 맡긴 일 결과만"}};
void talkPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a) {
  double oa = A; A = a; gU = &u; Ui* up = &u; std::string cur = u.setup.value("talk", "need"); double ch[3], rhs[3], tot = 0, pad = 28;
  for (int i = 0; i < 3; i++) { Txt t1(c, isEn() ? TALKS_EN[i][0] : TALKS[i][1], 16.5, cur == TALKS[i][0] ? 700 : 500, -0.01, w - 64), t2(c, isEn() ? TALKS_EN[i][1] : TALKS[i][2], 15, 400, -0.01, w - 32, PANGO_ALIGN_LEFT, 1.4); ch[i] = t1.h + 4 + t2.h; }
  for (int k = 0; k < 2; k++) { tot = 0; for (int i = 0; i < 3; i++) { rhs[i] = std::max(k ? ROW_H() : grow(84), ch[i] + pad); tot += rhs[i]; } if (tot <= h + 1) break; pad = 18; } // 줄 높이는 제 글에 맞춘다(글자를 키우거나 설명이 두 줄이면 그 줄만 높다). 다 안 들어가면 줄 안 여백을 줄여 보고, 그래도 넘치면 밀어서 본다
  bool sc = tot > h + 1; if (sc) scrollBegin(u, c, "tkp", x, y, w, h); /* 작은 화면에 큰 글자: 아래 [다음] 단추를 덮지 않게 */
  double ry = y + std::max(0.0, (h - tot) / 2); listBg(c, x, ry, w, tot);
  for (int i = 0; i < 3; ry += rhs[i], i++) { double rh = rhs[i]; std::string id = std::string("tk") + TALKS[i][0]; if (cur == TALKS[i][0]) { cairo_save(c); rr(c, x, y + std::max(0.0, (h - tot) / 2), w, tot, 14); cairo_clip(c); cairo_rectangle(c, x, ry, w, rh); src(c, TILE2, A); cairo_fill(c); cairo_restore(c); } if (i) sep(c, x, ry, w); rowPress(u, c, id, x, ry, w, rh); // 고른 줄 = 한 톤 어두운 칸 + 굵은 글 + 체크(언어 칸과 같은 표시)
    { Txt t1(c, isEn() ? TALKS_EN[i][0] : TALKS[i][1], 16.5, cur == TALKS[i][0] ? 700 : 500, -0.01, w - 64), t2(c, isEn() ? TALKS_EN[i][1] : TALKS[i][2], 15, 400, -0.01, w - 32, PANGO_ALIGN_LEFT, 1.4); double y0 = ry + (rh - ch[i]) / 2; // 이름 + 풀이를 줄 한가운데에
      if (cur == TALKS[i][0]) icon(c, "M5 12.5l4.5 4.5L19 7.5", x + w - 42, y0 + (t1.h - 26) / 2, 26, INK, 2.6); // 체크는 이름 줄 오른쪽 끝
      t1.draw(c, x + 16, y0, INK, A); t2.draw(c, x + 16, y0 + t1.h + 4, INK2, A); }
    std::string v = TALKS[i][0]; hit(u, x, ry, w, rh, id, [up, v] { up->setup["talk"] = v; setupSave(*up); }); }
  if (sc) scrollEnd(u, c, "tkp", tot);
  A = oa;
}
static int adminSet = -1; static Field xadm, xadm2, xclr; // 관리자 비밀번호(sudo): -1 확인 중 · 0 없음 · 1 있음 · -2 이 OS 버전엔 없음(server 501)
static bool waAsked = false;
static void adminLoad() { bg([] { Http r = http("GET", "/api/admin"); json j; try { j = json::parse(r.body); } catch (...) {} later([r, j] { adminSet = r.code == 200 && j.is_object() ? int(j.value("set", false)) : r.code == 0 || (r.code >= 500 && r.code != 501) ? -1 : -2; if (adminSet == -1) waAsked = false; }); }); } // 서버에 못 닿았으면 "없는 OS"로 굳히지 않고 조금 뒤 다시 묻는다
bool adminReady() { static double at = -100; if (!waAsked && now() - at > 5) { waAsked = true; at = now(); adminLoad(); } return adminSet == 1; }
static bool admBusy = false; static std::string admMsg; // 비밀번호 보내는 중(서버가 화면을 누르고 있는지 root 도우미로 확인할 때까지 최대 30초) · 실패한 까닭 한 줄
bool adminBusy() { return admBusy; }
static bool adminSubmit(Ui& u) { // 두 칸이 같고 6자 이상이면 보낸다. 보냈으면 true(칸은 결과가 올 때까지 둔다)
  Ui* up = &u; if (admBusy) return false; xadm.h.commit(); xadm2.h.commit(); std::string p = xadm.text();
  if (p.size() < 6) { admMsg = tr("6자 이상으로 해 주세요", "Use at least 6 characters"); kbHide(u); return false; } // 자판을 내려야 한 줄이 보인다
  if (p != xadm2.text()) { admMsg = tr("두 칸이 서로 달라요", "The two entries don't match"); kbHide(u); return false; }
  admMsg.clear(); admBusy = true; kbHide(u);
  bg([up, p] { Http r = http("POST", "/api/admin", json{{"pw", p}}.dump(-1, ' ', false, json::error_handler_t::replace)); later([up, r] { admBusy = false;
    if (r.code == 200) { adminSet = 1; xadm.h.clear(); xadm2.h.clear(); editing = nullptr; admMsg.clear(); say(*up, tr("관리자 비밀번호를 정했어요.", "Admin password is set."), "happy"); }
    else { admMsg = friendly(r); if (r.code == 409) adminLoad(); } }); }); // 409 = 그새 누가 정했다: 다시 물어 "정함"으로
  return true;
}
static void adminFields() { xadm.ph = tr("비밀번호", "Password"); xadm2.ph = tr("한 번 더", "Again"); static bool once = false; for (Field* f : {&xadm, &xadm2}) { f->secret = true; f->max = 64; if (!once) f->mode = ENG; } once = true; } // 자판 모드는 처음 한 번만: 그리는 판마다 ENG 로 되돌려서 123(숫자) 자판이 안 열렸다
static void adminWait(cairo_t* c, double x, double y, double w, double h) { // 기다리는 중: 돌아가는 고리 + 한 줄 안내(화면 어디를 눌러도 되니 이때는 다른 단추가 안 눌린다)
  double r = 11, cx = x + 16 + r, cy = y + h / 2, t = now() * 5; animUntil = now() + 0.1;
  bool hold = gU && gU->press == "admin-wait"; double hp = hold ? clamp01((now() - gU->pt0) / 3.0) : 0; // 누르는 동안 고리가 3초에 걸쳐 찬다(전엔 표시가 없어 언제 떼는지 몰랐다)
  cairo_save(c); cairo_set_line_width(c, 2.6); cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND); cairo_new_path(c);
  if (hold) { cairo_arc(c, cx, cy, r, 0, 2 * M_PI); src(c, TRACK, A); cairo_stroke(c); if (hp > 0.01) { cairo_arc(c, cx, cy, r, -M_PI / 2, -M_PI / 2 + 2 * M_PI * hp); src(c, ORG, A); cairo_stroke(c); } }
  else { src(c, INK, A); cairo_arc(c, cx, cy, r, t, t + 4.4); cairo_stroke(c); } cairo_restore(c);
  Txt m(c, hold ? (hp < 1 ? tr("그대로 누르고 있어요…", "Keep holding…") : tr("이제 떼도 돼요. 확인하는 중이에요", "You can let go. Checking…")) : tr("확인하려면 화면 아무 곳이나 3초쯤 누르고 있어 주세요", "To confirm, press and hold anywhere on the screen for about 3 seconds"), 16, 450, -0.01, w - 32 - r * 2 - 12, PANGO_ALIGN_LEFT, 1.45, true); m.draw(c, x + 16 + r * 2 + 12, y + (h - m.h) / 2, INK, A);
}
void adminPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a) { // 처음 설정: 관리자 비밀번호(터미널 sudo·앱 설치·로봇이 만든 프로그램에 필요한 것 깔기)
  double oa = A; A = a; gU = &u; adminReady(); Ui* up = &u;
  double rh = 54, yy = y + std::max(0.0, (h - rh) / 2);
  if (adminSet == 1) { listBg(c, x, yy, w, rh); icon(c, "M5 12.5l4.5 4.5L19 7.5", x + 16, yy + 16, 22, INK, 2.2); text(c, tr("관리자 비밀번호를 정했어요", "Admin password is set"), x + 48, yy + 17, 15.5, 500, INK); A = oa; return; }
  if (adminSet != 0) { std::string m = adminSet == -2 ? tr("이 기기에서는 정할 수 없어요", "Can't be set on this device") : tr("확인하는 중…", "Checking…");
    Txt t(c, m, 16.5, 400, -0.01, w - 8, PANGO_ALIGN_LEFT, 1.5, false, 13); double by = y + std::max(0.0, (h - t.h) / 2); t.draw(c, x + 4, by, INK2, A); A = oa; return; }
  if (admBusy) { double bh = 84, by = y + std::max(0.0, (h - bh) / 2); listBg(c, x, by, w, bh); adminWait(c, x, by, w, bh); A = oa; return; }
  adminFields(); xadm.go = tr("다음", "Next"); xadm.enter = [up] { focusOn(*up, &xadm2); }; xadm2.go = tr("정하기", "Set"); xadm2.enter = [up] { adminSubmit(*up); };
  double fh = u.focus ? 54 : 62, g = 10, bh = BTN2_H(); Txt em(c, admMsg, 14.5, 450, -0.01, w - 8, PANGO_ALIGN_LEFT, 1.4); double mh = admMsg.empty() ? 0 : em.h + 10;
  bool bt = fh * 2 + g + mh + 12 + bh <= h + 1; double tot = fh * 2 + g + mh + (bt ? 12 + bh : 0), fy = y + std::max(0.0, (h - tot) / 2); // 자판이 올라와 낮으면 단추는 빼고 자판의 [정하기] 글쇠로
  field(u, c, xadm, x, fy, w, fh, 21, 14, false, a); field(u, c, xadm2, x, fy + fh + g, w, fh, 21, 14, false, a);
  double ey = fy + fh * 2 + g + 6; if (mh) em.draw(c, x + 4, ey, RED, A);
  if (bt) btn(u, c, x, fy + fh * 2 + g + mh + 12, w, bh, "admset", tr("정하기", "Set password"), true, [up] { adminSubmit(*up); }, a);
  A = oa;
}
void sleepPane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a) {
  double oa = A; A = a; gU = &u; Ui* up = &u;
  if (!u.setup.contains("sleep") && !u.setup.contains("wake") && fs.text().empty() && fw.text().empty() && !u.focus) { fs.set("23:00"); fw.set("07:00"); } // 처음: 흔한 시각을 미리(빈 칸의 00:00 이 이미 적힌 값처럼 보여 눌러야 하는지 몰랐다)
  timeSync(u, fs, "sleep"); timeSync(u, fw, "wake");
  fs.go = tr("다음", "Next"); fs.enter = [up] { focusOn(*up, &fw); }; fw.go = tr("완료", "Done"); fw.enter = [up] { kbHide(*up); };
  double fh = u.focus ? 54 : 62, g = 14, yy = y + std::max(0.0, (h - fh * 2 - g - 30) / 2); bool hint = yy + fh * 2 + g + 28 <= y + h + 1; if (!hint) yy = y + std::max(0.0, (h - fh * 2 - g) / 2); // 이름 장과 같은 큰 칸 둘: 목록 줄 안의 칸은 칸으로 안 보였다(이름표처럼 읽혔다)
  for (int k = 0; k < 2; k++) { Field& f = k ? fw : fs; double fy = yy + k * (fh + g);
    std::string tv = f.text(); bool tok = tv.size() == 5 && tv[2] == ':' && atoi(tv.c_str()) < 24 && atoi(tv.c_str() + 3) < 60 && !g_h24; /* 칸은 24시간으로 치지만(누르면 숫자 그대로), 안 고를 땐 알람·시계처럼 오전/오후로 보여 준다. 전엔 "23:00" 옆에 "잘 때 오후 11시"를 같이 적어 한 값에 표기가 둘이었다(넷) */
    f.show = tok ? kt(tv) : ""; field(u, c, f, x, fy, w, fh, 21, 14, false, a);
    Txt lb(c, k ? tr("깰 때", "Wake up") : tr("잘 때", "Bedtime"), 15, 600); lb.draw(c, x + w - 16 - lb.w, fy + (fh - lb.h) / 2, INK2, A); }
  if (hint) text(c, tr("칸을 누르면 바꿀 수 있어요", "Tap a time to change it"), x + 4, yy + fh * 2 + g + 8, 15, 400, INK2);
  A = oa;
}
// 처음 설정을 말로(구글을 연결한 뒤, 받아쓰기는 그 계정의 AI 한도): 받아쓴 글을 지금 장에 넣고 확인 글을 돌려준다(빈 글 = 못 알아들음)
static std::string vTrim(std::string t) { // 앞뒤 빈칸·문장부호, 끝의 "이에요/예요/입니다/요" 를 뗀다
  auto sp = [](unsigned char ch) { return isspace(ch) || ch == '.' || ch == '!' || ch == '?' || ch == ',' || ch == '"' || ch == '\''; };
  while (!t.empty() && sp(t.back())) t.pop_back(); while (!t.empty() && sp(t[0])) t.erase(0, 1);
  for (const char* e : {"이에요", "예요", "입니다", "이요", "요"}) { std::string x = e; if (t.size() > x.size() + 2 && t.compare(t.size() - x.size(), x.size(), x) == 0) { t.erase(t.size() - x.size()); break; } }
  while (!t.empty() && isspace((unsigned char)t.back())) t.pop_back(); return t;
}
static std::string vAfter(const std::string& t, std::initializer_list<const char*> keys) { // "로봇 이름은 콩이" -> "콩이"
  for (const char* k : keys) { size_t i = t.find(k); if (i != std::string::npos) { std::string r = t.substr(i + strlen(k)); while (!r.empty() && isspace((unsigned char)r[0])) r.erase(0, 1); if (!r.empty()) return r; } } return t;
}
static std::vector<int> vTimes(std::string t) { // "밤 11시에 자고 아침 7시 반에 일어나" -> {23*60, 7*60+30}. 숫자 시각과 한 시~열두 시를 읽는다
  static const std::pair<const char*, const char*> KN[] = {{"열한", "11"}, {"열두", "12"}, {"열", "10"}, {"다섯", "5"}, {"여섯", "6"}, {"일곱", "7"}, {"여덟", "8"}, {"아홉", "9"}, {"한", "1"}, {"두", "2"}, {"세", "3"}, {"네", "4"}};
  for (auto& [k, v] : KN) for (size_t i; (i = t.find(std::string(k) + " 시")) != std::string::npos || (i = t.find(std::string(k) + "시")) != std::string::npos;) t.replace(i, strlen(k), v);
  std::string l = t; for (auto& ch : l) ch = tolower((unsigned char)ch);
  std::vector<int> out; size_t i = 0;
  while (i < l.size() && out.size() < 2) {
    if (!isdigit((unsigned char)l[i])) { i++; continue; }
    size_t j = i; int h = 0, m = 0; while (j < l.size() && isdigit((unsigned char)l[j])) h = h * 10 + (l[j++] - '0');
    std::string rest = l.substr(j, 24); bool unit = false;
    if (rest.rfind(":", 0) == 0 && j + 1 < l.size() && isdigit((unsigned char)l[j + 1])) { j++; while (j < l.size() && isdigit((unsigned char)l[j])) m = m * 10 + (l[j++] - '0'); unit = true; }
    else if (rest.rfind("시", 0) == 0 || rest.rfind(" 시", 0) == 0) { unit = true; j += rest.find("시") + strlen("시"); std::string r2 = l.substr(j, 16); size_t k = 0; while (k < r2.size() && isspace((unsigned char)r2[k])) k++;
      if (r2.compare(k, strlen("반"), "반") == 0) { m = 30; j += k + strlen("반"); } else if (k < r2.size() && isdigit((unsigned char)r2[k])) { size_t q = k; int mm = 0; while (q < r2.size() && isdigit((unsigned char)r2[q])) mm = mm * 10 + (r2[q++] - '0'); if (r2.compare(q, strlen("분"), "분") == 0 || r2.compare(q, strlen(" 분"), " 분") == 0) { m = mm; j += q; } } }
    else if (rest.rfind(" am", 0) == 0 || rest.rfind(" pm", 0) == 0 || rest.rfind("am", 0) == 0 || rest.rfind("pm", 0) == 0 || rest.rfind(" o'clock", 0) == 0) unit = true;
    if (!unit || h > 24 || m > 59) { i = j; continue; }
    std::string before = l.substr(i >= 12 ? i - 12 : 0, i >= 12 ? 12 : i), after = l.substr(j, 6);
    bool pm = before.find("오후") != std::string::npos || before.find("저녁") != std::string::npos || before.find("밤") != std::string::npos || after.find("pm") != std::string::npos || l.substr(j, 20).find("at night") == 1 || l.substr(j, 22).find("in the evening") == 1;
    bool am = before.find("오전") != std::string::npos || before.find("아침") != std::string::npos || before.find("새벽") != std::string::npos || after.find("am") != std::string::npos;
    if (pm && h < 12) h += 12; if (am && h == 12) h = 0; if (!pm && !am && out.empty() && h >= 6 && h <= 11) h += 12; // 첫 시각(잘 때)이 6~11시면 밤으로
    out.push_back((h % 24) * 60 + m); i = j;
  }
  return out;
}
std::string setupVoice(Ui& u, int step, const std::string& raw) {
  std::string t = vTrim(raw); if (t.empty()) return "";
  if (step == 3) { // 이름: 칸을 고른 쪽(없으면 빈 칸)에
    Field* f = u.focus == &u.name ? &u.name : u.focus == &u.botf ? &u.botf : u.botf.text().empty() ? &u.botf : &u.name;
    std::string v = vTrim(vAfter(t, {"이름은", "이름이", "이름", "name is", "call it", "call you", "call me", "i'm", "i am"})); if (v.empty() || v.size() > 40) return "";
    f->set(v); bool bot = f == &u.botf; u.setup[bot ? "bot" : "name"] = v; if (bot) botLabel(u); setupSave(u); if (bot && u.name.text().empty()) focusOn(u, &u.name);
    return (bot ? tr("로봇 이름: ", "Robot name: ") : tr("내 이름: ", "My name: ")) + v;
  }
  if (step == 4) { // 동네: 찾기
    std::string q = t; for (const char* e : {"에 살아", "에서 살아", "에 살고", "살아", "i live in ", "in "}) { size_t i = q.find(e); if (i != std::string::npos) { q = i ? q.substr(0, i) : q.substr(strlen(e)); break; } }
    q = vTrim(q); if (q.empty() || q.size() > 40) return ""; pq.set(q); kbHide(u); findPlace(u, q); return isEn() ? "Searching for \"" + q + "\"" : "‘" + q + "’ 찾는 중";
  }
  if (step == 5) { // 잘 때·깰 때
    auto ts = vTimes(raw); if (ts.empty()) return ""; auto hm = [](int v) { char b[8]; snprintf(b, 8, "%02d:%02d", v / 60, v % 60); return std::string(b); };
    bool wakeOnly = ts.size() == 1 && (u.focus == &fw || raw.find("일어나") != std::string::npos || raw.find("깨") != std::string::npos || raw.find("wake") != std::string::npos);
    if (ts.size() == 1 && wakeOnly && ts[0] >= 12 * 60 && raw.find("오후") == std::string::npos && raw.find("pm") == std::string::npos) ts[0] -= 12 * 60; // 깰 때 한 개면 아침으로
    if (wakeOnly) { u.setup["wake"] = hm(ts[0]); fw.set(hm(ts[0])); } else { u.setup["sleep"] = hm(ts[0]); fs.set(hm(ts[0])); if (ts.size() > 1) { u.setup["wake"] = hm(ts[1]); fw.set(hm(ts[1])); } }
    kbHide(u); setupSave(u);
    std::string m; if (!wakeOnly) m = tr("잘 때 ", "Bedtime ") + kt(u.setup.value("sleep", "")); if (wakeOnly || ts.size() > 1) m += std::string(m.empty() ? "" : " · ") + tr("깰 때 ", "Wake ") + kt(u.setup.value("wake", "")); return m;
  }
  if (step == 6) { // 먼저 말 걸기
    std::string l = t; for (auto& ch : l) ch = tolower((unsigned char)ch);
    int k = l.find("거의") != std::string::npos || l.find("조용") != std::string::npos || l.find("rare") != std::string::npos || l.find("quiet") != std::string::npos ? 2
          : l.find("자주") != std::string::npos || l.find("often") != std::string::npos || l.find("a lot") != std::string::npos || l.find("많이") != std::string::npos ? 1
          : l.find("필요") != std::string::npos || l.find("need") != std::string::npos || l.find("only") != std::string::npos ? 0 : -1;
    if (k < 0) return ""; u.setup["talk"] = TALKS[k][0]; setupSave(u); return isEn() ? TALKS_EN[k][0] : TALKS[k][1];
  }
  return "";
}
static void gstatSoon() { gAt = std::min(gAt, now() - 57); } // 곧 다시(3초 뒤)
// ---- 이용약관·개인정보처리방침 동의(srv/legal.mjs): 처음이거나 약관이 바뀌면(업데이트로 오든 www 에서 받아 오든) 쓰기 전에 무조건 다시. 서버 GET /api/terms 의 need 를 본다
// 동의는 서버가 남긴다(POST /api/terms {agree: 보인 버전} -> setup.json 의 terms·termsV·termsAt). 화면은 받은 값을 u.setup 에도 넣어 둔다(다음 setupSave 가 같은 값을 쓴다. 서버도 옛 사본이 지우지 않게 막는다)
static json TS; static double tsAt = -99; static bool tsBusy = false; // TS = 서버가 준 동의 상태 {need, version, date, first, terms, privacy}
static void termsLoad(Ui& u) {
  if (tsBusy) return; tsBusy = true; Ui* up = &u;
  bg([up] { Http r = http("GET", "/api/terms"); json j; try { j = json::parse(r.body); } catch (...) {} later([up, r, j] { tsBusy = false; tsAt = now(); if (r.code == 200 && j.is_object()) TS = j; }); });
}
bool termsNeed(Ui&) { return TS.is_object() && TS.value("need", false); }
static void termsAgree(Ui& u, std::function<void()> then) {
  Ui* up = &u; std::string v = TS.is_object() ? TS.value("version", "") : "";
  bg([up, v, then] {
    std::string ver = v; if (ver.empty()) { Http g = http("GET", "/api/terms"); try { ver = json::parse(g.body).value("version", ""); } catch (...) {} } // 아직 상태를 못 받았으면 먼저 받아서 그 버전으로
    Http r = http("POST", "/api/terms", json{{"agree", ver}}.dump()); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j, then] {
      tsAt = now(); if (j.is_object() && j.contains("need")) TS = j;
      if (r.code == 200 && j.is_object()) { up->setup["terms"] = true; up->setup["termsV"] = j.value("termsV", ""); up->setup["termsAt"] = j.value("termsAt", 0LL); if (then) then(); }
      else say(*up, friendly(r), "curious"); }); }); // 409 = 그 사이 또 바뀜: 새 글로 다시 보인다
}
// 구글 연결(QR) 앞의 동의: "만 14세 이상이며 이용약관·개인정보처리방침에 동의해요"(개인정보보호법 22조의2: 14세 미만은 보호자 동의가 필요한데 받지 않는다). 위 동의와 같은 것(누르면 지금 버전으로 남는다). 서버(gstatus)도 이게 있어야 QR 주소를 준다
static double termsAt = -99;
static bool termsOpen(Ui& u) { return termsNeed(u) || GI.value("needTerms", false) || (!TS.is_object() && !u.setup.value("terms", false)); } // 상태를 받기 전엔 옛 값(setup.terms)으로
static void termsBlock(Ui& u, cairo_t* c, double x, double y, double w, double h, double a) {
  double tw = std::min(w, 270.0), bh = BTN_H(), gp = 10;
  Txt t(c, tr("만 14세 이상이며 이용약관·개인정보처리방침에 동의해요", "I am 14 or older and agree to the Terms and Privacy Policy"), 15, 500, -0.01, tw, PANGO_ALIGN_CENTER, 1.45, true);
  Txt n(c, "avenpa.com/terms\navenpa.com/privacy/account", 12.5, 400, 0, tw, PANGO_ALIGN_CENTER, 1.4); // 로봇은 링크를 못 여니 주소만 적는다(문장의 차례대로 약관·개인정보처리방침: 글이 길어 이름을 또 달면 주소가 줄바꿈된다)
  double yy = y + std::max(0.0, (h - t.h - gp - n.h - 14 - bh) / 2); t.draw(c, x + (w - tw) / 2, yy, INK, A); yy += t.h + gp; n.draw(c, x + (w - tw) / 2, yy, INK2, A); yy += n.h + 14;
  double bw = std::min(w, std::max(190.0, tw * 0.8)); Ui* up = &u;
  btn(u, c, x + (w - bw) / 2, yy, bw, bh, "terms", tr("동의하고 QR 보기", "Agree and show QR"), true, [up] { termsAt = now(); termsAgree(*up, [] { gstatSoon(); }); }, a);
}
// 동의 판: 처음 설정이 끝난 뒤 동의가 필요하면(처음이거나 약관이 바뀜) 화면 전체를 덮는다. 뒤는 못 누른다. 알람이 울리는 판(끄기)·설정(Wi‑Fi·말)만 그 위로 열린다
// 제목 · 시행일 · QR(약관 전문, 폰으로) + 주소 · 동의 문장 · [설정] [동의]. 글 크기는 확인 창과 같은 것만(17.5·15·13.5·12.5)
void termsScene(Ui& u, bool first) { TS = json{{"need", true}, {"version", "2026-11-21"}, {"date", isEn() ? "21 November 2026" : "2026년 11월 21일"}, {"first", first}, {"terms", isEn() ? "https://www.avenpa.com/en/terms/" : "https://www.avenpa.com/terms/"}}; tsAt = 1e18; }
bool termsGateOn(Ui& u) { return u.setupOk && u.setup.is_object() && u.setup.value("done", false) && termsNeed(u) && u.card != "welcome" && u.card != "ring" && u.card != "setup"; }
static double tgOn = 0; // 동의 판이 보이는 정도(0~1)
bool termsGateBusy(Ui& u) { return termsGateOn(u) || tgOn > 0.001; } // 판이 떠 있거나 사라지는 중: 눈 둘레만 다시 그리는 길(ui.cpp calm)을 안 쓴다
void termsGate(Ui& u, cairo_t* c) {
  double want = termsGateOn(u) ? 1 : 0; tgOn = g_still ? want : approach(tgOn, want, 10, u.dt); if (tgOn < 0.01) { tgOn = 0; return; } double on = tgOn;
  double oa = A; A = on; Ui* up = &u; bool live = want > 0; const json& t = TS;
  src(c, hex(0, .72), A); cairo_paint(c); if (live) hit(u, 0, 0, u.W, u.H, "terms-bg", [] {}); // 뒤(얼굴·막대·판)는 어둡게 두고 못 누름(화면 전체 흐림은 매 프레임 CPU 가 커서 안 씀)
  bool first = t.value("first", false); double w = std::min(u.W - 48, 600.0);
  for (int pass = 0; pass < 2; pass++) { bool tight = pass == 1; // 작은 화면·큰 글자(800x480, 가장 큰 글자)에서 판이 화면 밖으로 나가면 간격·단추를 한 단계 줄여 다시 잰다
  double pad = tight ? 16 : 22, g = tight ? 10 : 16, tw = w - pad * 2;
  Txt ti(c, first ? tr("이용약관·개인정보처리방침", "Terms and Privacy Policy") : tr("이용약관·개인정보처리방침이 바뀌었어요", "The Terms and Privacy Policy have changed"), 17.5, 700, -0.02, tw, PANGO_ALIGN_LEFT);
  std::string d = t.value("date", ""); Txt dt(c, d.empty() ? "" : tr("시행일 ", "Effective ") + d, 13.5, 400, -0.01, tw, PANGO_ALIGN_LEFT);
  Txt se(c, first ? tr("만 14세 이상이며 이용약관·개인정보처리방침에 동의해요", "I am 14 or older and agree to the Terms and Privacy Policy") : tr("만 14세 이상이며 바뀐 이용약관·개인정보처리방침에 동의해요", "I am 14 or older and agree to the changed Terms and Privacy Policy"), 15, 500, -0.01, tw, PANGO_ALIGN_LEFT, 1.45);
  double bh = tight ? BTN2_H() : BTN_H(), rest = pad + ti.h + 4 + dt.h + g + g + se.h + g + 2 + bh + pad, qs = std::clamp(u.H - 32 - rest - 16, 72.0, 112.0); // 큰 글자·작은 화면: QR 을 먼저 줄인다
  std::string qr = t.value("terms", std::string(isEn() ? "https://www.avenpa.com/en/terms/" : "https://www.avenpa.com/terms/"));
  Txt qn(c, tr("폰 카메라로 찍으면 전문을 볼 수 있어요", "Scan with your phone to read them"), 13.5, 400, -0.01, tw - qs - 32, PANGO_ALIGN_LEFT, 1.45);
  Txt ad(c, "avenpa.com/terms\navenpa.com/privacy/account", 12.5, 400, 0, tw - qs - 32, PANGO_ALIGN_LEFT, 1.4);
  double qh = std::max(qs + 16, qn.h + 8 + ad.h), h = pad + ti.h + 4 + dt.h + g + qh + g + se.h + g + 2 + bh + pad;
  if (!tight && h > u.H - 16) continue;
  double x = (u.W - w) / 2, y = std::max(8.0, (u.H - h) / 2) + (1 - on) * 14;
  surface(c, x, y, w, h, 18, A, SELC); double yy = y + pad;
  ti.draw(c, x + pad, yy, INK, A); yy += ti.h + 4; dt.draw(c, x + pad, yy, INK2, A); yy += dt.h + g;
  rr(c, x + pad, yy, qs + 16, qs + 16, 12); src(c, QRBG, A); cairo_fill(c); qrDraw(c, qr, x + pad + 8, yy + 8, qs, QRINK);
  { double tx = x + pad + qs + 32, ty = yy + std::max(0.0, (qs + 16 - qn.h - 8 - ad.h) / 2); qn.draw(c, tx, ty, INK2, A); ad.draw(c, tx, ty + qn.h + 8, INK2, A); }
  yy += qh + g; se.draw(c, x + pad, yy, INK, A); yy += se.h + g + 2;
  double okw = std::max(140.0, textW(c, tr("동의", "Agree"), 16.5, 600) + 56), sw = std::max(110.0, textW(c, tr("설정", "Settings"), 16.5, 550) + 44), bx = x + w - pad - okw;
  if (live) { btn(u, c, bx - 10 - sw, yy, sw, bh, "tg:set", tr("설정", "Settings"), false, [up] { open(*up, "setup"); }, A); // Wi‑Fi·말(언어)·글자 크기: 동의 전에도
    btn(u, c, bx, yy, okw, bh, "tg:ok", tr("동의", "Agree"), true, [up] { termsAgree(*up, nullptr); }, A); }
  else { btn(u, c, bx - 10 - sw, yy, sw, bh, "", tr("설정", "Settings"), false, nullptr, A * 0.4); btn(u, c, bx, yy, okw, bh, "", tr("동의", "Agree"), true, nullptr, A * 0.4); } // 사라지는 동안: 그리기만(누를 곳 없음)
  break; }
  A = oa;
}
void googlePane(Ui& u, cairo_t* c, double x, double y, double w, double h, double a, bool small) {
  double oa = A; A = a; gU = &u; Ui* up = &u; static bool again = false; if (now() - gAt > 3) gstatSoon();
  std::string url = GI.value("url", ""), qr = GI.value("link", url.empty() ? "" : url + "/?google"); bool showQr = !qr.empty() && (G.empty() || again); // link: 짝 코드가 붙은 중계 주소(실기기)
  bool needTerms = termsOpen(u) && (G.empty() || again); if (needTerms) showQr = false; // 동의 전엔 QR 을 안 그린다
  double s = std::min(small ? 130.0 : 116.0, h - 60), yy = y;
  if (small && needTerms) { termsBlock(u, c, x, y, w, h, a); A = oa; return; }
  if (small) { // 처음 설정: QR + 한 줄
    double tw = std::min(w, 250.0); Txt t(c, !G.empty() ? (isEn() ? "Connected: " + G : G + " 연결됨") : showQr ? tr("폰 카메라로 찍어 로그인해요.\n비밀번호는 로봇에 남지 않아요.", "Scan with your phone to sign in.\nThe robot never saves your password.") : now() - termsAt < 8 ? tr("QR 만드는 중…", "Preparing the QR…") : tr("기기 서버에 닿지 못했어요", "Couldn't reach the device server"), 14, !G.empty() ? 600 : 400, -0.01, tw, PANGO_ALIGN_CENTER, 1.45);
    if (showQr) s = std::max(84.0, std::min(s, h - 36 - t.h)); yy = y + std::max(0.0, (h - (showQr ? s + 28 : 0) - t.h) / 2) + (showQr ? 8 : 0); // 설명이 세 줄이 돼도(큰 글자) 아래 단추에 닿지 않게 QR 을 그만큼 줄인다
    if (showQr) { rr(c, x + (w - s) / 2 - 8, yy - 8, s + 16, s + 16, 12); src(c, QRBG, A); cairo_fill(c); qrDraw(c, qr, x + (w - s) / 2, yy, s, QRINK); yy += s + 20; }
    t.draw(c, x + (w - tw) / 2, yy, !G.empty() ? ACC : INK2, A);
    A = oa; return;
  }
  double rh = 44; listBg(c, x, yy, w, rh); row(u, c, x, yy, w, rh, tr("계정", "Account"), G.empty() ? tr("연결 전", "Not linked") : G, "", nullptr, false, IC_USER); yy += rh + 12;
  if (!G.empty()) { listBg(c, x, yy, w, rh * 2); row(u, c, x, yy, w, rh, again ? tr("QR 닫기", "Close QR") : tr("다시 연결", "Link again"), "", "gre", [] { again = !again; }, false, IC_LINK, 0, ACC); sep(c, x, yy + rh, w);
    row(u, c, x, yy + rh, w, rh, tr("연결 끊기", "Unlink"), "", "goff", [up] { alert(*up, {tr("구글 연결을 끊을까요?", "Unlink Google?"), tr("구글에 있는 것은 그대로예요.", "Nothing in Google is deleted."), tr("끊기", "Unlink"), true, nullptr, [up] {
      bg([up] { Http r = http("POST", "/api/google/off", ""); later([up, r] { say(*up, r.code == 200 ? tr("구글 연결을 끊었어요.", "Google unlinked.") : friendly(r), r.code == 200 ? "neutral" : "sad"); gstatSoon(); }); }); }}); }, false, IC_UNLINK, 0, INK);
    yy += rh * 2 + 12; }
  if (needTerms) { double th = std::max(0.0, y + h - yy); if (th > 0) termsBlock(u, c, x, yy, w, th, a); A = oa; return; }
  if (showQr && yy + s < y + h + 1) { rr(c, x, yy, s + 16, s + 16, 12); src(c, QRBG, A); cairo_fill(c); qrDraw(c, qr, x + 8, yy + 8, s, QRINK);
    text(c, tr("폰 카메라로 찍어 로그인해요.\n비밀번호는 로봇에 남지 않아요.", "Scan with your phone to sign in.\nThe robot never saves your password."), x + s + 32, yy + 10, 13.5, 400, INK2, w - s - 36, PANGO_ALIGN_LEFT, 1.5); }
  A = oa;
}

// ---- 설정: 첫 화면은 칸 모음(아이콘·이름·지금 값), 누르면 그 페이지로(‹ 설정). 값은 줄을 눌러 고치고, 지우는 일은 아래에서 올라오는 창으로 한 번 더. 바꾸면 바로 저장
static const char* FONTS[][2] = {{"작게", "Small"}, {"보통", "Default"}, {"크게", "Large"}, {"아주 크게", "Extra large"}}; static const double FONTK[] = {0.92, 1.08, 1.16, 1.25}; // setup.font(0~3, 기본 1) -> 글자 배율
static const int OFFS[] = {1, 5, 10, 30, 0}; // setup.off: 얼굴만 있을 때 화면을 끄기까지(분, 기본 10). 0 = 안 끔(벽 패널·가게 카운터)
static std::string stab; static json upd, dev; static bool updBusy = false; static std::string updMsg; static Field es, ew;
static void prefs(Ui& u) { // 소리·밝기·눈 색
  { double c[3]; eyeColor(u.setup.contains("eye") && u.setup["eye"].is_string() ? u.setup["eye"].get<std::string>() : "", c); FACEEYE = Col{c[0], c[1], c[2], 1}; } // 빈 화면의 작은 얼굴도 같은 색
  Voice::vol = u.setup.value("vol", 100) / 100.0; int b = u.setup.value("bri", 100); Ui* up = &u;
  bg([up, b] { Http r = http("POST", "/api/bri", json{{"v", b}}.dump(-1, ' ', false, json::error_handler_t::replace)); later([up, r, b] { up->bri = r.code == 200 ? 1 : b / 100.0; }); }); // 진짜 백라이트가 없으면 어둡게 칠해서
}
static bool updNew(); static bool upAsk = false; // [지금 확인]을 눌러서 읽는 중: 답이 오면 까닭을 말로도(아래 작은 글만 바뀌어 "눌러도 아무 일 없다"였다)
static void upLoad() { bg([] { Http r = http("GET", "/api/update"); json j; try { j = json::parse(r.body); } catch (...) {} later([j] { upd = j.is_object() ? j : json{{"error", tr("기기 서버에 닿지 못했어요", "Couldn't reach the device server")}};
  if (upAsk && gU) { upAsk = false; json l = upd.value("latest", json::object()); std::string e = upd.contains("error") && upd.value("version", "").empty() ? upd.value("error", "") : l.is_object() && l.contains("error") ? l.value("error", "") : ""; if (!e.empty()) say(*gU, e, "curious"); else if (!updNew()) say(*gU, tr("최신 버전이에요.", "You're up to date."), "happy"); } }); }); }
static void devLoad() { bg([] { Http r = http("GET", "/api/dev"); json j; try { j = json::parse(r.body); } catch (...) {} later([j] { dev = j.is_object() ? j : json{{"error", tr("기기 서버에 닿지 못했어요", "Couldn't reach the device server")}}; }); }); }
static void devPost(Ui& u, json o, const std::string& ok) { Ui* up = &u; bg([up, o, ok] { Http r = http("POST", "/api/dev", o.dump(-1, ' ', false, json::error_handler_t::replace)); later([up, r, ok] { say(*up, r.code == 200 ? ok : friendly(r), r.code == 200 ? "happy" : "sad"); devLoad(); }); }); }
struct Tab { const char *id, *name, *ic; unsigned col; };
static const Tab TABS[] = { // 설정 분류: 일반 · 대화 · 화면 · 소리·알림 · 기능 · 보안 · 정보
  {"gen", "일반", "O12 12 3O12 12 8M12 2v3M12 19v3M2 12h3M19 12h3", 0x7c7f86}, {"talk", "대화", "M4 5h16v11H10l-5 4v-4H4z", 0x7c7f86}, {"av", "화면", "R3 4 18 13 2.5M8 21h8M12 17v4", 0xf2304f},
  {"snd", "소리·알림", "M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7", 0xf2304f}, {"more", "기능", "R4 4 7 7 2R13 4 7 7 2R4 13 7 7 2R13 13 7 7 2", 0x7c7f86},
  {"safe", "보안", "M12 3l7.5 3v5.5c0 4.6-3.2 8-7.5 9.5-4.3-1.5-7.5-4.9-7.5-9.5V6z", 0x7c7f86}, {"about", "정보", "O12 12 9M12 11v5.5M12 7.5v.01", 0x7c7f86},
  // 분류 안의 페이지(‹ 는 그 분류로: tabParent)
  {"net", "Wi‑Fi", "M2 9a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16a5 5 0 0 1 6 0M12 19.5v.01", 0x1f7ae0}, {"g", "구글 계정", "O12 12 9M12 12h5a5 5 0 1 1-1.5-3.6", 0xe5463a},
  {"up", "업데이트", "O12 12 9M12 7v9M8 12.5l4 4 4-4", 0x7c7f86}, {"dev", "개발자", "M5 7l5 5-5 5M13 18h6", 0x3a3a3c}, {"reset", "초기화", "M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4", 0x7c7f86},
  {"mem", "로봇의 기억", "M4 5h16v11H10l-5 4v-4H4z", 0xaf52de}, {"ai", "AI", "M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z", 0x7c7f86}, {"disk", "저장공간", "R3 5 18 14 3M3 13.5h18M7 16.5v.01M10.5 16.5v.01", 0x34c759},
};
static std::string tabParent(const std::string& t) { if (t == "net" || t == "g" || t == "up" || t == "dev" || t == "reset") return "safe"; if (t == "ai" || t == "disk") return "about"; if (t == "mem") return "talk"; if (t == "loc") return "gen"; return ""; }
// 기능 › 성능 모드·보드 불빛: 서버 /api/tune(root 도우미). 501 = 이 기기엔 없음 -> 그 줄을 안 그린다
static json tuneJ; static double tuneAt = -99;
static void tuneLoad() { if (now() - tuneAt < 10) return; tuneAt = now(); bg([] { Http r = http("GET", "/api/tune"); json j; try { j = json::parse(r.body); } catch (...) {} later([r, j] { tuneJ = r.code == 200 && j.is_object() ? j : json{{"error", r.code}}; }); }); }
static void tunePost(Ui& u, const std::string& k, const std::string& v) { Ui* up = &u; if (tuneJ.is_object()) tuneJ[k] = v; // 바로 보이게(실패하면 다시 읽는다)
  bg([up, k, v] { Http r = http("POST", "/api/tune", json{{"k", k}, {"v", v}}.dump()); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j] { if (r.code == 200 && j.is_object()) tuneJ = j; else { tuneAt = -99; say(*up, j.is_object() && j.contains("error") ? j.value("error", "") : tr("바꾸지 못했어요", "Could not change it"), "curious"); } }); }); }

static json aiu; static double aiuAt = -99; // 설정 › AI: 서버 /api/ai(이번 달 사용량·요금제). null = 받는 중
static void aiLoad(bool fresh = false) { if (!fresh && now() - aiuAt < 30) return; aiuAt = now(); bg([fresh] { Http r = http("GET", fresh ? "/api/ai?fresh=1" : "/api/ai"); json j; try { j = json::parse(r.body); } catch (...) {} later([j] { aiu = j.is_object() ? j : json::object({{"error", "unavailable"}}); }); }); }
static int aiPct() { if (!aiu.is_object() || !aiu.contains("limit")) return -1; double l = aiu.value("limit", 0.0); return l > 0 ? int(std::clamp(std::lround(aiu.value("used", 0.0) / l * 100), 0L, 100L)) : -1; }
static json mems, diary; // 로봇의 기억(server memory.json) · 생각 일기(thoughts.jsonl, 새것부터): null = 받는 중
static void memPost(Ui& u, const json& o) { Ui* up = &u; bg([up, o] { Http r = o.is_null() ? http("GET", "/api/memory") : http("POST", "/api/memory", o.dump(-1, ' ', false, json::error_handler_t::replace)); json j; try { j = json::parse(r.body); } catch (...) {}
  later([up, j, o] { mems = j.is_array() ? j : json::array(); if (o.is_object() && o.value("clear", false)) { up->hist.clear(); diary = json::array(); } }); }); }
static void diaryLoad() { bg([] { Http r = http("GET", "/api/thoughts"); json j; try { j = json::parse(r.body); } catch (...) {} later([j] { diary = j.is_array() ? j : json::array(); }); }); }
static std::string tabName(const Tab* t) { // 영어 이름(없으면 그대로)
  static const std::map<std::string, const char*> M = {{"g", "Google"}, {"gen", "General"}, {"talk", "Talking"}, {"av", "Screen"}, {"snd", "Sound & alerts"}, {"more", "Features"}, {"safe", "Security"}, {"about", "About"}, {"up", "Update"}, {"dev", "Developer"}, {"reset", "Reset"}, {"mem", "Memory"}, {"disk", "Storage"}, {"ai", "AI"}}; // 첫 화면 칸 이름과 같게(칸은 Update 인데 열면 Software update 였다)
  auto i = M.find(t->id); return isEn() && i != M.end() ? i->second : t->name; }
static const Tab* tabOf(const std::string& id) { for (auto& t : TABS) if (id == t.id) return &t; return nullptr; }
static void tabGo(Ui& u, const std::string& t) { // 페이지 옮기기: 쓰던 칸·알림·편집은 접는다
  stab = t; kbHide(u); editing = nullptr; alOn = false; u.sy["sp"] = 0; placeOpen = t == "loc"; if (!u.joining) { u.sel.clear(); u.selHide = false; u.netMsg.clear(); }
  if (t == "disk" || t == "about") sysAt = -99; if (t == "more") tuneAt = -99;
  if (t == "up" || t == "safe" || t == "about" || t.empty()) upLoad(); if (t == "dev") devLoad(); if (t == "mem") { mems = diary = nullptr; memPost(u, nullptr); diaryLoad(); } if (t == "dev" || t == "reset" || t == "safe") adminLoad();
}
int adminState() { return adminSet; }
void adminCheck() { adminLoad(); }
void setupTab(Ui& u, const std::string& t) { open(u, "setup"); tabGo(u, t); }
static std::string netName(Ui& u) { if (!u.net.is_object()) return ""; if (u.net.contains("error")) return tr("알 수 없음", "Unknown"); // 못 읽은 것을 "확인하는 중…"으로 두면 끝나지 않는 것처럼 보였다
  if (!u.net["conn"].is_object()) return tr("연결 전", "Not connected"); return u.net["conn"].value("type", "") == "wired" ? tr("유선", "Wired") : u.net["conn"].value("name", ""); }
static bool updNew() { json l = upd.is_object() ? upd.value("latest", json::object()) : json::object(); std::string nv = l.value("version", ""); return !nv.empty() && (l.value("newer", false) || l.value("fix", false)) && !l.value("bad", false); } // 옛 버전은 새 버전이 아니다(서버가 newer 로 알려 줌)
// 기기 상태 줄들. 저장공간 판(dev = false)에는 배터리만: "메모리 11% / 25.1 GB"·CPU 온도는 보통 사용자가 볼 일이 없어 개발자 판으로 옮겼다. 돌려줌 = 쓴 높이
static double sysRows(cairo_t* c, double px, double yy, double pw, double rh, bool dev) {
  if (!sys.is_object()) return 0; std::vector<std::pair<std::string, std::string>> L; char b1[48]; double y0 = yy; auto gb = [](double b) { char s[32]; snprintf(s, 32, b >= 1e9 ? "%.1f GB" : "%.0f MB", b >= 1e9 ? b / 1e9 : b / 1e6); return std::string(s); };
  if (dev && sys["mem"].is_number()) { snprintf(b1, 48, isEn() ? "%d%% of %s" : "%d%% / %s", int(std::lround(sys["mem"].get<double>() * 100)), gb(sys.value("memTotal", 0.0)).c_str()); L.push_back({tr("메모리", "RAM"), b1}); }
  if (dev && sys["temp"].is_number()) { snprintf(b1, 48, "%.1f°C", sys["temp"].get<double>()); L.push_back({tr("CPU 온도", "CPU temp"), b1}); }
  if (!dev && sys["battery"].is_number()) L.push_back({tr("배터리", "Battery"), std::to_string(int(sys["battery"].get<double>())) + "%"});
  if (L.empty()) return 0; yy += h3(c, tr("기기", "Device"), px, yy);
  listBg(c, px, yy, pw, rh * L.size()); for (size_t k = 0; k < L.size(); k++) { double r0 = yy + k * rh; if (k) sep(c, px, r0, pw); { Col ik = INK; ik.a *= A * .82; icon(c, L[k].first == tr("메모리", "RAM") ? IC_CHIP : L[k].first == tr("CPU 온도", "CPU temp") ? IC_TEMP : IC_BATT, px + 14, r0 + rh / 2 - 10, 20, ik, 1.7); } line(c, L[k].first, px + 46, r0 + rh / 2, 110, 15, 400, INK); line(c, L[k].second, px + 140, r0 + rh / 2, pw - 156, 15, 400, FAINT, true); }
  return yy + rh * L.size() + 12 - y0;
}
// 설정 잠금(가게·교실·아이 방): 켜 두면 설정 판을 열 때 관리자 비밀번호를 묻는다(새 비밀번호를 하나 더 만들지 않는다: 잊으면 SD 카드 ADMIN_HASH 로 되찾는 길이 이미 있다).
// 맞히면 설정 안에서 만지는 동안 열려 있고, 2분 동안 안 만지거나 얼굴로 돌아가면 다시 잠긴다. 화면 앞 사람을 막는 잠금이다(맞혀 보기 횟수는 root 도우미가 센다)
static double lockOpen = 0; static Field xlock; static bool lockBusy = false; static std::string lockMsg;
static bool setLocked(Ui& u) { return u.setup.is_object() && u.setup.value("lock", false) && now() > lockOpen; }
static void lockTry(Ui& u, const std::string& p) { Ui* up = &u; lockBusy = true; lockMsg.clear();
  bg([up, p] { Http r = http("POST", "/api/admin/check", json{{"pw", p}}.dump(-1, ' ', false, json::error_handler_t::replace)); json j; try { j = json::parse(r.body); } catch (...) {} later([up, r, j] { lockBusy = false;
    if (r.code == 200 || r.code == 501) { lockOpen = now() + 120; if (r.code == 501 || (j.is_object() && j.value("none", false))) { up->setup["lock"] = false; setupSave(*up); } } // 501: 확인할 수 없는 OS(옛 도우미) · none: 관리자 비밀번호가 없어졌다 -> 잠금을 푼다(주인이 못 들어오게 되지 않게)
    else lockMsg = friendly(r); }); }); }
static void lockPane(Ui& u, cairo_t* c, const Box& b) {
  Ui* up = &u; stab.clear(); double y = header(u, c, b, tr("설정", "Settings"), ""), x = b.x + 24, w = b.w - 48, bh = BTN_H(), by = b.y + b.h - 16 - bh;
  Txt t1(c, tr("설정이 잠겨 있어요", "Settings are locked"), 22, 600, -0.01, w, PANGO_ALIGN_CENTER), t2(c, lockMsg.empty() ? tr("관리자 비밀번호를 넣으면 열려요.", "Enter the admin password to open them.") : lockMsg, 15, 400, -0.01, w, PANGO_ALIGN_CENTER, 1.4);
  double yy = y + std::max(0.0, (by - 16 - y - (44 + 14 + t1.h + 8 + t2.h)) / 2);
  icon(c, IC_LOCK, b.x + b.w / 2 - 22, yy, 44, INK, 2); yy += 44 + 14; t1.draw(c, x, yy, INK, A); yy += t1.h + 8; t2.draw(c, x, yy, lockMsg.empty() ? INK2 : INK, A);
  btn(u, c, x, by, w, bh, "lkopen", lockBusy ? tr("확인하는 중…", "Checking…") : tr("열기", "Open"), !lockBusy, [up] { if (lockBusy) return;
    xlock.ph = tr("관리자 비밀번호", "Admin password"); xlock.secret = true; xlock.mode = ENG; xlock.max = 64;
    alert(*up, {tr("설정 열기", "Open settings"), tr("관리자 비밀번호를 넣어 주세요.", "Enter the admin password."), tr("열기", "Open"), false, &xlock, [up] { std::string p = xlock.text(); xlock.h.clear(); lockTry(*up, p); }}); }, A);
  alertDraw(u, c, b);
}
static void drawSetup(Ui& u, cairo_t* c, const Box& b) {
  if (setLocked(u)) return lockPane(u, c, b);
  Ui* up = &u; const Tab* T = tabOf(stab); bool loc_ = stab == "loc";
  if (loc_ && !placeOpen) { stab = "gen"; T = tabOf(stab); loc_ = false; } // 동네를 고르면 일반으로 돌아간다
  if (!stab.empty()) { std::string par = tabParent(loc_ ? "loc" : stab); backF = [up, par] { tabGo(*up, par); }; backL = par.empty() ? tr("설정", "Settings") : tabName(tabOf(par)); } // ‹ 는 그 분류로(보안 › Wi‑Fi 에서 ‹ = 보안)
  if (stab == "net" && (!u.sel.empty() || u.selHide)) { backF = [up] { up->sel.clear(); up->selHide = false; up->netMsg.clear(); kbHide(*up); }; backL = "Wi‑Fi"; } // 비밀번호 칸에서 ‹ 는 목록으로(설정 첫 화면으로 나가면 다시 들어와도 비밀번호 칸이 남아 있었다)
  Acts acts; if (stab == "mem") editAct(acts, mems.is_array() && !mems.empty());
  double y = header(u, c, b, loc_ ? tr("지역", "Location") : stab == "net" && u.selHide ? tr("숨긴 Wi‑Fi", "Hidden Wi‑Fi") : T ? tabName(T) : tr("설정", "Settings"), "", acts); backF = nullptr;
  double bot = b.y + b.h - 12, pw = b.w - 24, px = b.x + 12, ph = bot - y, yy = y, rh = ROW_H();
  if (stab.empty()) { // 첫 화면: 칸 모음. 맨 앞 넓은 칸 = 나(이름·지역 = 일반), 나머지는 한 칸씩. 마지막 줄은 남는 폭을 나눠 채운다
    netLoad(u); sysLoad(); std::string nm = u.setup.value("name", ""), bn = u.setup.value("bot", ""); bool spk = hwHas("speaker", true);
    struct Cell { const char* id; std::string name, val; int span; bool me; }; std::vector<Cell> cs; auto gb = [](double v) { char t[32]; snprintf(t, 32, v >= 1e9 ? "%.1f GB" : "%.0f MB", v >= 1e9 ? v / 1e9 : v / 1e6); return std::string(t); };
    // 분류 일곱(SETTINGS-SPEC): 일반(넓게) · 대화 · 화면 · 소리·알림(스피커가 있을 때) · 기능 · 보안 · 정보. 칸 아래 값은 그 안에서 가장 자주 보는 것 하나
    cs.push_back({"gen", tr("일반", "General"), (nm.empty() ? "" : nm + ", ") + loc(u).value("name", tr("서울", "Seoul")), 2, true});
    cs.push_back({"talk", tr("대화", "Talking"), u.setup.value("speech", "polite") == "casual" ? tr("반말", "Casual") : tr("존댓말", "Polite"), 1, false});
    cs.push_back({"av", tr("화면", "Screen"), (isEn() ? "Text: " : "글자 ") + std::string(FONTS[std::clamp(u.setup.value("font", 1), 0, 3)][isEn()]), 1, false});
    if (spk) cs.push_back({"snd", tr("소리·알림", "Sound & alerts"), std::to_string(u.setup.value("vol", 100)) + "%", 1, false}); // 스피커가 없는 기기엔 소리 칸이 없다
    cs.push_back({"more", tr("기능", "Features"), tr("스마트홈, 성능", "Smart home, speed"), 1, false});
    cs.push_back({"safe", tr("보안", "Security"), updNew() ? tr("새 버전", "New version") : netName(u).empty() ? tr("확인하는 중…", "Checking…") : "Wi‑Fi " + netName(u), 1, false});
    aiLoad(); { int pc = aiPct(); cs.push_back({"about", tr("정보", "About"), pc >= 0 ? (isEn() ? "AI " + std::to_string(pc) + "% used" : "AI " + std::to_string(pc) + "% 씀") : upd.is_object() && !upd.value("version", "").empty() ? "Lumi " + upd.value("version", "") : tr("버전, 부품", "Version, parts"), 1, false}); }
    // 한 줄에 여섯 칸까지 넣고 글을 11.5pt 까지 줄이던 것을 한 줄 세 칸 고정으로.
    // 글자 크기를 바꿔도 칸 수는 그대로, 칸 높이만 자란다. 이름·값은 줄이지 않고 두 줄까지 넘긴다. 넘치는 줄은 판을 밀어서 본다
    double x0 = b.x + 12, W = b.w - 24, g = GAP; const int cols = 3; int n = cs.size(), used = 0; for (auto& k : cs) used += k.span;
    if (used % cols) cs.back().span += cols - used % cols; // 마지막 줄이 비면 끝 칸이 채운다(소리 칸이 없는 기기)
    double cw1 = (W - g * (cols - 1)) / cols; std::vector<std::vector<int>> R(1); { int fill = 0; for (int i = 0; i < n; i++) { if (fill + cs[i].span > cols) { R.push_back({}); fill = 0; } R.back().push_back(i); fill += cs[i].span; } }
    auto tileW = [&](int span) { return cw1 * span + g * (span - 1); };
    std::vector<double> rowH; for (auto& r : R) { double h = grow(100); for (int i : r) { double tw = tileW(cs[i].span) - 28; Txt nt(c, cs[i].name, 16.5, 650, -0.01, tw); Txt vt(c, cs[i].val, 15, 400, -0.01, tw); h = std::max(h, 14 + 28 + 8 + nt.h + 3 + vt.h + 14); } rowH.push_back(h); }
    double tot = 0; for (double h : rowH) tot += h + g; tot -= g;
    scrollBegin(u, c, "sroot", x0, y, W, ph); double ty = y;
    for (size_t r = 0; r < R.size(); r++) { double th = rowH[r], tx = x0;
      for (int i : R[r]) { Cell* k = &cs[i]; const Tab* t = tabOf(k->id); std::string id = std::string("st") + k->id, tid = k->id; bool on = pressed(u, id); double tw = tileW(k->span);
        rr(c, tx, ty, tw, th, 18); src(c, on ? TILE2 : SURF, A); cairo_fill(c);
        icon(c, k->me ? "O12 8 4M4 20.5a8 8 0 0 1 16 0" : t ? t->ic : "M3.5 11.2L12 3.8l8.5 7.4M5.5 9.8V20h13V9.8M10 20v-5.5h4V20", tx + 14, ty + 14, 28, INK, 2.0); // 칸마다 같은 먹색 줄 그림
        if (tid == "safe" && updNew()) { cairo_arc(c, tx + tw - 20, ty + 22, 6, 0, 2 * M_PI); src(c, INK, A); cairo_fill(c); } // 새 버전: 먹색 점(주황은 켜짐·시작에만)
        Txt nt(c, k->name, 16.5, 650, -0.01, tw - 28); Txt vt(c, k->val, 15, 400, -0.01, tw - 28); double ny = ty + th - 14 - vt.h - 3 - nt.h; // 이름·값은 칸 아래에 붙여서(한 줄의 칸끼리 글 자리가 맞게)
        nt.draw(c, tx + 14, ny, INK, A); vt.draw(c, tx + 14, ny + nt.h + 3, INK2, A);
        hit(u, tx, ty, tw, th, id, [up, tid] { if (tid == "home") open(*up, "home"); else tabGo(*up, tid); }); tx += tw + g; }
      ty += th + g; }
    scrollEnd(u, c, "sroot", tot); return;
  }
  if (stab == "net") return netPane(u, c, px, y, pw, ph, A, true);
  if (stab == "g") { googlePane(u, c, px, y, pw, ph, A, false); return alertDraw(u, c, b); }
  if (loc_) return placePane(u, c, px, y, pw, 0, A); // 위에 붙여서(설정 페이지는 다 위부터)
  scrollBegin(u, c, "sp", px, y, pw, ph);
  if (stab == "gen") {
    yy += h3(c, "언어  Language", px, yy); { int sel = u.setup.value("lang", "ko") == "en" ? 1 : 0; // 화면 언어: 고르면 바로 바뀌고 저장된다. 맨 위(맨 아래에 있어 못 찾았다)
      yy += seg(u, c, px, yy, pw, 40, {"한국어", "English"}, sel, "slang", [up](int i) { langSet(*up, i ? "en" : "ko"); setupSave(*up); }) + 14; }
    std::string nm = u.setup.value("name", "");
    std::string bn = u.setup.value("bot", "");
    sbot.ph = tr("로봇 이름", "Robot name"); sbot.max = 20; sname.ph = tr("내 이름", "My name"); sname.max = 20; listBg(c, px, yy, pw, rh * 2); // 이름 둘은 한 묶음(줄마다 설명이 붙어 화면의 반이 설명이었다: 이름표로 충분하다)
    yy += editRow(u, c, px, yy, pw, tr("로봇 이름", "Robot name"), bn.empty() ? tr("정하지 않음", "Not set") : bn, sbot, [up] { std::string n = sbot.text(); up->setup["bot"] = n; up->botf.set(n); botLabel(*up); setupSave(*up); return true; }, nullptr, tr("수정", "Edit"), bn, IC_BOT); sep(c, px, yy, pw);
    yy += editRow(u, c, px, yy, pw, tr("내 이름", "My name"), nm.empty() ? tr("정하지 않음", "Not set") : nm, sname, [up] { std::string n = sname.text(); up->setup["name"] = n; up->name.set(n); setupSave(*up); return true; }, nullptr, tr("수정", "Edit"), nm, IC_ME); yy += 14;
    yy += h3(c, tr("날씨", "Weather"), px, yy); listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, tr("지역", "Location"), loc(u).value("name", tr("서울", "Seoul")), "sloc", [up] { places = nullptr; placeMsg.clear(); pq.h.clear(); tabGo(*up, "loc"); }, true, IC_PIN); yy += rh;
    yy += 12;
    yy += h3(c, tr("자는 시간", "Sleep"), px, yy); es.mode = ew.mode = NUM; es.max = ew.max = 5; es.ph = ew.ph = "23:00";
    auto timeSave = [up](Field& f, const char* k) { std::string hm = parseHm(f.text()); if (hm.empty()) { say(*up, tr("예: 23:00", "e.g. 23:00"), "curious"); return false; } up->setup[k] = hm; setupSave(*up); return true; };
    std::string sv = u.setup.value("sleep", ""), wv = u.setup.value("wake", ""); listBg(c, px, yy, pw, rh * 2);
    yy += editRow(u, c, px, yy, pw, tr("잘 때", "Bedtime"), sv.empty() ? tr("정하지 않음", "Not set") : kt(sv), es, [timeSave] { return timeSave(es, "sleep"); }, nullptr, tr("수정", "Edit"), sv, IC_MOON); sep(c, px, yy, pw);
    yy += editRow(u, c, px, yy, pw, tr("깰 때", "Wake up"), wv.empty() ? tr("정하지 않음", "Not set") : kt(wv), ew, [timeSave] { return timeSave(ew, "wake"); }, nullptr, tr("수정", "Edit"), wv, IC_SUN);
    yy += foot(c, u.setup.value("off", 10) == 0 ? tr("잘 시간엔 화면이 어두워져요.", "At bedtime the screen dims.") : tr("잘 시간엔 화면이 어두워지고, 안 만지면 1분 뒤 꺼져요.", "At bedtime the screen dims and turns off after 1 minute untouched."), px, yy, pw) - 12; // 하는 일이 화면 어디에도 없어 "밤에 저절로 어두워지는 게 없다"고 했다
  } else if (stab == "av") { // 화면과 글자: 글자 크기 · 밝기 · 움직임 줄이기 · 화면 끄는 시간 · 24시간 시계 · 사진 액자
    auto tg = [&](const std::string& label, const char* key, bool dflt, bool first, const char* ic) { if (!first) sep(c, px, yy, pw); bool v = u.setup.value(key, dflt); std::string k = key; { Col ik = INK; ik.a *= A * .82; icon(c, ic, px + 14, yy + rh / 2 - 10, 20, ik, 1.7); } line(c, label, px + 46, yy + rh / 2, pw - 126, 15, 400, INK);
      toggle(u, c, px + pw - 62, yy + rh / 2, v, std::string("sv") + key, [up, k, v] { up->setup[k] = !v; setupSave(*up); }); yy += rh; };
    yy += h3(c, tr("글자 크기", "Text size"), px, yy); { int sel = std::clamp(u.setup.value("font", 1), 0, 3);
      yy += seg(u, c, px, yy, pw, 40, {FONTS[0][isEn()], FONTS[1][isEn()], FONTS[2][isEn()], FONTS[3][isEn()]}, sel, "sfont", [up](int i) { up->setup["font"] = i; setupSave(*up); }) + 10; }
    yy += 14; // 설명 글은 뺐다(한 페이지에 글이 너무 많았다): 머리글 + 고르기로 충분
    yy += h3(c, tr("밝기와 움직임", "Brightness & motion"), px, yy); listBg(c, px, yy, pw, rh * 2); // 페이지 제목(Display)과 같은 머리글이 바로 아래 또 있었다
    icon(c, "O12 12 3M12 4v1M12 19v1M4 12h1M19 12h1", px + 14, yy + 12, 20, FAINT, 1.6); icon(c, "O12 12 4M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5", px + pw - 36, yy + 12, 20, FAINT, 1.6);
    slider(u, c, px + 46, yy + rh / 2, pw - 96, u.setup.value("bri", 100) / 100.0, "bri", [up](double v, bool fin) { up->setup["bri"] = std::max(10, int(std::lround(v * 100))); if (fin) { setupSave(*up); prefs(*up); } else if (up->bri < 1) up->bri = up->setup.value("bri", 100) / 100.0; });
    yy += rh; tg(tr("움직임 줄이기", "Reduce motion"), "calm", false, false, IC_MOTION);
    yy += 14;
    yy += h3(c, tr("안 만지면 화면 끄기", "Screen off when idle"), px, yy); { int cur = u.setup.value("off", 10), sel = 2; for (int i = 0; i < 5; i++) if (OFFS[i] == cur) sel = i;
      std::vector<std::string> ls; for (int m : OFFS) ls.push_back(m == 0 ? tr("안 끔", "Never") : isEn() ? std::to_string(m) + " min" : std::to_string(m) + "분");
      yy += seg(u, c, px, yy, pw, 40, ls, sel, "soff", [up](int i) { up->setup["off"] = OFFS[i]; setupSave(*up); }) + 10;
      if (cur == 0) yy += foot(c, tr("OLED 화면은 오래 켜 두면 자국이 남을 수 있어요.", "An OLED screen left on for a long time can get burn-in."), px, yy - 10, pw) - 10; }
    yy += 14;
    yy += h3(c, tr("시계와 액자", "Clock & photo frame"), px, yy); listBg(c, px, yy, pw, rh * 2); tg(tr("24시간으로 보기", "24-hour time"), "h24", false, true, IC_CLOCK); tg(tr("가만히 두면 사진 액자", "Photo frame when idle"), "frame", true, false, IC_IMG);
    yy += 14;
    if (!hwHas("speaker", true)) { bool sb = true; (void)sb; yy += foot(c, tr("스피커 없음", "No speaker"), px, yy, pw); }
  } else if (stab == "snd") { // 소리·알림: 크기 · 알람 소리(자막은 대화로)
    { char vb[16]; snprintf(vb, 16, "%d%%", u.setup.value("vol", 100)); Txt vt(c, vb, 13, 500); vt.draw(c, px + pw - 16 - vt.w, yy - (fsz(13) - 13) * .62, INK2, A); } // 지금 값(밀대 자리만으로는 몇인지 몰랐다)
    yy += h3(c, tr("소리 크기", "Volume"), px, yy); listBg(c, px, yy, pw, rh);
    icon(c, "M4 9v6h4l5 4V5L8 9z", px + 14, yy + 12, 20, FAINT, 1.6); icon(c, "M4 9v6h4l5 4V5L8 9zM16.5 8.5a5 5 0 0 1 0 7M19.5 5.5a9 9 0 0 1 0 13", px + pw - 36, yy + 12, 20, FAINT, 1.6);
    slider(u, c, px + 46, yy + rh / 2, pw - 96, u.setup.value("vol", 100) / 100.0, "vol", [up](double v, bool fin) { up->setup["vol"] = int(std::lround(v * 100)); Voice::vol = v; if (fin) { setupSave(*up); chime(tone(*up)); } }); yy += rh + 12;
    yy += h3(c, tr("알람 소리", "Alarm sound"), px, yy); static const std::pair<const char*, const char*> TN[] = {{"beep", "삐삐삐"}, {"bell", "종소리"}, {"soft", "부드럽게"}}, TN_EN[] = {{"beep", "Beeps"}, {"bell", "Bell"}, {"soft", "Soft"}}; listBg(c, px, yy, pw, rh * 3);
    for (int i = 0; i < 3; i++) { double ry = yy + i * rh; std::string k = TN[i].first, id = "tn" + k; if (i) sep(c, px, ry, pw); rowPress(u, c, id, px, ry, pw, rh); line(c, isEn() ? TN_EN[i].second : TN[i].second, px + 16, ry + rh / 2, pw - 80, 15, 400, INK);
      if (tone(u) == k) icon(c, I_CHECK, px + pw - 36, ry + 12, 20, INK, 2.4); hit(u, px, ry, pw, rh, id, [up, k] { up->setup["tone"] = k; setupSave(*up); chime(k); }); } // 고르면 들려 준다
    yy += rh * 3 + 12;
  } else if (stab == "talk") { // 대화(SETTINGS-SPEC): 말투 · 먼저 말 걸기 · 말로 답하는 언어 · 자막 · 로봇의 기억
    yy += h3(c, tr("말투", "Speech"), px, yy); { int sel = u.setup.value("speech", "polite") == "casual" ? 1 : 0;
      yy += seg(u, c, px, yy, pw, 40, {tr("존댓말", "Polite"), tr("반말", "Casual")}, sel, "sspeech", [up](int i) { up->setup["speech"] = i ? "casual" : "polite"; setupSave(*up); }) + 14; }
    yy += h3(c, tr("먼저 말 걸기", "Speaking first"), px, yy); { std::string cur = u.setup.value("talk", "need"); int sel = cur == "often" ? 1 : cur == "rare" ? 2 : 0;
      yy += seg(u, c, px, yy, pw, 40, {tr("필요할 때만", TALKS_EN[0][0]), tr("자주", TALKS_EN[1][0]), tr("거의 안 함", TALKS_EN[2][0])}, sel, "stalk", [up](int i) { up->setup["talk"] = TALKS[i][0]; setupSave(*up); }) + 6; yy += foot(c, isEn() ? TALKS_EN[sel][1] : TALKS[sel][2], px, yy, pw); }
    yy += 8; yy += h3(c, tr("말로 답하는 언어", "Spoken answers"), px, yy); { int sel = u.setup.value("dvoice", "auto") == "en" ? 1 : 0;
      yy += seg(u, c, px, yy, pw, 40, {tr("화면 언어대로", "Screen language"), "English"}, sel, "sdvoice", [up](int i) { up->setup["dvoice"] = i ? "en" : "auto"; setupSave(*up); }) + 14; }
    listBg(c, px, yy, pw, rh); { Col ik = INK; ik.a *= A * .82; icon(c, IC_CC, px + 14, yy + rh / 2 - 10, 20, ik, 1.7); } line(c, tr("말을 글로도 보기", "Show speech as text"), px + 46, yy + rh / 2, pw - 126, 15, 400, INK); bool sb = u.setup.value("sub", true);
    toggle(u, c, px + pw - 62, yy + rh / 2, sb, "ssub", [up, sb] { up->setup["sub"] = !sb; setupSave(*up); }); yy += rh;
    yy += 14;
    listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, tr("로봇의 기억", "Memory"), tr("기억, 일기", "Memories, diary"), "smem", [up] { tabGo(*up, "mem"); }, true, IC_CHAT); yy += rh + 14;
  } else if (stab == "more") { // 기능: 스마트홈 · 성능 모드 · 보드의 초록 불빛(성능·불빛은 root 도우미가 있는 기기만: /api/tune 이 501 이면 안 그린다)
    listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, tr("스마트홈", "Smart home"), tr("불, 에어컨, 커튼", "Lights, AC"), "shome", [up] { open(*up, "home"); }, true, "M3.5 11.2L12 3.8l8.5 7.4M5.5 9.8V20h13V9.8M10 20v-5.5h4V20"); yy += rh + 14;
    tuneLoad(); if (tuneJ.is_object() && !tuneJ.contains("error")) {
      yy += h3(c, tr("성능", "Performance"), px, yy); { std::string pm = tuneJ.value("power", "balanced"); int sel = pm == "performance" ? 0 : pm == "powersave" ? 2 : 1;
        yy += seg(u, c, px, yy, pw, 40, {tr("빠르게", "Fast"), tr("보통", "Balanced"), tr("절전", "Cool")}, sel, "spower", [up](int i) { tunePost(*up, "power", i == 0 ? "performance" : i == 2 ? "powersave" : "balanced"); }) + 6;
        yy += foot(c, sel == 0 ? tr("늘 가장 빠르게. 조금 더 따뜻해져요.", "Always full speed. A little warmer.") : sel == 2 ? tr("가장 느리고 시원해요.", "Slowest and coolest.") : tr("바쁠 때만 빨라져요.", "Speeds up only when busy."), px, yy, pw) - 6; }
      if (tuneJ.value("led", "none") != "none") { bool on = tuneJ.value("led", "on") != "off"; listBg(c, px, yy, pw, rh); { Col ik = INK; ik.a *= A * .82; icon(c, "O12 12 3.2M12 3v2M12 19v2M3 12h2M19 12h2", px + 14, yy + rh / 2 - 10, 20, ik, 1.7); }
        line(c, tr("보드의 초록 불빛", "Green light on the board"), px + 46, yy + rh / 2, pw - 126, 15, 400, INK); toggle(u, c, px + pw - 62, yy + rh / 2, on, "sled", [up, on] { tunePost(*up, "led", on ? "off" : "on"); }); yy += rh + 14; }
    }
  } else if (stab == "safe") { // 보안: Wi‑Fi · 구글 계정 · 설정 잠금 · 업데이트 · 개발자(관리자 비밀번호·SSH·터미널) · 초기화
    netLoad(u); listBg(c, px, yy, pw, rh * 2); row(u, c, px, yy, pw, rh, "Wi‑Fi", netName(u).empty() ? tr("확인하는 중…", "Checking…") : netName(u), "snet", [up] { tabGo(*up, "net"); }, true, tabOf("net")->ic); sep(c, px, yy + rh, pw);
    row(u, c, px, yy + rh, pw, rh, tr("구글 계정", "Google"), G.empty() ? tr("연결 전", "Not linked") : G, "sgl", [up] { tabGo(*up, "g"); }, true, tabOf("g")->ic); yy += rh * 2 + 14;
    yy += h3(c, tr("설정 잠금", "Settings lock"), px, yy); { bool lk = u.setup.value("lock", false); listBg(c, px, yy, pw, rh); { Col ik = INK; ik.a *= A * .82; icon(c, IC_LOCK, px + 14, yy + rh / 2 - 10, 20, ik, 1.7); } line(c, tr("설정 잠그기", "Lock settings"), px + 46, yy + rh / 2, pw - 126, 15, 400, INK);
      toggle(u, c, px + pw - 62, yy + rh / 2, lk, "slock", [up, lk] { if (lk) { up->setup["lock"] = false; setupSave(*up); return; }
        if (adminSet == -1) { adminLoad(); return say(*up, tr("관리자 비밀번호를 확인하는 중이에요. 잠시 뒤 다시 눌러 주세요.", "Checking the admin password. Tap again in a moment."), "curious"); }
        if (adminSet != 1) return say(*up, tr("먼저 관리자 비밀번호를 정해 주세요. 설정 › 보안 › 개발자에 있어요.", "Set an admin password first, in Settings › Security › Developer."), "curious");
        up->setup["lock"] = true; setupSave(*up); lockOpen = now() + 120; say(*up, tr("설정을 잠갔어요.", "Settings are locked."), "happy"); }); yy += rh;
      yy += foot(c, tr("켜 두면 설정을 열 때 관리자 비밀번호를 물어요.", "When on, opening Settings asks for the admin password."), px, yy, pw); }
    yy += 8; listBg(c, px, yy, pw, rh * 3);
    row(u, c, px, yy, pw, rh, tr("업데이트", "Update"), updNew() ? tr("새 버전", "New version") : upd.is_object() && !upd.value("version", "").empty() ? upd.value("version", "") : tr("버전 확인", "Check"), "supd", [up] { tabGo(*up, "up"); }, true, tabOf("up")->ic); sep(c, px, yy + rh, pw);
    row(u, c, px, yy + rh, pw, rh, tr("개발자", "Developer"), tr("관리자 비밀번호, 터미널, SSH", "Admin password, terminal, SSH"), "sdevl", [up] { tabGo(*up, "dev"); }, true, IC_TERM); sep(c, px, yy + rh * 2, pw);
    row(u, c, px, yy + rh * 2, pw, rh, tr("초기화", "Reset"), tr("처음 상태로", "Start over"), "srst", [up] { tabGo(*up, "reset"); }, true, IC_REDO); yy += rh * 3 + 14;
  } else if (stab == "about") { // 정보: 버전 · AI 사용량 · 저장공간 · 배터리(있으면)
    sysLoad(); aiLoad(); int pc = aiPct(); std::string st = aiu.is_object() ? aiu.value("state", "") : "";
    listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, tr("버전", "Version"), upd.is_object() && !upd.value("version", "").empty() ? "Lumi " + upd.value("version", "") : sys.is_object() && sys["version"].is_string() ? "Lumi " + sys.value("version", "") : "—", "", nullptr, false, IC_TAG); yy += rh + 14;
    listBg(c, px, yy, pw, rh * 2); row(u, c, px, yy, pw, rh, "AI", st == "login" ? tr("구글 연결 전", "Not linked") : pc >= 0 ? (isEn() ? std::to_string(pc) + "% used" : std::to_string(pc) + "% 씀") : st == "dev" ? tr("개발용", "Developer") : tr("사용량", "Usage"), "sail", [up] { tabGo(*up, "ai"); }, true, IC_AI); sep(c, px, yy + rh, pw);
    row(u, c, px, yy + rh, pw, rh, tr("저장공간", "Storage"), sys.is_object() && sys["disk"].is_object() ? tr("자세히", "Details") : "", "sdsk", [up] { tabGo(*up, "disk"); }, true, tabOf("disk")->ic); yy += rh * 2 + 14;
    yy += sysRows(c, px, yy, pw, rh, false);
  } else if (stab == "up") {
    sysLoad(); json l = upd.is_object() ? upd.value("latest", json::object()) : json::object(); bool uerr = upd.is_object() && upd.contains("error") && upd.value("version", "").empty(); std::string v = !upd.is_object() ? tr("확인하는 중…", "Checking…") : uerr ? (sys.is_object() && sys["version"].is_string() ? sys["version"].get<std::string>() : "-") : upd.value("version", "-");
    std::string nv = l.value("version", ""); bool nw = updNew();
    listBg(c, px, yy, pw, rh * 2); row(u, c, px, yy, pw, rh, tr("지금 버전", "Current version"), v, "", nullptr, false, IC_TAG); sep(c, px, yy + rh, pw); // 값 자리엔 값만(못 읽었으면 —, 까닭은 아래 한 줄)
    { static int n = 0; static double at = 0; hit(u, px, yy, pw, rh, "vtap", [up] { double t = now(); if (t - at > 2) n = 0; at = t; if (++n >= 5) { n = 0; tabGo(*up, "dev"); } }); } /* 버전 줄 다섯 번 = 개발자 판(예전 길: 설정 첫 화면에 칸이 다시 생겼다) */
    row(u, c, px, yy + rh, pw, rh, tr("새 버전", "New version"), !upd.is_object() || uerr || l.contains("error") ? tr("확인 전", "Not checked") : nw ? nv : l.value("bad", false) ? nv + tr(" (켜지지 않아 건너뜀)", " (skipped, wouldn't start)") : tr("최신이에요", "Up to date"), "", nullptr, false, IC_DOWN);
    yy += rh * 2 + 12;
    { std::string em = uerr ? upd.value("error", "") : l.contains("error") ? l.value("error", "") : ""; if (!em.empty()) yy += foot(c, em, px, yy - 12, pw) - 16; } // 까닭은 단추 위에(아래에 두면 둘째 줄이 화면 밖이라 잘린 글로 보였다)
    { std::string bl = updBusy ? tr("설치하는 중…", "Installing…") : nw ? tr("지금 설치", "Install now") : l.value("version", "").empty() ? tr("지금 확인", "Check now") : tr("다시 확인", "Check again"); double bw = pw; // 하는 일은 단추로(정보 줄과 같은 모양이라 누르는 것인 줄 몰랐다). 새 버전이 있을 때와 아직 확인 전일 때(이 화면에서 할 일이 그것뿐)만 먹색
      btn(u, c, px, yy, bw, BTN_H(), "ugo", bl, (nw || l.value("version", "").empty()) && !updBusy, [up, nw, nv] { if (updBusy) return; if (!nw) { upd = nullptr; upAsk = true; return upLoad(); } updBusy = true;
        bg([up, nv] { Http r = http("POST", "/api/update", ""); later([up, r, nv] { updBusy = false; if (r.code != 200) { say(*up, friendly(r), "sad"); return upLoad(); } say(*up, isEn() ? "Installed version " + nv + ". Hang on while I restart." : "새 버전 " + nv + "을 깔았어요. 다시 켜질 때까지 잠깐만요.", "happy"); }); }); }, A); } // 화면 프로그램도 새 버전으로 다시 켜진다(main.cpp)
    yy += BTN_H() + 14;
    bool au = u.setup.value("autoup", true); listBg(c, px, yy, pw, rh); { Col ik = INK; ik.a *= A * .82; icon(c, IC_SYNC, px + 14, yy + rh / 2 - 10, 20, ik, 1.7); } line(c, tr("잘 때 자동 업데이트", "Auto-update at bedtime"), px + 46, yy + rh / 2, pw - 126, 15, 400, INK);
    toggle(u, c, px + pw - 62, yy + rh / 2, au, "uauto", [up, au] { up->setup["autoup"] = !au; setupSave(*up); }); yy += rh;
    yy += 14;
  } else if (stab == "dev") {
    bool err = !dev.is_object() || dev.contains("error"), ssh = dev.is_object() && dev.value("ssh", false);
    listBg(c, px, yy, pw, rh * 3); // 터미널·개발 도구·기기 정보: 서랍에서 빼고 여기에 모았다
    row(u, c, px, yy, pw, rh, tr("터미널", "Terminal"), "", "dvterm", [up] { open(*up, "term"); }, true, IC_TERM); sep(c, px, yy + rh, pw);
    row(u, c, px, yy + rh, pw, rh, tr("개발 도구", "Developer tools"), "Base64, JSON, SHA-256", "dvtool", [up] { open(*up, "dev"); }, true, IC_BRACE); sep(c, px, yy + rh * 2, pw);
    row(u, c, px, yy + rh * 2, pw, rh, tr("기기 정보", "Device info"), "", "dvinfo", [up] { open(*up, "info"); }, true, IC_CHIP); yy += rh * 3 + 12;
    sysLoad(); yy += sysRows(c, px, yy, pw, rh, true);
    yy += h3(c, tr("원격 접속", "Remote access"), px, yy);
    listBg(c, px, yy, pw, rh * 2); { Col ik = INK; ik.a *= A * .82; icon(c, IC_LINK, px + 14, yy + rh / 2 - 10, 20, ik, 1.7); } line(c, "SSH", px + 46, yy + rh / 2, 120, 15, 400, INK); if (err) line(c, dev.is_object() ? "-" : tr("확인하는 중…", "Checking…"), px + pw - 136, yy + rh / 2, 120, 15, 400, FAINT, true); else toggle(u, c, px + pw - 62, yy + rh / 2, ssh, "xssh", [up, ssh] { // 켜기는 관리자 비밀번호로(root 도우미가 확인): 서버 권한만으로는 원격 접속을 못 연다
      if (ssh) return devPost(*up, {{"ssh", false}}, tr("SSH를 껐어요.", "SSH turned off."));
      if (adminSet != 1) return say(*up, tr("SSH는 관리자 비밀번호가 있어야 켤 수 있어요.", "SSH needs an admin password first."), "curious");
      xclr.ph = tr("관리자 비밀번호", "Admin password"); xclr.secret = true; xclr.mode = ENG; xclr.max = 64;
      alert(*up, {tr("SSH를 켤까요?", "Turn on SSH?"), tr("같은 Wi‑Fi에서 이 공개키로 들어올 수 있어요.", "Anyone with this key on the same Wi‑Fi can sign in."), tr("켜기", "Turn on"), false, &xclr, [up] {
        std::string p = xclr.text(); xclr.h.clear(); devPost(*up, {{"ssh", true}, {"pw", p}}, tr("SSH를 켰어요.", "SSH turned on.")); }}); });
    sep(c, px, yy + rh, pw); row(u, c, px, yy + rh, pw, rh, tr("주소", "Address"), !dev.is_object() ? tr("확인하는 중…", "Checking…") : err ? "-" : dev["ip"].is_string() ? "lumi@" + dev["ip"].get<std::string>() : tr("네트워크 없음", "No network"), "", nullptr, false, IC_GLOBE); yy += rh * 2;
    if (dev.is_object() && err) yy += foot(c, dev.value("error", ""), px, yy, pw); else yy += 12;
    yy += h3(c, tr("키", "Keys"), px, yy); bool hasKey = dev.is_object() && dev["key"].is_string(); std::string aiS = dev.is_object() && dev["ai"].is_string() ? dev["ai"].get<std::string>() : "";
    xkey.ph = "ssh-ed25519 …"; xkey.mode = ENG; xkey.max = 800;
    double gh = rh * 2; listBg(c, px, yy, pw, gh);
    yy += editRow(u, c, px, yy, pw, tr("SSH 공개키", "SSH public key"), hasKey ? dev["key"].get<std::string>() : tr("정하지 않음", "Not set"), xkey, [up] { devPost(*up, {{"key", xkey.text()}}, tr("공개키를 저장했어요.", "Public key saved.")); return true; }, nullptr, hasKey ? tr("바꾸기", "Change") : tr("넣기", "Add"), "", IC_KEY);
    sep(c, px, yy, pw); row(u, c, px, yy, pw, rh, "AI", aiS == "avenpa" ? tr("어벤파 AI", "Avenpa AI") : aiS == "dev" ? tr("시험용 게이트웨이", "Test gateway") : aiS == "login" ? tr("구글을 연결해 주세요", "Please link Google") : aiS == "blocked" ? tr("주소가 허용되지 않아요", "Address not allowed") : tr("확인하는 중…", "Checking…"), "", nullptr, false, IC_AI); yy += rh;
    yy += 12; yy += h3(c, tr("관리자 비밀번호", "Admin password"), px, yy);
    if (admBusy) { listBg(c, px, yy, pw, rh * 2); adminWait(c, px, yy, pw, rh * 2); yy += rh * 2; }
    else if (adminSet == 0) { adminFields(); listBg(c, px, yy, pw, editing == &xadm ? rh * 2 : rh); // 없을 때: 줄을 누르면 칸 둘(비밀번호·한 번 더)이 열린다
      yy += editRow(u, c, px, yy, pw, "sudo", tr("정하지 않음", "Not set"), xadm, [up] { adminSubmit(*up); return false; }, &xadm2, tr("정하기", "Set"), "", IC_LOCK); } // 보내는 동안엔 칸을 열어 둔 채(false), 성공하면 adminSubmit 이 닫는다
    else { listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, "sudo", adminSet == 1 ? tr("정함", "Set") : adminSet == -1 ? tr("확인하는 중…", "Checking…") : tr("이 OS 버전엔 없어요", "Not on this OS version"), "", nullptr, false, IC_LOCK); yy += rh; }
    if (!admMsg.empty() && adminSet == 0) yy += foot(c, admMsg, px, yy, pw);
    yy += foot(c, adminSet == 1 ? tr("SSH 켜기·sudo·설정 잠금에 써요", "Used for SSH, sudo and the settings lock") : tr("정할 때 화면을 3초쯤 눌러 확인해요. SD 카드 lumi.conf의 ADMIN_HASH로도 돼요", "Hold the screen for about 3 seconds to confirm. ADMIN_HASH in lumi.conf on the SD card also works"), px, yy, pw);
  } else if (stab == "reset") {
    listBg(c, px, yy, pw, rh);
    row(u, c, px, yy, pw, rh, tr("처음 설정 다시 하기", "Run setup again"), tr("이름, 지역, 자는 시간", "Name, location, sleep"), "rsetup", [up] { alert(*up, {tr("처음 설정을 다시 할까요?", "Redo first-time setup?"), tr("이름, 지역, 자는 시간을 지워요.", "Clears your name, location and sleep times."), tr("다시 하기", "Redo"), false, nullptr, [up] {
      for (const char* k : {"done", "name", "bot", "loc", "sleep", "wake", "talk"}) up->setup.erase(k); setupSave(*up); /* 처음 설정이 묻는 것만 지운다(안내 글대로). 글자 크기·소리·디데이·화면 언어는 남긴다: 전에는 설정을 통째로 비웠다 */ up->name.h.clear(); up->botf.h.clear(); botLabel(*up); weather(*up, true); up->step = 0; up->hello0 = up->t; open(*up, "welcome"); }}); }, false, IC_REDO, 0, ACC);
    yy += rh + 26; yy += h3(c, tr("되돌릴 수 없어요", "Can't be undone"), px, yy); listBg(c, px, yy, pw, rh); // 되돌릴 수 없는 일은 따로 떨어진 묶음에, 경고는 줄 위에(보통 줄 바로 아래 같은 모양으로 붙어 있었다)
    xclr.ph = tr("관리자 비밀번호", "Admin password"); xclr.secret = true; xclr.mode = ENG; xclr.max = 64;
    row(u, c, px, yy, pw, rh, tr("공장 초기화", "Factory reset"), tr("모든 데이터, Wi‑Fi, 구글 연결", "All data, Wi‑Fi, Google sign-in"), "rfact", [up] { if (adminSet == -1) { adminCheck(); return say(*up, tr("관리자 비밀번호를 확인하는 중이에요. 잠시 뒤 다시 눌러 주세요.", "Checking the admin password. Tap again in a moment."), "curious"); } // 확인 전(-1)에 열면 비밀번호 칸 없이 지우기로 가서 서버가 409 로 막았다: 확인이 끝난 뒤에만 연다
      alert(*up, {tr("공장 초기화", "Factory reset"), tr("모든 데이터, Wi‑Fi, 구글 연결을 지우고 다시 켜요.", "Erases all data, Wi‑Fi and your Google sign-in, then restarts."),
      tr("모두 지우기", "Erase all"), true, adminSet == 1 ? &xclr : nullptr, [up] {
        auto wipe = [up] { bg([up] { Http r = http("POST", "/api/factory", ""); later([up, r] { say(*up, r.code == 200 ? tr("모두 지웠어요. 다시 켤게요.", "Everything's erased. Restarting.") : friendly(r), r.code == 200 ? "sleepy" : "sad"); }); }); };
        if (adminSet != 1) return wipe();
        std::string p = xclr.text(); xclr.h.clear(); // 관리자 비밀번호부터 지운다(맞아야 초기화) -> 새 주인이 다시 정할 수 있게
        bg([up, p, wipe] { Http r = http("POST", "/api/admin/clear", json{{"pw", p}}.dump(-1, ' ', false, json::error_handler_t::replace)); later([up, r, wipe] { if (r.code == 200) wipe(); else say(*up, friendly(r), "sad"); }); }); }}); }, false, IC_TRASH2, 0, INK);
    yy += rh + 12;
  } else if (stab == "ai") { // AI: 이번 달 사용량 막대 + 요금제(무료 한도) + 무엇이 AI 를 쓰는지. 숫자는 퍼센트만(뉴런 같은 단위는 사용자가 모른다)
    aiLoad(); std::string st = aiu.is_object() ? aiu.value("state", "") : ""; int pc = aiPct();
    if (aiu.is_null()) yy += foot(c, tr("불러오는 중…", "Loading…"), px, yy, pw);
    else if (st == "login") { yy += h3(c, tr("이번 달 사용량", "This month"), px, yy); listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, tr("구글 연결하기", "Link Google"), "", "aig", [up] { (void)up; stab = "g"; }, true, "O12 12 9M12 12h5a5 5 0 1 1-1.5-3.6"); yy += rh;
      yy += foot(c, tr("AI는 구글을 연결한 어벤파 계정의 한도로 써요. 연결하면 여기서 사용량을 볼 수 있어요.", "AI runs on the monthly allowance of the Avenpa account you link with Google. Link it to see usage here."), px, yy, pw); }
    else if (st == "dev" || st == "blocked") yy += foot(c, st == "dev" ? tr("개발용 AI 주소를 쓰고 있어서 사용량을 세지 않아요.", "Using a developer AI address, so usage is not counted.") : tr("이 기기의 AI 주소가 허용되지 않아 AI를 쓸 수 없어요.", "This device's AI address is not allowed, so AI is off."), px, yy, pw);
    else if (pc < 0) { yy += h3(c, tr("이번 달 사용량", "This month"), px, yy); listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, tr("다시 불러오기", "Try again"), "", "aire", [] { aiu = nullptr; aiLoad(true); }, false, "M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4"); yy += rh;
      yy += foot(c, tr("사용량을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.", "Could not load usage. Check the internet connection."), px, yy, pw); }
    else {
      tm t = local(); int nm = t.tm_mon == 11 ? 1 : t.tm_mon + 2; double bh = grow(86), bx = px + 16, bw = pw - 32, by = yy + bh - 24;
      yy += h3(c, tr("이번 달 사용량", "This month"), px, yy); listBg(c, px, yy, pw, bh); by = yy + bh - 24;
      text(c, isEn() ? std::to_string(pc) + "% used" : std::to_string(pc) + "% 썼어요", px + 16, yy + 12, 17, 600, INK);
      text(c, isEn() ? std::to_string(100 - pc) + "% left · refills on " + std::string(MON_EN[nm - 1]) + " 1" : "남음 " + std::to_string(100 - pc) + "% · " + std::to_string(nm) + "월 1일에 다시 채워져요", px + 16, yy + 37, 13, 400, INK2);
      rr(c, bx, by, bw, 8, 4); src(c, TRACK, A); cairo_fill(c); if (pc > 0) { rr(c, bx, by, std::max(8.0, bw * pc / 100.0), 8, 4); src(c, pc >= 90 ? RED : INK, A); cairo_fill(c); } // 거의 다 쓰면 빨강(다 쓰면 AI 가 쉰다)
      yy += bh + 14;
      yy += h3(c, tr("요금제", "Plan"), px, yy); listBg(c, px, yy, pw, rh); row(u, c, px, yy, pw, rh, tr("무료", "Free"), aiu.value("boosted", false) ? tr("부스터 +50% 쓰는 중", "Booster +50% on") : "", "aip", nullptr, false, "M4 7h16v12H4zM8 7V5h8v2"); yy += rh;
      yy += foot(c, std::string(tr("어벤파 계정 하나의 한 달 한도를 Lumi 가 어디서든 같이 써요. 다 쓰면 다음 달 1일까지 AI가 쉬고, 시계·타이머·메모 같은 앱은 그대로 돼요.", "One Avenpa account's monthly allowance is shared by Lumi everywhere. When it runs out, AI rests until the 1st; clocks, timers, notes and other apps keep working."))
        + (aiu.value("canBoost", false) ? tr(" 한 번은 lumi.avenpa.com에서 30일 동안 +50%를 받을 수 있어요.", " Once, you can get +50% for 30 days at lumi.avenpa.com.") : ""), px, yy, pw);
      yy += h3(c, tr("AI를 쓰는 것", "What uses AI"), px, yy);
      yy += foot(c, tr("말 걸기, 맡긴 일, 목소리 듣기·말하기, 카메라로 보기. 맡긴 일과 사진은 한 번에 더 많이 써요.", "Talking, tasks, voice (listening and speaking) and looking through the camera. Tasks and photos use more per use."), px, yy, pw);
    }
  } else if (stab == "disk") { // 저장공간: 기기 전체 막대 + 로봇이 쓰는 곳 + 메모리·온도
    sysLoad(); json d = sys.is_object() && sys["disk"].is_object() ? sys["disk"] : json(nullptr);
    auto gb = [](double b) { char s[32]; snprintf(s, 32, b >= 1e9 ? "%.1f GB" : "%.0f MB", b >= 1e9 ? b / 1e9 : b / 1e6); return std::string(s); };
    if (d.is_null()) yy += foot(c, tr("불러오는 중…", "Loading…"), px, yy, pw);
    else {
      double tot = d.value("total", 1.0), fr = d.value("free", 0.0), us = tot - fr, mu = d.value("music", 0.0), ph = d.value("photos", 0.0), da = d.value("data", 0.0);
      int pct = int(std::lround(us / std::max(1.0, tot) * 100)); double bx = px + 16, bw = pw - 32, by = yy + 62; listBg(c, px, yy, pw, 86); // 쓴 만큼만 먹색 막대 하나(갈래별 농도는 3% 막대에선 안 보였다). 숫자는 "전체 중 얼마(몇 %)" 한 줄
      text(c, isEn() ? gb(us) + " of " + gb(tot) + " used" : gb(tot) + " 중 " + gb(us) + " 사용", px + 16, yy + 12, 17, 600, INK); { Txt pt(c, std::to_string(pct) + "%", 17, 600, -0.01); pt.draw(c, px + pw - 16 - pt.w, yy + 12 - (fsz(17) - 17) * .62, INK, A); }
      text(c, isEn() ? gb(fr) + " free" : "남음 " + gb(fr), px + 16, yy + 37, 13, 400, INK2);
      rr(c, bx, by, bw, 8, 4); src(c, TRACK, A); cairo_fill(c); rr(c, bx, by, std::max(8.0, bw * std::clamp(us / std::max(1.0, tot), 0.0, 1.0)), 8, 4); src(c, INK, A); cairo_fill(c);
      yy += 86 + 12; std::vector<std::pair<std::string, double>> parts; for (auto [nm, v] : std::vector<std::pair<std::string, double>>{{tr("음악", "Music"), mu}, {tr("사진", "Photos"), ph}, {tr("기억, 메모, 설정", "Memory, notes, settings"), da}}) if (v >= 5e5) parts.push_back({nm, v}); // 0 MB 인 줄은 뺀다
      if (!parts.empty()) { yy += h3(c, tr("로봇이 쓰는 곳", "Used by the robot"), px, yy); listBg(c, px, yy, pw, rh * parts.size());
        for (size_t i = 0; i < parts.size(); i++) { double r0 = yy + i * rh; if (i) sep(c, px, r0, pw); { Col ik = INK; ik.a *= A * .82; icon(c, parts[i].first == tr("음악", "Music") ? IC_NOTE : parts[i].first == tr("사진", "Photos") ? IC_IMG : IC_CHAT, px + 14, r0 + rh / 2 - 10, 20, ik, 1.7); } line(c, parts[i].first, px + 46, r0 + rh / 2, pw - 180, 15, 400, INK); line(c, gb(parts[i].second), px + pw - 126, r0 + rh / 2, 110, 15, 400, INK2, true); }
        yy += rh * parts.size() + 14; }
    }
    yy += sysRows(c, px, yy, pw, rh, false);
  } else if (stab == "mem") { // 대화에서 알게 된 사용자 이야기. [편집]으로 하나씩, 아래 줄로 모두(대화 기록까지) 지움
    if (!mems.is_array()) yy += foot(c, tr("불러오는 중…", "Loading…"), px, yy, pw);
    else if (mems.empty()) yy += emptyBox(c, px, yy, pw, tr("아직 기억이 없어요", "No memories yet"), 92);
    else {
      std::vector<double> hs; double tot = 0; for (auto& m : mems) { Txt t(c, m.value("t", ""), 15, 400, -0.01, pw - 32 - ind(), PANGO_ALIGN_LEFT, 1.4); hs.push_back(std::max(grow(46), t.h + 24)); tot += hs.back(); }
      listBg(c, px, yy, pw, tot);
      for (size_t i = 0; i < mems.size(); i++) { std::string id = mems[i].value("id", ""); if (i) sep(c, px, yy, pw);
        Txt t(c, mems[i].value("t", ""), 15, 400, -0.01, pw - 32 - ind(), PANGO_ALIGN_LEFT, 1.4); t.draw(c, px + 16 + ind(), yy + (hs[i] - t.h) / 2, INK, A);
        delRow(u, c, px, yy, pw, hs[i], "m" + id, [up, id] { memPost(*up, {{"del", id}}); }); yy += hs[i]; }
    }
    if (mems.is_array() && !mems.empty()) yy += 14; else yy += 8; // 빈 화면엔 가운데 글 하나만(그 아래 왼쪽 정렬 설명이 또 붙어 정렬이 둘이었다)
    yy += h3(c, tr("로봇의 일기", "Robot's diary"), px, yy); // 혼자 한 생각과 한 일(새것부터)
    if (!diary.is_array() || diary.empty()) yy += foot(c, diary.is_array() ? tr("로봇이 혼자 한 일이 여기에 기록돼요", "Things the robot does on its own show up here") : tr("불러오는 중…", "Loading…"), px, yy - 8, pw) - 8;
    else {
      std::vector<std::pair<std::string, std::string>> ds; std::vector<double> hs; double tot = 0;
      for (size_t i = 0; i < diary.size() && i < 20; i++) { json& d = diary[i]; if (!d.is_object()) continue;
        std::string sub = when(d.value("at", 0LL)); if (d.contains("did") && d["did"].is_array()) { sub += tr("  한 일: ", "  Did: "); for (size_t k = 0; k < d["did"].size(); k++) sub += (k ? ", " : "") + d["did"][k].get<std::string>(); }
        if (d.contains("said")) sub += tr("  말: ", "  Said: ") + d.value("said", "");
        ds.push_back({d.value("t", ""), sub}); Txt a(c, ds.back().first, 14.5, 400, -0.01, pw - 32, PANGO_ALIGN_LEFT, 1.4), s2(c, sub, 12, 400, 0, pw - 32, PANGO_ALIGN_LEFT, 1.35); hs.push_back(a.h + s2.h + 24); tot += hs.back(); }
      listBg(c, px, yy, pw, tot);
      for (size_t i = 0; i < ds.size(); i++) { if (i) sep(c, px, yy, pw);
        Txt a(c, ds[i].first, 14.5, 400, -0.01, pw - 32, PANGO_ALIGN_LEFT, 1.4), s2(c, ds[i].second, 12, 400, 0, pw - 32, PANGO_ALIGN_LEFT, 1.35);
        a.draw(c, px + 16, yy + 10, INK, A); s2.draw(c, px + 16, yy + 14 + a.h, INK2, A); yy += hs[i]; }
      yy += 12;
    }
    yy += 14; yy += h3(c, tr("되돌릴 수 없어요", "Can't be undone"), px, yy); listBg(c, px, yy, pw, rh); // 지우는 줄은 맨 아래 따로 떨어진 묶음에(기억과 일기 사이에 끼어 있었다). 글은 먹색, 확인 창의 단추만 빨강
    row(u, c, px, yy, pw, rh, tr("기억 모두 지우기", "Erase all memory"), tr("기억, 대화, 일기", "Memories, chats, diary"), "mclr", [up] { alert(*up, {tr("모두 지울까요?", "Erase everything?"), tr("기억, 대화, 일기를 지워요.", "Erases memories, chats and the diary."), tr("모두 지우기", "Erase all"), true, nullptr, [up] { memPost(*up, {{"clear", true}}); }}); }, false, IC_TRASH2, 0, INK);
    yy += rh + 12;
  }
  scrollEnd(u, c, "sp", yy - y);
  alertDraw(u, c, b);
}

