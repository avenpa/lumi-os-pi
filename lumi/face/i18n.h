// 화면 말: 한국어(기본) · 영어. setup.lang("ko"|"en") 가 정한다(loadSetup·설정에서 setLang). 문구는 쓰는 자리에서 tr(한국어, 영어) 짝으로 쓴다.
// 숫자가 끼는 문장은 문자열을 이어 붙이지 말고 언어별로 통째로 만든다(조사·단위·복수형이 언어마다 달라서): isEn() ? ... : ...
#pragma once
#include <string>
inline bool g_en = false;
inline bool isEn() { return g_en; }
inline void setLang(const std::string& l) { g_en = l == "en"; }
inline const char* tr(const char* ko, const char* en) { return g_en ? en : ko; }
inline std::string trs(const std::string& ko, const std::string& en) { return g_en ? en : ko; }
inline const char* pl(long long n, const char* one, const char* many) { return n == 1 ? one : many; } // 영어 복수형: pl(n, "item", "items")
