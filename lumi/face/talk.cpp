// Calls to the server (server.mjs, 127.0.0.1:8790) plus sound (voice playback, microphone recording). Waiting happens on other threads; results reach the screen thread via later().
#include "face.h"
#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <curl/curl.h>
#include <mutex>
#include <pulse/error.h>
#include <pulse/simple.h>
#include <thread>
#include <sys/eventfd.h>
#include <unistd.h>

static std::mutex qm; static std::vector<std::function<void()>> q;
int laterFd() { static int fd = eventfd(0, EFD_NONBLOCK | EFD_CLOEXEC); return fd; }
void later(std::function<void()> f) { { std::lock_guard<std::mutex> l(qm); q.push_back(std::move(f)); } uint64_t one = 1; if (write(laterFd(), &one, 8)) {} }
// one malformed item (e.g. json shape) must not stop the screen
int runLater() {
  // clear first: anything arriving after wakes the next poll
  uint64_t n; if (read(laterFd(), &n, 8)) {}
  std::vector<std::function<void()>> v; { std::lock_guard<std::mutex> l(qm); v.swap(q); }
  for (auto& f : v) try { f(); } catch (const std::exception& e) { fprintf(stderr, "later: %s\n", e.what()); }
  return int(v.size());
}

// cap on the reply size this thread accepts (longer is cut off); only things loaded whole into memory, like music, use a lower one
thread_local size_t httpMax = SIZE_MAX;
static size_t sink(char* p, size_t n, size_t m, void* s) { auto* b = (std::string*)s; if (b->size() + n * m > httpMax) return 0; b->append(p, n * m); return n * m; }
Http http(const std::string& method, const std::string& path, const std::string& body, const std::string& type, const std::string& extra) {
  static const std::string base = getenv("LUMI_URL") ? getenv("LUMI_URL") : "http://127.0.0.1:8790";
  Http r; CURL* c = curl_easy_init(); if (!c) return r;
  // external addresses (weather, place search): only a User-Agent
  bool out = path.rfind("https://", 0) == 0;
  // the server checks x-lumi on POST
  curl_slist* h = out ? curl_slist_append(nullptr, "user-agent: Lumi/1 (lumi.avenpa.com)") : curl_slist_append(nullptr, "x-lumi: 1");
  h = curl_slist_append(h, ("content-type: " + type).c_str()); if (!extra.empty()) h = curl_slist_append(h, extra.c_str());
  curl_easy_setopt(c, CURLOPT_URL, (out ? path : base + path).c_str()); curl_easy_setopt(c, CURLOPT_HTTPHEADER, h);
  curl_easy_setopt(c, CURLOPT_WRITEFUNCTION, sink); curl_easy_setopt(c, CURLOPT_WRITEDATA, &r.body);
  // reads (GET) get 30 s so a stuck server does not leave "loading" up for a minute and a half
  curl_easy_setopt(c, CURLOPT_TIMEOUT, out ? 10L : method == "POST" ? 90L : 30L); curl_easy_setopt(c, CURLOPT_CONNECTTIMEOUT, 5L); curl_easy_setopt(c, CURLOPT_NOSIGNAL, 1L);
  if (method == "POST") { curl_easy_setopt(c, CURLOPT_POSTFIELDS, body.data()); curl_easy_setopt(c, CURLOPT_POSTFIELDSIZE, (long)body.size()); }
  CURLcode rc = curl_easy_perform(c); if (rc == CURLE_OK) curl_easy_getinfo(c, CURLINFO_RESPONSE_CODE, &r.code); else { r.body.clear(); r.slow = rc == CURLE_OPERATION_TIMEDOUT; }
  curl_slist_free_all(h); curl_easy_cleanup(c); return r;
}

std::string b64dec(const std::string& s) {
  std::string o; int v = 0, n = 0;
  for (unsigned char ch : s) {
    int d = ch >= 'A' && ch <= 'Z' ? ch - 'A' : ch >= 'a' && ch <= 'z' ? ch - 'a' + 26 : ch >= '0' && ch <= '9' ? ch - '0' + 52 : ch == '+' ? 62 : ch == '/' ? 63 : -1;
    if (d < 0) continue; v = v << 6 | d; if ((n += 6) >= 8) { n -= 8; o += char(v >> n & 255); }
  }
  return o;
}

// ---- sound: pa_simple (PipeWire's pulse side). Returns false when there is no device or it fails -> the caller only moves the eyes in text rhythm.
static std::atomic<double> lvl{0}; static std::atomic<bool> stopPlay{false}, stopRec{false}, recOn{false};
static std::atomic<int> gen{0};
double Voice::level() { return lvl; }
void Voice::stop() { stopPlay = true; }
bool Voice::listening() { return recOn; }
void Voice::listenStop() { stopRec = true; }

struct Wav { int rate = 0, ch = 0; std::string pcm; };
// 16-bit PCM wav only
static Wav wavParse(const std::string& b) {
  Wav w; if (b.size() < 44 || b.compare(0, 4, "RIFF") || b.compare(8, 4, "WAVE")) return w;
  for (size_t i = 12; i + 8 <= b.size();) {
    uint32_t n; memcpy(&n, &b[i + 4], 4); std::string id = b.substr(i, 4);
    if (id == "fmt " && i + 24 <= b.size()) { uint16_t ch, bits; uint32_t rate; memcpy(&ch, &b[i + 10], 2); memcpy(&rate, &b[i + 12], 4); memcpy(&bits, &b[i + 22], 2); if (bits != 16) return Wav{}; w.ch = ch; w.rate = rate; }
    if (id == "data") { w.pcm = b.substr(i + 8, std::min<size_t>(n, b.size() - i - 8)); break; }
    i += 8 + n + (n & 1);
  }
  return w;
}
static std::string wavMake(const std::string& pcm, int rate) {
  std::string h = "RIFF....WAVEfmt "; uint32_t v;
  auto u32 = [&](uint32_t x) { h.append((char*)&x, 4); }; auto u16 = [&](uint16_t x) { h.append((char*)&x, 2); };
  u32(16); u16(1); u16(1); u32(rate); u32(rate * 2); u16(2); u16(16); h += "data"; u32(pcm.size());
  v = 36 + pcm.size(); memcpy(&h[4], &v, 4); return h + pcm;
}
static double rms(const int16_t* x, size_t n) { double s = 0; for (size_t i = 0; i < n; i++) s += double(x[i]) * x[i]; return n ? std::sqrt(s / n) / 32768 : 0; }

bool Voice::play(const std::string& wav, std::function<void()> done) {
  Wav w = wavParse(wav); if (!w.rate || w.pcm.empty()) return false;
  stopPlay = false; int my = ++gen;
  std::thread([w, done, my] {
    // slightly higher and faster (small robot): 1.1x playback like the web, done by raising the sample rate only

    pa_sample_spec ss{PA_SAMPLE_S16LE, uint32_t(w.rate * 1.1), uint8_t(w.ch)}; int err;
    // 1/8 s buffer: with the default (about 2 s) a short phrase is written at once and the mouth (lvl) would finish before the sound
    pa_buffer_attr ba{uint32_t(-1), uint32_t(ss.rate * w.ch * 2 / 8), uint32_t(-1), uint32_t(-1), uint32_t(-1)};
    pa_simple* s = pa_simple_new(nullptr, "Lumi", PA_STREAM_PLAYBACK, nullptr, "voice", &ss, nullptr, &ba, &err);
    if (s) {
      size_t step = ss.rate / 50 * w.ch * 2; // 20ms
      for (size_t i = 0; i < w.pcm.size() && !stopPlay && gen == my; i += step) {
        size_t n = std::min(step, w.pcm.size() - i);
        // same factor as the web sylStep (the mouth moves regardless of volume)
        lvl = std::min(1.0, rms((const int16_t*)&w.pcm[i], n / 2) * 3.5);
        // Settings > Sound
        std::string b = w.pcm.substr(i, n); for (size_t k = 0; k + 1 < n; k += 2) { int16_t v; memcpy(&v, &b[k], 2); v = int16_t(v * vol); memcpy(&b[k], &v, 2); }
        pa_simple_write(s, b.data(), n, &err);
      }
      if (!stopPlay) pa_simple_drain(s, &err); pa_simple_free(s);
    }
    lvl = 0; later(done);
  }).detach();
  return true;
}

bool Voice::listen(std::function<void(std::string, int)> done) {
  if (recOn) return false; recOn = true; stopRec = false;
  std::thread([done] {
    const int R = 16000; pa_sample_spec ss{PA_SAMPLE_S16LE, R, 1}; int err;
    // read 40 ms at a time: with the default, big chunks arrive and the end of speech is noticed late
    pa_buffer_attr ra{uint32_t(-1), uint32_t(-1), uint32_t(-1), uint32_t(-1), uint32_t(R * 2 / 25)};
    pa_simple* s = pa_simple_new(nullptr, "Lumi", PA_STREAM_RECORD, nullptr, "listen", &ss, nullptr, &ra, &err);
    std::string pcm; double floor = 0.01, heard = 0, quiet = 0, age = 0; const double dt = 0.02; int16_t buf[R / 50];
    // same rule as the web earStep: send when speech ends (0.9 s quiet), stop after 6 s without speech
    while (s && !stopRec && age < 15) {
      if (pa_simple_read(s, buf, sizeof buf, &err) < 0) break;
      pcm.append((char*)buf, sizeof buf); double r = rms(buf, R / 50);
      // ambient noise floor
      floor = std::min(floor * (1 + dt * 0.3), std::max(r, 0.002));
      if (r > std::max(0.01, floor * 3)) { heard += dt; quiet = 0; } else quiet += dt;
      age += dt; lvl = std::min(1.0, r * 5);
      if (heard > 0.25 && quiet > 0.9) break;
      if (heard < 0.25 && age > 6) break;
    }
    if (s) pa_simple_free(s);
    int st = !s ? 2 : heard > 0.25 ? 0 : 1; lvl = 0; recOn = false;
    std::string w = st ? "" : wavMake(pcm, R);
    later([done, w, st] { done(w, st); });
  }).detach();
  return true;
}
