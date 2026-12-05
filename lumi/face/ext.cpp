// 터미널로 깐 앱: apt·pip·직접 받은 것을 서랍에 보이고 눌러서 실행한다. 목록을 따로 두지 않고 리눅스 표준 자리를 읽는다
//  - .desktop(데스크톱 항목 표준): ~/.local/share, /usr/local/share, /usr/share, flatpak 의 applications/
//  - .desktop 이 없는 명령(cmatrix·sl 등): /var/log/apt/history.log 에서 sudo 로 직접 깐 꾸러미(의존성 빼고)의 /usr/bin·/usr/games 실행 파일
//  - ~/.local/bin, /usr/local/bin 의 실행 파일(pip --user·직접 받은 것)
// 실행: 글자 앱(Terminal=true·명령)은 터미널 판에서, 그림 앱은 cage(Wayland 키오스크)에 화면을 넘겨서. cage 는 mesa 까지 +200MB 라 이미지에 안 넣고 처음 그림 앱을 누를 때 깐다
#include "ui.h"
#include <algorithm>
#include <dirent.h>
#include <fstream>
#include <set>
#include <signal.h>
#include <spawn.h>
#include <sstream>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

static std::string R() { const char* r = getenv("LUMI_ROOT"); return r ? r : ""; } // 시험용: 시스템 폴더 앞에 붙는다(face.test)
static const char* HIST = "/var/log/apt/history.log";
static std::string home() { const char* h = getenv("HOME"); return h ? h : ""; }
static bool runnable(const std::string& p) { struct stat s; return !stat(p.c_str(), &s) && S_ISREG(s.st_mode) && !access(p.c_str(), X_OK); }
static bool ends(const std::string& s, const std::string& e) { return s.size() >= e.size() && !s.compare(s.size() - e.size(), e.size(), e); }
static std::string base(const std::string& p) { return p.substr(p.rfind('/') + 1); }
static std::string quote(const std::string& s) { std::string o = "'"; for (char ch : s) o += ch == '\'' ? std::string("'\\''") : std::string(1, ch); return o + "'"; }
static std::vector<std::string> appDirs() { std::string h = home();
  return {h + "/.local/share/applications", R() + "/usr/local/share/applications", R() + "/usr/share/applications", h + "/.local/share/flatpak/exports/share/applications", R() + "/var/lib/flatpak/exports/share/applications"}; }
static std::vector<std::string> binDirs() { return {home() + "/.local/bin", R() + "/usr/local/bin"}; }
static bool inPath(const std::string& n) { for (auto d : {home() + "/.local/bin", R() + "/usr/local/bin", R() + "/usr/bin", R() + "/bin", R() + "/usr/games", R() + "/usr/local/games"}) if (runnable(d + "/" + n)) return true; return false; }

// [Desktop Entry] 하나 -> 앱. 숨김(NoDisplay·Hidden)·특정 데스크톱 전용(OnlyShowIn)·실행 파일 없음(TryExec)은 뺀다. Exec 의 %f %u 같은 자리는 지운다(파일 없이 켬)
static bool desktopApp(const std::string& path, ExtApp& a) {
  std::ifstream f(path); std::string l; std::map<std::string, std::string> m; bool in = false;
  while (std::getline(f, l)) {
    if (!l.empty() && l[0] == '[') { if (in) break; in = l.rfind("[Desktop Entry]", 0) == 0; continue; }
    size_t e = l.find('='); if (!in || e == std::string::npos || l[0] == '#') continue;
    std::string k = l.substr(0, e), v = l.substr(e + 1); while (!k.empty() && k.back() == ' ') k.pop_back(); v.erase(0, v.find_first_not_of(' ')); m[k] = v;
  }
  auto is = [&](const char* k) { return m[k] == "true"; };
  if (m["Type"] != "Application" || is("NoDisplay") || is("Hidden") || !m["OnlyShowIn"].empty() || m["Exec"].empty()) return false;
  std::string tx = m["TryExec"]; if (!tx.empty() && !(tx[0] == '/' ? runnable(R() + tx) : inPath(tx))) return false;
  std::string ex; for (size_t i = 0; i < m["Exec"].size(); i++) { char ch = m["Exec"][i]; if (ch != '%') ex += ch; else if (++i < m["Exec"].size() && m["Exec"][i] == '%') ex += '%'; }
  while (!ex.empty() && ex.back() == ' ') ex.pop_back();
  a.name = isEn() ? (!m["Name[en_US]"].empty() ? m["Name[en_US]"] : !m["Name[en]"].empty() ? m["Name[en]"] : m["Name"]) // 언어를 따른다: 영어 = Name[en_US] · Name[en] · Name
                    : !m["Name[ko_KR]"].empty() ? m["Name[ko_KR]"] : !m["Name[ko]"].empty() ? m["Name[ko]"] : m["Name"]; a.exec = ex; a.icon = m["Icon"]; a.term = is("Terminal");
  return !a.name.empty() && !a.exec.empty();
}
// sudo apt 로 직접 깐 꾸러미: 기록에 Requested-By 가 있는 Install 줄의 (automatic 아닌) 것, 나중에 Remove·Purge 한 건 뺀다. 이미지 굽기 때 깐 것은 기록이 없다
std::vector<std::string> aptMine(const std::string& log) {
  std::vector<std::string> v; bool by = false; std::istringstream f(log); std::string l;
  auto pkgs = [](const std::string& s, bool manual) { // "htop:arm64 (3.4.1-1), libnl-3-200:arm64 (3.7.0-2, automatic)"
    std::vector<std::string> o; size_t i = 0;
    for (size_t p, q; (p = s.find(" (", i)) != std::string::npos && (q = s.find(')', p)) != std::string::npos; i = s.find_first_not_of(", ", q + 1)) {
      std::string n = s.substr(i, p - i); n = n.substr(0, n.find(':')); if (!manual || s.substr(p, q - p).find("automatic") == std::string::npos) o.push_back(n);
      if (q + 1 >= s.size()) break;
    }
    return o; };
  auto drop = [&](const std::string& n) { v.erase(std::remove(v.begin(), v.end(), n), v.end()); };
  while (std::getline(f, l)) {
    if (l.rfind("Start-Date:", 0) == 0) by = false;
    else if (l.rfind("Requested-By:", 0) == 0) by = true;
    else if (by && l.rfind("Install: ", 0) == 0) for (auto& n : pkgs(l.substr(9), true)) { drop(n); v.push_back(n); }
    else if (l.rfind("Remove: ", 0) == 0 || l.rfind("Purge: ", 0) == 0) for (auto& n : pkgs(l.substr(l.find(' ') + 1), false)) drop(n);
  }
  return v;
}
// 꾸러미가 깐 실행 파일. .desktop 도 깔았으면 그쪽이 보이니 빈 목록
static std::vector<std::string> pkgBins(const std::string& pkg) {
  std::vector<std::string> o;
  for (auto lf : {R() + "/var/lib/dpkg/info/" + pkg + ".list", R() + "/var/lib/dpkg/info/" + pkg + ":" + DPKG_ARCH + ".list"}) {
    std::ifstream in(lf); std::string l;
    while (std::getline(in, l)) {
      if (l.rfind("/usr/share/applications/", 0) == 0 && ends(l, ".desktop")) return {};
      if ((l.rfind("/usr/bin/", 0) == 0 || l.rfind("/usr/games/", 0) == 0 || l.rfind("/bin/", 0) == 0) && runnable(R() + l)) o.push_back(l);
    }
  }
  return o;
}

static std::vector<ExtApp> apps; static std::map<std::string, time_t> seenAt; static double checkedAt = -9; static bool seenEn = false;
static time_t mtime(const std::string& p) { struct stat s; return stat(p.c_str(), &s) ? 0 : s.st_mtime; }
const std::vector<ExtApp>& extApps() { // 서랍이 부른다. 2초마다 폴더·기록이 바뀌었는지만 보고, 바뀌면 다시 읽는다
  if (now() - checkedAt < 2) return apps; checkedAt = now();
  std::map<std::string, time_t> m; for (auto& d : appDirs()) m[d] = mtime(d); for (auto& d : binDirs()) m[d] = mtime(d); m[R() + HIST] = mtime(R() + HIST);
  if (m == seenAt && seenEn == isEn()) return apps; seenAt = m; seenEn = isEn(); // 언어가 바뀌면 이름을 다시 읽는다
  std::vector<ExtApp> v; std::set<std::string> ids, names;
  for (auto& d : appDirs()) { // 같은 이름의 .desktop 은 앞(사용자) 것이 이긴다(Hidden 으로 숨긴 것도)
    DIR* dd = opendir(d.c_str()); if (!dd) continue; std::vector<std::string> fs;
    for (dirent* e; (e = readdir(dd));) if (ends(e->d_name, ".desktop")) fs.push_back(e->d_name);
    closedir(dd);
    for (auto& n : fs) { ExtApp a; a.id = n; if (ids.insert(n).second && desktopApp(d + "/" + n, a) && names.insert(a.name).second) v.push_back(a); }
  }
  auto add = [&](const std::string& p) { ExtApp a; a.id = "bin:" + p; a.name = base(p); a.exec = quote(p); a.term = true; if (names.insert(a.name).second) v.push_back(a); };
  std::ifstream hf(R() + HIST); std::string log((std::istreambuf_iterator<char>(hf)), {});
  for (auto& p : aptMine(log)) {
    auto b = pkgBins(p); auto same = std::find_if(b.begin(), b.end(), [&](const std::string& x) { return base(x) == p; });
    if (same != b.end()) b = {*same}; if (b.size() > 8) b.resize(8); // 명령이 많은 꾸러미(bsdgames 등)는 꾸러미 이름과 같은 것, 없으면 8개까지
    for (auto& x : b) add(x);
  }
  for (auto& d : binDirs()) {
    DIR* dd = opendir(d.c_str()); if (!dd) continue; std::vector<std::string> fs;
    for (dirent* e; (e = readdir(dd));) { bool ctl = false; for (const char* q = e->d_name; *q; q++) ctl |= (unsigned char)*q < 0x20 || *q == 0x7f; // 제어 문자가 든 파일 이름은 뺀다: 터미널에 글쇠로 쳐 넣기 때문에 ^C·엔터로 읽힌다
      if (e->d_name[0] != '.' && !ctl && runnable(d + "/" + e->d_name)) fs.push_back(d + "/" + e->d_name); }
    closedir(dd); std::sort(fs.begin(), fs.end()); for (auto& p : fs) add(p);
  }
  std::stable_sort(v.begin(), v.end(), [](const ExtApp& a, const ExtApp& b) { return a.name < b.name; });
  apps = v; return apps;
}

// ---- 아이콘: 아이콘 테마(hicolor)·pixmaps 의 png(svg 는 gdk-pixbuf 에 svg 로더가 있을 때만). 없으면 이름 첫 글자
static std::string iconFile(const std::string& n) {
  if (n.empty()) return "";
  auto okf = [](const std::string& p) { struct stat s; return !stat(p.c_str(), &s) && S_ISREG(s.st_mode) && s.st_size > 0 && s.st_size <= (4 << 20) && !access(p.c_str(), R_OK); }; // 보통 파일·4MB 까지만: Icon=/dev/zero 나 FIFO 를 통째로 읽다가 화면이 멈추지(메모리가 차지) 않게
  if (n[0] == '/') return okf(R() + n) ? R() + n : "";
  if (n.find('/') != std::string::npos || n.find("..") != std::string::npos) return ""; // 이름만(아이콘 폴더 밖으로 나가는 ../ 금지)
  for (auto b : {home() + "/.local/share/icons/hicolor", R() + "/usr/share/icons/hicolor"})
    for (const char* sz : {"64x64", "48x48", "96x96", "128x128", "256x256", "32x32", "scalable"})
      for (const char* ext : {".png", ".svg"}) { std::string p = b + "/" + sz + "/apps/" + n + ext; if (okf(p)) return p; }
  for (const char* ext : {".png", ".svg", ".xpm"}) { std::string p = R() + "/usr/share/pixmaps/" + n + ext; if (okf(p)) return p; }
  return "";
}
void extIcon(cairo_t* c, const ExtApp& a, double cx, double cy, double size, double alpha) {
  struct Ic { cairo_surface_t *src = nullptr, *fit = nullptr; int px = 0; };
  static std::map<std::string, Ic> cache; // id -> 그림(못 찾은 것도 기억)과 화면 픽셀 크기로 줄여 둔 것
  auto it = cache.find(a.id);
  if (it == cache.end()) { Ic ic; std::string p = iconFile(a.icon);
    if (!p.empty()) { std::ifstream f(p, std::ios::binary); ic.src = imageLoad(std::string((std::istreambuf_iterator<char>(f)), {}), 64, 64); }
    it = cache.emplace(a.id, ic).first; }
  Ic& ic = it->second; cairo_matrix_t m; cairo_get_matrix(c, &m);
  if (ic.src && m.xy == 0 && m.yx == 0 && m.xx > 0 && m.yy > 0) { // 돌리지 않은 화면: 한 번 줄여 두고 1:1 로 찍는다(매 프레임 줄이면 서랍이 두 배 느림)
    int px = int(std::lround(size * m.xx));
    if (ic.px != px) {
      double w = cairo_image_surface_get_width(ic.src), h = cairo_image_surface_get_height(ic.src), k = px / std::max(w, h);
      if (ic.fit) cairo_surface_destroy(ic.fit); ic.fit = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, px, px); ic.px = px; cairo_t* f = cairo_create(ic.fit);
      cairo_translate(f, (px - w * k) / 2, (px - h * k) / 2); cairo_scale(f, k, k); cairo_set_source_surface(f, ic.src, 0, 0); cairo_pattern_set_filter(cairo_get_source(f), CAIRO_FILTER_GOOD); cairo_paint(f); cairo_destroy(f);
    }
    double dx = cx - size / 2, dy = cy - size / 2; cairo_user_to_device(c, &dx, &dy);
    cairo_save(c); cairo_identity_matrix(c); cairo_set_source_surface(c, ic.fit, std::round(dx), std::round(dy)); cairo_paint_with_alpha(c, alpha); cairo_restore(c); return;
  }
  if (ic.src) { // 돌린 화면(lumi.conf ROTATE): 그때그때 줄여서
    double w = cairo_image_surface_get_width(ic.src), h = cairo_image_surface_get_height(ic.src), k = size / std::max(w, h);
    cairo_save(c); cairo_translate(c, cx - w * k / 2, cy - h * k / 2); cairo_scale(c, k, k); cairo_set_source_surface(c, ic.src, 0, 0);
    cairo_pattern_set_filter(cairo_get_source(c), CAIRO_FILTER_GOOD); cairo_paint_with_alpha(c, alpha); cairo_restore(c); return;
  }
  size_t n = a.name.empty() ? 0 : (unsigned char)a.name[0] < 0x80 ? 1 : (unsigned char)a.name[0] < 0xE0 ? 2 : (unsigned char)a.name[0] < 0xF0 ? 3 : 4;
  std::string ch = a.name.substr(0, n); if (n == 1) ch[0] = toupper(ch[0]);
  Txt t(c, ch, size * 0.8, 600); t.draw(c, cx - t.w / 2, cy - t.h / 2, INK, alpha);
}

// ---- 실행
static pid_t kid = 0; // 화면을 쓰고 있는 cage
bool extHolding() { return kid > 0; }
void extRun(Ui& u, const ExtApp& a) {
  if (a.term) { open(u, "term"); termRun(a.exec); return; }
  if (!runnable(R() + "/usr/bin/cage")) { // 그림 앱을 띄울 도구부터: 명령을 칸에 넣어 두고 사용자가 [실행] + 관리자 비밀번호
    open(u, "term"); termPrefill("sudo sh -c 'apt update && apt install -y cage'");
    sub(u, nullptr, tr("cage(약 200MB)를 먼저 깔아야 해요. [실행]을 눌러 주세요", "cage (about 200 MB) is needed first. Tap [Run].")); u.sayHideAt = now() + 8; return;
  }
  std::vector<std::string> args = {"cage"}; std::string rot = getenv("ROTATE") ? getenv("ROTATE") : "";
  for (int i = rot == "90" ? 1 : rot == "180" ? 2 : rot == "270" ? 3 : 0; i > 0; i--) args.push_back("-r"); // lumi.conf 화면 돌림을 cage 에도(90도씩)
  for (auto s : {"--", "/bin/sh", "-c"}) args.push_back(s); args.push_back("cd; exec " + a.exec); // 집 폴더에서(로봇 화면은 / 에서 돈다)
  std::vector<char*> av; for (auto& s : args) av.push_back(s.data()); av.push_back(nullptr);
  posix_spawnattr_t at; posix_spawnattr_init(&at); posix_spawnattr_setflags(&at, POSIX_SPAWN_SETSID); // 새 프로세스 묶음: 닫을 때 앱까지 한 번에
  // virtio(에뮬레이터)는 3D GPU 가 없어서 GL 로 그리면 검은 화면이 된다(RPi 판 mesa 에서 특히): pixman 으로 그린다
  if (!getenv("WLR_RENDERER")) {
    DIR* d = opendir((R() + "/sys/class/drm").c_str());
    for (dirent* e; d && (e = readdir(d));) if (!strncmp(e->d_name, "card", 4) && !strchr(e->d_name, '-')) {
      std::ifstream u(R() + "/sys/class/drm/" + e->d_name + "/device/uevent"); std::string l;
      while (std::getline(u, l)) if (l.rfind("DRIVER=", 0) == 0 && l.find("virtio") != std::string::npos) setenv("WLR_RENDERER", "pixman", 0); } // QEMU 는 DRIVER=virtio-pci
    if (d) closedir(d); }
  screenRelease(); pid_t p; double t0 = now(); int e = posix_spawn(&p, "/usr/bin/cage", nullptr, &at, av.data(), environ); posix_spawnattr_destroy(&at);
  if (e) { screenAcquire(); sub(u, nullptr, tr("앱을 띄우지 못했어요", "Couldn't start the app")); u.sayHideAt = now() + 4; return; }
  kid = p; Ui* up = &u; open(u, "");
  std::thread([p, t0, up] { int st = 0; waitpid(p, &st, 0);
    later([p, st, t0, up] { if (kid == p) kid = 0; screenAcquire(); up->calm.clear(); if (st && now() - t0 < 3) { sub(*up, nullptr, tr("앱을 띄우지 못했어요", "Couldn't start the app")); up->sayHideAt = now() + 4; } }); }).detach();
}
// 기본 브라우저(Cog = WPE WebKit, 키오스크용으로 작은 진짜 브라우저): 처음엔 cage·cog 를 깔게 터미널에 명령을 채워 두고, 깔렸으면 화면을 넘겨 전체 화면으로. 첫 화면은 구글
void browserOpen(Ui& u, const std::string& url) {
  if (!runnable(R() + "/usr/bin/cog") || !runnable(R() + "/usr/bin/cage")) {
    open(u, "web"); return; // 큰 브라우저(cage·cog)가 없으면 글 읽기 브라우저로. 전엔 깔게 하려고 숨긴 개발자 판·관리자 비밀번호로 보냈다(13차: 보통 사용자가 서랍 칸을 눌러 거기 갔다). 깔기는 터미널에서 sudo apt install cage cog
  }
  std::string safe; for (char ch : url) if (ch != '\'' && ch != '\\' && (unsigned char)ch >= 32) safe += ch;
  if (safe.rfind("http://", 0) && safe.rfind("https://", 0)) safe = "https://www.google.com";
  // 주소창·화면 키보드가 없어 글은 USB 키보드로 치거나 로봇 화면에서 주소를 정해 넘긴다. virtio(에뮬)는 GPU 가 없어 WebKit 합성을 끈다
  extRun(u, {"cog", tr("브라우저", "Browser"), "env ${WLR_RENDERER:+WEBKIT_DISABLE_COMPOSITING_MODE=1} cog --platform=wl '" + safe + "'", "", false});
}
// 그림 앱이 화면을 쓰는 동안 로봇도 터치를 같이 읽는다: 위 끝에서 아래로 길게 쓸면 앱을 닫는다(3초 안에 안 닫히면 강제로)
void extPointer(int kind, double x, double y) {
  static double y0 = -1;
  if (kind == 0) y0 = y < 24 ? y : -1;
  else if (kind == 1 && y0 >= 0 && y - y0 > 110 && kid > 0) {
    pid_t p = kid; kill(-p, SIGTERM); y0 = -1;
    std::thread([p] { sleep(3); later([p] { if (kid == p) kill(-p, SIGKILL); }); }).detach();
  } else if (kind == 2) y0 = -1;
}
void extTick(Ui& u, double dt) { appTick(u, dt); } // 앱이 화면을 써도 알람·타이머 소리는 난다
