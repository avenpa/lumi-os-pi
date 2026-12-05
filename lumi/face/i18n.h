// UI language: Korean (default) or English. Set by setup.lang("ko"|"en") (loadSetup, setLang in settings). Texts are written in place as tr(korean, english) pairs.
// For sentences with numbers, build the whole string per language instead of concatenating pieces (particles, units and plurals differ): isEn() ? ... : ...
#pragma once
#include <string>
inline bool g_en = false;
inline bool isEn() { return g_en; }
inline void setLang(const std::string& l) { g_en = l == "en"; }
inline const char* tr(const char* ko, const char* en) { return g_en ? en : ko; }
inline std::string trs(const std::string& ko, const std::string& en) { return g_en ? en : ko; }
inline const char* pl(long long n, const char* one, const char* many) { return n == 1 ? one : many; } // English plural: pl(n, "item", "items")
