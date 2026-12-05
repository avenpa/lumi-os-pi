// Sounds (chimes, music), photos and QR. Music files are fetched from the device server's music/, decoded with libsndfile (mp3, flac, ogg, opus, wav) and played through PipeWire.
// m4a and aac are not played: the decoder (faad2) is GPL, and linking it into this closed program would cause a GPL problem (no LGPL alternative).
// Photos use gdk-pixbuf (jpeg, png, gif, EXIF orientation); QR uses libqrencode.
#include "ui.h"
#include <atomic>
#include <cmath>
#include <cstring>
#include <gdk-pixbuf/gdk-pixbuf.h>
#include <mutex>
#include <pulse/simple.h>
#include <qrencode.h>
#include <sndfile.h>

// ---- chimes: same sound as TONES in the web apps.js (sine wave, starts at 0.25 and decays exponentially). Played separately from the voice so speech is not cut off.
void chime(const std::string& tone) { std::thread([tone, vol = double(Voice::vol)] { // Generate the sound (150k sin/pow samples) off the screen thread so each alarm does not stall a few frames.
  struct N { double f, t, d; };
  static const std::map<std::string, std::vector<N>> T = {{"beep", {{1046, 0, .18}, {1046, .25, .18}, {1046, .5, .18}}},
    {"bell", {{880, 0, 1.2}, {2430, 0, .5}, {880, .7, 1.2}, {2430, .7, .5}}}, {"soft", {{523, 0, .5}, {659, .3, .5}, {784, .6, .8}}}};
  auto& l = T.count(tone) ? T.at(tone) : T.at("beep"); const int R = 44100; double end = 0; for (auto& n : l) end = std::max(end, n.t + n.d);
  std::vector<double> v(size_t((end + 0.05) * R)); double g0 = 0.25 * vol + 1e-4;
  for (auto& n : l) for (size_t i = 0; i < size_t(n.d * R); i++) { double t = i / double(R); v[size_t(n.t * R) + i] += std::sin(2 * M_PI * n.f * t) * g0 * std::pow(1e-3 / g0, t / n.d); }
  std::string pcm(v.size() * 2, 0); for (size_t i = 0; i < v.size(); i++) { int16_t s = int16_t(std::max(-1.0, std::min(1.0, v[i])) * 32767); memcpy(&pcm[i * 2], &s, 2); }
  pa_sample_spec ss{PA_SAMPLE_S16LE, uint32_t(R), 1}; int err; pa_simple* s = pa_simple_new(nullptr, "Lumi", PA_STREAM_PLAYBACK, nullptr, "chime", &ss, nullptr, nullptr, &err);
  if (s) { pa_simple_write(s, pcm.data(), pcm.size(), &err); pa_simple_drain(s, &err); pa_simple_free(s); } }).detach();
}

// ---- music: one track at a time on its own thread. The thread ends when gen changes (another track).
namespace music {
static std::atomic<int> gen{0}; static std::atomic<bool> paused{false}, isLoaded{false}; static std::atomic<double> posS{0}, durS{0}, seekTo{-1};
static std::mutex m; static std::string curName; static std::function<void()> ended;
struct Mem { std::string b; sf_count_t at = 0; };
static sf_count_t vlen(void* u) { return ((Mem*)u)->b.size(); }
static sf_count_t vseek(sf_count_t o, int wh, void* u) { Mem* x = (Mem*)u; sf_count_t n = wh == SEEK_SET ? o : wh == SEEK_CUR ? x->at + o : x->b.size() + o; x->at = std::max<sf_count_t>(0, std::min<sf_count_t>(n, x->b.size())); return x->at; }
static sf_count_t vread(void* p, sf_count_t n, void* u) { Mem* x = (Mem*)u; n = std::min<sf_count_t>(n, x->b.size() - x->at); memcpy(p, x->b.data() + x->at, n); x->at += n; return n; }
static sf_count_t vtell(void* u) { return ((Mem*)u)->at; }
void play(const std::string& name) {
  int my = ++gen; paused = false; isLoaded = false; posS = 0; durS = 0; seekTo = -1; { std::lock_guard<std::mutex> l(m); curName = name; }
  std::thread([name, my] {
    std::string q; char b[4]; for (unsigned char ch : name) { if (isalnum(ch) || strchr("-_.~", ch)) q += ch; else { snprintf(b, 4, "%%%02X", ch); q += b; } }
    { size_t kb = 0; if (FILE* mi = fopen("/proc/meminfo", "r")) { char ln[128]; while (fgets(ln, sizeof ln, mi)) if (sscanf(ln, "MemAvailable: %zu", &kb) == 1) break; fclose(mi); }
      if (kb) httpMax = std::max<size_t>(16u << 20, kb * 512); } /* the whole track is loaded into memory: abort the download for files over half of the remaining memory (a 300MB WAV crashed the screen program on a 512MB device) */
    Http r = http("GET", "/music/" + q); httpMax = SIZE_MAX; if (gen != my) return;
    // move instead of copying: a copy would turn a 40MB track into 80MB (512MB device)
    Mem mem{std::move(r.body)}; SF_VIRTUAL_IO io{vlen, vseek, vread, nullptr, vtell}; SF_INFO fi{};
    bool isAac = (mem.b.size() > 12 && !memcmp(mem.b.data() + 4, "ftyp", 4)) || (name.size() > 4 && !strcasecmp(name.c_str() + name.size() - 4, ".aac"));
    SNDFILE* f = r.code == 200 && !isAac ? sf_open_virtual(&io, SFM_READ, &fi, &mem) : nullptr;
    if (!f) { fprintf(stderr, isAac ? "music: %s: m4a·aac 는 틀지 않아요 (%ld)\n" : "music: %s 를 못 풀었어요 (%ld)\n", name.c_str(), r.code); return; }
    int ch = std::min(fi.channels, 2); pa_sample_spec ss{PA_SAMPLE_S16LE, uint32_t(fi.samplerate), uint8_t(ch)}; int err;
    // 0.1 s so pause and skip are heard right away
    pa_buffer_attr ba{uint32_t(-1), uint32_t(fi.samplerate * ch * 2 / 10), uint32_t(-1), uint32_t(-1), uint32_t(-1)};
    pa_simple* s = pa_simple_new(nullptr, "Lumi", PA_STREAM_PLAYBACK, nullptr, "music", &ss, nullptr, &ba, &err);
    // do not stay "playing" if it could not be opened
    if (!s) { fprintf(stderr, "music: 소리 장치를 못 열었어요\n"); if (f) sf_close(f); return; }
    durS = fi.frames / double(fi.samplerate); isLoaded = true; sf_count_t done = 0; std::vector<short> buf(fi.samplerate / 20 * fi.channels), out(fi.samplerate / 20 * ch);
    bool end = false;
    while (s && gen == my) {
      if (seekTo >= 0) { done = sf_seek(f, sf_count_t(seekTo * fi.samplerate), SEEK_SET); if (done < 0) done = 0; seekTo = -1; }
      if (paused) { std::this_thread::sleep_for(std::chrono::milliseconds(30)); continue; }
      sf_count_t n = sf_readf_short(f, buf.data(), fi.samplerate / 20); if (n <= 0) { end = true; break; }
      for (sf_count_t i = 0; i < n; i++) for (int k = 0; k < ch; k++) out[i * ch + k] = short(buf[i * fi.channels + k] * Voice::vol);
      pa_simple_write(s, out.data(), n * ch * 2, &err); done += n; posS = done / double(fi.samplerate);
    }
    if (s) { if (end) pa_simple_drain(s, &err); pa_simple_free(s); } if (f) sf_close(f);
    if (end && gen == my) { isLoaded = false; later([] { if (ended) ended(); }); }
  }).detach();
}
void pause() { paused = true; }
void resume() { paused = false; }
void stop() { ++gen; isLoaded = false; }
void seek(double sec) { seekTo = std::max(0.0, sec); posS = sec; }
bool playing() { return isLoaded && !paused; }
bool loaded() { return isLoaded; }
double pos() { return posS; }
double dur() { return durS; }
std::string cur() { std::lock_guard<std::mutex> l(m); return curName; }
void onEnd(std::function<void()> f) { ended = f; }
}

// ---- photos: scale down to just cover the screen to save memory
// Large photos (12-50MP phone shots = 48-200MB decoded) are scaled while decoding: scaling afterwards runs out of memory on a 512MB device. EXIF orientation may swap width and height, so use the larger side.
static void sizePrep(GdkPixbufLoader* ld, int w, int h, gpointer d) { const int* m = (const int*)d; if (w <= 0 || h <= 0) return;
  double k = std::max({m[0] / double(w), m[1] / double(h), m[0] / double(h), m[1] / double(w)}); if (k < 1) gdk_pixbuf_loader_set_size(ld, std::max(1, int(std::ceil(w * k))), std::max(1, int(std::ceil(h * k)))); }
cairo_surface_t* imageLoad(const std::string& bytes, int maxW, int maxH) {
  GdkPixbufLoader* ld = gdk_pixbuf_loader_new(); GError* e = nullptr; int lim[2] = {maxW, maxH}; g_signal_connect(ld, "size-prepared", G_CALLBACK(sizePrep), lim);
  if (!gdk_pixbuf_loader_write(ld, (const guchar*)bytes.data(), bytes.size(), &e) || !gdk_pixbuf_loader_close(ld, &e)) { if (e) g_error_free(e); g_object_unref(ld); return nullptr; }
  GdkPixbuf* p0 = gdk_pixbuf_loader_get_pixbuf(ld); if (!p0) { g_object_unref(ld); return nullptr; }
  // EXIF orientation of phone photos
  GdkPixbuf* p1 = gdk_pixbuf_apply_embedded_orientation(p0);
  int w = gdk_pixbuf_get_width(p1), h = gdk_pixbuf_get_height(p1); double k = std::min(1.0, std::max(maxW / double(w), maxH / double(h)));
  GdkPixbuf* p = k < 1 ? gdk_pixbuf_scale_simple(p1, std::max(1, int(w * k)), std::max(1, int(h * k)), GDK_INTERP_BILINEAR) : (GdkPixbuf*)g_object_ref(p1);
  w = gdk_pixbuf_get_width(p); h = gdk_pixbuf_get_height(p); int n = gdk_pixbuf_get_n_channels(p), rs = gdk_pixbuf_get_rowstride(p); const guchar* px = gdk_pixbuf_get_pixels(p);
  cairo_surface_t* s = cairo_image_surface_create(CAIRO_FORMAT_ARGB32, w, h); unsigned char* d = cairo_image_surface_get_data(s); int ds = cairo_image_surface_get_stride(s);
  for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) { const guchar* q = px + y * rs + x * n; unsigned a = n == 4 ? q[3] : 255; uint32_t v = a << 24 | (q[0] * a / 255) << 16 | (q[1] * a / 255) << 8 | (q[2] * a / 255); memcpy(d + y * ds + x * 4, &v, 4); }
  cairo_surface_mark_dirty(s); g_object_unref(p); g_object_unref(p1); g_object_unref(ld); return s;
}

// ---- QR: fits in size including a 2-module outer margin (the caller draws the white background)
bool qrDraw(cairo_t* c, const std::string& text, double x, double y, double size, Col k) {
  QRcode* q = QRcode_encodeString8bit(text.c_str(), 0, QR_ECLEVEL_L); if (!q) return false;
  double m = size / (q->width + 4); src(c, k);
  for (int r = 0; r < q->width; r++) for (int col = 0; col < q->width; col++) if (q->data[r * q->width + col] & 1) cairo_rectangle(c, x + (col + 2) * m, y + (r + 2) * m, m + 0.02, m + 0.02);
  cairo_fill(c); QRcode_free(q); return true;
}
