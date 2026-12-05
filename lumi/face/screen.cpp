// 화면: DRM/KMS 에 직접(Wayland·X 없음). 덤 버퍼 두 장을 번갈아 그리고 vsync 에 맞춰 넘긴다(page flip).
// 입력: /dev/input/event* 를 직접 읽는다. 터치·태블릿(절대 좌표)은 화면 픽셀로, 키보드는 리눅스 키 번호로. 새 장치는 2초마다 다시 찾는다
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

static cairo_surface_t* shadow = nullptr; static cairo_t* sc = nullptr; // 보통 메모리에 그리고 한 번에 복사: 화면 버퍼(write-combined)를 cairo 가 되읽으면 매우 느리다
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

bool Screen::open(const char* output) { // output: 커넥터 이름(HDMI-A-1 등). 비우면 처음 연결된 것
  char path[32];
  again: // 연결된 화면이 아직 없으면(HDMI 가 늦게 잡힘·선이 빠짐) 끝내지 않고 2초마다 다시 찾는다: 바로 끝내면 systemd 가 1초마다 로그인 세션을 새로 열며 다시 띄운다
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
        for (int k = 0; !crtc && k < c->count_encoders; k++) { // 아직 묶인 CRTC 가 없으면 쓸 수 있는 것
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
  ioctl(0, KDSETMODE, KD_GRAPHICS); // tty1 글자 커서가 위에 그려지지 않게(stdin = tty1)
  fprintf(stderr, "lumi-face: %dx%d@%d\n", W, H, mode.vrefresh);
  return true;
}

static int behind[4] = {0, 0, 1 << 30, 1 << 30}; // 뒤 버퍼가 놓친 곳(지난 프레임에 바뀐 곳)
static double queued = 0; static bool novs = false; // novs: 넘김이 vsync 를 안 기다리는 장치(에뮬의 virtio-gpu). 그땐 시계로 60Hz 에 맞춘다
static double mono() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
static void flipped(int, unsigned, unsigned, unsigned, void*) { // vsync 가 있는 화면도 다음 vblank 직전에 넘기면 바로 끝난다: 한 번 빨랐다고 '없음'으로 보면 시계 60Hz 가 실제 vblank 와 어긋나 프레임이 16/33ms 로 들쭉날쭉하다 -> 다섯 번 내리 빨라야
  static int fast = 0; pending = false; fast = mono() - queued < 0.002 ? fast + 1 : 0; novs = fast >= 5; }
static bool pageFlip(uint32_t fb) { if (drmModePageFlip(fd, crtc, fb, DRM_MODE_PAGE_FLIP_EVENT, nullptr)) return false; queued = mono(); return pending = true; }
static void settle() {
  drmEventContext ev{}; ev.version = 2; ev.page_flip_handler = flipped;
  while (pending) { pollfd p{fd, POLLIN, 0}; if (::poll(&p, 1, 100) > 0) drmHandleEvent(fd, &ev); else pending = false; } // 넘긴 게 보일 때까지
  if (novs) { double t = mono(); usleep(useconds_t((std::ceil(t * 60) / 60 - t) * 1e6) + 1); }
}
cairo_t* Screen::begin() { settle(); cur ^= 1; return sc; }
void Screen::abort() { cur ^= 1; cairo_destroy(sc); sc = cairo_create(shadow); std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30; } // 그림자 표면엔 그리다 만 그림이 남았으니 다음 프레임은 통째로 옮긴다
static bool modeset = true, lost = false; // modeset: 다음 프레임은 setcrtc 로(처음·다시 잡았을 때) · lost: 다른 프로그램이 화면(DRM master)을 가져갔다
void Screen::flip(const int* d) { // 뒤 버퍼는 두 프레임 전 그림: 이번에 바뀐 곳 + 지난번에 바뀐 곳만 옮긴다
  cairo_surface_flush(shadow); const uint8_t* p = cairo_image_surface_get_data(shadow); int st = cairo_image_surface_get_stride(shadow);
  int x0 = std::max(0, std::min(d[0], behind[0])), y0 = std::max(0, std::min(d[1], behind[1])), x1 = std::min(W, std::max(d[2], behind[2])), y1 = std::min(H, std::max(d[3], behind[3]));
  for (int y = y0; y < y1 && x1 > x0; y++) memcpy(buf[cur].map + y * buf[cur].pitch + x0 * 4, p + y * st + x0 * 4, size_t(x1 - x0) * 4);
  std::copy(d, d + 4, behind);
  if (modeset) { modeset = false; std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30; // 첫 프레임을 다 그린 뒤에야 화면을 바꾼다: 그때까지 부팅 화면(plymouth 의 눈)이 그대로 보인다
    if (drmModeSetCrtc(fd, crtc, buf[cur].fb, 0, 0, &conn, 1, &mode)) { perror("lumi-face: setcrtc"); lost = errno == EACCES || errno == EPERM; } return; }
  if (!pageFlip(buf[cur].fb) && drmModeSetCrtc(fd, crtc, buf[cur].fb, 0, 0, &conn, 1, &mode)) lost = errno == EACCES || errno == EPERM; // page flip 을 못 하는 드라이버
}
bool Screen::master() { // 잡고 있으면 참. 다른 앱에 뺏겼으면(lost) 다시 잡아 보고, 되면 다음 프레임은 처음처럼 전체 modeset
  if (lost && drmSetMaster(fd) == 0) { lost = false; modeset = true; std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30; }
  return !lost;
}
void screenRelease() { settle(); drmDropMaster(fd); }
void screenAcquire() { drmSetMaster(fd); ioctl(0, KDSETMODE, KD_GRAPHICS); modeset = true; std::fill(behind, behind + 4, 0); behind[2] = behind[3] = 1 << 30; } // 다른 프로그램이 썼으니 두 버퍼 다 통째로
void Screen::close() { ::close(fd); } // tty1 은 글자 모드로 안 돌린다: 다시 켜질 때까지 글자가 비치지 않게

// ---- 입력
struct Dev { int fd; bool abs, mt; input_absinfo ax, ay; double x = 0, y = 0; bool down = false, was = false; int slot = 0, own = 0, n = 0; bool btn = false; }; // slot: 지금 받는 손가락 칸 · own: 따라가는 손가락 칸 · n: 닿은 손가락 수 · btn: BTN_TOUCH 를 주는 장치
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
    v.abs = v.mt || (bit(ab, ABS_X) && v.btn); // 누름 글쇠가 없는 절대 좌표 장치(가속도 센서·조이스틱)는 터치가 아니다: 값이 흐를 때마다 '만짐'으로 쳐서 화면이 안 어두워진다
    if (v.abs) { ioctl(f, EVIOCGABS(v.mt ? ABS_MT_POSITION_X : ABS_X), &v.ax); ioctl(f, EVIOCGABS(v.mt ? ABS_MT_POSITION_Y : ABS_Y), &v.ay); }
    if (!v.abs && !bit(kb, KEY_A)) { ::close(f); devs[e->d_name] = {-1, false, false, {}, {}}; continue; } // 버튼만 있는 장치(전원 등)는 안 봄
    devs[e->d_name] = v;
  }
  closedir(d);
  for (auto it = devs.begin(); it != devs.end();) if (it->second.fd < 0 && std::find(seen.begin(), seen.end(), it->first) == seen.end()) it = devs.erase(it); else ++it; // 안 보기로 한 장치가 사라졌으면 잊는다(그 이름으로 터치가 새로 꽂힐 수 있다)
}
void Screen::poll(int ms, std::function<void(int, double, double)> ptr, std::function<void(int, bool, bool)> key) {
  if (now() - lastScan > 2) { lastScan = now(); scan(); }
  std::vector<pollfd> ps; for (auto& [n, d] : devs) if (d.fd >= 0) ps.push_back({d.fd, POLLIN, 0});
  if (ms > 0) ps.push_back({laterFd(), POLLIN, 0}); // 기다리는 동안 다른 스레드 결과(later)가 오면 깬다(읽기는 runLater 가)
  if (::poll(ps.data(), ps.size(), ms) <= 0) return;
  std::vector<std::string> gone;
  for (auto& [n, d] : devs) {
    if (d.fd < 0) continue; input_event e;
    while (true) {
      ssize_t r = read(d.fd, &e, sizeof e);
      if (r != sizeof e) { if (r < 0 && errno == ENODEV) { ::close(d.fd); d.fd = -1; gone.push_back(n); if (d.was) ptr(2, d.x, d.y); } break; } // 뽑힌 장치: 목록에서 지워야 다시 꽂았을 때(같은 eventN) 다시 연다
      if (e.type == EV_ABS) {
        auto sc = [](const input_absinfo& a, int v, int n) { return a.maximum > a.minimum ? double(v - a.minimum) / (a.maximum - a.minimum) * n : 0; };
        if (e.code == ABS_MT_SLOT) d.slot = e.value; // 두 손가락: 처음 닿은 손가락(own)만 따라간다. 안 그러면 두 자리가 섞여 포인터가 튀고, 한 손가락만 떼도 '뗌'이 된다
        else if (e.code == ABS_MT_TRACKING_ID) { if (e.value >= 0) { if (d.n++ == 0) d.own = d.slot; if (!d.btn) d.down = true; } else { d.n = std::max(0, d.n - 1); if (d.slot == d.own || d.n == 0) { d.down = false; if (d.n > 0) d.own = -1; } } }
        else if (d.mt && d.slot != d.own) {}
        else if (e.code == (d.mt ? ABS_MT_POSITION_X : ABS_X)) d.x = sc(d.ax, e.value, W);
        else if (e.code == (d.mt ? ABS_MT_POSITION_Y : ABS_Y)) d.y = sc(d.ay, e.value, H);
      } else if (e.type == EV_KEY) {
        if (e.code == BTN_TOUCH || e.code == BTN_LEFT) { if (!d.mt || !e.value) d.down = e.value; else if (d.own >= 0) d.down = true; if (!e.value) { d.n = 0; d.own = 0; } }
        else if (e.code == KEY_LEFTSHIFT) shiftL = e.value; else if (e.code == KEY_RIGHTSHIFT) shiftR = e.value;
        else if (e.code == KEY_LEFTCTRL) ctrlL = e.value; else if (e.code == KEY_RIGHTCTRL) ctrlR = e.value;
        else if (e.value && e.code < BTN_MISC) key(e.code, shiftL || shiftR, ctrlL || ctrlR); // 누름·반복
      } else if (e.type == EV_SYN && e.code == SYN_REPORT && d.abs) {
        ptr(d.down && !d.was ? 0 : !d.down && d.was ? 2 : 1, d.x, d.y); d.was = d.down;
      }
    }
  }
  for (auto& n : gone) devs.erase(n);
}
