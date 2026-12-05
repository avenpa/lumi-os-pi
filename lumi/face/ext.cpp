// Apps installed from a terminal (apt, pip, downloaded binaries) show up in the drawer and launch on tap. There is no separate list; the standard Linux locations are read:
//  - .desktop entries (freedesktop standard): applications/ under ~/.local/share, /usr/local/share, /usr/share and flatpak
//  - commands without a .desktop (cmatrix, sl, ...): executables in /usr/bin and /usr/games from packages installed directly with sudo (per /var/log/apt/history.log, excluding dependencies)
//  - executables in ~/.local/bin and /usr/local/bin (pip --user, downloaded)
// Launch: text apps (Terminal=true, commands) run in the terminal view; graphical apps hand the screen to cage (Wayland kiosk). cage pulls in mesa (+200MB), so it is not in the image and is installed the first time a graphical app is tapped.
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

static std::string R() { const char* r = getenv("LUMI_ROOT"); return r ? r : ""; } // test hook: prepended to the system directories (face.test)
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

// One [Desktop Entry] -> one app. Skips hidden (NoDisplay, Hidden), desktop-specific (OnlyShowIn) and missing-executable (TryExec) entries. Field codes such as %f %u in Exec are removed (the app starts without a file).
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
  a.name = isEn() ? (!m["Name[en_US]"].empty() ? m["Name[en_US]"] : !m["Name[en]"].empty() ? m["Name[en]"] : m["Name"]) // follows the UI language: English = Name[en_US], Name[en], Name
                    : !m["Name[ko_KR]"].empty() ? m["Name[ko_KR]"] : !m["Name[ko]"].empty() ? m["Name[ko]"] : m["Name"]; a.exec = ex; a.icon = m["Icon"]; a.term = is("Terminal");
  return !a.name.empty() && !a.exec.empty();
}
// Packages installed directly with sudo apt: Install lines in the log that have Requested-By and are not automatic, minus anything later removed or purged. Packages baked into the image have no log entry.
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
// Executables installed by the package. If it also installed a .desktop, that entry is shown instead, so return an empty list.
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
const std::vector<ExtApp>& extApps() { // Called by the drawer. Checks every 2 s whether the folders or the log changed, and rescans only then.
  if (now() - checkedAt < 2) return apps; checkedAt = now();
  std::map<std::string, time_t> m; for (auto& d : appDirs()) m[d] = mtime(d); for (auto& d : binDirs()) m[d] = mtime(d); m[R() + HIST] = mtime(R() + HIST);
  if (m == seenAt && seenEn == isEn()) return apps; seenAt = m; seenEn = isEn(); // re-read names when the language changes
  std::vector<ExtApp> v; std::set<std::string> ids, names;
  for (auto& d : appDirs()) { // for the same .desktop name the earlier (user) one wins, even when it is hidden with Hidden
    DIR* dd = opendir(d.c_str()); if (!dd) continue; std::vector<std::string> fs;
    for (dirent* e; (e = readdir(dd));) if (ends(e->d_name, ".desktop")) fs.push_back(e->d_name);
    closedir(dd);
    for (auto& n : fs) { ExtApp a; a.id = n; if (ids.insert(n).second && desktopApp(d + "/" + n, a) && names.insert(a.name).second) v.push_back(a); }
  }
  auto add = [&](const std::string& p) { ExtApp a; a.id = "bin:" + p; a.name = base(p); a.exec = quote(p); a.term = true; if (names.insert(a.name).second) v.push_back(a); };
  std::ifstream hf(R() + HIST); std::string log((std::istreambuf_iterator<char>(hf)), {});
  for (auto& p : aptMine(log)) {
    auto b = pkgBins(p); auto same = std::find_if(b.begin(), b.end(), [&](const std::string& x) { return base(x) == p; });
    if (same != b.end()) b = {*same}; if (b.size() > 8) b.resize(8); // For packages with many commands (bsdgames etc.): the one named like the package, otherwise up to 8
    for (auto& x : b) add(x);
  }
  for (auto& d : binDirs()) {
    DIR* dd = opendir(d.c_str()); if (!dd) continue; std::vector<std::string> fs;
    for (dirent* e; (e = readdir(dd));) { bool ctl = false; for (const char* q = e->d_name; *q; q++) ctl |= (unsigned char)*q < 0x20 || *q == 0x7f; // Skip file names with control characters: they are typed into the terminal as keystrokes and would be read as ^C or Enter.
      if (e->d_name[0] != '.' && !ctl && runnable(d + "/" + e->d_name)) fs.push_back(d + "/" + e->d_name); }
    closedir(dd); std::sort(fs.begin(), fs.end()); for (auto& p : fs) add(p);
  }
  std::stable_sort(v.begin(), v.end(), [](const ExtApp& a, const ExtApp& b) { return a.name < b.name; });
  apps = v; return apps;
}

// ---- icons: png from the icon theme (hicolor) and pixmaps (svg only if gdk-pixbuf has an svg loader). Otherwise the first letter of the name.
static std::string iconFile(const std::string& n) {
  if (n.empty()) return "";
  auto okf = [](const std::string& p) { struct stat s; return !stat(p.c_str(), &s) && S_ISREG(s.st_mode) && s.st_size > 0 && s.st_size <= (4 << 20) && !access(p.c_str(), R_OK); }; // Regular files up to 4MB only: reading Icon=/dev/zero or a FIFO whole would hang the screen and fill memory.
  if (n[0] == '/') return okf(R() + n) ? R() + n : "";
  if (n.find('/') != std::string::npos || n.find("..") != std::string::npos) return ""; // name only (no ../ out of the icon folders)
  for (auto b : {home() + "/.local/share/icons/hicolor", R() + "/usr/share/icons/hicolor"})
    for (const char* sz : {"64x64", "48x48", "96x96", "128x128", "256x256", "32x32", "scalable"})
      for (const char* ext : {".png", ".svg"}) { std::string p = b + "/" + sz + "/apps/" + n + ext; if (okf(p)) return p; }
  for (const char* ext : {".png", ".svg", ".xpm"}) { std::string p = R() + "/usr/share/pixmaps/" + n + ext; if (okf(p)) return p; }
  return "";
}
void extIcon(cairo_t* c, const ExtApp& a, double cx, double cy, double size, double alpha) {
  struct Ic { cairo_surface_t *src = nullptr, *fit = nullptr; int px = 0; };
  static std::map<std::string, Ic> cache; // id -> image (misses are cached too) and a copy scaled to the screen pixel size
  auto it = cache.find(a.id);
  if (it == cache.end()) { Ic ic; std::string p = iconFile(a.icon);
    if (!p.empty()) { std::ifstream f(p, std::ios::binary); ic.src = imageLoad(std::string((std::istreambuf_iterator<char>(f)), {}), 64, 64); }
    it = cache.emplace(a.id, ic).first; }
  Ic& ic = it->second; cairo_matrix_t m; cairo_get_matrix(c, &m);
  if (ic.src && m.xy == 0 && m.yx == 0 && m.xx > 0 && m.yy > 0) { // Unrotated screen: scale once and blit 1:1 (scaling every frame makes the drawer twice as slow)
    int px = int(std::lround(size * m.xx));
    if (ic.px != px) {
      double w = cairo_image_surface_get_width(ic.src), h = cairo_image_surface_get_height(ic.src), k = px / std::max(w, h);
      if (ic.fit) cairo_surface_destroy(ic.fit); ic.fit = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, px, px); ic.px = px; cairo_t* f = cairo_create(ic.fit);
      cairo_translate(f, (px - w * k) / 2, (px - h * k) / 2); cairo_scale(f, k, k); cairo_set_source_surface(f, ic.src, 0, 0); cairo_pattern_set_filter(cairo_get_source(f), CAIRO_FILTER_GOOD); cairo_paint(f); cairo_destroy(f);
    }
    double dx = cx - size / 2, dy = cy - size / 2; cairo_user_to_device(c, &dx, &dy);
    cairo_save(c); cairo_identity_matrix(c); cairo_set_source_surface(c, ic.fit, std::round(dx), std::round(dy)); cairo_paint_with_alpha(c, alpha); cairo_restore(c); return;
  }
  if (ic.src) { // Rotated screen (lumi.conf ROTATE): scale on the fly
    double w = cairo_image_surface_get_width(ic.src), h = cairo_image_surface_get_height(ic.src), k = size / std::max(w, h);
    cairo_save(c); cairo_translate(c, cx - w * k / 2, cy - h * k / 2); cairo_scale(c, k, k); cairo_set_source_surface(c, ic.src, 0, 0);
    cairo_pattern_set_filter(cairo_get_source(c), CAIRO_FILTER_GOOD); cairo_paint_with_alpha(c, alpha); cairo_restore(c); return;
  }
  size_t n = a.name.empty() ? 0 : (unsigned char)a.name[0] < 0x80 ? 1 : (unsigned char)a.name[0] < 0xE0 ? 2 : (unsigned char)a.name[0] < 0xF0 ? 3 : 4;
  std::string ch = a.name.substr(0, n); if (n == 1) ch[0] = toupper(ch[0]);
  Txt t(c, ch, size * 0.8, 600); t.draw(c, cx - t.w / 2, cy - t.h / 2, INK, alpha);
}

// ---- launching
static pid_t kid = 0; // the cage that owns the screen
bool extHolding() { return kid > 0; }
void extRun(Ui& u, const ExtApp& a) {
  if (a.term) { open(u, "term"); termRun(a.exec); return; }
  if (!runnable(R() + "/usr/bin/cage")) { // Get the tooling first for graphical apps: put the command in the terminal input and the user presses [Run] plus the admin password
    open(u, "term"); termPrefill("sudo sh -c 'apt update && apt install -y cage'");
    sub(u, nullptr, tr("cage(약 200MB)를 먼저 깔아야 해요. [실행]을 눌러 주세요", "cage (about 200 MB) is needed first. Tap [Run].")); u.sayHideAt = now() + 8; return;
  }
  std::vector<std::string> args = {"cage"}; std::string rot = getenv("ROTATE") ? getenv("ROTATE") : "";
  for (int i = rot == "90" ? 1 : rot == "180" ? 2 : rot == "270" ? 3 : 0; i > 0; i--) args.push_back("-r"); // apply the lumi.conf screen rotation to cage too (in 90-degree steps)
  for (auto s : {"--", "/bin/sh", "-c"}) args.push_back(s); args.push_back("cd; exec " + a.exec); // from the home folder (the robot screen runs in /)
  std::vector<char*> av; for (auto& s : args) av.push_back(s.data()); av.push_back(nullptr);
  posix_spawnattr_t at; posix_spawnattr_init(&at); posix_spawnattr_setflags(&at, POSIX_SPAWN_SETSID); // new process group so closing kills the app and its children
  // virtio (emulator) has no 3D GPU, so GL rendering gives a black screen (especially with the RPi mesa): render with pixman
  if (!getenv("WLR_RENDERER")) {
    DIR* d = opendir((R() + "/sys/class/drm").c_str());
    for (dirent* e; d && (e = readdir(d));) if (!strncmp(e->d_name, "card", 4) && !strchr(e->d_name, '-')) {
      std::ifstream u(R() + "/sys/class/drm/" + e->d_name + "/device/uevent"); std::string l;
      while (std::getline(u, l)) if (l.rfind("DRIVER=", 0) == 0 && l.find("virtio") != std::string::npos) setenv("WLR_RENDERER", "pixman", 0); } // QEMU uses DRIVER=virtio-pci
    if (d) closedir(d); }
  screenRelease(); pid_t p; double t0 = now(); int e = posix_spawn(&p, "/usr/bin/cage", nullptr, &at, av.data(), environ); posix_spawnattr_destroy(&at);
  if (e) { screenAcquire(); sub(u, nullptr, tr("앱을 띄우지 못했어요", "Couldn't start the app")); u.sayHideAt = now() + 4; return; }
  kid = p; Ui* up = &u; open(u, "");
  std::thread([p, t0, up] { int st = 0; waitpid(p, &st, 0);
    later([p, st, t0, up] { if (kid == p) kid = 0; screenAcquire(); up->calm.clear(); if (st && now() - t0 < 3) { sub(*up, nullptr, tr("앱을 띄우지 못했어요", "Couldn't start the app")); up->sayHideAt = now() + 4; } }); }).detach();
}
// Default browser (Cog = WPE WebKit, a small real browser for kiosks): the first time, fill the terminal with the command to install cage and cog; once installed, hand over the screen in full screen. The start page is Google.
void browserOpen(Ui& u, const std::string& url) {
  if (!runnable(R() + "/usr/bin/cog") || !runnable(R() + "/usr/bin/cage")) {
    open(u, "web"); return; // Without the big browser (cage, cog) fall back to a text browser. Installing happens in the terminal with: sudo apt install cage cog
  }
  std::string safe; for (char ch : url) if (ch != '\'' && ch != '\\' && (unsigned char)ch >= 32) safe += ch;
  if (safe.rfind("http://", 0) && safe.rfind("https://", 0)) safe = "https://www.google.com";
  // No address bar or on-screen keyboard: type with a USB keyboard, or pick the address on the robot screen and pass it in. virtio (emulator) has no GPU, so WebKit compositing is turned off.
  extRun(u, {"cog", tr("브라우저", "Browser"), "env ${WLR_RENDERER:+WEBKIT_DISABLE_COMPOSITING_MODE=1} cog --platform=wl '" + safe + "'", "", false});
}
// While a graphical app owns the screen the robot also reads touch: a long swipe down from the top edge closes the app (forced after 3 s if it does not close).
void extPointer(int kind, double x, double y) {
  static double y0 = -1;
  if (kind == 0) y0 = y < 24 ? y : -1;
  else if (kind == 1 && y0 >= 0 && y - y0 > 110 && kid > 0) {
    pid_t p = kid; kill(-p, SIGTERM); y0 = -1;
    std::thread([p] { sleep(3); later([p] { if (kid == p) kill(-p, SIGKILL); }); }).detach();
  } else if (kind == 2) y0 = -1;
}
void extTick(Ui& u, double dt) { appTick(u, dt); } // alarm and timer sounds still play while the app owns the screen
