// 화면 위의 모든 것: 눈 -> 판(처음 설정·앱)으로 커지는 움직임, 자막, 아래 막대(마이크·말 걸기·앱), 화면 키보드(두벌식), 대화. 앱 내용은 apps.cpp
// 모양·색·크기는 웹 index.html 의 로봇 화면(640x363) 규칙을 pt 그대로 옮겼다. 그리기는 매 프레임 처음부터(immediate mode), 누를 곳은 그리면서 등록한다
#include "ui.h"
#include <mutex>
#include <linux/input-event-codes.h>

double now() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }

// ---- 두벌식 조합
static const char32_t CHO[] = U"ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ", JUNG[] = U"ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ",
                     JONG[] = U" ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"; // JONG[0] = 받침 없음
static int idx(const char32_t* s, char32_t c) { for (int i = 0; s[i]; i++) if (s[i] == c) return i; return -1; }
static const std::map<std::pair<char32_t, char32_t>, char32_t> PAIR = { // 겹모음·겹받침
  {{U'ㅗ', U'ㅏ'}, U'ㅘ'}, {{U'ㅗ', U'ㅐ'}, U'ㅙ'}, {{U'ㅗ', U'ㅣ'}, U'ㅚ'}, {{U'ㅜ', U'ㅓ'}, U'ㅝ'}, {{U'ㅜ', U'ㅔ'}, U'ㅞ'}, {{U'ㅜ', U'ㅣ'}, U'ㅟ'}, {{U'ㅡ', U'ㅣ'}, U'ㅢ'},
  {{U'ㄱ', U'ㅅ'}, U'ㄳ'}, {{U'ㄴ', U'ㅈ'}, U'ㄵ'}, {{U'ㄴ', U'ㅎ'}, U'ㄶ'}, {{U'ㄹ', U'ㄱ'}, U'ㄺ'}, {{U'ㄹ', U'ㅁ'}, U'ㄻ'}, {{U'ㄹ', U'ㅂ'}, U'ㄼ'},
  {{U'ㄹ', U'ㅅ'}, U'ㄽ'}, {{U'ㄹ', U'ㅌ'}, U'ㄾ'}, {{U'ㄹ', U'ㅍ'}, U'ㄿ'}, {{U'ㄹ', U'ㅎ'}, U'ㅀ'}, {{U'ㅂ', U'ㅅ'}, U'ㅄ'}};
static const std::map<std::pair<char32_t, char32_t>, char32_t> PAIR_IN = { // 치기만 붙인다(지울 땐 ㅐ·ㅔ 를 한 글쇠로 친 것과 같게 통째로): ㅕ 다음 ㅣ 로 ㅖ. 시프트를 몰라 "예"를 못 쳤다(14차). 원래 안 붙는 짝이라 다른 입력과 안 부딪힌다
  {{U'ㅏ', U'ㅣ'}, U'ㅐ'}, {{U'ㅑ', U'ㅣ'}, U'ㅒ'}, {{U'ㅓ', U'ㅣ'}, U'ㅔ'}, {{U'ㅕ', U'ㅣ'}, U'ㅖ'}};
static char32_t pair2(char32_t a, char32_t b, bool in = false) { auto i = PAIR.find({a, b}); if (i != PAIR.end()) return i->second; if (!in) return 0; auto k = PAIR_IN.find({a, b}); return k == PAIR_IN.end() ? 0 : k->second; } // in: 첫소리가 있는 글자 안에서만(모음만 친 ㅏㅣ 는 그대로)
static std::pair<char32_t, char32_t> split(char32_t c) { for (auto& [k, v] : PAIR) if (v == c) return k; return {c, 0}; }
static bool isVowel(char32_t c) { return c >= U'ㅏ' && c <= U'ㅣ'; }
static std::string cur(char32_t cho, char32_t jung, char32_t jong) {
  std::string s;
  if (cho && jung) utf8(s, 0xAC00 + (idx(CHO, cho) * 21 + idx(JUNG, jung)) * 28 + (jong ? idx(JONG, jong) : 0));
  else if (cho || jung) utf8(s, cho ? cho : jung);
  return s;
}
std::string Hangul::text() const { return done + cur(cho, jung, jong); }
void Hangul::commit() { done += cur(cho, jung, jong); cho = jung = jong = 0; }
void Hangul::key(char32_t j) {
  if (j < U'ㄱ' || j > U'ㅣ') { commit(); utf8(done, j); return; } // 낱자가 아니면(영문·숫자·기호) 그대로
  if (isVowel(j)) {
    if (jong) { auto [a, b] = split(jong); char32_t mv = b ? b : a; jong = b ? a : 0; commit(); cho = mv; jung = j; return; } // 받침이 다음 글자 첫소리로
    if (jung) { if (char32_t p = pair2(jung, j, cho != 0)) { jung = p; return; } commit(); jung = j; return; }
    jung = j; return;
  }
  if (cho && jung && !jong && idx(JONG, j) > 0) { jong = j; return; }
  if (jong) { if (char32_t p = pair2(jong, j)) { jong = p; return; } }
  commit(); cho = j;
}
void Hangul::back() {
  if (jong) { auto [a, b] = split(jong); jong = b ? a : 0; return; }
  if (jung) { auto [a, b] = split(jung); jung = b ? a : 0; return; }
  if (cho) { cho = 0; return; }
  while (!done.empty() && (done.back() & 0xC0) == 0x80) done.pop_back();
  if (!done.empty()) done.pop_back();
}
static const char* QW = "qwertyuiopasdfghjklzxcvbnm";
static const char32_t HJ[] = U"ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ", HJS[] = U"ㅃㅉㄸㄲㅆㅛㅕㅑㅒㅖㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ";
static void type(Field& f, char ch, bool shift) { // 글쇠 하나(영문 자리). 한글 모드면 같은 자리 낱자
  const char* p = strchr(QW, tolower(ch));
  if (f.mode == HAN && !isEn() && p && isalpha((unsigned char)ch)) f.h.key((shift ? HJS : HJ)[p - QW]);
  else f.h.key(char32_t(shift && isalpha((unsigned char)ch) ? toupper(ch) : ch));
}


void UiDel::operator()(Ui* u) const { delete u; }
std::unique_ptr<Ui, UiDel> uiNew(double W, double H) {
  std::unique_ptr<Ui, UiDel> u(new Ui); u->W = W; u->H = H;
  u->eyes.set("neutral"); u->eyes.snap(); u->brain.cur = "neutral"; // 첫 프레임 = 부팅 화면(plymouth)과 같은 눈 -> 이음매 없이
  u->ask.max = 300; u->name.max = 20; u->botf.max = 20; u->name.cap = u->botf.cap = 1; /* 이름은 영어 화면에서도 첫 글자를 대문자로(영어로 처음 켜면 칸이 ENG 로 시작해 cap 이 0 이 됐다: "kurt"·"byte") */ u->pass.secret = true; u->pass.mode = ENG; u->pass.max = 63; u->ssidF.mode = ENG; u->ssidF.max = 32; u->ssidF.cap = 0; langApply(*u);
  return u;
}
// 말 바꾸기: 지금 언어(g_en)에 맞춰 입력 칸 문구·기본 글자판을 다시 정한다(처음 켤 때·처음 설정 첫 장·설정에서 언어를 바꿀 때)
void langApply(Ui& u) {
  u.name.ph = tr("내 이름", "My name"); u.botf.ph = tr("로봇 이름", "Robot name"); u.pass.ph = tr("비밀번호", "Password"); u.ssidF.ph = tr("Wi‑Fi 이름", "Wi‑Fi name");
  for (Field* f : {&u.ask, &u.name, &u.botf}) f->mode = isEn() ? ENG : HAN; // 영어는 글자판이 영문(한/영 글쇠 없음)
  botLabel(u);
}
void langSet(Ui& u, const std::string& l) { setLang(l); u.setup["lang"] = isEn() ? "en" : "ko"; langApply(u); }
static bool envEn() { const char* l = getenv("LANG"); return l && !strncmp(l, "en", 2); } // 처음 켠 기기(설정 없음)의 언어: 운영체제 로케일
static bool dvoiceEn(Ui& u) { return u.setup.is_object() && u.setup.contains("dvoice") && u.setup["dvoice"] == "en"; } // 말 답을 영어로(setup.dvoice, 웹·ESP 와 같은 설정)
static bool hangul(const std::string& t) { for (size_t i = 0; i + 2 < t.size(); i++) { unsigned char a = t[i]; if (a >= 0xEA && a <= 0xED) return true; } return false; } // 한글 음절(U+AC00~D7A3, UTF-8 첫 바이트 EA~ED)

// ---- 말하기: 자막 + 목소리. 목소리가 없으면 글자 박자로 눈만(웹 sylStep)
void sub(Ui& u, const std::string* me, const std::string& mo) { if (me) u.me = *me; u.mo = mo; u.sayHideAt = -1; }
// 말을 문장으로 나눈다: 첫 문장만 먼저 받아 바로 말하고 나머지는 그동안 받는다(통째로 받으면 첫 소리가 답 길이만큼 늦고, 서버는 300자에서 자른다)
static std::vector<std::string> sentences(const std::string& t) {
  std::vector<std::string> one, out; std::string cur; size_t n = 0;
  auto flush = [&] { while (!cur.empty() && (cur[0] == ' ' || cur[0] == '\n')) cur.erase(0, 1); if (!cur.empty()) one.push_back(cur); cur.clear(); n = 0; };
  for (size_t i = 0; i < t.size();) {
    unsigned char c0 = t[i]; size_t len = c0 < 0x80 ? 1 : c0 < 0xE0 ? 2 : c0 < 0xF0 ? 3 : 4; std::string ch = t.substr(i, len); i += len; cur += ch; n++;
    bool stop = ch == "." || ch == "!" || ch == "?" || ch == "\n" || ch == "…" || ch == "。", gap = i >= t.size() || t[i] == ' ' || t[i] == '\n'; // "3.5" 같은 숫자 가운데 점은 문장 끝이 아니다
    if (stop && gap) flush();
    else if (n >= 240) { size_t sp = cur.rfind(' '); std::string rest = sp != std::string::npos && sp > cur.size() / 2 ? cur.substr(sp + 1) : ""; if (!rest.empty()) cur.resize(sp); flush(); cur = rest; n = ulen(rest); } // 끝없는 문장은 낱말 사이에서
  }
  flush();
  for (size_t i = 0; i < one.size(); i++) { // 첫 조각 = 첫 문장(너무 짧으면 다음과 함께), 그 뒤는 220자까지 묶는다
    if (!out.empty() && ((out.size() == 1 && ulen(out[0]) < 10) || (out.size() > 1 && ulen(out.back()) + ulen(one[i]) < 220) || out.size() >= 8)) out.back() += " " + one[i]; else out.push_back(one[i]);
  }
  return out;
}
static std::mutex ttsM; static std::map<std::string, std::string> ttsC; static std::vector<std::string> ttsOrd; // 짧은 말("네!" "찾아볼게요.")의 목소리는 다시 받지 않는다(24개까지)
static void speak(Ui& u) { // 받은 조각을 순서대로 튼다. 첫 조각에 목소리가 없으면(연결 안 됨·실패) 전체를 글자 박자로 눈만
  auto sp = u.speech; if (!sp || sp->busy) return; if (u.utt != sp->my || !u.talking) { u.speech = nullptr; return; }
  size_t n = sp->text.size(); if (sp->next >= n) { u.speech = nullptr; auto e = sp->end; if (e) e(); return; }
  if (!sp->got[sp->next]) return; // 아직 받는 중
  size_t i = sp->next++, all = 0; for (auto& t : sp->text) all += t.size(); Ui* up = &u; std::string wav = std::move(sp->wav[i]); double cd = 0;
  if (wav.size() > 44) { unsigned br = (unsigned char)wav[28] | (unsigned char)wav[29] << 8 | (unsigned char)wav[30] << 16 | (unsigned)(unsigned char)wav[31] << 24; if (br) cd = (wav.size() - 44) / double(br) / 1.1; } // wav 머리의 초당 바이트로 길이(1.1배로 튼다)
  bool voiced = !wav.empty() && Voice::play(wav, [up, sp, i] { if (sp->next != i + 1) return; sp->busy = false; if (up->speech == sp) speak(*up); });
  if (voiced && sp->paged) u.mo = sp->text[i]; // 긴 답은 지금 말하는 대목만 자막으로(통째로 띄우면 풍선이 화면을 덮어 눈이 점만 해진다)
  if (i == 0) {
    double d = voiced && cd > 0 ? cd * all / std::max<size_t>(1, sp->text[0].size()) : sp->d; // 전체 말 길이: 첫 조각 길이에서 어림
    if (u.brain.clip == sp->held) for (auto& [f, x] : sp->emos) if (isExpr(x)) { sp->held->steps.push_back({u.brain.ct + f * d, x}); u.brain.feel(x); } // 말이 그 문장에 닿을 때 표정을 바꾼다
    if (!voiced) { u.sylGo = true; u.speech = nullptr; auto e = sp->end; std::thread([d, e] { std::this_thread::sleep_for(std::chrono::duration<double>(d)); later(e); }).detach();
      if (sp->paged) { double at = 0; for (size_t k = 0; k + 1 < n; k++) { at += d * sp->text[k].size() / std::max<size_t>(1, all); int my = sp->my; std::string t = sp->text[k + 1]; // 목소리가 없어도 대목을 글 길이만큼씩 넘긴다
        std::thread([up, my, t, at] { std::this_thread::sleep_for(std::chrono::duration<double>(at)); later([up, my, t] { if (up->utt == my && up->talking) up->mo = t; }); }).detach(); } }
      return; }
  }
  if (!voiced) return speak(u); // 가운데 조각만 못 받았으면 건너뛴다
  sp->busy = true; // 소리 장치가 멈춰서 끝났다는 말이 안 와도(그러면 '말하는 중'이 안 풀려 화면이 안 꺼진다) 길이 + 4초 뒤엔 다음으로
  std::thread([up, sp, i, cd] { std::this_thread::sleep_for(std::chrono::duration<double>(cd + 4)); later([up, sp, i] { if (up->speech == sp && sp->busy && sp->next == i + 1) { Voice::stop(); sp->busy = false; speak(*up); } }); }).detach();
}
void say(Ui& u, const std::string& text, std::string emo, std::function<void()> then) {
  auto held = u.brain.hold(isExpr(emo) ? emo : "neutral"); sub(u, nullptr, text); u.talking = true; Voice::stop(); u.brain.feel(emo); u.aiNote = false; std::string tail = std::move(u.helpTail); u.helpTail.clear(); // reply() 가 AI 답일 때만 이 말 뒤에 aiNote 를 켠다
  int my = ++u.utt; Ui* up = &u; auto sp = std::make_shared<Ui::Speech>(); sp->emos = std::move(u.emos); u.emos.clear();
  sp->end = [up, my, held, then, tail] {
    if (up->utt != my || !up->talking) return; up->talking = false; up->sylGo = false;
    if (up->brain.clip == held) up->brain.clip = nullptr; up->sayHideAt = now() + 4;
    if (!tail.empty()) { up->mo = tail; up->sayHideAt = now() + 90; } // 위기 도움말: 소리는 한 줄만 냈으니 전화번호 목록은 말이 끝난 뒤 자막으로 오래 남긴다
    if (then) then();
  };
  u.sylS.clear(); for (size_t i = 0; i < text.size();) { // 글자 박자용 유니코드
    unsigned char c0 = text[i]; int n = c0 < 0x80 ? 1 : c0 < 0xE0 ? 2 : c0 < 0xF0 ? 3 : 4; char32_t c = n == 1 ? c0 : c0 & (0x3F >> (n - 1));
    for (int j = 1; j < n && i + j < text.size(); j++) c = c << 6 | (text[i + j] & 63); u.sylS += c; i += n;
  }
  u.sylI = 0; u.sylT = 0;
  sp->text = sentences(text); if (sp->text.empty()) sp->text.push_back(text); size_t n = sp->text.size(); sp->wav.resize(n); sp->got.assign(n, 0); sp->my = my; sp->held = held;
  sp->d = 1.5 + (isEn() ? text.size() * 0.065 : text.size() / 3.0 * 0.13); u.speech = sp; std::string lang = isEn() || (dvoiceEn(u) && !hangul(text)) ? "en" : "ko"; // dvoice en: 한글이 없는 답은 영어 목소리로
  sp->paged = n > 1 && ulen(text) > (isEn() ? 260 : 150); if (sp->paged) u.mo = sp->text[0];
  if (!hwHas("speaker", true)) { sp->got.assign(n, 1); return speak(u); } // 스피커가 없는 기기: 목소리를 받아 오지 않는다(들을 수 없는데 AI 한도만 쓴다). 글자 박자로 눈만 움직이고 자막으로
  for (size_t i = 0; i < n; i++) std::thread([up, sp, i, lang] { // 조각마다 같이 받는다: 첫 문장이 오는 대로 말하기 시작
    const std::string& t = sp->text[i]; std::string key = lang + t, wav; bool hit = false, small = t.size() <= 60;
    if (small) { std::lock_guard<std::mutex> l(ttsM); auto it = ttsC.find(key); if (it != ttsC.end()) { wav = it->second; hit = true; } }
    if (!hit) { Http r = http("POST", "/api/tts", jdump(json{{"text", t}, {"lang", lang}})); try { if (r.code == 200) wav = b64dec(json::parse(r.body).value("audio", "")); } catch (...) {}
      if (small && !wav.empty()) { std::lock_guard<std::mutex> l(ttsM); if (ttsC.size() >= 24) { ttsC.erase(ttsOrd.front()); ttsOrd.erase(ttsOrd.begin()); } if (ttsC.emplace(key, wav).second) ttsOrd.push_back(key); } }
    later([up, sp, i, wav] { sp->wav[i] = wav; sp->got[i] = 1; if (up->speech == sp) speak(*up); });
  }).detach();
}
static double sylStep(Ui& u, double dt) {
  if (!u.talking) return 0;
  if (Voice::level() > 0) return Voice::level();
  if (!u.sylGo) return 0;
  if ((u.sylT -= dt) <= 0) {
    char32_t ch = u.sylI < u.sylS.size() ? u.sylS[u.sylI++] : 0; bool sp = ch == ' ', pu = ch && std::u32string(U".,!?…~").find(ch) != std::u32string::npos;
    u.sylDur = u.sylT = !ch ? 0.2 : sp ? 0.06 : pu ? 0.3 : isEn() ? 0.05 + (rand() % 50) / 2000.0 : 0.12 + (rand() % 50) / 1000.0; // 영어는 글자마다 절반 박자
    u.sylAmp = (ch >= U'가' && ch <= U'힣') || isalnum(int(ch < 128 ? ch : 0)) ? 0.55 + (rand() % 45) / 100.0 : 0;
  }
  return u.sylAmp * std::sin(M_PI * (1 - u.sylT / u.sylDur));
}
std::string friendly(const Http& r) {
  if (r.slow) return tr("대답이 늦어져서 멈췄어요.", "That took too long."); // 서버가 꺼진 것과 가려 말한다
  try { auto j = json::parse(r.body); if (j.contains("error")) return j["error"].get<std::string>(); } catch (...) {}
  return r.code ? tr("지금은 대답할 수 없어요.", "I can't answer right now.") : tr("아직 켜지는 중이에요.", "Still starting up.");
}
void remember(Ui& u, const std::string& role, const std::string& text) { u.hist.push_back({{"role", role}, {"content", text}}); if (u.hist.size() > 18) u.hist.erase(u.hist.begin(), u.hist.begin() + 6); } // 18개를 넘으면 6개씩 덜어 낸다: 서버가 AI 에 보내는 지난 대화의 맨 앞이 여섯 번에 한 번만 바뀌어 앞부분 캐시가 맞는다
static void listen(Ui& u, bool quiet = false);
// 결과를 기다려 다시 말하는 일(app.js JOBS): "찾아볼게요" 를 먼저 말하고, 판을 띄운 채 생각하는 눈으로 결과를 기다린다
static const std::map<std::string, std::string> JOBS = {{"search", "/api/search"}, {"run", "/api/do"}, {"read", "/api/read"}, {"mail", "/api/mail"}, {"doc", "/api/doc"}, {"memo", "/api/memo"}, {"save", "/api/save"}, {"recall", "/api/recall"}, {"send", "/api/send"}, {"reply", "/api/reply"}, {"look", "/api/look"}}; // look: 카메라로 보고 답하기(서버가 작은 사진을 찍어 같이 묻는다)
// AI 답 -> 말 + 할 일들(acts, 순서대로). 기다리는 일(job)은 맨 끝 하나: 결과 답에 또 할 일이 붙으면 이어서 한다(몇 단계까지 할지는 서버가 step 으로 정함)
void reply(Ui& u, const json& j, bool byVoice, int step) {
  std::string text = j.value("text", ""), emo = j.value("emo", "neutral"), job, arg; Ui* up = &u;
  { std::string sp = j.contains("say") && j["say"].is_string() ? j["say"].get<std::string>() : ""; if (!sp.empty()) { text = sp; u.helpTail = j.contains("help") && j["help"].is_string() ? j["help"].get<std::string>() : ""; } } // say = 소리로 낼 말(위기 답: 본문 + 한 줄). help = 말이 끝난 뒤 자막에 남길 도움말 목록(서버 srv/safety.mjs)
  json acts = j.contains("acts") && j["acts"].is_array() ? j["acts"] : json::array();
  if (acts.empty() && j.contains("act") && j["act"].is_object()) acts.push_back(j["act"]); // 예전 서버
  auto again = [up, byVoice](const std::string& t) { if (byVoice && !t.empty() && t.back() == '?') listen(*up, true); }; // 되물으면 바로 다시 듣는다
  remember(u, "assistant", text); if (j.contains("mood") && j["mood"].is_string()) u.brain.base = j["mood"];
  if (j.contains("emos") && j["emos"].is_array()) for (auto& m : j["emos"]) if (m.is_array() && m.size() == 2 && m[0].is_number() && m[1].is_string()) u.emos.push_back({m[0].get<double>(), m[1].get<std::string>()});
  std::vector<std::function<void()>> thens;
  for (auto& a : acts) { if (!a.is_object()) continue; std::string t = a.value("type", ""), x = a.value("arg", "");
    if (JOBS.count(t)) { job = t; arg = x; } else if (auto f = appDo(u, t, x)) thens.push_back(f); }
  if (job.empty()) { say(u, text, emo, [thens, again, text] { for (auto& f : thens) f(); again(text); }); u.aiNote = !text.empty(); return; }
  auto wait = std::make_shared<bool>(true);
  appDo(u, job, arg); say(u, text, emo, [up, wait, thens] { for (auto& f : thens) f(); if (*wait) up->brain.hold("think"); });
  u.aiNote = !text.empty();
  json b2 = {{"q", arg}, {"messages", u.hist}, {"ui", appState(u)}, {"step", step + 1}, {"lang", isEn() ? "en" : "ko"}}; std::string path = JOBS.at(job);
  std::thread([up, b2, path, job, wait, byVoice, step] {
    Http s = http("POST", path, b2.dump(-1, ' ', false, json::error_handler_t::replace)); json k; try { k = json::parse(s.body); } catch (...) {}
    later([up, s, k, job, wait, byVoice, step] {
      *wait = false;
      if (s.code != 200 || !k.contains("text")) return say(*up, friendly(s), "sad");
      appResult(*up, job, k); reply(*up, k, byVoice, step + 1);
    });
  }).detach();
}
static void askOn(Ui& u, const std::string& q, bool byVoice);
void ask(Ui& u, std::string q, bool byVoice) {
  while (!q.empty() && isspace((unsigned char)q.back())) q.pop_back(); while (!q.empty() && isspace((unsigned char)q[0])) q.erase(0, 1);
  if (q.empty()) return;
  sub(u, &q, ""); u.brain.hold("think"); remember(u, "user", q);
  Ui* up = &u; if (ringHeard(u, q, [up, q, byVoice] { askOn(*up, q, byVoice); })) return; // 방금 울린 알람·약에 한 대답("먹었어"·"10분만")이면 AI 없이(apps-data.inc)
  askOn(u, q, byVoice);
}
static void askOn(Ui& u, const std::string& q, bool byVoice) {
  std::string fast = appFast(u, q); if (!fast.empty()) { remember(u, "assistant", fast); return say(u, fast); }
  Ui* up = &u; json body = {{"messages", u.hist}, {"ui", appState(u)}, {"lang", isEn() || (byVoice && dvoiceEn(u)) ? "en" : "ko"}}; int my = ++u.askSeq; std::string sent = jdump(body); // lang: 말로 물었고 setup.dvoice 가 en 이면 영어로 답한다(영어 목소리로 들리게)
  std::thread([up, sent, byVoice, my, q] {
    Http r = http("POST", "/api/chat", sent); json j; try { j = json::parse(r.body); } catch (...) {}
    later([up, r, j, byVoice, my, q] {
      if (my != up->askSeq) return; // 그사이 다른 말을 걸었다: 늦게 온 옛 답은 버린다
      if (r.code != 200 || !j.contains("text")) { for (size_t i = up->hist.size(); i-- > 0;) if (up->hist[i].value("role", "") == "user" && up->hist[i].value("content", "") == q) { up->hist.erase(up->hist.begin() + i); break; } return say(*up, friendly(r), "sad"); } // 못 보낸 그 말만 뺀다(맨 끝이 아닐 수 있다)
      reply(*up, j, byVoice, 0);
    });
  }).detach();
}
static void listen(Ui& u, bool quiet) { // 한 번 누르고 말하면 끝나는 걸 알아서 보냄. 듣는 동안 목소리 크기만큼 눈이 부푼다
  if (Voice::listening()) return Voice::listenStop();
  Voice::stop(); u.talking = false; u.sayHideAt = now(); auto held = u.brain.hold("listen"); Ui* up = &u;
  Voice::listen([up, held, quiet](std::string wav, int st) {
    Ui& u = *up;
    if (st == 2) return say(u, tr("마이크를 쓸 수 없어요.", "I can't use the microphone."), "sad");
    if (st == 1) { if (quiet) { if (u.brain.clip == held) u.brain.clip = nullptr; return; } return say(u, tr("잘 못 들었어요.", "I didn't catch that."), "curious"); }
    u.brain.hold("think");
    std::thread([up, wav] {
      Http r = http("POST", "/api/stt", wav, "audio/wav", isEn() ? "x-lang: en" : "x-lang: ko"); std::string text; try { text = json::parse(r.body).value("text", ""); } catch (...) {}
      later([up, r, text] { if (r.code != 200) say(*up, friendly(r), "sad"); else if (text.empty()) say(*up, tr("잘 못 들었어요.", "I didn't catch that."), "curious"); else ask(*up, text, true); });
    }).detach();
  });
}

void talkNow(Ui& u) { if (!Voice::listening()) listen(u, false); } // 웹에서 "말 걸어"(한몸, apps.cpp linkDo): 단추를 누른 것처럼 듣기 시작
void listenAfter(Ui& u) { listen(u, true); } // 울린 뒤 대답 듣기(apps-data.inc ringSpeak): 아무 말 없으면 조용히 끝("잘 못 들었어요" 없이)

// ---- 판 열기·누를 곳·끌어 올리기
void open(Ui& u, const std::string& card) {
  if (card == u.card) return;
  kbHide(u);
  if (!card.empty()) { if (!u.card.empty()) u.ca = 0; u.drawn = card; } // 판에서 판으로: 앞 판 내용은 바로 사라지고 새 판이 스르륵
  u.card = card; if (!card.empty() && card != "welcome") appOpened(u, card);
}
void kbHide(Ui& u) { if (u.focus) { u.focus->h.commit(); u.focus = nullptr; } }
void hit(Ui& u, double x, double y, double w, double h, const std::string& id, std::function<void()> f, std::function<void(double, double, int)> drag) {
  double y0 = std::max(y, u.clip0), y1 = std::min(y + h, u.clip1); if (y1 <= y0) return;
  u.hits.push_back({x, y0 - u.hitDy, w, y1 - y0, id, f, drag});
}
double scrollBegin(Ui& u, cairo_t* c, const std::string& id, double x, double y, double w, double h) {
  u.scs.push_back({x, y, w, h, id, nullptr, nullptr}); u.marks.clear(); u.scHit0 = u.hits.size();
  double& o = u.sy[id]; o = std::max(0.0, std::min(o, u.smax[id]));
  cairo_save(c); cairo_rectangle(c, x - 4, y, w + 8, h); cairo_clip(c); cairo_translate(c, 0, -o);
  u.clip0 = y + o; u.clip1 = y + h + o; u.hitDy = o; return o;
}
void scrollEnd(Ui& u, cairo_t* c, const std::string& id, double contentH) {
  Hit& r = u.scs.back(); double m = std::max(0.0, contentH - r.h); u.smax[id] = m;
  cairo_restore(c); u.clip0 = -1e9; u.clip1 = 1e9; u.hitDy = 0;
  if (m <= 0) return; double o = u.sy[id];
  // 판 끝에 걸친 줄은 가리지 않고 잘린 채로 보인다(다음 줄이 반쯤 보이면 밀 수 있는 걸 안다). 전엔 걸친 줄을 통째로 가리고 ⌄ 를 얹었는데,
  // 판 아래가 비어 "끝났다"로 읽혔다. ⌄·흐린 띠 대신 오른쪽에 늘 보이는 폭 4 막대(미는 동안은 진하게)
  bool moving = (u.scId == id && u.scMoved) || u.flId == id; if (moving) { u.scBarAt = now(); u.scBarId = id; }
  double ba = moving ? 1 : u.scBarId == id ? clamp01(1 - (now() - u.scBarAt - 0.35) / 0.25) : 0;
  double bh = std::max(28.0, r.h * r.h / contentH), by = r.y + (r.h - bh) * o / m; rr(c, r.x + r.w + 3, by, 4, bh, 2); /* 내용 오른쪽 여백(12) 안: 칸 위에 겹치지 않게 */ src(c, INK2, (.35 + .3 * ba) * u.ca); cairo_fill(c);
}

// ---- 처음 설정
static void loadSetup(Ui& u) {
  if (u.setupOk || now() - u.setupTry < 1) return; u.setupTry = now(); Ui* up = &u;
  std::thread([up] { Http r = http("GET", "/api/data/setup"); later([up, r] {
    if (r.code == 200) { try { up->setup = json::parse(r.body); } catch (...) { up->setup = json::object(); } }
    else if (r.code == 404) up->setup = json::object(); else return; // 서버가 아직 안 켜졌다 -> 1초 뒤 다시
    if (!up->setup.is_object()) up->setup = json::object();
    { std::string l = up->setup.value("lang", ""); if (l != "ko" && l != "en") l = up->setup.empty() && envEn() ? "en" : "ko"; langSet(*up, l); } // 설정이 아예 없는 새 기기만 운영체제 말을 따른다. 그 밖엔 한국어
    up->setupOk = true; if (!up->setup.value("done", false)) up->welcomeAt = now() + 1.2; // 눈을 잠깐 보여 준 뒤 판으로
    std::thread([up] { Http h = http("GET", "/api/hist"); json l; try { l = json::parse(h.body); } catch (...) {} // 다시 켜져도 하루 안의 대화를 이어 간다
      later([up, l] { if (l.is_array() && up->hist.empty()) for (auto& m : l) if (m.is_object()) remember(*up, m.value("role", ""), m.value("content", "")); }); }).detach();
    if (up->setup.contains("name")) up->name.set(up->setup.value("name", ""));
    if (up->setup.contains("bot")) up->botf.set(up->setup.value("bot", ""));
    botLabel(*up);
  }); }).detach();
}
void setupSave(Ui& u) { storeSave("setup", u.setup); }
void botLabel(Ui& u) { std::string b = u.setup.is_object() ? u.setup.value("bot", "") : ""; u.ask.ph = b.empty() ? tr("말 걸기…", "Talk to me…") : isEn() ? "Talk to " + b + "…" : b + "에게 말 걸기…"; }
void netLoad(Ui& u) {
  if (u.netBusy || now() - u.netAt < 8) return; u.netBusy = true; Ui* up = &u;
  std::thread([up] { Http r = http("GET", "/api/net"); json j; try { j = json::parse(r.body); } catch (...) {} later([up, j] { up->net = j; up->netAt = now(); up->netBusy = false; }); }).detach();
}
static void join(Ui& u, const std::string& ssid, const std::string& pass, bool hidden = false) {
  if (hidden && ssid.find_first_not_of(' ') == std::string::npos) { u.netMsg = tr("Wi‑Fi 이름을 넣어 주세요", "Please enter the Wi‑Fi name"); return focusOn(u, &u.ssidF); }
  u.joining = true; u.netMsg = tr("연결하는 중…", "Connecting…"); Ui* up = &u; json body{{"ssid", ssid}, {"pass", pass}}; if (hidden) body["hidden"] = true;
  std::thread([up, body] { Http r = http("POST", "/api/net", body.dump(-1, ' ', false, json::error_handler_t::replace)); later([up, r] {
    up->joining = false; up->netAt = -99;
    if (r.code == 200) { up->netMsg = ""; up->sel.clear(); up->selHide = false; up->ssidF.h.clear(); up->pass.h.clear(); up->focus = nullptr; } else up->netMsg = friendly(r);
  }); }).detach();
}
static void autoCap(Ui& u) { Field* f = u.focus; if (!f || !isEn() || f->cap != 1 || f->mode != ENG) return; std::string t = f->text(); size_t n = t.size(); // 영어: 빈 칸·". " 뒤엔 ⇧ 를 미리 켠다(이름·할 일이 "sam"·"call landlord" 로 남았다: 14차)
  if (!n || (n >= 2 && t[n - 1] == ' ' && strchr(".!?", t[n - 2]))) u.shift = true; }
void focusOn(Ui& u, Field* f) { u.focus = f; u.shift = false; if (f) { f->h.commit(); if (f->cap < 0) f->cap = f->mode == HAN && !f->secret; if (isEn() && f->mode == HAN) f->mode = ENG; autoCap(u); } }
static const int STEPS = 9; // 인사(+언어 고르기) · 인터넷 · 구글 · 이름 · 동네 · 잘 시간 · 먼저 말 걸기 · 관리자 비밀번호 · 끝
// 구글을 인터넷 바로 뒤로: 말로 답하기(받아쓰기)는 AI 라 구글을 연결한 계정의 한도로만 쓸 수 있다. 연결하면 이름·동네·잘 시간·말 걸기를 말로 할 수 있다
enum { S_HI = 0, S_NET = 1, S_G = 2, S_NAME = 3, S_PLACE = 4, S_SLEEP = 5, S_TALK = 6, S_ADMIN = 7 };
static std::string vMsg; static bool vBusy = false; // 처음 설정을 말로: 확인 글 · 받아쓰는 중
bool adminBusy(); // apps-setup.inc: 관리자 비밀번호를 보내는 중(그동안은 장을 못 넘기고 화면 어디도 안 눌린다)
static void go(Ui& u, int s) {
  if (adminBusy()) return;
  if (u.focus == &u.name) { u.name.h.commit(); std::string nm = u.name.text(); if (!nm.empty()) { u.setup["name"] = nm; setupSave(u); } }
  if (u.focus == &u.botf) { u.botf.h.commit(); std::string bn = u.botf.text(); if (!bn.empty()) { u.setup["bot"] = bn; botLabel(u); setupSave(u); } }
  if (u.step == 0 && s > 0) setupSave(u); // 첫 장에서 고른(또는 그대로 둔) 언어를 저장
  if (s >= S_SLEEP) adminReady(); if (s == S_ADMIN && adminState() == -2) s += s > u.step ? 1 : -1; // 관리자 비밀번호 장: 없을 때(0)도 보인다(화면에서 정한다). 확인 중(-1)이면 장에서 기다리고, 이 OS 버전엔 없으면(-2) 건너뛴다
  u.focus = nullptr; vMsg.clear(); if (Voice::listening()) Voice::listenStop(); u.step = std::max(0, std::min(STEPS - 1, s));
  if (u.step == S_NAME && !(googleOn() && hwHas("mic", true))) { if (u.botf.text().empty()) focusOn(u, &u.botf); else if (u.name.text().empty()) focusOn(u, &u.name); }
  if (u.step == S_SLEEP && !u.setup.contains("sleep") && !u.setup.contains("wake")) { u.setup["sleep"] = "23:00"; u.setup["wake"] = "07:00"; setupSave(u); } // 흔한 값을 채워 두고 고치게
}
static void finish(Ui& u) {
  u.name.h.commit(); u.botf.h.commit(); std::string nm = u.name.text(), bn = u.botf.text(); u.setup["done"] = true; if (!nm.empty()) u.setup["name"] = nm; if (!bn.empty()) u.setup["bot"] = bn; nm = callName(nm);
  botLabel(u); setupSave(u); open(u, ""); Ui* up = &u;
  std::thread([up, nm, bn] { std::this_thread::sleep_for(std::chrono::milliseconds(900)); later([up, nm, bn] {
    say(*up, isEn() ? (nm.empty() ? std::string("Nice to meet you!") : "Nice to meet you, " + nm + "!") + (bn.empty() ? "" : " I'm " + bn + ".") + " Ask me anything, anytime."
                    : (nm.empty() ? std::string("반가워요!") : "반가워요, " + nm + "님!") + (bn.empty() ? "" : " 저는 " + bn + "예요.") + " 궁금한 게 있으면 언제든 말을 걸어 주세요.", "happy"); }); }).detach();
}

// ---- 그리는 조각
void btn(Ui& u, cairo_t* c, double x, double y, double w, double h, const std::string& id, const std::string& label, bool pri, std::function<void()> f, double a, bool bright) {
  bool on = u.press == id; double s = on ? 0.97 : 1; // 누르면 살짝 눌림
  cairo_save(c); cairo_translate(c, x + w / 2, y + h / 2); cairo_scale(c, s, s); cairo_translate(c, -w / 2, -h / 2);
  if (pri || !label.empty()) surface(c, 0, 0, w, h, eyeR(h), a, pri ? (on ? INK2 : ACC) : on ? TILE2 : bright ? SELC : SURF); // 주 단추 = 먹 칸에 밝은 글(주황은 켜짐·시작 표시에만 쓴다) / 그 밖은 판돌 단추에 먹 글
  Txt t(c, label, h < 36 ? 13 : h >= 48 ? 16.5 : 15, pri ? 600 : 550, -0.01, w - 16, PANGO_ALIGN_CENTER); t.draw(c, 8, (h - t.h) / 2, pri ? ONACC : INK, a); // 큰 단추(48 이상)는 글도 한 단계 크게. 폭을 넘는 글은 두 줄로(줄이지 않는다)
  cairo_restore(c); if (a > 0.5) hit(u, x, y, w, h, id, f);
}
void field(Ui& u, cairo_t* c, Field& f, double x, double y, double w, double h, double size, double r, bool dark, double a) {
  bool on = u.focus == &f;
  if (dark) surface(c, x, y, w, h, r, a, hex(0xffffff, on ? .14 : .09), false); // 말 걸기 칸: 검은 화면 위 어두운 면
  else { rr(c, x, y, w, h, std::min(r, eyeR(h))); src(c, on ? SELC : SURF, a); cairo_fill_preserve(c); src(c, on ? INK : hex(0, 0), a); cairo_set_line_width(c, on ? 2 : 1); cairo_stroke(c); } // 쓰는 칸은 먹색 테(주황 테 + 주황 [연결] 글쇠로 주황이 둘이었다: 주황은 화면에 하나)
  std::string s = f.text(); if (f.secret) { std::string d; for (size_t i = 0; i < ulen(s); i++) d += "•"; s = d; } if (!on && !f.show.empty() && !s.empty()) s = f.show;
  double pad = r > 16 ? 18 : 14, x0 = x, w0 = w; if (f.find) { icon(c, "O11 11 6M20 20l-4.5-4.5", x + 10, y + (h - 18) / 2, 18, dark ? DFAINT : FAINT, 1.8); x += 22; w -= 22; } // iOS 검색 칸: 돋보기
  Txt t(c, s.empty() ? f.ph : s, size, 400, -0.01, -1, PANGO_ALIGN_LEFT, 0, false, s.empty() ? 21 : 0);
  if (s.empty()) { pango_layout_set_width(t.l, int(std::max(1.0, w - pad * 2) * PANGO_SCALE)); pango_layout_set_ellipsize(t.l, PANGO_ELLIPSIZE_END); } // 안내 글이 칸보다 길면 … 로 줄인다(칸 끝에서 뚝 잘렸다)
  cairo_save(c); cairo_rectangle(c, x + 4, y, w - 8, h); cairo_clip(c);
  double tx = x + pad, room = w - pad * 2; if (!s.empty() && t.w > room) tx -= t.w - room; // 넘치면 끝이 보이게
  t.draw(c, tx, y + (h - t.h) / 2, s.empty() ? (dark ? DINK2 : FAINT) : dark ? DINK : INK, a); // 검은 막대의 안내 글은 한 톤 밝게("말 걸기…"가 거의 안 보였다)
  if (on && std::fmod(u.t, 1.0) < 0.6) { double cx = s.empty() ? x + pad - 2.5 /* 빈 칸: 안내 글 첫 글자를 가리지 않게 살짝 앞에 */ : tx + t.w + 1; double cs = fsz(size); src(c, dark ? DINK : ACC, a); cairo_rectangle(c, cx, y + h / 2 - cs * 0.62, 1.6, cs * 1.24); cairo_fill(c); }
  cairo_restore(c);
  hit(u, x0, y, w0, h, "field:" + f.ph, [&u, &f] { focusOn(u, &f); });
}
static void micIcon(cairo_t* c, double cx, double cy, Col k) { // index.html 의 마이크 svg(24) 를 20pt 로
  cairo_save(c); cairo_translate(c, cx - 10, cy - 10); cairo_scale(c, 20 / 24.0, 20 / 24.0); src(c, k);
  cairo_set_line_width(c, 1.6); cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND); cairo_set_line_join(c, CAIRO_LINE_JOIN_ROUND);
  rr(c, 9, 3, 6, 11, 3); cairo_stroke(c); cairo_arc(c, 12, 11, 7, 0, M_PI); cairo_stroke(c);
  cairo_move_to(c, 12, 18); cairo_line_to(c, 12, 21); cairo_stroke(c); cairo_restore(c);
}

// ---- 화면 키보드: 두벌식(영문 자리와 같은 곳) · 영문 · 숫자 · 기호
static const char* NUMR[3] = {"1234567890", "-/:;()&@\"", ".,?!'"}, *SYMR[3] = {"[]{}#%^*+=", "_\\|~<>$€£", ".,?!'"};
static double kbH() { return 4 * 42 + 3 * 5 + 14; } // 글쇠 42(38 은 한글 자판에서 작다는 말이 넷), 틈 5
static std::string enterLabel(Ui& u) { return u.focus && !u.focus->go.empty() ? u.focus->go : u.focus == &u.ask ? tr("보내기", "Send") : u.focus == &u.pass ? tr("연결", "Connect") : tr("다음", "Next"); }
static void enter(Ui& u) {
  Field* f = u.focus; if (!f) return; f->h.commit();
  if (f->enter) f->enter();
  else if (f == &u.ask) { std::string q = f->text(); f->h.clear(); u.focus = nullptr; ask(u, q, false); }
  else if (f == &u.pass) join(u, u.selHide ? u.ssidF.text() : u.sel, f->text(), u.selHide);
  else if (f == &u.ssidF) focusOn(u, &u.pass);
  else if (f == &u.botf) focusOn(u, &u.name);
  else if (f == &u.name) go(u, u.step + 1);
}
static void kbKey(Ui& u, const std::string& k) {
  Field* f = u.focus; if (!f) return;
  if (k == "⇧") { u.shift = !u.shift; return; }
  if (k == "⌫") { f->h.back(); if (f->text().empty()) autoCap(u); return; }
  if (k == "123") { f->h.commit(); f->mode = NUM; return; }
  if (k == "#+=") { f->mode = SYM; return; }
  if (k == "ABC") { f->mode = ENG; autoCap(u); return; }
  if (k == "가") { f->mode = HAN; return; }
  if (k == "한/영") { f->h.commit(); f->mode = f->mode == HAN ? ENG : HAN; return; }
  if (k == "enter") { enter(u); return; }
  if (ulen(f->text()) >= f->max) return;
  if (k == " ") { f->h.key(U' '); autoCap(u); return; }
  if (k.size() == 1 && isalpha((unsigned char)k[0])) { type(*f, k[0], u.shift); u.shift = false; return; }
  f->h.commit(); f->h.done += k; // 숫자·기호
}
static void keyboard(Ui& u, cairo_t* c, double a) {
  Field* f = u.focus; if (!f && a < 0.01) return; Mode m = f ? f->mode : HAN; bool en = isEn(); if (en && m == HAN) m = ENG; // 영어: 한글 자판·한/영 글쇠 없음
  struct NoFs { NoFs() { g_fsOff++; } ~NoFs() { g_fsOff--; } } nofs; // 글쇠 크기는 정해져 있다: 글자 크기 설정을 안 따른다
  double h = kbH(), y0 = u.H - h * a, gap = 5, pad = 7, kh = 42, kw = (u.W - pad * 2 - gap * 9) / 10;
  src(c, hex(0x000000)); cairo_rectangle(c, 0, y0, u.W, h + 1); cairo_fill(c); // 얼굴과 같은 검은 바탕에 눈 회색 글쇠
  auto key = [&](double x, double y, double w, const std::string& id, const std::string& label, int kind) { // kind 0 글쇠 1 기능 2 보내기
    bool on = u.kpress == id && now() - u.kpressAt < 0.12; bool lit = kind == 1 && id == "⇧" && u.shift;
    rr(c, x, y, w, kh, 11); src(c, kind == 2 ? (on ? ORG2 : ORG) : lit ? KEYLIT : on ? hex(0x8a8f96) : kind ? hex(0x2a2c30) : hex(0x3a3d42)); cairo_fill(c);
    Col k = kind == 2 ? ONLT : lit ? ONLT : kind ? DINK2 : DINK;
    if (id == "⌫") { // 지우기 모양
      double cx = x + w / 2, cy = y + kh / 2; src(c, k); cairo_set_line_width(c, 1.6); cairo_set_line_join(c, CAIRO_LINE_JOIN_ROUND); cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND);
      cairo_move_to(c, cx - 11, cy); cairo_line_to(c, cx - 5, cy - 7); cairo_line_to(c, cx + 10, cy - 7); cairo_line_to(c, cx + 10, cy + 7); cairo_line_to(c, cx - 5, cy + 7); cairo_close_path(c); cairo_stroke(c);
      cairo_move_to(c, cx - 1, cy - 3); cairo_line_to(c, cx + 5, cy + 3); cairo_move_to(c, cx + 5, cy - 3); cairo_line_to(c, cx - 1, cy + 3); cairo_stroke(c);
    } else if (id == "⇧") {
      double cx = x + w / 2, cy = y + kh / 2; src(c, k); cairo_set_line_width(c, 1.6); cairo_set_line_join(c, CAIRO_LINE_JOIN_ROUND);
      cairo_move_to(c, cx, cy - 8); cairo_line_to(c, cx + 8, cy + 1); cairo_line_to(c, cx + 4, cy + 1); cairo_line_to(c, cx + 4, cy + 7); cairo_line_to(c, cx - 4, cy + 7); cairo_line_to(c, cx - 4, cy + 1); cairo_line_to(c, cx - 8, cy + 1); cairo_close_path(c);
      lit ? cairo_fill(c) : cairo_stroke(c);
    } else if (id == "한/영") { // 지금 쓰는 쪽을 밝게
      Txt a1(c, "한", 15, m == HAN ? 600 : 400), sl(c, " / ", 13), a2(c, "영", 15, m == ENG ? 600 : 400); /* "한 / A"는 뜻을 몰랐다 */ double tx = x + (w - a1.w - sl.w - a2.w) / 2, ty = y + (kh - a1.h) / 2;
      a1.draw(c, tx, ty, m == HAN ? DINK : DFAINT); sl.draw(c, tx + a1.w, ty, DFAINT); a2.draw(c, tx + a1.w + sl.w, ty, m == ENG ? DINK : DFAINT);
    } else { bool han = !kind && !label.empty() && (unsigned char)label[0] >= 0xE0; /* 한글 자모는 같은 크기에서 영문보다 작게 보인다 */ Txt t(c, label, kind == 2 ? 15.5 : kind ? 14.5 : han ? 23 : 20.5, kind == 2 ? 600 : kind ? 400 : han ? 600 : 500); t.draw(c, x + (w - t.w) / 2, y + (kh - t.h) / 2, k); }
    u.hits.push_back({x - gap / 2, y - gap / 2, w + gap, kh + gap, "k:" + id, [&u, id] { u.kpress = id; u.kpressAt = now(); kbKey(u, id); }}); // 글쇠 사이 틈도 가까운 글쇠로(틈을 누르면 키보드가 닫혔다)
  };
  for (int r = 0; r < 3; r++) {
    const char* src0 = m == NUM ? NUMR[r] : m == SYM ? SYMR[r] : nullptr;
    std::vector<std::string> ks;
    if (src0) { for (const char* p = src0; *p;) { int n = (unsigned char)*p < 0x80 ? 1 : (unsigned char)*p < 0xE0 ? 2 : (unsigned char)*p < 0xF0 ? 3 : 4; ks.push_back(std::string(p, n)); p += n; } }
    else { const char* q = r == 0 ? "qwertyuiop" : r == 1 ? "asdfghjkl" : "zxcvbnm"; for (const char* p = q; *p; p++) ks.push_back(std::string(1, *p)); }
    double y = y0 + 7 + r * (kh + gap), side = r == 2 ? kw * 1.5 + gap : 0;
    double rowW = ks.size() * kw + (ks.size() - 1) * gap, x = r == 2 ? pad + side + (u.W - pad * 2 - side * 2 - rowW) / 2 : (u.W - rowW) / 2;
    if (r == 2) key(pad, y, kw * 1.5, m == NUM ? "#+=" : m == SYM ? "123" : "⇧", m == NUM ? "#+=" : m == SYM ? "123" : "", 1);
    for (auto& s : ks) {
      std::string label = s;
      if (!src0) { const char* p = strchr(QW, s[0]); if (m == HAN) { label.clear(); utf8(label, (u.shift ? HJS : HJ)[p - QW]); } else if (u.shift) label = std::string(1, toupper(s[0])); }
      key(x, y, kw, s, label, 0); x += kw + gap;
    }
    if (r == 2) key(u.W - pad - kw * 1.5, y, kw * 1.5, "⌫", "", 1);
  }
  double y = y0 + 7 + 3 * (kh + gap), x = pad, wm = kw * 1.5, wl = en ? 0 : kw * 1.3, we = kw * 2.4, ws = u.W - pad * 2 - wm - wl - we - gap * (en ? 2 : 3);
  std::string lw = m == NUM || m == SYM ? (en || (u.focus && u.focus->secret) ? "ABC" : "가") : "123";
  key(x, y, wm, lw, lw, 1); x += wm + gap;
  if (!en) { key(x, y, wl, "한/영", m == HAN ? "한" : m == ENG ? "A" : "한/A", 1); x += wl + gap; }
  key(x, y, ws, " ", m == HAN ? "스페이스" : "space", 1); x += ws + gap;
  key(x, y, we, "enter", enterLabel(u), 2);
}

// ---- Wi‑Fi 목록·비밀번호(처음 설정과 설정 > Wi‑Fi). 판 안 (x, y, w, h) 가운데에
static void bars(cairo_t* c, double x, double y, int bars, Col k) { // iOS Wi‑Fi 부채(점 + 호 셋). x, y = 왼쪽 아래
  double cx = x + 7.5, cy = y - 1; cairo_set_line_cap(c, CAIRO_LINE_CAP_ROUND); cairo_set_line_width(c, 2);
  cairo_arc(c, cx, cy, 1.6, 0, 2 * M_PI); src(c, k); cairo_fill(c);
  for (int i = 1; i < 4; i++) { cairo_new_path(c); cairo_arc(c, cx, cy, 1.6 + i * 3.6, -M_PI * 0.75, -M_PI * 0.25); src(c, k, i < bars ? 1 : 0.25); cairo_stroke(c); }
}
static void lockIcon(cairo_t* c, double x, double y, Col k) {
  src(c, k); rr(c, x, y + 4, 9, 7, 1.5); cairo_fill(c); cairo_set_line_width(c, 1.4);
  cairo_arc(c, x + 4.5, y + 4, 3, M_PI, 0); cairo_stroke(c);
}
void netPane(Ui& u, cairo_t* c, double rx, double y0, double rw, double sh, double o, bool top) { // top: 위에 붙여서(설정 페이지). 아니면 자리 한가운데(처음 설정)
  netLoad(u); bool typing = u.focus != nullptr; double mid = y0 + sh / 2;
  std::string state; bool dev = u.net.is_object() && !u.net.contains("error");
  if (!u.net.is_object()) state = tr("찾는 중…", "Searching…"); else if (!dev) state = u.net.value("error", "");
  else if (u.net["conn"].is_object()) state = u.net["conn"].value("type", "") == "wired" ? tr("유선으로 연결됨", "Connected by cable") : u.net["conn"].value("name", ""); else state = tr("골라 주세요", "Pick a network");
  double ly = 0, rowH = ROW_H(); std::vector<json> nets; if (dev && u.net["list"].is_array()) for (auto& n : u.net["list"]) nets.push_back(n);
  auto eye = [&](double fy, double fhh) { // 눈: 친 글자 보기(점만 보여 맞게 쳤는지 몰랐다). 칸 밖 오른쪽에(칸 안에 얹으면 긴 비밀번호의 끝 글자를 가렸다)
    surface(c, rx + rw - 56, fy, 56, fhh, 14, o); bool sec = u.pass.secret; Col ik = INK2; ik.a *= o * (u.press == "pweye" ? .5 : 1);
    icon(c, sec ? "M2 12c2.8-4.7 6.1-7 10-7c3.9 0 7.2 2.3 10 7c-2.8 4.7-6.1 7-10 7c-3.9 0-7.2-2.3-10-7zO12 12 3" : "M2 12c2.8-4.7 6.1-7 10-7c3.9 0 7.2 2.3 10 7c-2.8 4.7-6.1 7-10 7c-3.9 0-7.2-2.3-10-7zO12 12 3M4 4l16 16", rx + rw - 39, fy + fhh / 2 - 11, 22, ik, 1.7);
    hit(u, rx + rw - 56, fy, 56, fhh, "pweye", [&u] { u.pass.secret = !u.pass.secret; }); };
  if (u.selHide) { // 숨긴 Wi‑Fi: 이름 + 비밀번호(목록에 안 뜨는 공유기). 비밀번호가 없는 곳이면 비워 두고 [연결]
    // 설정(top, 넓은 판): 머리글이 "숨긴 Wi‑Fi", 칸 둘은 한 줄에(자판이 뜨면 둘째 줄이 판 밖으로 잘렸다). 처음 설정(오른쪽 좁은 칸): 칸 둘을 위아래로, 자판이 떠 있으면 제목 없이(칸 안내 글이 "Wi‑Fi 이름")
    bool wide = top && rw > 440; double fhh = typing ? 42 : 54, g = 8; Txt l(c, tr("숨긴 Wi‑Fi", "Hidden Wi‑Fi"), 16.5, 600, -0.01, rw - 4, PANGO_ALIGN_LEFT, 1.25, true); double lh0 = typing || top ? 0 : l.h + 10;
    double mh = u.netMsg.empty() ? 0 : 8 + Txt(c, u.netMsg, 15, 450, 0, rw).h, tot = lh0 + fhh * (wide ? 1 : 2) + (wide ? 0 : g) + mh; ly = top ? y0 + 4 : std::max(y0, mid - tot / 2);
    if (lh0) l.draw(c, rx + 2, ly, INK, o); double fy = ly + lh0, nw = wide ? (rw - 62 - g) * 0.5 : rw;
    field(u, c, u.ssidF, rx, fy, nw, fhh, 17, 14, false, o); if (!wide) fy += fhh + g;
    double pxx = wide ? rx + nw + g : rx; field(u, c, u.pass, pxx, fy, rx + rw - 62 - pxx, fhh, 17, 14, false, o); eye(fy, fhh);
    if (!u.netMsg.empty()) { Txt mm(c, u.netMsg, 15, 450, 0, rw); mm.draw(c, rx + 2, fy + fhh + 8, INK2, o); }
    return;
  }
  if (!u.sel.empty()) { // 비밀번호
    Txt l(c, u.sel + tr(" 비밀번호", " password"), 16.5, 600, -0.01, rw - 4, PANGO_ALIGN_LEFT, 1.25, true); double fhh = typing ? 50 : 58, tot = l.h + 10 + fhh + (u.netMsg.empty() ? 0 : 8 + Txt(c, u.netMsg, 15, 450, 0, rw).h); ly = top ? y0 + 4 : mid - tot / 2;
    l.draw(c, rx + 2, ly, INK, o); field(u, c, u.pass, rx, ly + l.h + 10, rw - 62, fhh, 17, 14, false, o); eye(ly + l.h + 10, fhh);
    if (!u.netMsg.empty()) { Txt mm(c, u.netMsg, 15, 450, 0, rw); mm.draw(c, rx + 2, ly + l.h + 10 + fhh + 8, INK2, o); }
    return;
  }
  // 상태는 목록 위 한 줄(이름표 · 지금 상태), 목록엔 네트워크만: 상태 줄이 목록 첫 줄이면 네트워크 이름처럼 읽혔다. 붙어 있는 네트워크엔 체크
  bool other = dev && u.net.value("wifi", false); // 끝 줄: 숨긴 Wi‑Fi(이름 넣기)
  double hh = 32; int show = nets.size(), rows = show + other; double lh = rowH * rows, avail = sh - hh; bool scr = lh > avail + 1; ly = top || scr ? y0 : mid - (hh + lh) / 2; // 줄 56, 다 안 들어가면 잘라 버리지 않고 목록을 밀어서 본다
  Txt a1(c, tr("네트워크", "Networks"), 15, 600, -0.01); a1.draw(c, rx + 16, ly + 2, INK2, o);
  { Txt a2(c, u.joining ? u.netMsg : !u.netMsg.empty() ? u.netMsg : state, 15, 400, 0, -1, PANGO_ALIGN_LEFT, 0, false, 12); double aw = rw - 32 - a1.w - 12; pango_layout_set_width(a2.l, int(std::max(1.0, aw) * PANGO_SCALE)); pango_layout_set_ellipsize(a2.l, PANGO_ELLIPSIZE_END); pango_layout_set_alignment(a2.l, PANGO_ALIGN_RIGHT);
    a2.draw(c, rx + rw - 16 - aw, ly + 2, INK2, o); }
  ly += hh; if (!rows) return; if (scr) scrollBegin(u, c, "netl", rx, ly, rw, avail);
  rr(c, rx, ly, rw, lh, 14); src(c, SURF, o); cairo_fill(c);
  for (int n = 0; n < show; n++) {
    auto& w = nets[n]; double y = ly + rowH * n; std::string ss = w.value("ssid", ""); bool sec = w.value("secure", false), on = w.value("on", false);
    if (n) rowGap(u, c, rx, y, rw); // 줄 사이: 판 색 틈
    if (u.press == "net:" + ss) { cairo_save(c); rr(c, rx, ly, rw, lh, 14); cairo_clip(c); rr(c, rx, y + (n ? 1.5 : 0), rw, rowH - (n + 1 < rows ? 3 : 1.5), 6); src(c, PRESS, o); cairo_fill(c); cairo_restore(c); } // 끝 줄의 눌림 표시가 둥근 모서리 밖으로 안 나가게
    Txt t(c, ss, 16.5, on ? 600 : 400, 0, rw - (on ? 108 : 80)); t.draw(c, rx + 16, y + (rowH - t.h) / 2, INK, o);
    if (on) { Col k = INK; k.a *= o; icon(c, "M5 12l5 5 9-10", rx + rw - 80, y + rowH / 2 - 10, 20, k, 2.4); }
    if (sec) lockIcon(c, rx + rw - 50, y + rowH / 2 - 6, INK2); bars(c, rx + rw - 32, y + rowH / 2 + 7, std::max(1, w.value("signal", 0) / 25 + 1), INK2);
    hit(u, rx, y, rw, rowH, "net:" + ss, [&u, ss, sec, on] { if (on) return; u.netMsg.clear(); if (sec) { u.sel = ss; u.pass.h.clear(); focusOn(u, &u.pass); } else join(u, ss, ""); });
  }
  if (other) { double y = ly + rowH * show; if (show) rowGap(u, c, rx, y, rw);
    if (u.press == "nethide") { cairo_save(c); rr(c, rx, ly, rw, lh, 14); cairo_clip(c); rr(c, rx, y + (show ? 1.5 : 0), rw, rowH - 1.5, 6); src(c, PRESS, o); cairo_fill(c); cairo_restore(c); }
    { Col k = INK2; k.a *= o; icon(c, "M12 5v14M5 12h14", rx + 14, y + rowH / 2 - 10, 20, k, 2); } Txt t(c, tr("숨긴 Wi‑Fi에 연결", "Join a hidden Wi‑Fi"), 16.5, 400, 0, rw - 60); t.draw(c, rx + 44, y + (rowH - t.h) / 2, INK, o);
    hit(u, rx, y, rw, rowH, "nethide", [&u] { u.netMsg.clear(); u.selHide = true; u.ssidF.h.clear(); u.pass.h.clear(); focusOn(u, &u.ssidF); }); }
  if (scr) scrollEnd(u, c, "netl", lh);
}

// ---- 처음 설정 판: 왼쪽 제목·설명, 오른쪽 고를 것. 한 장씩 옆으로 미끄러진다
// 처음 설정을 말로: [말로 답하기] -> 듣기 -> 받아쓰기(/api/stt, 구글 연결한 계정의 AI 한도) -> setupVoice 가 지금 장에 넣는다. 확인 글은 단추 위에 한 줄
static bool voiceStep(Ui& u) { return (u.step == S_NAME || u.step == S_PLACE || u.step == S_SLEEP || u.step == S_TALK) && googleOn() && hwHas("mic", true); }
static void setupListen(Ui& u) {
  if (Voice::listening()) return Voice::listenStop();
  if (vBusy) return;
  Voice::stop(); Ui* up = &u; int st0 = u.step; vMsg = tr("듣고 있어요. 말해 주세요", "Listening. Go ahead");
  bool ok = Voice::listen([up, st0](std::string wav, int st) {
    if (st == 2) { vMsg = tr("마이크를 쓸 수 없어요", "I can't use the microphone"); return; }
    if (st == 1) { vMsg = tr("잘 못 들었어요. 다시 눌러 주세요", "I didn't catch that. Tap again"); return; }
    vBusy = true; vMsg = tr("알아듣는 중…", "Working…");
    std::thread([up, wav, st0] {
      Http r = http("POST", "/api/stt", wav, "audio/wav", isEn() ? "x-lang: en" : "x-lang: ko"); std::string text; try { text = json::parse(r.body).value("text", ""); } catch (...) {}
      later([up, r, text, st0] { vBusy = false; if (r.code != 200) { vMsg = friendly(r); return; } if (up->step != st0) return; std::string m = setupVoice(*up, st0, text);
        vMsg = m.empty() ? (text.empty() ? tr("잘 못 들었어요. 다시 눌러 주세요", "I didn't catch that. Tap again") : (isEn() ? "Heard \"" : "‘") + text + (isEn() ? "\". Try again" : "’ 라고 들었어요. 다시 말해 주세요")) : m; });
    }).detach();
  });
  if (!ok) vMsg = tr("마이크를 쓸 수 없어요", "I can't use the microphone");
}
static void welcome(Ui& u, cairo_t* c, double X, double Y, double Wd, double Hd, double a) {
  double px = 28, top = 20, bot = 18, cw = Wd - px * 2; bool typing = u.focus != nullptr; u.shA = 0; // 처음 설정 판엔 위쪽 옅은 빛이 없다(줄 사이 틈 색)
  if (typing) { top = 14; bot = 12; }
  // 진행 막대(첫 장에선 숨김)
  u.barA = approach(u.barA, u.step ? 1 : 0, 6, u.dt); u.bar = approach(u.bar, double(u.step) / (STEPS - 1), 5, u.dt);
  rr(c, X + px, Y + top - 2, cw, 6, 3); src(c, TRACK, a * u.barA); cairo_fill(c); rr(c, X + px, Y + top - 2, std::max(6.0, cw * u.bar), 6, 3); src(c, ACC, a * u.barA); cairo_fill(c); // 얼마나 왔나: 2pt 줄은 회색 판에서 거의 안 보였다
  double fh = typing ? 0 : BTN_H(), tg = typing ? 6 : 14, sy = Y + top + tg, sh = Hd - top - tg - bot - (fh ? fh + 14 : 0); // 진행 막대와 내용 사이를 띄운다(목록이 막대에 닿았다)
  double lw = (cw - 44) / 2.1, rx = X + px + lw + 44, rw = cw - lw - 44;
  for (int i = 0; i < STEPS; i++) {
    u.sp[i] = approach(u.sp[i], i < u.step ? -1 : i > u.step ? 1 : 0, 7, u.dt); u.so[i] = approach(u.so[i], i == u.step, i == u.step ? 9 : 14, u.dt);
    double o = u.so[i] * a; if (o < 0.01) continue;
    cairo_save(c); cairo_translate(c, u.sp[i] * 32, 0);
    auto head = [&](const std::string& h2, const std::string& p, double y, std::initializer_list<std::pair<const char*, std::string>> ics = {}) { // 왼쪽: 제목 + 짧은 한 줄(없으면 제목만) 또는 이름 붙은 그림 줄. 긴 설명 문장은 두지 않는다
      Txt t(c, h2, 24, 600, -0.035, lw, PANGO_ALIGN_LEFT, 1.25, true), d(c, p, 15, 400, -0.01, lw, PANGO_ALIGN_LEFT, 1.5, true); bool ic = ics.size() && !typing, hasSub = !p.empty() && !typing && !ic;
      int pr = ics.size() > 3 ? 3 : std::max<int>(1, ics.size()), nrI = (int(ics.size()) + pr - 1) / pr; double cwI = lw / pr, lh = 0; if (ic) for (auto& e : ics) { Txt l(c, e.second, 15, 500, -0.01, cwI - 8); lh = std::max(lh, l.h); } // 12pt 이름 다섯이 한 줄에 붙어 있었다 -> 15pt, 한 줄에 셋(다섯이면 3 + 2)
      double gh = ic ? 18 + nrI * (26 + 6 + lh) + (nrI - 1) * 12 : 0, yy = y - (t.h + (hasSub ? 10 + d.h : 0) + gh) / 2; t.draw(c, X + px, yy, INK, o); if (hasSub) d.draw(c, X + px, yy + t.h + 10, INK2, o); int k = 0;
      if (ic) for (auto& e : ics) { Col ik = INK; ik.a *= o; double ix = X + px + (k % pr) * cwI, iy = yy + t.h + 18 + (k / pr) * (26 + 6 + lh + 12); icon(c, e.first, ix, iy, 26, ik, 1.8); Txt l(c, e.second, 15, 500, -0.01, cwI - 8); l.draw(c, ix, iy + 26 + 6, INK2, o); k++; }
    };
    double mid = sy + sh / 2; bool cur = i == u.step;
    if (i == 0) { // 인사: 3초마다 다른 말로(웹 #hello 와 같은 시간표)
      static const char* HI_KO[] = {"안녕하세요", "Hello", "こんにちは", "Bonjour", "Hola"}, *HI_EN[] = {"Hello", "안녕하세요", "こんにちは", "Bonjour", "Hola"}, **HI = isEn() ? HI_EN : HI_KO; // 고른 언어의 인사가 먼저
      double hs = std::min(76.0, std::max(46.0, u.W * 0.086)), lbH = grow(64), lbG = 22, hy = mid - (hs * 1.25 + lbG + lbH) / 2; // 맨 아래: 언어 고르기
      for (int k = 0; k < 5; k++) {
        double ph = std::fmod(u.t - u.hello0 - k * 3 + 150, 15) / 15, op = 0, dy = 0; // 0~4% 나타남, 16~20% 사라짐
        if (ph < 0.04) { op = ph / 0.04; dy = 0.15 * (1 - op); } else if (ph < 0.16) op = 1; else if (ph < 0.2) { op = 1 - (ph - 0.16) / 0.04; dy = -0.1 * (1 - op); }
        if (op <= 0) continue; Txt t(c, HI[k], hs, 250, -0.045); t.draw(c, X + px + (cw - t.w) / 2, hy + dy * hs + (hs * 1.25 - t.h) / 2, INK, o * op);
      }
      { double bw = std::min(240.0, (cw - 12) / 2), bx0 = X + px + (cw - bw * 2 - 12) / 2, by0 = hy + hs * 1.25 + lbG; // 한국어 · English
        for (int k = 0; k < 2; k++) { bool sel = isEn() == (k == 1); std::string id = k ? "lang:en" : "lang:ko", nmL = k ? "English" : "한국어"; bool on = u.press == id;
          cairo_save(c); cairo_translate(c, bx0 + k * (bw + 12) + bw / 2, by0 + lbH / 2); cairo_scale(c, on ? .97 : 1, on ? .97 : 1); cairo_translate(c, -bw / 2, -lbH / 2);
          surface(c, 0, 0, bw, lbH, eyeR(lbH), o, on || sel ? TILE2 : SURF); // 고른 말 = 한 톤 어두운 칸 + 굵은 글: 탭·나눔 칸(글자 크기, 집중 시간)과 같은 표시. 전엔 여기만 밝은 칸 + 먹색 테 + 체크라 고른 것 표시가 화면마다 달랐다
          Txt lt(c, nmL, 21, sel ? 700 : 500, -0.01); double lx = (bw - lt.w) / 2 + (sel ? 13 : 0); lt.draw(c, lx, (lbH - lt.h) / 2, INK, o); if (sel) { Col k = INK; k.a *= o; icon(c, "M5 12l5 5 9-10", lx - 30, lbH / 2 - 12, 24, k, 2.4); } /* 체크도 같이: 어두운 칸만으로는 어느 쪽이 고른 건지 둘이 헷갈렸다 */ cairo_restore(c);
          if (cur) hit(u, bx0 + k * (bw + 12), by0, bw, lbH, id, [&u, k] { langSet(u, k ? "en" : "ko"); setupSave(u); go(u, 1); }); } }
    } else if (i == 1) {
      head(tr("인터넷에 연결할까요?", "Connect to Wi‑Fi?"), tr("날씨, 대화, 구글에 필요해요.", "Needed for weather, chat and Google."), mid);
      if (cur) netPane(u, c, rx, sy, rw, sh, o);
    } else if (i == S_NAME) {
      head(tr("서로 이름을 정해요", "Let's pick names"), "", mid);
      double fH = typing ? 54 : 62, ng = std::max(6.0, std::min(16.0, sh - fH * 2)), ny0 = mid - ng / 2 - fH, ny1 = mid + ng / 2; /* 자판이 올라와 판이 낮으면 두 칸 사이를 좁힌다(칸이 진행 막대에 닿았다) */
      field(u, c, u.botf, rx, ny0, rw, fH, 21, 14, false, o);
      field(u, c, u.name, rx, ny1, rw, fH, 21, 14, false, o);
      for (int k = 0; k < 2; k++) { Field& f = k ? u.name : u.botf; if (f.text().empty()) continue; Txt lb(c, k ? tr("내 이름", "My name") : tr("로봇 이름", "Robot name"), 15, 500), tv(c, f.text(), 21, 400); /* 적은 뒤에도 어느 칸이 누구 이름인지 보이게(칸 오른쪽 끝에 작게) */
        if (tv.w + lb.w + 44 < rw) lb.draw(c, rx + rw - 16 - lb.w, (k ? ny1 : ny0) + (fH - lb.h) / 2, INK2, o); }
    } else if (i == S_PLACE) {
      head(tr("어디에 사세요?", "Where do you live?"), tr("날씨를 볼 지역이에요.", "For your local weather."), mid);
      if (cur) placePane(u, c, rx, sy, rw, sh, o);
    } else if (i == S_SLEEP) {
      head(tr("언제 자고 일어나요?", "When do you sleep and wake up?"), tr("자는 동안엔 조용히 있어요.", "Quiet while you sleep."), mid);
      if (cur) sleepPane(u, c, rx, sy, rw, sh, o);
    } else if (i == S_G) {
      head(tr("구글 계정을 연결할까요?", "Link your Google account?"), "", mid, {{"R3 4 18 18 3M16 2v4M8 2v4M3 10h18", tr("일정", "Calendar")}, {"O12 12 9M8 12.5l3 3 5-6.5", tr("할 일", "To-do")}, {"R3 5 18 14 2M3 7l9 6 9-6", tr("메일", "Mail")}, {"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", tr("드라이브", "Drive")}, {"R9 3 6 11 3M5 11a7 7 0 0 0 14 0M12 18v3", tr("말 걸기", "Voice")}}); // 같이 쓰는 것 넷: 문장 대신 그림 + 이름
      if (cur) googlePane(u, c, rx, sy, rw, sh, o, true);
    } else if (i == 6) {
      head(tr("로봇이 먼저 말을 걸까요?", "Should the robot talk first?"), "", mid);
      if (cur) talkPane(u, c, rx, sy, rw, sh, o);
    } else if (i == 7) {
      head(tr("관리자 비밀번호를 정할까요?", "Set an admin password?"), tr("앱 설치와 설정 잠금에 써요. 지금 안 정해도 돼요.", "Used to install apps and lock Settings. You can skip this for now."), mid);
      if (cur) adminPane(u, c, rx, sy, rw, sh, o);
    } else {
      std::string nm = callName(u.setup.value("name", ""));
      Txt t(c, isEn() ? (nm.empty() ? std::string("All set") : nm + ", you're all set") : nm.empty() ? "준비됐어요" : nm + "님, 준비됐어요", std::min(44.0, std::max(30.0, u.W * 0.05)), 600, -0.04, cw, PANGO_ALIGN_CENTER);
      std::string hint = hwHas("mic", true) ? tr("마이크를 누르고 \"오늘 날씨 어때?\"라고 말해 보세요.", "Tap the mic and say \"How's the weather today?\"") : tr("아래 칸에 글로 말을 걸어 보세요.", "Type to me in the box below."); // 끝 장: 처음 말 거는 법 한 줄
      Txt h2(c, hint, 16.5, 400, -0.01, cw, PANGO_ALIGN_CENTER, 1.4, true); double ty0 = mid - (t.h + 16 + h2.h) / 2; t.draw(c, X + px, ty0, INK, o); h2.draw(c, X + px, ty0 + t.h + 16, INK2, o);
    }
    cairo_restore(c);
  }
  if (fh) { // 아래: 이전 · 다음
    double fy = Y + Hd - bot - fh;
    double bkw = std::max(104.0, [&] { Txt m(c, tr("이전", "Back"), 16.5, 550); return m.w; }() + 60); if (u.step) surface(c, X + px, fy, bkw, fh, eyeR(fh), a * (u.press == "wback" ? .7 : 1), u.press == "wback" ? TILE2 : SURF); // 이전도 판돌 단추(글만 있으면 누르는 곳인지 몰랐다)
    if (u.step) btn(u, c, X + px, fy, bkw, fh, "wback", "", false, [&u] { if ((!u.sel.empty() || u.selHide) && u.step == 1) { u.sel.clear(); u.selHide = false; u.netMsg.clear(); kbHide(u); } else go(u, u.step - 1); }, a);
    if (u.step) { Txt t(c, tr("이전", "Back"), 16.5, 550); double pa = a; Col ik = INK; ik.a *= pa; double gx = X + px + (bkw - 22 - 6 - t.w) / 2; icon(c, "M14.5 5l-7 7 7 7", gx, fy + fh / 2 - 11, 22, ik, 2.2); t.draw(c, gx + 28, fy + (fh - t.h) / 2, INK, pa); } // 앱 머리의 ‹ 와 같은 꺾쇠를 앞에
    bool wired = u.net.is_object() && u.net["conn"].is_object();
    std::string nl = u.step == 0 ? tr("시작하기", "Get started") : u.step == STEPS - 1 ? tr("시작하기", "Finish") : (u.step == 1 && !wired) || (u.step == S_G && !googleOn()) || (u.step == S_ADMIN && !adminReady()) ? tr("건너뛰기", "Skip") : tr("다음", "Next");
    Txt t(c, nl, 16.5, 600); double bw = std::max(168.0, t.w + 64); bool skip = nl == tr("건너뛰기", "Skip"); // [건너뛰기]는 판돌 단추(타이머의 [초기화]와 같은 보조 단추), [다음]·[시작하기]만 주황. 9차: 건너뛰기까지 주황이니 다섯이 "연결 대신 건너뛰기를 누르겠다"고 했다. 그전엔 옅게(꺼진 단추로 읽음)·희게(다른 종류로 읽음)·먹색
    btn(u, c, X + Wd - px - bw, fy, bw, fh, "wnext", nl, !skip, [&u] { u.step == STEPS - 1 ? finish(u) : go(u, u.step + 1); }, a);
    if (voiceStep(u)) { // 가운데: 말로 답하기(듣는 중이면 누르면 멈춤). 확인 글은 그 위 한 줄
      bool on = Voice::listening(); std::string vl = on ? tr("듣는 중 · 멈추기", "Listening · Stop") : vBusy ? tr("알아듣는 중…", "Working…") : tr("말로 답하기", "Answer by voice");
      Txt vt(c, vl, 16.5, 550); double vw = vt.w + 72, vx = X + (Wd - vw) / 2; surface(c, vx, fy, vw, fh, eyeR(fh), a, u.press == "wvoice" ? TILE2 : SURF); hit(u, vx, fy, vw, fh, "wvoice", [&u] { setupListen(u); }); /* 판돌 단추([건너뛰기]와 같은 보조 단추) */
      double vpa = a; micIcon(c, vx + 26, fy + fh / 2, on ? Col{ORG.r, ORG.g, ORG.b, vpa} : Col{INK.r, INK.g, INK.b, vpa}); vt.draw(c, vx + 44, fy + (fh - vt.h) / 2, INK, vpa);
      if (!vMsg.empty()) { Txt mt(c, vMsg, 14, 500, -0.01, Wd - px * 2 - 40, PANGO_ALIGN_CENTER); mt.draw(c, X + (Wd - mt.w) / 2, fy - mt.h - 8, INK2, a); }
    } else if (u.step == S_NAME && !googleOn() && hwHas("mic", true) && !typing) { // [이전]과 [다음] 사이 틈 가운데에(전엔 판 가운데에 놓고 폭을 [다음] 200pt 로 어림해서 168pt 넘는 [다음]·큰 글자에서 글이 단추에 닿았다). 틈이 좁거나 두 줄이 단추보다 높으면 단추 줄 위로
      std::string hs = tr("구글을 연결하면 말로도 답할 수 있어요", "Link Google to answer by voice"); double gl = X + px + bkw + 20, gw = (X + Wd - px - bw - 20) - gl;
      Txt ht(c, hs, 15, 400, -0.01, std::max(60.0, gw), PANGO_ALIGN_CENTER);
      if (gw >= 140 && ht.h <= fh - 8) ht.draw(c, gl, fy + (fh - ht.h) / 2, INK2, a);
      else { Txt h2(c, hs, 15, 400, -0.01, Wd - px * 2, PANGO_ALIGN_CENTER); h2.draw(c, X + px, fy - h2.h - 12, INK2, a); } }
  }
}

// ---- 한 프레임
bool uiWhole = false;
const int* uiDamage(Ui& u) { return u.dmg; }
static void unite(int* a, const int* b) { if (b[2] <= b[0]) return; if (a[2] <= a[0]) { std::copy(b, b + 4, a); return; } a[0] = std::min(a[0], b[0]); a[1] = std::min(a[1], b[1]); a[2] = std::max(a[2], b[2]); a[3] = std::max(a[3], b[3]); }
// 그대로인 판: 다 열렸고(스프링·내용 페이드 끝) 키보드·막대·자막·마이크도 멈췄고 누르는 중이 아니면, 판이 말한 '다음 바뀔 시각'까지는 같은 그림이다.
// 그동안은 그리지 않고 일만 한다(uiTick). 입력·받은 결과(runLater)·상태가 바뀌면(sig) 바로 다시 그린다. 놓친 게 있어도 0.5초마다 한 번은 그린다
static std::string quietSig(Ui& u) { return u.card + '\x1f' + u.mo + '\x1f' + u.me + '\x1f' + std::to_string(u.talking) + std::to_string(Voice::listening()) + std::to_string(u.focus != nullptr) + u.press; }
bool uiSlow(Ui& u) { return u.slow; }
bool uiQuiet(Ui& u) { return u.quiet && now() < u.quietUntil && quietSig(u) == u.quietSig; }
void uiTick(Ui& u, double dt) {
  double raw = std::clamp(dt, 0.0, 5.0); dt = std::min(dt, 0.1); u.dt = dt; u.t += raw; u.still += raw; // 움직임(u.dt)만 0.1초로 묶는다(멈칫한 뒤 건너뛰지 않게). 시계(t·still)는 흐른 만큼: 가만있는 판은 0.5초마다 깨는데, 묶으면 번인 막기(판 닫기·자리 옮기기)가 5배 늦어진다
  loadSetup(u);
  if (u.pressFace && !u.ptt && !u.press.empty() && u.maxD < 14 && now() - u.pt0 > 0.45 && u.dockA > 0.5 && hwHas("mic", true)) { u.ptt = true; listen(u); } // 길게 누르면 듣기: 손가락이 가만있으면 움직임 이벤트가 안 오니 시간으로 본다
  if (!u.flId.empty()) { double& o = u.sy[u.flId]; double m = u.smax[u.flId]; o -= u.flV * dt; u.flV *= std::exp(-3.0 * dt); // 손을 뗀 뒤에도 미끄러지다 선다(끝에 닿으면 바로)
    if (o <= 0 || o >= m || std::abs(u.flV) < 14) { o = std::clamp(o, 0.0, m); u.flId.clear(); u.flV = 0; } }
  if (u.welcomeAt > 0 && now() > u.welcomeAt) { u.welcomeAt = -1; u.step = 0; u.hello0 = u.t; open(u, "welcome"); }
  if (u.setupOk) try { appTick(u, std::min(raw, 1.0)); } catch (const std::exception& x) { fprintf(stderr, "appTick: %s\n", x.what()); }
}
void uiFrame(Ui& u, cairo_t* c, double dt) {
  txtSweep(); shapeSweep();
  { static const double FK[] = {0.92, 1.08, 1.16, 1.25}; /* "보통"을 8% 키웠다: 작은 보조 글이 안 읽힌다는 말이 판마다 서넛(13 -> 14, 15 -> 16.2) */ bool so = u.setup.is_object(); g_fs = FK[std::clamp(so ? u.setup.value("font", 1) : 1, 0, 3)]; g_still = so && u.setup.value("calm", false); g_h24 = so && u.setup.value("h24", false); } // 설정 › 화면과 글자
  uiTick(u, dt); dt = u.dt;
  static const int ORB[8][2] = {{0, 0}, {2, 0}, {2, 2}, {0, 2}, {-2, 2}, {-2, 0}, {-2, -2}, {0, -2}}; // 번인 막기: 1분마다 화면 전체를 2px 씩 돌려 놓는다(가만있는 막대·눈 테두리가 한 픽셀에 오래 안 남게)
  int ok = int(u.t / 60) % 8; u.shx = ORB[ok][0]; u.shy = ORB[ok][1]; cairo_translate(c, u.shx, u.shy); u.hits = {{0, 0, u.W, u.H, "face", nullptr, nullptr}}; u.scs.clear(); Brain& b = u.brain; Eyes& e = u.eyes; // 맨 아래: 얼굴(다른 곳에 안 맞으면)
  bool welcomeOn = u.card == "welcome", face = u.setupOk && !welcomeOn && u.setup.value("done", false); // 얼굴 + 아래 막대
  bool appKb = u.focus && u.focus != &u.ask && !welcomeOn; // 앱 칸에 쓰는 중: 아래 막대는 숨고 판이 키보드 위까지
  // 키보드·막대가 차지하는 만큼 얼굴·판 자리가 줄어든다
  u.kb = approach(u.kb, u.focus ? 1 : 0, 12, dt); double kbh = kbH() * u.kb;
  u.dockA = approach(u.dockA, face && !appKb && !termsGateOn(u) ? 1 : 0, appKb ? 20 : 6, dt); // 동의 판이 덮으면 아래 막대(말 걸기·앱)는 사라진다(누를 곳도 없다)
  double dockH = 40, dockY = u.H - kbh - (u.focus ? 6 : 8) - dockH, inset = 8;
  // 판 열림: 임계 감쇠 스프링(ω=6), 합침(0~40%) -> 커짐(30~100%) (app.js 와 같음)
  double want = u.card.empty() ? 0 : 1; u.kv += (36 * (want - u.k) - 12 * u.kv) * dt; u.k += u.kv * dt; double q = clamp01(u.k);
  e.merge = ease(clamp01(q / 0.4)); e.grow = ease(clamp01((q - 0.3) / 0.7));
  double cardB = welcomeOn || appKb ? (u.focus ? kbh + 8 : inset) : u.H - dockY + 8; // 처음 설정엔 아래 막대가 없어 판이 아래까지
  double bx = inset, by = inset, bw = u.W - inset * 2, bh = u.H - inset - cardB;
  // 자막 크기를 먼저 잰다: 길면 눈이 위로 비킨다(가리지 않게)
  bool showSay = (!u.mo.empty() || !u.me.empty()) && (u.sayHideAt < 0 || now() < u.sayHideAt) && !welcomeOn && (u.setup.value("sub", true) || !hwHas("speaker", true)); // 스피커가 없으면 자막을 껐어도 보인다(말을 알 길이 그것뿐)
  u.sayA = approach(u.sayA, showSay ? 1 : 0, 7, dt);
  double maxW = std::min(560.0, u.W - 32), sayBot = (face ? dockY : u.H - kbh) - 12, sayTop = sayBot;
  std::unique_ptr<Txt> tMo, tMe, tAi; double tw = 0, th = 0, aiBot = sayBot;
  if (u.sayA > 0.01) {
    if (u.aiNote && !u.mo.empty()) { tAi = std::make_unique<Txt>(c, tr("AI가 만든 답이라 틀릴 수 있어요", "Replies are AI-generated and can be wrong."), 12.5, 400, 0, maxW, PANGO_ALIGN_CENTER); sayBot -= tAi->h + 6; sayTop = sayBot; } // AI 가 만든 답이라는 한 줄: 풍선 바로 밑(자막 크기를 재기 전에 그 만큼 비워 둔다)
    if (!u.mo.empty()) { tMo = std::make_unique<Txt>(c, u.mo, 17, 400, -0.01, maxW - 32, PANGO_ALIGN_CENTER, 1.5, true, 7); tw = std::min(maxW, tMo->w + 32); th = tMo->h + 16;
      if (double room = sayBot - 14 - (u.me.empty() ? 0 : 18); th > room && room > 60) { // 긴 답: 화면보다 큰 풍선이 얼굴·첫 줄을 가리지 않게 들어가는 줄까지만(… 로 끝냄)
        tMo = std::make_unique<Txt>(c, u.mo, 17, 400, -0.01, maxW - 32, PANGO_ALIGN_CENTER, 1.5, false, 11); int lines = std::max(2, int((room - 16) / (fsz(17) * 1.5)));
        pango_layout_set_height(tMo->l, -lines); pango_layout_set_ellipsize(tMo->l, PANGO_ELLIPSIZE_END); PangoRectangle lg; pango_layout_get_extents(tMo->l, nullptr, &lg); tMo->w = lg.width / double(PANGO_SCALE); tMo->h = lg.height / double(PANGO_SCALE);
        tw = maxW; th = tMo->h + 16; }
      sayTop -= th + 6; }
    if (!u.me.empty()) { tMe = std::make_unique<Txt>(c, u.me, 12.5, 400, 0, maxW, PANGO_ALIGN_CENTER); sayTop -= tMe->h; }
  }
  // 눈: 웹과 같은 크기·자리(가운데). 키보드가 있으면 그 위, 자막이 눈에 닿으면 위로 올리고 모자라면 줄인다
  e.talk = approach(e.talk, sylStep(u, dt), 30, dt); e.swell = approach(e.swell, Voice::listening() ? Voice::level() : 0, 14, dt);
  b.update(dt); e.update(dt);
  double vw = u.W, vh = face && u.focus ? dockY - 6 : u.H, s = std::min(vw * 0.78 / 148, vh * 0.32 / 76), cy = vh / 2;
  if (face && showSay && u.card.empty()) {
    double lim = sayTop - 10; if (cy + 46 * s > lim) cy = lim - 46 * s;
    if (cy - 46 * s < 8) { s = std::max(0.3, (lim - 8) / 92); cy = 8 + 46 * s; }
  }
  if (!u.eyeS) { u.eyeS = s; u.eyeCy = cy; }
  u.eyeS = approach(u.eyeS, s, 7, dt); u.eyeCy = approach(u.eyeCy, cy, 7, dt); s = u.eyeS;
  double ox = vw / 2 - 120 * s, oy = u.eyeCy - 80 * s;
  e.panel = {(bx - ox) / s, (by - oy) / s, bw / s, bh / s, 18 / s};
  bool on = !u.card.empty() && q > 0.97;
  u.ca = approach(u.ca, on ? 1 : 0, on ? 10 : 20, dt); // 판 내용은 다 커진 뒤 스르륵, 닫을 땐 먼저 사라짐
  // 쉴 때(판·키보드·자막·마이크 없이 눈만 움직일 때)는 눈 둘레만 다시 그린다: 검은 바탕·아래 막대는 지난 프레임 그대로 둔다.
  // 움직이는 층(눈 + 타이머 칩)을 녹화만 해서(칠하지 않음) 잉크 범위를 잰다. 이번 것과 지난 것을 합쳐야 지난 자리가 지워진다
  cairo_surface_t* tg = cairo_get_target(c); int SW = cairo_image_surface_get_width(tg), SH = cairo_image_surface_get_height(tg), eye[4];
  // 자막이 다 떠서 가만있을 때·말 걸기 칸에 쓰는 중(키보드가 다 올라옴)에도 눈 둘레만 다시 그린다: 그동안 바뀌는 건 눈뿐인데 자막·글쇠 40개를 매 프레임 새로 칠했다(파이 제로·3 에서 말하는 동안·글 쓰는 동안 버벅임)
  bool sayStill = u.sayA < 0.01 || (u.sayA > 0.999 && showSay), kbStill = (u.kb < 0.001 && !u.focus) || (u.kb > 0.999 && u.focus == &u.ask);
  bool calm = u.card.empty() && u.ca < 0.01 && kbStill && sayStill && !Voice::listening() && u.recA < 0.001 && !termsGateBusy(u); // 동의 판(화면 전체)이 있으면 전체를 그린다
  if (!calm) { eye[0] = eye[1] = 0; eye[2] = SW; eye[3] = SH; } // 판·키보드·자막이 있으면 어차피 전체를 그린다: 눈을 두 번 그리지 않는다
  else { cairo_surface_t* rs = cairo_recording_surface_create(CAIRO_CONTENT_COLOR_ALPHA, nullptr); cairo_t* rc = cairo_create(rs); cairo_matrix_t m; cairo_get_matrix(c, &m); cairo_set_matrix(rc, &m);
    cairo_save(rc); cairo_translate(rc, ox, oy); cairo_scale(rc, s, s); e.draw(rc); cairo_restore(rc); if (u.card.empty() && q < 0.05) appFace(u, rc, u.dockA * std::max(.35, u.dim) * clamp01((u.eyeCy - 46 * s - 48) / 14)); cairo_destroy(rc);
    double x, y, w, h; cairo_recording_surface_ink_extents(rs, &x, &y, &w, &h); cairo_surface_destroy(rs);
    eye[0] = int(std::floor(x)) - 2; eye[1] = int(std::floor(y)) - 2; eye[2] = int(std::ceil(x + w)) + 2; eye[3] = int(std::ceil(y + h)) + 2; }
  double dTo = !u.card.empty() || u.still < 60 ? 1 : b.asleep() ? .15 : .35; u.dim = approach(u.dim, dTo, dTo < u.dim ? 1.5 : 10, dt); if (std::abs(u.dim - dTo) < .005) u.dim = dTo; // 1분 안 만지면 아래 막대를 어둡게, 잠들면 더(번인 막기)
  double aTo = u.night && u.card.empty() && u.still > 30 ? .4 : 1; u.dimAll = approach(u.dimAll, aTo, aTo < u.dimAll ? 1 : 10, dt); if (std::abs(u.dimAll - aTo) < .005) u.dimAll = aTo; // 잘 시간엔 화면 전체를 어둡게(만지면 바로 밝게)
  bool offTo = u.card.empty() && !u.focus && !u.talking && !Voice::listening() && u.sayA < .01 && (u.setup.is_object() ? u.setup.value("off", 10) : 10) != 0 && u.still > (u.night ? 60 : 60 * std::clamp(u.setup.is_object() ? u.setup.value("off", 10) : 10, 1, 60)); // off 0 = 안 끔(밤에도) // OLED 번인 막기: 얼굴만 있고 안 만지면 화면을 끈다(검정 = 픽셀 꺼짐). 잘 시간 1분, 낮엔 설정한 시간(기본 10분)
  u.offA = approach(u.offA, offTo, offTo ? 1 : 12, dt); if (std::abs(u.offA - offTo) < .005) u.offA = offTo;
  double wa = face ? u.dockA * std::max(.35, u.dim) * (1 - u.sayA) * (1 - clamp01(q * 3)) : 0;
  char sg[160]; snprintf(sg, sizeof sg, "%dx%d %.3f %.3f %.3f %.3f %.3f %d %d %.3f %s ", SW, SH, u.dockA, u.bri, u.dim, u.dimAll, u.offA, u.shx, u.shy, wa, u.press.c_str()); std::string sig = calm ? sg + u.ask.text() : "";
  if (calm && (u.sayA > 0.01 || u.focus)) { char s2[96]; snprintf(s2, sizeof s2, "\x1f%.3f %.3f %.1f %d %d %d ", u.sayA, u.kb, dockY, u.focus ? int(std::fmod(u.t, 1.0) < 0.6) : 2, int(u.shift), u.focus ? int(u.focus->mode) : -1); // 눈 밖에서 바뀌는 것 전부: 자막 글·키보드 글쇠 불·커서 깜빡임
    sig += s2 + u.mo + '\x1f' + u.me + '\x1f' + (now() - u.kpressAt < 0.12 ? u.kpress : ""); }
  bool part = calm && !uiWhole && sig == u.calm; u.calm = sig;
  int was[4]; std::copy(u.eyeR, u.eyeR + 4, was); std::copy(eye, eye + 4, u.eyeR);
  if (part) { std::copy(eye, eye + 4, u.dmg); unite(u.dmg, was); } else { u.dmg[0] = u.dmg[1] = 0; u.dmg[2] = SW; u.dmg[3] = SH; }
  if (part) { cairo_save(c); cairo_matrix_t m; cairo_get_matrix(c, &m); cairo_identity_matrix(c); cairo_rectangle(c, u.dmg[0], u.dmg[1], u.dmg[2] - u.dmg[0], u.dmg[3] - u.dmg[1]); cairo_clip(c); cairo_set_matrix(c, &m); }
  src(c, hex(0)); cairo_paint(c);
  cairo_save(c); cairo_translate(c, ox, oy); cairo_scale(c, s, s); e.draw(c); cairo_restore(c);
  if (u.card.empty() && q < 0.05) appFace(u, c, u.dockA * std::max(.35, u.dim) * clamp01((u.eyeCy - 46 * s - 48) / 14)); // 자막이 길어 눈이 위로 밀리면 위쪽 칩(타이머)은 비킨다(눈과 겹치지 않게)
  if (u.ca > 0.01 && !u.drawn.empty()) {
    hit(u, bx, by, bw, bh, "card", [&u] { kbHide(u); }); // 판의 빈 곳: 키보드만 닫는다
    if (u.drawn == "welcome") welcome(u, c, bx, by, bw, bh, u.ca);
    else try { appDraw(u, c, bx, by, bw, bh, u.ca); } catch (const std::exception& x) { fprintf(stderr, "%s: %s\n", u.drawn.c_str(), x.what()); if (u.clip1 < 1e9) { cairo_restore(c); u.clip0 = -1e9; u.clip1 = 1e9; u.hitDy = 0; } } // 그 판만 비고 화면은 계속(스크롤 안에서 났으면 자른 것을 푼다)
    if (adminBusy()) hit(u, 0, 0, u.W, u.H, "admin-wait", [] {}); // 비밀번호를 보내는 동안: 화면을 누르고 있어야 하니 다른 단추는 안 눌리게
  }
  // 자막
  if (u.sayA > 0.01) {
    double y = sayBot + (1 - u.sayA) * 6;
    if (tMo) {
      y -= th; double over = u.drawn.empty() ? 0 : clamp01(u.ca); // 판 위에 뜬 자막: 뒤 글을 흐리게 하고 풍선은 조금 비치게(판 글과 자막이 겹쳐 읽히지 않게). 검은 얼굴 위에선 그대로
      if (over > 0.01) blurBehind(c, (u.W - tw) / 2, y, tw, th, 16, u.sayA * over);
      rr(c, (u.W - tw) / 2, y, tw, th, 16); src(c, hex(0x14171a, .94 - .14 * over), u.sayA); cairo_fill_preserve(c);
      src(c, hex(0xffffff, .075), u.sayA); cairo_set_line_width(c, 1); cairo_stroke(c);
      pango_layout_set_width(tMo->l, int((tw - 32 + 1) * PANGO_SCALE)); tMo->draw(c, (u.W - tw) / 2 + 16, y + 8, DINK, u.sayA); y -= 6; // 가운데 정렬은 풍선 폭에 맞춰 다시
    }
    if (tAi) tAi->draw(c, (u.W - maxW) / 2, aiBot + (1 - u.sayA) * 6 - tAi->h, DINK2, u.sayA); // 풍선 밑 작은 글(내 말 줄과 같은 크기·색: 더 옅은 회색은 안 읽혔다)
    if (tMe) { double over = u.drawn.empty() ? 0 : clamp01(u.ca), mw = std::min(maxW, tMe->w + 20); y -= tMe->h + 4 * over;
      if (over > 0.01) { double mx = (u.W - mw) / 2, my = y - 3; blurBehind(c, mx, my, mw, tMe->h + 6, 10, u.sayA * over); rr(c, mx, my, mw, tMe->h + 6, 10); src(c, hex(0x14171a, .8), u.sayA * over); cairo_fill(c); } // 판 위에선 내 말에도 작은 풍선(판 글과 겹쳐 안 읽혔다)
      tMe->draw(c, (u.W - maxW) / 2, y, DINK2, u.sayA); } // 검은 화면 위 옅은 회색 작은 글은 화면에서 가장 안 읽혔다
  }
  // 아래 막대: 마이크 · 말 걸기 · 앱 (처음 설정엔 없음)
  if (u.dockA > 0.01) {
    double a = u.dockA * (u.focus == &u.ask || Voice::listening() || !u.card.empty() ? 1 : 0.85 * u.dim), x = inset; Txt apL(c, tr("앱", "Apps"), 14, 500, -0.01); double apW = 40 + apL.w + 6, ax = u.W - inset - apW; // 앱 단추는 그림 + 이름(격자 그림만으론 뭘 여는지 몰랐다)
    bool mic = hwHas("mic", true); double fx = mic ? x + 48 : x; // 마이크가 없는 기기: 마이크 단추 자리까지 말 걸기 칸
    bool rec = Voice::listening(); u.recA = approach(u.recA, rec ? 1 : 0, 10, dt);
    double X[2] = {0, u.W}, Y[2] = {dockY - 4, dockY + dockH + 4}; cairo_user_to_device(c, &X[0], &Y[0]); cairo_user_to_device(c, &X[1], &Y[1]);
    bool vis = !part || (std::min(X[0], X[1]) < u.dmg[2] && u.dmg[0] < std::max(X[0], X[1]) && std::min(Y[0], Y[1]) < u.dmg[3] && u.dmg[1] < std::max(Y[0], Y[1])); // 쉴 때 눈 둘레가 막대에 안 닿으면 막대는 지난 그림 그대로(누를 자리만 다시 잡는다)
    if (rec) { double pr = (std::sin(u.t * 2 * M_PI) * 0.5 + 0.5) * 8; cairo_arc(c, x + 20, dockY + 20, 20 + pr, 0, 2 * M_PI); src(c, REC, .2 * a); cairo_fill(c); }
    if (vis && mic) {
      surface(c, x, dockY, 40, 40, 13, a * (1 - u.recA), hex(0xffffff, .09), false); cairo_arc(c, x + 20, dockY + 20, 20, 0, 2 * M_PI); src(c, REC, a * u.recA); cairo_fill(c); // 검은 화면 위 어두운 면
      micIcon(c, x + 20, dockY + 20, rec ? hex(0xffffff) : u.press == "mic" ? DINK : DINK2);
    }
    if (a > 0.3 && mic) hit(u, x, dockY, 40, 40, "mic", [&u] { u.focus = nullptr; listen(u); });
    if (vis) field(u, c, u.ask, fx, dockY, ax - 8 - fx, dockH, 15, 20, true, a);
    else hit(u, fx, dockY, ax - 8 - fx, dockH, "field:" + u.ask.ph, [&u] { focusOn(u, &u.ask); });
    bool lit = u.card == "apps"; if (vis) surface(c, ax, dockY, apW, 40, 13, a, lit ? KEYLIT : hex(0xffffff, .09), false);
    if (vis) apL.draw(c, ax + 34, dockY + (40 - apL.h) / 2, lit ? ONLT : u.press == "apps" ? DINK : DINK2, a);
    if (vis) icon(c, "M5.5 4h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5zM15.5 4h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5z"
      "M5.5 14h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5zM15.5 14h3a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5h-3a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5z",
      ax + 10, dockY + 10, 20, lit ? ONLT : u.press == "apps" ? DINK : DINK2, 1.6);
    if (a > 0.3) hit(u, ax, dockY, apW, 40, "apps", [&u] { open(u, u.card == "apps" ? "" : "apps"); });
  }
  keyboard(u, c, u.kb);
  termsGate(u, c); // 이용약관·개인정보처리방침 동의 전: 맨 위에서 화면 전체를 덮는다(apps-setup.inc)
  if (double br = u.bri * u.dimAll; br < 0.999) { src(c, hex(0, 1 - std::max(0.1, br))); cairo_paint(c); } // 백라이트가 없는 화면·잘 시간: 어둡게 칠해서
  if (u.offA > 0) { src(c, hex(0, u.offA)); cairo_paint(c); }
  if (part) cairo_restore(c);
  u.slow = part && !e.lively() && !u.talking && u.press.empty() && u.dim == dTo && u.dimAll == aTo && u.offA == double(offTo);
  double hiCap = 1e18; // 첫 장 인사: 3초마다 0.6초 나타나고 0.6초 사라진다. 그 사이 1.8초는 가만있는 그림
  auto wStill = [&] { if (u.step == 0) { double ph = std::fmod(u.t - u.hello0 + 150, 3.0); if (ph < 0.62 || ph > 2.38) return false; hiCap = now() + (2.4 - ph); } for (int i = 0; i < STEPS; i++) if (std::abs(u.sp[i] - (i < u.step ? -1 : i > u.step ? 1 : 0)) > 1e-3 || std::abs(u.so[i] - (i == u.step)) > 1e-3) return false;
    return std::abs(u.barA - (u.step ? 1 : 0)) < 1e-3 && std::abs(u.bar - double(u.step) / (STEPS - 1)) < 1e-3; }; // 처음 설정도 장이 다 넘어갔으면 가만있는 판. 전에는 설정 내내 매 프레임 그려 쉬는 CPU 가 55%
  bool settled = !u.card.empty() && u.card == u.drawn && (u.card != "welcome" || wStill()) && q > 0.999 && std::abs(u.kv) < 1e-3 && u.ca > 0.999 && (u.kb < 0.001 || u.kb > 0.999)
    && (u.dockA < 0.001 || u.dockA > 0.999) && u.recA < 0.001 && (u.sayA < 0.001 || u.sayA > 0.999) && !u.talking && !Voice::listening() && u.press.empty() && !u.scMoved && u.flId.empty() && now() - u.scBarAt > 0.7;
  if (u.offA == 1) { settled = true; u.quietUntil = now() + 0.5; } // 꺼진 화면: 그리지 않고 쉰다(만지거나 말하면 깬다)
  if (!settled && u.card == "welcome" && u.step == 0 && u.card == u.drawn && u.press.empty() && u.kb < 0.001 && !u.focus) u.slow = true; // 첫 장 인사가 나타나고 사라지는 0.6초: 1초에 열 몇 번만 그려도 같다(느린 기기의 첫 화면 CPU)
  u.quiet = settled; u.quietSig = quietSig(u);
  if (settled) {
    double t = now(), until = std::min({t + 0.5, appNext(u), hiCap});
    if (u.sayHideAt > t) until = std::min(until, u.sayHideAt);
    if (u.focus) { double f = std::fmod(u.t, 1.0); until = std::min(until, t + (f < 0.6 ? 0.6 : 1.0) - f); } // 글자 칸 커서 깜빡임
    if (t - u.kpressAt < 0.13) until = std::min(until, u.kpressAt + 0.13); // 누른 글쇠의 불이 꺼지는 때(안 그러면 다음 깜빡임까지 켜진 채)
    u.quietUntil = until;
  }
}

// ---- 입력
void uiPointer(Ui& u, int kind, double x, double y) {
  x -= u.shx; y -= u.shy; // 번인 막기로 옮긴 만큼 되돌려 누른 자리를 찾는다
  u.brain.idle = 0; u.still = 0; u.quiet = false;
  auto find = [&]() -> Hit* { for (int i = int(u.hits.size()) - 1; i >= 0; i--) { Hit& h = u.hits[i]; if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return &h; } return nullptr; };
  if (u.offA > 0.5) { u.press.clear(); u.drag = nullptr; u.scId.clear(); if (kind == 0) u.brain.event("pet"); return; } // 꺼진 화면을 누르면 켜기만(안 보이는 단추가 눌리지 않게)
  if (kind == 0) {
    if (appTouch(u)) { u.press.clear(); u.scId.clear(); u.drag = nullptr; return; } // 울리는 알람 끄기 등: 이 누름은 거기서 끝
    Hit* h = find(); u.press = h ? h->id : ""; u.px = x; u.py = y; u.pt0 = now(); u.maxD = 0; u.lastX = x; u.dir = 0; u.rev = 0;
    u.pressFace = u.press == "face"; u.ptt = false; u.scMoved = false; u.scLast = y; u.scId.clear(); u.drag = nullptr; u.flId.clear(); u.flV = u.scV = 0; u.scAt = now(); // 누르면 미끄러지던 목록이 선다
    for (auto& s : u.scs) if (x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h) u.scId = s.id; // 끌어 올릴 수 있는 곳
    u.dragWait = nullptr;
    if (h && h->drag && !u.scId.empty()) { u.dragWait = h->drag; return; } // 스크롤 안의 밀대: 방향이 정해지면
    if (h && h->drag) { u.drag = h->drag; u.drag(x, y, 0); u.scId.clear(); return; }
    if (u.press.rfind("k:", 0) == 0 && h->f) { h->f(); u.press.clear(); } // 글쇠는 누르는 순간
  } else if (kind == 1) {
    if (u.drag) return u.drag(x, y, 1);
    if (u.dragWait) { double dx = std::fabs(x - u.px), dy = std::fabs(y - u.py);
      if (dx > 6 && dx > dy) { u.drag = u.dragWait; u.dragWait = nullptr; u.scId.clear(); u.drag(u.px, u.py, 0); return u.drag(x, y, 1); } // 가로: 밀대
      if (dy > 8) u.dragWait = nullptr; else return; } // 세로: 아래 스크롤로
    if (!u.scId.empty()) {
      if (!u.scMoved && std::fabs(y - u.py) > 8) { u.scMoved = true; u.press.clear(); u.pressFace = false; }
      if (u.scMoved) { double& o = u.sy[u.scId]; o = std::max(0.0, std::min(u.smax[u.scId], o - (y - u.scLast)));
        double tn = now(), dm = tn - u.scAt; if (dm > 1e-4) { double v = (y - u.scLast) / dm; u.scV = dm > 0.08 ? v : u.scV * 0.55 + v * 0.45; } u.scAt = tn; } // 손가락 속도(pt/초, 조금 고르게)
      else u.scAt = now();
      u.scLast = y;
    }
    if (u.press.empty()) return;
    u.maxD = std::max(u.maxD, std::hypot(x - u.px, y - u.py));
    if (u.pressFace) { // 얼굴을 좌우로 빠르게 문지르면 어지러움
      int d = x - u.lastX > 4 ? 1 : x - u.lastX < -4 ? -1 : 0;
      if (d && d != u.dir) { u.dir = d; if (now() - u.revT < 0.22) u.rev++; u.revT = now(); if (u.rev >= 3) { u.rev = 0; u.brain.event("shake"); } }
      if (d) u.lastX = x;
      if (!u.ptt && u.maxD < 14 && now() - u.pt0 > 0.45 && u.dockA > 0.5 && hwHas("mic", true)) { u.ptt = true; listen(u); } // 길게 누르면 듣기(놓으면 보냄)
    }
  } else if (kind == 2) {
    if (u.drag) { auto d = u.drag; u.drag = nullptr; return d(x, y, 2); }
    if (u.dragWait) { auto d = u.dragWait; u.dragWait = nullptr; u.scMoved = false; u.scId.clear(); d(x, y, 0); return d(x, y, 2); } // 안 움직이고 뗌: 누른 자리로
    if (u.scMoved && !u.scId.empty() && now() - u.scAt < 0.09 && std::abs(u.scV) > 70) { u.flId = u.scId; u.flV = std::clamp(u.scV, -2600.0, 2600.0); } // 밀다가 떼면 그 속도로 미끄러진다
    u.scMoved = false; u.scId.clear(); if (u.press.empty()) return; // scMoved 를 안 풀면 한 번 민 판이 다음 누름까지 60fps 로 계속 그려진다
    std::string id = u.press; u.press.clear(); Hit* h = find();
    if (u.pressFace) {
      if (u.ptt) Voice::listenStop();
      else if (u.focus) kbHide(u); // 바깥을 누르면 키보드 닫기
      else if (now() - u.pt0 < 0.4 && u.maxD < 14) u.brain.tap(); // 톡: 그때그때 다른 반응(자고 있으면 깨운다)
    } else if (h && h->id == id && h->f) h->f();
  }
}
void uiKey(Ui& u, int code, bool shift, bool ctrl) { // 실제 키보드(에뮬레이터 웹 화면·USB)
  u.brain.idle = 0; u.still = 0; u.quiet = false;
  if (appTouch(u)) return;
  if (!u.focus && termKey(u, code, shift, ctrl)) return; // 터미널이 열려 있으면 셸로
  static const char* ROW = "1234567890"; static const std::map<int, char> K = {{KEY_Q, 'q'}, {KEY_W, 'w'}, {KEY_E, 'e'}, {KEY_R, 'r'}, {KEY_T, 't'}, {KEY_Y, 'y'}, {KEY_U, 'u'}, {KEY_I, 'i'}, {KEY_O, 'o'}, {KEY_P, 'p'},
    {KEY_A, 'a'}, {KEY_S, 's'}, {KEY_D, 'd'}, {KEY_F, 'f'}, {KEY_G, 'g'}, {KEY_H, 'h'}, {KEY_J, 'j'}, {KEY_K, 'k'}, {KEY_L, 'l'}, {KEY_Z, 'z'}, {KEY_X, 'x'}, {KEY_C, 'c'}, {KEY_V, 'v'}, {KEY_B, 'b'}, {KEY_N, 'n'}, {KEY_M, 'm'},
    {KEY_MINUS, '-'}, {KEY_EQUAL, '='}, {KEY_DOT, '.'}, {KEY_COMMA, ','}, {KEY_SLASH, '/'}, {KEY_SEMICOLON, ';'}, {KEY_APOSTROPHE, '\''}};
  if (!u.focus) {
    if (code == KEY_ESC && !u.card.empty() && u.card != "welcome") return open(u, "");
    if (u.dockA > 0.5 && (K.count(code) || code == KEY_SPACE || (code >= KEY_1 && code <= KEY_0))) focusOn(u, &u.ask); else return; // 아무 데서나 치면 말 걸기 칸으로
  }
  Field& f = *u.focus;
  if (code == KEY_ESC) return kbHide(u);
  if (code == KEY_ENTER || code == KEY_KPENTER) return enter(u);
  if (code == KEY_BACKSPACE) return f.h.back();
  if (code == KEY_HANGEUL || code == KEY_RIGHTALT) { if (isEn()) return; f.h.commit(); f.mode = f.mode == HAN ? ENG : HAN; return; }
  if (ulen(f.text()) >= f.max) return;
  if (code == KEY_SPACE) return f.h.key(U' ');
  if (code >= KEY_1 && code <= KEY_0) { static const char* SH = "!@#$%^&*()"; f.h.key(char32_t(shift ? SH[code - KEY_1] : ROW[code - KEY_1])); return; }
  auto i = K.find(code); if (i == K.end()) return;
  static const std::map<char, char> SH = {{'-', '_'}, {'=', '+'}, {'.', '>'}, {',', '<'}, {'/', '?'}, {';', ':'}, {'\'', '"'}};
  if (isalpha((unsigned char)i->second)) { Mode m = f.mode; if (m != HAN) f.mode = ENG; type(f, i->second, shift); f.mode = m; }
  else f.h.key(char32_t(shift && SH.count(i->second) ? SH.at(i->second) : i->second));
}

void uiScene(Ui& u, const std::string& s) { // 화면 찍기(--shot)용: 서버 없이 그 장면으로
  if (s.rfind("eyes:", 0) == 0) { std::string x = s.substr(5); u.setupOk = true; u.setup = json{{"done", false}}; u.eyes.set(x); u.eyes.snap(); u.brain.cur = x; u.brain.hold(x); return; } // 눈만(eyes.test)
  u.setupOk = true; u.setup = json{{"done", s.rfind("welcome", 0) != 0 && s != "name" && s.rfind("wifi", 0) != 0}, {"lang", isEn() ? "en" : "ko"}}; langApply(u); // 말은 부른 쪽이 setLang 으로 먼저 정해 둔다
  if (u.setup.value("done", false)) { u.setup["name"] = isEn() ? "Jisu" : "지수"; u.setup["bot"] = isEn() ? "Coco" : "콩이"; u.setup["sleep"] = "23:00"; u.setup["wake"] = "07:00"; botLabel(u); // 다 쓴 기기처럼
    { auto dd = [](int days) { time_t t = time(nullptr) + days * 86400; struct tm m; localtime_r(&t, &m); char b[16]; strftime(b, sizeof b, "%Y-%m-%d", &m); return std::string(b); }; // 디데이 화면이 빈 채로만 찍혔다
      u.setup["dday"] = json::array({{{"n", isEn() ? "Family trip to Jeju" : "가족 제주도 여행"}, {"d", dd(38)}}, {{"n", isEn() ? "Exam" : "시험"}, {"d", dd(4)}}, {{"n", isEn() ? "Anniversary" : "기념일"}, {"d", dd(-46)}}}); }
    if (s != "app:setup:net") u.net = json{{"nm", true}, {"wifi", true}, {"conn", {{"type", "wifi"}, {"name", "Lumi Home"}}}, {"list", json::array()}}, u.netAt = 1e18; }
  auto openW = [&](int st) { u.card = u.drawn = "welcome"; u.k = 1; u.step = st; for (int i = 0; i < STEPS; i++) { u.sp[i] = i < st ? -1 : i > st ? 1 : 0; u.so[i] = i == st; } u.barA = st ? 1 : 0; u.bar = double(st) / (STEPS - 1); };
  if (s.rfind("welcome:", 0) == 0) openW(std::stoi(s.substr(8)));
  if (s == "welcome:1" || s == "wifi" || s == "app:setup:net") u.net = json{{"nm", true}, {"wifi", true}, {"conn", nullptr}, {"list", {{{"ssid", "Lumi Home"}, {"signal", 82}, {"secure", true}, {"on", false}}, {{"ssid", isEn() ? "Cafe 5G" : "카페 5G"}, {"signal", 55}, {"secure", true}, {"on", false}}, {{"ssid", "Guest"}, {"signal", 30}, {"secure", false}, {"on", false}}}}}, u.netAt = 1e18;
  if (s == "app:setup:net") { u.net["conn"] = {{"type", "wifi"}, {"name", "Lumi Home"}}; u.net["list"][0]["on"] = true; }
  if (s == "wifi") { openW(1); u.sel = "Lumi Home"; for (char ch : std::string("lumi1234")) u.pass.h.key(ch); focusOn(u, &u.pass); }
  if (s == "wifihide" || s == "wifihide0") { u.net = json{{"nm", true}, {"wifi", true}, {"conn", nullptr}, {"list", json::array()}}; u.netAt = 1e18; openW(1); if (s == "wifihide") { u.selHide = true; for (char ch : std::string("Office-5F")) u.ssidF.h.key(ch); focusOn(u, &u.ssidF); } } // 숨긴 Wi‑Fi 칸 · 목록이 빈 때(끝 줄만)
  if (s == "name") { openW(S_NAME); for (char32_t j : std::u32string(isEn() ? U"Coco" : U"ㅋㅗㅇㅇㅣ")) u.botf.h.key(j); u.botf.h.commit(); for (char32_t j : std::u32string(isEn() ? U"Jisu" : U"ㅈㅣㅅㅜ")) u.name.h.key(j); u.focus = &u.name; }
  if (s == "kb") { for (char32_t j : std::u32string(isEn() ? U"what's the weather" : U"ㅇㅗㄴㅡㄹ ㄴㅏㄹㅆㅣ")) u.ask.h.key(j); u.focus = &u.ask; u.kb = 1; }
  if (getenv("LUMI_TERMS")) u.setup["terms"] = true; // 화면 찍기: 구글 연결 앞의 동의를 이미 한 모양
  if (s == "terms" || s == "terms:first") termsScene(u, s == "terms:first"); // 화면 찍기: 약관이 바뀐 뒤(또는 처음) 동의 판
  if (const char* fnt = getenv("LUMI_FONT")) u.setup["font"] = atoi(fnt); // 화면 찍기: 글자 크기(0~3)
  if (const char* h = getenv("LUMI_HW_SCENE")) { try { hwScene(json::parse(h)); } catch (...) {} } // 화면 찍기: 부품을 정해 그 기기 모양으로(LUMI_HW_SCENE='{"mic":false}')
  if (s.rfind("say:", 0) == 0) { u.me = tr("길게 말해 줘", "Tell me more"); u.mo = s.substr(4); u.aiNote = true; u.sayA = 1; u.brain.hold("happy"); } // say:<글> = 그 글을 자막으로(긴 답 확인)
  if (s == "say") { u.me = tr("오늘 날씨 어때?", "What's the weather like today?"); u.mo = tr("오늘 서울은 구름이 많고 한때 비가 올 수 있어요. 최고 기온은 17도까지 올라간대요.", "It's cloudy in Seoul today, with a chance of rain at times. The high will reach 63°F (17°C)."); u.aiNote = true; u.sayA = 1; u.brain.hold("happy"); }
  if (s.rfind("app:", 0) == 0) { std::string n = s.substr(4); u.card = u.drawn = n.substr(0, n.find(':')); u.k = 1; u.ca = 1; appOpened(u, s.substr(4)); } // app:이름[:세부]
  if (u.focus) u.kb = 1;
  u.dockA = u.setup.value("done", false) ? 1 : 0;
  if (s.rfind("ask:", 0) == 0) ask(u, s.substr(4), false); // --real 1 과 같이: 서버에 실제로 말 걸기
}
