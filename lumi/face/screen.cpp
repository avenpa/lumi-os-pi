// Display: straight to DRM/KMS (no Wayland or X). Draws into two dumb buffers alternately and flips on vsync (page flip).
// Input: reads /dev/input/event* directly. Touch and tablets (absolute coordinates) become screen pixels, keyboards use Linux key codes. New devices are rescanned every 2 s.
#include "face.h"
#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <dirent.h>
#include <fcntl.h>
#include <linux/input.h>
#include <linux/kd.h>
#include <map>
#include <poll.h>
#include <string>
#include <vector>
#include <sys/ioctl.h>
#include <sys/mman.h>
#include <unistd.h>
#include <xf86drm.h>
#include <xf86drmMode.h>

// draw in normal memory and copy once: cairo reading back from the screen buffer (write-combined) is very slow
static cairo_surface_t* shadow = nullptr; static cairo_t* sc = nullptr;
static int fd = -1, cur = 0; static uint32_t crtc = 0, conn = 0; static drmModeModeInfo mode; static bool pending = false;
struct Buf { uint32_t handle = 0, fb = 0, pitch = 0; size_t size = 0; uint8_t* map = nullptr; } buf[2];

static bool mkbuf(Buf& b, int w, int h) {
  drm_mode_create_dumb cd{}; cd.width = w; cd.height = h; cd.bpp = 32;
  if (drmIoctl(fd, DRM_IOCTL_MODE_CREATE_DUMB, &cd)) return false;
  b.handle = cd.handle; b.pitch = cd.pitch; b.size = cd.size;
  if (drmModeAddFB(fd, w, h, 24, 32, b.pitch, b.handle, &b.fb)) return false;
  drm_mode_map_dumb md{}; md.handle = b.handle; if (drmIoctl(fd, DRM_IOCTL_MODE_MAP_DUMB, &md)) return false;
  b.map = (uint8_t*)mmap(nullptr, b.size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, md.offset); if (b.map == MAP_FAILED) return false;
  memset(b.map, 0, b.size);
  return true;
}

// output: connector name (HDMI-A-1 etc.); empty = the first connected one
bool Screen::open(const char* output) {
  char path[32];
  // if no display is connected yet (HDMI detected late, cable out) do not exit but rescan every 2 s: exiting at once makes systemd respawn it every second, opening a new login session each time
  again:
  for (int i = 0; i < 4 && fd < 0; i++) {
    snprintf(path, sizeof path, "/dev/dri/card%d", i); fd = ::open(path, O_RDWR | O_CLOEXEC); if (fd < 0) continue;
    drmModeRes* r = drmModeGetResources(fd);
    for (int j = 0; r && j < r->count_connectors && !conn; j++) {
      drmModeConnector* c = drmModeGetConnector(fd, r->connectors[j]); if (!c) continue;
      char name[32]; snprintf(name, sizeof name, "%s-%u", drmModeGetConnectorTypeName(c->connector_type), c->connector_type_id);
      if (c->connection == DRM_MODE_CONNECTED && c->count_modes && (!output || !*output || !strcmp(output, name))) {
        mode = c->modes[0]; for (int k = 0; k < c->count_modes; k++) if (c->modes[k].type & DRM_MODE_TYPE_PREFERRED) { mode = c->modes[k]; break; }
        drmModeEncoder* e = c->encoder_id ? drmModeGetEncoder(fd, c->encoder_id) : nullptr;
        if (e && e->crtc_id) crtc = e->crtc_id;
        // if no CRTC is bound yet, any usable one
        for (int k = 0; !crtc && k < c->count_encoders; k++) {
          drmModeEncoder* e2 = drmModeGetEncoder(fd, c->encoders[k]);
          for (int m = 0; e2 && m < r->count_crtcs; m++) if (e2->possible_crtcs & (1 << m)) { crtc = r->crtcs[m]; break; }
          drmModeFreeEncoder(e2);
        }
        drmModeFreeEncoder(e); if (crtc) conn = c->connector_id;
      }
      drmModeFreeConnector(c);
    }
    drmModeFreeResources(r);
    if (!conn) { ::close(fd); fd = -1; }
  }
  if (fd < 0) { static bool told = false; if (!told) fprintf(stderr, "lumi-face: 연결된 화면이 없어요(2초마다 다시 찾아요)\n"); told = true; sleep(2); goto again; }
  W = mode.hdisplay; H = mode.vdisplay;
  if (!mkbuf(buf[0], W, H) || !mkbuf(buf[1], W, H)) { fprintf(stderr, "lumi-face: 화면 버퍼를 못 만들었어요\n"); return false; }
  shadow = cairo_image_surface_create(CAIRO_FORMAT_RGB24, W, H); sc = cairo_create(shadow);
  // keep the tty1 text cursor from being drawn on top (stdin = tty1)
  ioctl(0, KDSETMODE, KD_GRAPHICS);
  fprintf(stderr, "lumi-face: %dx%d@%d\n", W, H, mode.vrefresh);
  return true;
}

// areas the back buffer missed (changed in the previous frame)
static int behind[4] = {0, 0, 1 << 30, 1 << 30};
// novs: the device's flip does not wait for vsync (emulator virtio-gpu); then pace to 60Hz with the clock
static double queued = 0; static bool novs = false;
static double mono() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
// even a vsync display flips immediately when flipped right before the next vblank: treating one early flip as "no vsync" would let the clock-based 60Hz drift from the real vblank and make frames irregular (16/33 ms) -> require five early flips in a row
static void flipped(int, unsigned, unsigned, unsigned, void*) {
  static int fast = 0; pending = false; fast = mono() - queued < 0.002 ? fast + 1 : 0; novs = fast >= 5; }
static bool pageFlip(uint32_t fb) { if (drmModePageFlip(fd, crtc, fb, DRM_MODE_PAGE_FLIP_EVENT, nullptr)) return false; queued = mono(); return pending = true; }
static void settle() {
  drmEventContext ev{}; ev.version = 2; ev.page_flip_handler = flipped;
  // until the flip is visible
  while (pending) { pollfd p{fd, POLLIN, 0}; if (::poll(&p, 1, 100) > 0) drmHandleEvent(fd, &ev); else pending = false; }
  if (novs) { double t = mono(); usleep(useconds_t((std::ceil(t * 60) / 60 - t) * 1e6) + 1); }
}
cairo_t* Screen::begin() { settle(); cur ^= 1; return sc; }
// the shadow surface holds a half-drawn picture, so copy the whole next frame
void Screen::abort() { cur ^= 1; cairo_destroy(sc); sc = cairo_create(shadow); std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30; }
// modeset: next frame goes through setcrtc (first time or after re-acquiring) / lost: another program took the display (DRM master)
static bool modeset = true, lost = false;
// the back buffer is the picture from two frames ago: copy only what changed this time plus what changed last time
void Screen::flip(const int* d) {
  cairo_surface_flush(shadow); const uint8_t* p = cairo_image_surface_get_data(shadow); int st = cairo_image_surface_get_stride(shadow);
  int x0 = std::max(0, std::min(d[0], behind[0])), y0 = std::max(0, std::min(d[1], behind[1])), x1 = std::min(W, std::max(d[2], behind[2])), y1 = std::min(H, std::max(d[3], behind[3]));
  for (int y = y0; y < y1 && x1 > x0; y++) memcpy(buf[cur].map + y * buf[cur].pitch + x0 * 4, p + y * st + x0 * 4, size_t(x1 - x0) * 4);
  std::copy(d, d + 4, behind);
  // switch the display only after the first frame is fully drawn: until then the boot screen (the plymouth eyes) stays visible
  if (modeset) { modeset = false; std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30;
    if (drmModeSetCrtc(fd, crtc, buf[cur].fb, 0, 0, &conn, 1, &mode)) { perror("lumi-face: setcrtc"); lost = errno == EACCES || errno == EPERM; } return; }
  // driver that cannot page flip
  if (!pageFlip(buf[cur].fb) && drmModeSetCrtc(fd, crtc, buf[cur].fb, 0, 0, &conn, 1, &mode)) lost = errno == EACCES || errno == EPERM;
}
// true while we hold it. If another app took it (lost), try to grab it again and, if that works, do a full modeset on the next frame like the first one
bool Screen::master() {
  if (lost && drmSetMaster(fd) == 0) { lost = false; modeset = true; std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30; }
  return !lost;
}
void screenRelease() { settle(); drmDropMaster(fd); }
// another program used the display, so redraw both buffers fully
void screenAcquire() { drmSetMaster(fd); ioctl(0, KDSETMODE, KD_GRAPHICS); modeset = true; std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30; }
// tty1 is not switched to text mode: so text does not show through when the display comes back
void Screen::close() { ::close(fd); }

// ---- input
// slot: finger slot being read / own: finger slot being followed / n: number of fingers touching / btn: device that reports BTN_TOUCH
struct Dev { int fd; bool abs, mt; input_absinfo ax, ay; double x = 0, y = 0; bool down = false, was = false; int slot = 0, own = 0, n = 0; bool btn = false; };
static std::map<std::string, Dev> devs; static double lastScan = -9; static bool shiftL = false, shiftR = false, ctrlL = false, ctrlR = false;
static bool bit(const unsigned long* b, int i) { return b[i / (8 * sizeof(long))] >> (i % (8 * sizeof(long))) & 1; }
static void scan() {
  DIR* d = opendir("/dev/input"); if (!d) return; std::vector<std::string> seen;
  while (dirent* e = readdir(d)) {
    if (!strncmp(e->d_name, "event", 5)) seen.push_back(e->d_name);
    if (strncmp(e->d_name, "event", 5) || devs.count(e->d_name)) continue;
    std::string p = std::string("/dev/input/") + e->d_name; int f = ::open(p.c_str(), O_RDONLY | O_NONBLOCK | O_CLOEXEC); if (f < 0) continue;
    unsigned long ev[1] = {}, ab[(ABS_MAX + 1) / (8 * sizeof(long)) + 1] = {}, kb[(KEY_MAX + 1) / (8 * sizeof(long)) + 1] = {};
    ioctl(f, EVIOCGBIT(0, sizeof ev), ev); ioctl(f, EVIOCGBIT(EV_ABS, sizeof ab), ab); ioctl(f, EVIOCGBIT(EV_KEY, sizeof kb), kb);
    Dev v{f, false, false, {}, {}};
    v.mt = bit(ab, ABS_MT_POSITION_X); v.btn = bit(kb, BTN_TOUCH) || bit(kb, BTN_LEFT);
    // absolute-coordinate devices without a press key (accelerometers, joysticks) are not touch: each value change would count as a "touch" and keep the screen from dimming
    v.abs = v.mt || (bit(ab, ABS_X) && v.btn);
    if (v.abs) { ioctl(f, EVIOCGABS(v.mt ? ABS_MT_POSITION_X : ABS_X), &v.ax); ioctl(f, EVIOCGABS(v.mt ? ABS_MT_POSITION_Y : ABS_Y), &v.ay); }
    // devices with only buttons (power etc.) are ignored
    if (!v.abs && !bit(kb, KEY_A)) { ::close(f); devs[e->d_name] = {-1, false, false, {}, {}}; continue; }
    devs[e->d_name] = v;
  }
  closedir(d);
  // forget an ignored device that vanished (a touch device may be plugged in under the same name)
  for (auto it = devs.begin(); it != devs.end();) if (it->second.fd < 0 && std::find(seen.begin(), seen.end(), it->first) == seen.end()) it = devs.erase(it); else ++it;
}
void Screen::poll(int ms, std::function<void(int, double, double)> ptr, std::function<void(int, bool, bool)> key) {
  if (now() - lastScan > 2) { lastScan = now(); scan(); }
  std::vector<pollfd> ps; for (auto& [n, d] : devs) if (d.fd >= 0) ps.push_back({d.fd, POLLIN, 0});
  // wake when another thread's result (later) arrives while waiting (runLater does the reading)
  if (ms > 0) ps.push_back({laterFd(), POLLIN, 0});
  if (::poll(ps.data(), ps.size(), ms) <= 0) return;
  std::vector<std::string> gone;
  for (auto& [n, d] : devs) {
    if (d.fd < 0) continue; input_event e;
    while (true) {
      ssize_t r = read(d.fd, &e, sizeof e);
      // unplugged device: remove it from the list so it is reopened when plugged in again (same eventN)
      if (r != sizeof e) { if (r < 0 && errno == ENODEV) { ::close(d.fd); d.fd = -1; gone.push_back(n); if (d.was) ptr(2, d.x, d.y); } break; }
      if (e.type == EV_ABS) {
        auto sc = [](const input_absinfo& a, int v, int n) { return a.maximum > a.minimum ? double(v - a.minimum) / (a.maximum - a.minimum) * n : 0; };
        // two fingers: follow only the first finger that touched (own). Otherwise the two positions mix and the pointer jumps, and lifting just one finger would count as a release.
        if (e.code == ABS_MT_SLOT) d.slot = e.value;
        else if (e.code == ABS_MT_TRACKING_ID) { if (e.value >= 0) { if (d.n++ == 0) d.own = d.slot; if (!d.btn) d.down = true; } else { d.n = std::max(0, d.n - 1); if (d.slot == d.own || d.n == 0) { d.down = false; if (d.n > 0) d.own = -1; } } }
        else if (d.mt && d.slot != d.own) {}
        else if (e.code == (d.mt ? ABS_MT_POSITION_X : ABS_X)) d.x = sc(d.ax, e.value, W);
        else if (e.code == (d.mt ? ABS_MT_POSITION_Y : ABS_Y)) d.y = sc(d.ay, e.value, H);
      } else if (e.type == EV_KEY) {
        if (e.code == BTN_TOUCH || e.code == BTN_LEFT) { if (!d.mt || !e.value) d.down = e.value; else if (d.own >= 0) d.down = true; if (!e.value) { d.n = 0; d.own = 0; } }
        else if (e.code == KEY_LEFTSHIFT) shiftL = e.value; else if (e.code == KEY_RIGHTSHIFT) shiftR = e.value;
        else if (e.code == KEY_LEFTCTRL) ctrlL = e.value; else if (e.code == KEY_RIGHTCTRL) ctrlR = e.value;
        // press and repeat
        else if (e.value && e.code < BTN_MISC) key(e.code, shiftL || shiftR, ctrlL || ctrlR);
      } else if (e.type == EV_SYN && e.code == SYN_REPORT && d.abs) {
        ptr(d.down && !d.was ? 0 : !d.down && d.was ? 2 : 1, d.x, d.y); d.was = d.down;
      }
    }
  }
  for (auto& n : gone) devs.erase(n);
}
