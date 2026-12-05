// face.test: checks Hangul 2-set composition, time parsing and that scenes (first-run setup, each app) draw, without a server. Whether the eyes match eyes.js is checked by eyes.test.cjs.
#include "ui.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sys/stat.h>
#include <unistd.h>
static int bad = 0;
static void eq(const std::string& got, const std::string& want, const char* what) { if (got != want) { printf("FAIL %s: %s != %s\n", what, got.c_str(), want.c_str()); bad++; } }
static std::string jamo(const std::u32string& s, int backs = 0) { Hangul h; for (char32_t c : s) h.key(c); while (backs--) h.back(); return h.text(); }
int main() {
  // tests run without a server: so a real device server on this machine is never written to
  setenv("LUMI_URL", "http://127.0.0.1:9", 0);
  eq(jamo(U"ㅇㅏㄴㄴㅕㅇ"), "안녕", "받침 뒤 자음");
  eq(jamo(U"ㄷㅏㄹㄱ"), "닭", "겹받침");
  eq(jamo(U"ㄷㅏㄹㄱㅣ"), "달기", "겹받침 뒤 모음 -> 뒷 자음이 넘어감");
  eq(jamo(U"ㄷㅏㄹㄱㅇㅣ"), "닭이", "겹받침 뒤 자음");
  eq(jamo(U"ㄱㅗㅏ"), "과", "겹모음");
  eq(jamo(U"ㅇㅕㅣ"), "예", "ㅕ+ㅣ = ㅖ(화면 자판)"); eq(jamo(U"ㅇㅖ", 1), "ㅇ", "ㅖ 지우기는 통째로"); eq(jamo(U"ㄱㅐ", 1), "ㄱ", "ㅐ 지우기는 통째로(ㅏ 로 안 돌아감)"); eq(jamo(U"ㅇㅣㅇㅣ"), "이이", "자음 사이 ㅣ 는 안 붙음");
  eq(jamo(U"ㅇㅗㅐ"), "왜", "겹모음 ㅙ");
  eq(jamo(U"ㄲㅗㅊ"), "꽃", "된소리");
  eq(jamo(U"ㄱㅏㅂㅅㅣ"), "갑시", "ㅄ 나눔");
  eq(jamo(U"ㅂㅂㅏ"), "ㅂ바", "자음 둘");
  eq(jamo(U"ㅏㅣ"), "ㅏㅣ", "모음만");
  eq(jamo(U"ㄸㅏ"), "따", "ㄸ 첫소리");
  eq(jamo(U"ㄱㅏㄸ"), "가ㄸ", "ㄸ 은 받침이 안 됨");
  eq(jamo(U"ㄷㅏㄹㄱ", 1), "달", "지우기: 겹받침 반");
  eq(jamo(U"ㄷㅏㄹㄱ", 3), "ㄷ", "지우기 셋");
  eq(jamo(U"ㄷㅏㄹㄱ", 4), "", "다 지우기");
  eq(jamo(U"a1ㄱㅏ "), "a1가 ", "영문·숫자 섞기");
  eq(jamo(U"ㄱㅏ나", 1), "가", "다 쓴 글자 지우기");
  // times in the alarm and event fields
  eq(parseHm("7"), "07:00", "시각 한 자리"); eq(parseHm("730"), "07:30", "시각 세 자리"); eq(parseHm("2359"), "23:59", "시각 네 자리");
  eq(parseHm("7:05"), "07:05", "시각 쌍점"); eq(parseHm("24:00"), "", "없는 시"); eq(parseHm("7:5"), "", "분 한 자리"); eq(parseHm("a7"), "", "글자"); eq(parseHm(""), "", "빈 칸");
  // calculator
  eq(calcEval("1+2*3"), "7", "계산 순서"); eq(calcEval("10/4"), "2.5", "나누기"); eq(calcEval("50%"), "0.5", "퍼센트"); eq(calcEval("-3*-2"), "6", "음수");
  eq(calcEval("0.1+0.2"), "0.3", "소수"); eq(calcEval("1234567*1000"), "1,234,567,000", "쉼표"); eq(calcEval("-1234.5"), "-1,234.5", "음수 쉼표");
  eq(devConv(0, 0, "hello"), "aGVsbG8=", "Base64 인코딩"); eq(devConv(0, 1, "aGVsbG8="), "hello", "Base64 디코딩"); eq(devConv(0, 1, devConv(0, 0, "한글 abc")), "한글 abc", "Base64 한글 왕복");
  eq(devConv(0, 1, "aGVsbG8"), "hello", "Base64 패딩 없이"); eq(devConv(0, 1, "a$b"), "", "Base64 틀린 글자"); eq(devConv(0, 1, "/w=="), "", "Base64 UTF-8 아님");
  eq(devConv(1, 0, "a b/한"), "a%20b%2F%ED%95%9C", "URL 인코딩"); eq(devConv(1, 1, "a%20b%2F%ED%95%9C"), "a b/한", "URL 디코딩"); eq(devConv(1, 1, "100%"), "", "URL 틀린 %"); eq(devConv(1, 1, "%zz"), "", "URL 틀린 16진");
  eq(devConv(2, 1, "{ \"a\" : [1, 2] }"), "{\"a\":[1,2]}", "JSON 압축"); eq(devConv(2, 0, "{\"a\":1}"), "{\n  \"a\": 1\n}", "JSON 정리"); eq(devConv(2, 0, "{a:1}"), "", "JSON 틀림");
  eq(devConv(3, 0, "abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "SHA-256");
  eq(devConv(3, 0, std::string(100, 'a')), "2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e", "SHA-256 두 블록");
  eq(devConv(4, 0, "0"), "한국  1970-01-01 09:00:00\nUTC   1970-01-01 00:00:00", "시간 -> 날짜"); eq(devConv(4, 0, "1700000000000").substr(0, 27), "한국  2023-11-15 07:13:20", "밀리초도 알아봄");
  eq(devConv(4, 1, "1970-01-02 09:00").substr(0, 26), "한국 시각 기준\n86400", "날짜 -> 초"); eq(devConv(4, 1, "2026-02-30"), "", "없는 날짜"); eq(devConv(4, 0, "abc"), "", "시간 틀림");
  eq(devConv(5, 0, "255"), "10진  255\n16진  0xff\n2진  0b11111111\n8진  0o377", "진법"); eq(devConv(5, 0, "0xFF").substr(0, 10), "10진  255", "16진 입력"); eq(devConv(5, 0, "-5").substr(0, 9), "10진  -5", "음수"); eq(devConv(5, 0, "12a"), "", "진법 틀림");
  eq(devConv(6, 0, "#ff8800"), "#FF8800\nrgb(255, 136, 0)\nhsl(32, 100%, 50%)", "색"); eq(devConv(6, 0, "255 136 0").substr(0, 7), "#FF8800", "색 rgb 입력"); eq(devConv(6, 0, "#f80").substr(0, 7), "#FF8800", "색 짧은 16진"); eq(devConv(6, 0, "300 0 0"), "", "색 범위");
  eq(calcEval("1/0"), "", "0 나누기"); eq(calcEval("2*"), "", "끝이 기호"); eq(calcEval("1.2.3"), "", "점 둘"); eq(calcEval(""), "", "빈 식");
  eq(ddParse("12-25", "2026-11-04"), "2026-12-25", "디데이 월일"); eq(ddParse("0301", "2026-11-04"), "2027-03-01", "지난 월일은 내년"); eq(ddParse("2025.3.1", "2026-11-04"), "2025-03-01", "지난 날 그대로");
  eq(ddParse("20261104", "2026-11-04"), "2026-11-04", "오늘"); eq(ddParse("2-30", "2026-11-04"), "", "없는 날"); eq(ddParse("abc", "2026-11-04"), "", "글자");
  eq(calcEval(std::to_string(int(std::lround(unitConv(2, 1, 0, 212))))), "100", "화씨->섭씨"); eq(calcEval(std::to_string(int(std::lround(unitConv(3, 1, 0, 121))))), "400", "평->m²");
  // The screen redrawn only around the eyes while idle must equal the screen redrawn fully each time (run twice for 4 s with the same seed and compare pixels; includes blinks, gaze, timer chip). It must also hold while a caption is up (say) and while typing in the talk field (kb).
  for (const char* scn : {"x", "say", "kb"}) { auto run = [scn](bool whole) { uiWhole = whole; eyesSeed(7); cairo_surface_t* s = cairo_image_surface_create(CAIRO_FORMAT_RGB24, 960, 544); cairo_t* c = cairo_create(s);
      // deliberately not deleted: so a later() from a detached thread does not touch a deleted Ui
      auto ui = uiNew(640, 363).release(); uiScene(*ui, scn); int parts = 0;
      for (int i = 0; i < 240; i++) { cairo_save(c); cairo_scale(c, 1.5, 1.5); uiFrame(*ui, c, 1 / 60.0); cairo_restore(c); const int* d = uiDamage(*ui); parts += d[2] - d[0] < 960 || d[3] - d[1] < 544; }
      cairo_destroy(c); cairo_surface_flush(s); return std::make_pair(s, parts); };
    auto [a, na] = run(true); auto [b, nb] = run(false); uiWhole = false;
    if (na || nb < (scn[0] == 'x' ? 200 : 150) || memcmp(cairo_image_surface_get_data(a), cairo_image_surface_get_data(b), size_t(cairo_image_surface_get_stride(a)) * 544)) { printf("FAIL 눈만 다시 그리기(%s): 통째 %d, 눈만 %d 프레임, 그림 %s\n", scn, na, nb, memcmp(cairo_image_surface_get_data(a), cairo_image_surface_get_data(b), size_t(cairo_image_surface_get_stride(a)) * 544) ? "다름" : "같음"); bad++; }
    cairo_surface_destroy(a); cairo_surface_destroy(b); }
  // An unchanged panel need not be drawn (uiQuiet): a fully open drawer is quiet and redraws at once when tapped. A panel that keeps changing (unknown panel) is always drawn.
  { cairo_surface_t* s = cairo_image_surface_create(CAIRO_FORMAT_RGB24, 960, 544); cairo_t* c = cairo_create(s);
    auto quietAfter = [&](const char* sc) { auto ui = uiNew(640, 363).release(); uiScene(*ui, sc); for (int i = 0; i < 120; i++) { cairo_save(c); cairo_scale(c, 1.5, 1.5); uiFrame(*ui, c, 1 / 60.0); cairo_restore(c); } bool q = uiQuiet(*ui); uiPointer(*ui, 1, 10, 10); return std::make_pair(q, uiQuiet(*ui)); };
    auto [a1, a2] = quietAfter("app:apps"); if (!a1 || a2) { printf("FAIL 그대로인 판: 서랍 조용 %d, 누른 뒤 %d\n", a1, a2); bad++; }
    auto [b1, b2] = quietAfter("x"); if (b1) { printf("FAIL 얼굴(눈이 움직임)은 조용하면 안 됨\n"); bad++; }
    cairo_destroy(c); cairo_surface_destroy(s); }
  // Apps installed from a terminal: build .desktop files, apt history and executables under a fake root (LUMI_ROOT) and HOME, and check the drawer list
  { char tmp[] = "/tmp/lumi-ext-XXXXXX"; std::string r = mkdtemp(tmp), h = r + "/home";
    auto put = [&](const std::string& p, const std::string& body, bool x = false) {
      for (size_t i = r.size() + 1; (i = p.find('/', i)) != std::string::npos; i++) mkdir(p.substr(0, i).c_str(), 0755);
      std::ofstream(p) << body; if (x) chmod(p.c_str(), 0755); };
    put(r + "/usr/share/applications/htop.desktop", "[Desktop Entry]\nType=Application\nName=Htop\nExec=htop %f\nTerminal=true\n");
    // the user's entry wins
    put(h + "/.local/share/applications/htop.desktop", "[Desktop Entry]\nType=Application\nName=Htop\nName[ko]=내 htop\nExec=htop\nTerminal=true\n");
    put(r + "/usr/share/applications/hide.desktop", "[Desktop Entry]\nType=Application\nName=Hide\nExec=hide\nNoDisplay=true\n");
    put(r + "/usr/share/applications/gnome.desktop", "[Desktop Entry]\nType=Application\nName=Gnome\nExec=g\nOnlyShowIn=GNOME;\n");
    put(r + "/usr/share/applications/gone.desktop", "[Desktop Entry]\nType=Application\nName=Gone\nExec=gone\nTryExec=gone\n");
    put(r + "/usr/share/applications/game.desktop", "[Desktop Entry]\nType=Application\nName=Game\nExec=game --x %U 100%%\nTryExec=game\nIcon=game\n\n[Desktop Action new]\nName=New\nExec=game --new\n");
    put(r + "/usr/bin/game", "#!/bin/sh\n", true); put(r + "/usr/bin/cmatrix", "#!/bin/sh\n", true); put(r + "/usr/games/sl", "#!/bin/sh\n", true); put(h + "/.local/bin/my tool", "#!/bin/sh\n", true);
    put(r + "/var/lib/dpkg/info/cmatrix:" + DPKG_ARCH + ".list", "/usr\n/usr/bin\n/usr/bin/cmatrix\n/usr/share/doc/cmatrix\n");
    put(r + "/var/lib/dpkg/info/sl.list", "/usr/games/sl\n");
    // image baking (no Requested-By)
    std::string log = "Start-Date: 1\nCommandline: apt-get install base\nInstall: base:arm64 (1)\nEnd-Date: 1\n\n"
      "Start-Date: 2\nCommandline: apt install cmatrix sl\nRequested-By: lumi (1000)\nInstall: cmatrix:arm64 (2.0-3), libncursesw6:arm64 (6.5, automatic), sl:arm64 (5.02)\nEnd-Date: 2\n\n"
      "Start-Date: 3\nRequested-By: lumi (1000)\nRemove: sl:arm64 (5.02)\nEnd-Date: 3\n";
    put(r + "/var/log/apt/history.log", log);
    std::string mine; for (auto& p : aptMine(log)) mine += p + " "; eq(mine, "cmatrix ", "apt 기록: 직접 깐 것만, 지운 건 빼고");
    setenv("LUMI_ROOT", r.c_str(), 1); setenv("HOME", h.c_str(), 1);
    // extApps returns the previous result if called again within 2 s: so this test does not receive the empty list an earlier (drawer) test fetched
    usleep(2100000);
    std::string got; for (auto& a : extApps()) got += a.name + "|" + a.exec + "|" + (a.term ? "T" : "G") + "\n";
    eq(got, "Game|game --x  100%|G\ncmatrix|'/usr/bin/cmatrix'|T\nmy tool|'" + h + "/.local/bin/my tool'|T\n내 htop|htop|T\n", "서랍에 붙는 설치 앱");
    // English: Name instead of Name[ko]
    setLang("en"); extApps(); usleep(2100000); got.clear(); for (auto& a : extApps()) got += a.name + "|" + a.exec + "|" + (a.term ? "T" : "G") + "\n"; setLang("ko");
    eq(got, "Game|game --x  100%|G\nHtop|htop|T\ncmatrix|'/usr/bin/cmatrix'|T\nmy tool|'" + h + "/.local/bin/my tool'|T\n", "서랍에 붙는 설치 앱(영어)");
    std::filesystem::remove_all(r);
  }
  // Draw each scene (draws something without crashing): Korean and English, two passes
  for (const char* lang : {"ko", "en"}) {
  setLang(lang);
  for (const char* s : {"", "welcome:0", "welcome:1", "wifi", "name", "welcome:3", "welcome:4", "welcome:5", "welcome:6", "kb", "say", "app:apps", "app:info", "app:timer", "app:alarm",
                        "app:memo", "app:todo", "app:cal", "app:music", "app:music:share", "app:photo", "app:mail", "app:drive", "app:web", "app:term", "app:setup", "app:setup:av", "app:setup:net",
                        "app:setup:g", "app:setup:up", "app:setup:dev", "app:setup:reset", "app:setup:gen", "app:setup:loc", "app:calc", "app:weather", "app:focus", "app:clock", "app:conv", "app:pick", "app:dev", "app:dday"}) {
    cairo_surface_t* sf = cairo_image_surface_create(CAIRO_FORMAT_RGB24, 960, 544); cairo_t* c = cairo_create(sf);
    auto ui = uiNew(640, 362.7).release(); if (*s) uiScene(*ui, s); /* deliberately not deleted: if the sleep-time sample falls on the current time, a morning greeting is scheduled 1.5 s later (after), and deleting the Ui in between makes the next scene touch a deleted Ui (a failure only between 11 PM and 7 AM) */
    for (int i = 0; i < 90; i++) { runLater(); cairo_save(c); cairo_scale(c, 1.5, 1.5); uiFrame(*ui, c, 1 / 60.0); cairo_restore(c); }
    cairo_surface_flush(sf); unsigned char* d = cairo_image_surface_get_data(sf); long lit = 0;
    for (int i = 0; i < 960 * 544; i++) lit += d[i * 4 + 1] > 40;
    if (lit < 1000) { printf("FAIL scene %s: 그린 게 없음(%ld)\n", s, lit); bad++; }
    cairo_destroy(c); cairo_surface_destroy(sf);
  }
  }
  // English: the keyboard is Latin, no Korean/English key, and the language chosen on the first setup page applies at once
  { setLang("en"); auto ui = uiNew(640, 362.7); uiScene(*ui, "kb"); if (ui->ask.text() != "what's the weather" || ui->ask.mode != ENG || ui->name.ph != "My name") { printf("FAIL 영어 입력 칸: %s\n", ui->ask.text().c_str()); bad++; }
    setLang("ko"); }
  { setLang("ko"); cairo_surface_t* sf = cairo_image_surface_create(CAIRO_FORMAT_RGB24, 960, 544); cairo_t* c = cairo_create(sf); auto ui = uiNew(640, 362.7).release(); uiScene(*ui, "welcome:0");
    for (int i = 0; i < 60; i++) { runLater(); cairo_save(c); cairo_scale(c, 1.5, 1.5); uiFrame(*ui, c, 1 / 60.0); cairo_restore(c); }
    Hit* en = nullptr; for (auto& h : ui->hits) if (h.id == "lang:en") en = &h; if (!en || !en->f) { printf("FAIL 언어 고르기 단추가 없음\n"); bad++; } else { en->f(); if (!isEn() || ui->setup.value("lang", "") != "en" || ui->step != 1) { printf("FAIL 언어 고르기: en=%d lang=%s step=%d\n", isEn(), ui->setup.value("lang", "").c_str(), ui->step); bad++; } }
    setLang("ko"); cairo_destroy(c); cairo_surface_destroy(sf); }
  // Truncation that never cuts a character in the middle; reading AI-provided timer and event text (units, date shapes); long Hangul must not break saving (json)
  // Settings > Screen and text: the font size applies to body text, big numbers stay, and it is off on the keyboard (g_fsOff); changing by voice (<set>font ±1, within 0-3)
  { g_fs = 1.25; eq(std::to_string(int(std::lround(fsz(16) * 100))), "2000", "글자 크기: 본문"); eq(std::to_string(int(fsz(56))), "56", "글자 크기: 큰 숫자는 그대로"); g_fsOff++; eq(std::to_string(int(fsz(16))), "16", "글자 크기: 키보드에선 끔"); g_fsOff--; g_fs = 1;
    auto ui = uiNew(640, 363).release(); Ui& u = *ui; uiScene(u, "x"); auto f = [&](const char* a) { appDo(u, "set", a); return std::to_string(u.setup.value("font", 1)); };
    eq(f("font +1"), "2", "글자 크게"); eq(f("font +5"), "3", "글자 크기 위 끝"); eq(f("font -9"), "0", "글자 크기 아래 끝"); eq(f("font 2"), "2", "글자 크기 정하기"); eq(f("font 아주"), "2", "숫자가 아니면 그대로"); }
  // settings changed by web or AI (one body, srv/link.mjs SETS): new keys accepted by setDo, wrong values left alone, turning off the sleep time
  {
    setLang("ko"); auto ui = uiNew(640, 363).release(); Ui& u = *ui; uiScene(u, "x"); auto g = [&](const char* a, const char* k) { appDo(u, "set", a); return u.setup.contains(k) ? u.setup[k].dump() : std::string("-"); };
    eq(g("talk often", "talk"), "\"often\"", "먼저 말 걸기"); eq(g("talk 가끔", "talk"), "\"often\"", "먼저 말 걸기: 모르는 값은 그대로");
    eq(g("sub false", "sub"), "false", "자막 끄기"); eq(g("frame true", "frame"), "true", "사진 액자"); eq(g("calm true", "calm"), "true", "움직임 줄이기"); eq(g("h24 true", "h24"), "true", "24시간"); eq(g("h24 yes", "h24"), "true", "참·거짓이 아니면 그대로");
    eq(g("off 0", "off"), "0", "화면 안 끔"); eq(g("off 99", "off"), "60", "화면 끄기 위 끝"); eq(g("off -3", "off"), "60", "음수는 그대로");
    eq(g("tone bell", "tone"), "\"bell\"", "알람 소리"); eq(g("tone loud", "tone"), "\"bell\"", "알람 소리: 모르는 값은 그대로");
    eq(g("sleep 23:30", "sleep"), "\"23:30\"", "잘 시간"); eq(g("wake off", "sleep"), "-", "잘 시간 끄기(둘 다 지움)"); eq(u.setup.contains("wake") ? "y" : "n", "n", "잘 시간 끄기: 깰 시간도");
    eq(g("lang en", "lang"), "\"en\"", "언어 영어"); eq(isEn() ? "en" : "ko", "en", "언어: 화면도 바로"); eq(g("lang fr", "lang"), "\"en\"", "언어: 모르는 값은 그대로"); appDo(u, "set", "lang ko"); eq(isEn() ? "en" : "ko", "ko", "언어 되돌림"); }
  // eye color; a web message wakes sleeping eyes and a dark screen (not during sleep time); unchanged while an app is open; settings changed by pairing are picked up
  {
    setLang("ko"); auto ui = uiNew(640, 363).release(); Ui& u = *ui; uiScene(u, "x");
    auto g = [&](const char* a) { appDo(u, "set", a); return u.setup.contains("eye") ? u.setup["eye"].get<std::string>() : std::string("-"); };
    eq(g("eye #3B82F6"), "#3b82f6", "눈 색"); eq(std::to_string(int(std::lround(FACEEYE.b * 255))), "246", "눈 색: 작은 얼굴도"); eq(g("eye blue"), "#3b82f6", "눈 색: 모르는 값은 그대로"); eq(g("eye #12345"), "#3b82f6", "눈 색: 여섯 자리만");
    appDo(u, "set", "dvoice en"); eq(u.setup.value("dvoice", ""), "en", "말 답 영어(dvoice)"); appDo(u, "set", "dvoice fr"); eq(u.setup.value("dvoice", ""), "en", "dvoice: 모르는 값은 그대로"); appDo(u, "set", "dvoice auto"); eq(u.setup.value("dvoice", ""), "auto", "dvoice auto");
    eq(g("eye default"), "-", "눈 색 기본"); eq(std::to_string(int(std::lround(FACEEYE.b * 255))), "191", "눈 색 기본: 회색");
    auto step = [&] { u.brain.update(0.02); return u.brain.cur; }; auto sleepy = [&] { u.brain.clip = nullptr; u.brain.idle = 1e4; u.brain.show("sleep"); u.still = 900; };
    sleepy(); u.night = false; appLink(u, json{{"t", "web"}, {"what", "typing"}}); eq(step(), "listen", "웹에서 쓰는 중: 잠든 눈이 깨어 귀 기울임"); eq(std::to_string(int(u.still)), "0", "웹에서 쓰는 중: 꺼진 화면도 켬");
    appLink(u, json{{"t", "web"}, {"what", "thinking"}}); eq(step(), "think", "답 만드는 중"); appLink(u, json{{"t", "web"}, {"what", "reply"}, {"mood", "happy"}}); eq(step(), "happy", "답: 기분 눈");
    appLink(u, json{{"t", "web"}, {"what", "idle"}}); eq(u.brain.clip ? "clip" : "none", "none", "끝: 평소 눈으로");
    sleepy(); u.night = true; appLink(u, json{{"t", "web"}, {"what", "typing"}}); eq(step(), "sleep", "잘 시간엔 웹에서 써도 안 깨움");
    appLink(u, json{{"t", "face"}, {"x", "smile"}}); eq(step(), "smile", "시킨 표정은 잘 시간에도"); u.night = false;
    u.brain.clip = nullptr; u.card = "memo"; appLink(u, json{{"t", "web"}, {"what", "thinking"}}); eq(u.brain.clip ? "clip" : "none", "none", "앱이 열려 있으면 그대로"); u.card.clear();
    u.brain.clip = nullptr; u.brain.idle = 0; u.brain.play(std::make_shared<Clip>(Clip{1.8, {{0, "curious"}}})); appLink(u, json{{"t", "face"}, {"x", "love"}}); eq(step(), "love", "혼자 하는 잔동작 중에도 시킨 표정");
    json j = u.setup; j["speech"] = "casual"; j["font"] = 3; j["eye"] = "#ff0000"; j["bot"] = "별이"; j["done"] = nullptr; j.erase("done"); u.setup["done"] = true; appSetupTake(u, j);
    eq(u.setup.value("speech", ""), "casual", "맞추기: 말투"); eq(std::to_string(u.setup.value("font", 1)), "3", "맞추기: 글자 크기"); eq(u.setup.value("done", false) ? "y" : "n", "y", "맞추기: 처음 설정은 끝난 그대로");
    eq(u.botf.text(), "별이", "맞추기: 로봇 이름 칸"); eq(std::to_string(int(std::lround(FACEEYE.r * 255))), "255", "맞추기: 눈 색"); j["lang"] = "en"; appSetupTake(u, j); eq(isEn() ? "en" : "ko", "en", "맞추기: 언어도 바로"); setLang("ko");
    json bad = u.setup; bad["eye"] = 7; bad["lang"] = 3; bad["name"] = json::array(); appSetupTake(u, bad); eq(u.setup["eye"].dump(), "7", "맞추기: 모양이 틀린 값에도 안 죽음"); }
  eq(cut8("가나다", 4), "가", "cut8: 글자 가운데를 안 끊음"); eq(cut8("abc", 9), "abc", "cut8: 짧으면 그대로"); eq(cutN("가나다", 2), "가나", "cutN");
  { setLang("ko"); auto ui = uiNew(640, 362.7).release(); uiScene(*ui, "app:timer"); Ui& u = *ui;
    auto timers = [&] { return appState(u).value("timers", ""); }; auto has = [&](const std::string& t, std::initializer_list<const char*> any) { for (auto w : any) if (t.find(w) != std::string::npos) return true; return false; };
    auto one = [&](const char* arg, const char* msg, std::initializer_list<const char*> left) { appDo(u, "timer", "0"); appDo(u, "timer", arg); std::string t = timers();
      if (t.find(std::string("\"") + msg + "\"") == std::string::npos || !has(t, left)) { printf("FAIL 타이머 \"%s\": %s\n", arg, t.c_str()); bad++; } };
    one("180 라면", "라면", {"(2분 59초", "(3분 0초"}); one("3분 후 라면", "라면", {"(2분 59초", "(3분 0초"}); one("3분 뒤에 라면", "라면", {"(2분 59초", "(3분 0초"});
    one("180 분식집 가기", "분식집 가기", {"(2분 59초", "(3분 0초"}); one("1시간 30분 빨래", "빨래", {"(89분 59초", "(90분 0초"}); one("90 sec tea", "tea", {"(1분 29초", "(1분 30초"}); one("5분", "시간 됐어요!", {"(4분 59초", "(5분 0초"});
    appDo(u, "timer", "0"); appDo(u, "timer", "3번째 알림"); if (!timers().empty()) { printf("FAIL 타이머 아닌 글: %s\n", timers().c_str()); bad++; }
    time_t tt = time(nullptr) + 3 * 86400; tm d; localtime_r(&tt, &d); char md[64], ymdS[64], pad[40]; snprintf(md, sizeof md, "%d-%d 15:00 치과", d.tm_mon + 1, d.tm_mday); snprintf(pad, sizeof pad, "%d월 %d일", d.tm_mon + 1, d.tm_mday);
    appDo(u, "timer", "0"); appDo(u, "timer", md); if (timers().find(pad) == std::string::npos || timers().find("치과") == std::string::npos) { printf("FAIL 해 없는 날짜 타이머 \"%s\": %s\n", md, timers().c_str()); bad++; }
    snprintf(ymdS, sizeof ymdS, "%d-%d-%d 14:00 치과", d.tm_year + 1900, d.tm_mon + 1, d.tm_mday); snprintf(pad, sizeof pad, "%02d-%02d(", d.tm_mon + 1, d.tm_mday);
    appDo(u, "event", ymdS); std::string cal = appState(u).value("cal", ""); if (cal.find(pad) == std::string::npos || cal.find("14:00 치과") == std::string::npos) { printf("FAIL 일정 날짜 맞추기 \"%s\": %s\n", ymdS, cal.c_str()); bad++; }
    std::string lng; for (int i = 0; i < 100; i++) lng += "가"; appDo(u, "routine", "08:00 " + lng); appDo(u, "alarm", "07:30 " + lng); appDo(u, "set", "name " + lng); appDo(u, "note", lng + lng + lng + lng + lng + lng);
    try { std::string out = appState(u).dump(); if (out.find("가") == std::string::npos) { printf("FAIL 긴 한글이 상태에 없음\n"); bad++; } } catch (const std::exception& e) { printf("FAIL 긴 한글 뒤 json: %s\n", e.what()); bad++; }
    appDo(u, "timer", "0"); }
  // first-run setup by voice (setupVoice): dictated text -> name, sleep time, talk
  {
    setLang("ko"); auto ui = uiNew(640, 360); Ui& v = *ui.release(); v.setupOk = true; v.setup = json::object();
    auto sl = [&](const char* said, const char* sw, const char* ww) { v.setup.erase("sleep"); v.setup.erase("wake"); std::string m = setupVoice(v, 5, said);
      if (v.setup.value("sleep", "") != sw || v.setup.value("wake", "") != ww) { printf("FAIL 말로 잘 시간 \"%s\": %s %s (%s)\n", said, v.setup.value("sleep", "-").c_str(), v.setup.value("wake", "-").c_str(), m.c_str()); bad++; } };
    sl("밤 11시에 자고 아침 7시 반에 일어나요.", "23:00", "07:30"); sl("열한 시에 자고 일곱 시에 일어나", "23:00", "07:00"); sl("오전 1시 30분에 자고 오전 9시에 깨요", "01:30", "09:00");
    sl("I go to bed at 10:30 pm and wake up at 6 am", "22:30", "06:00");
    std::string m = setupVoice(v, 3, "로봇 이름은 콩이예요."); if (v.setup.value("bot", "") != "콩이") { printf("FAIL 말로 로봇 이름: %s (%s)\n", v.setup.value("bot", "-").c_str(), m.c_str()); bad++; }
    m = setupVoice(v, 3, "민지"); if (v.setup.value("name", "") != "민지") { printf("FAIL 말로 내 이름: %s (%s)\n", v.setup.value("name", "-").c_str(), m.c_str()); bad++; }
    setupVoice(v, 6, "자주 말 걸어 줘"); if (v.setup.value("talk", "") != "often") { printf("FAIL 말로 말 걸기: %s\n", v.setup.value("talk", "-").c_str()); bad++; }
    if (!setupVoice(v, 5, "글쎄요").empty()) { printf("FAIL 말로 잘 시간: 시각이 없는데 넣음\n"); bad++; }
  }
  // exit right away like main.cpp: tearing down the global table while a detached save thread (storeSave) still runs crashed roughly one run in ten (double free)
  printf(bad ? "face.test: %d FAIL\n" : "face.test ok\n", bad); fflush(nullptr); _exit(bad != 0);
}
