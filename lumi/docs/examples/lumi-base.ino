// 몸통 모듈 참고 펌웨어 (RP2040 + DRV8833 + N20 모터 2개 + 낭떠러지 IR 2개). 하드웨어에서는 검증 안 됨 — 프로토콜은 robot.test.cjs 가 가짜 시리얼로 시험.
// 머리와는 포고 핀 UART(3.3 V, 115200). 루미 설정: {"driver":"base"}   라이브러리: ArduinoJson 7, 보드: Raspberry Pi Pico (earlephilhower)
#include <ArduinoJson.h>
const int AIN1 = 2, AIN2 = 3, BIN1 = 4, BIN2 = 5;   // DRV8833
const int CLIFF_L = 26, CLIFF_R = 27;               // TCRT5000 아날로그: 바닥이 있으면 값이 낮다(실측으로 CLIFF_TH 를 맞추세요)
const int CLIFF_TH = 2000, PWM_MAX = 190;           // PWM 상한 = 전류 상한(5 V 포고 2 A 를 넘지 않게)
unsigned long lastCmd = 0, lastState = 0, lastHello = 0; float lin = 0, ang = 0;
void motor(int a, int b, float v) { int d = constrain(abs(v) * PWM_MAX, 0, PWM_MAX); analogWrite(v > 0 ? a : b, d); analogWrite(v > 0 ? b : a, 0); }
bool cliff() { return analogRead(CLIFF_L) > CLIFF_TH || analogRead(CLIFF_R) > CLIFF_TH; }   // 바닥이 없으면 반사가 약해져 값이 커진다고 가정
void hello() { Serial1.println("{\"t\":\"hello\",\"caps\":{\"drive\":true,\"sensors\":[\"cliff\",\"battery\"]}}"); lastHello = millis(); }
void setup() {
  Serial1.setTX(0); Serial1.setRX(1); Serial1.begin(115200);   // 포고 TX/RX 에 이어진 UART
  for (int p : {AIN1, AIN2, BIN1, BIN2}) pinMode(p, OUTPUT);
  hello();
}
void loop() {
  if (Serial1.available()) {
    String line = Serial1.readStringUntil('\n'); JsonDocument d;
    if (!deserializeJson(d, line) && d["t"] == "drive") { lin = d["lin"] | 0.0f; ang = d["ang"] | 0.0f; lastCmd = millis(); }
  }
  bool stop = millis() - lastCmd > 1000 || (cliff() && lin > 0);   // 명령이 끊기거나 낭떠러지 앞으로 가면 선다(머리·AI와 상관없이)
  float l = stop ? 0 : constrain(lin - ang, -1, 1), r = stop ? 0 : constrain(lin + ang, -1, 1);
  motor(AIN1, AIN2, l); motor(BIN1, BIN2, r);
  if (millis() - lastState > 200) { lastState = millis(); Serial1.print("{\"t\":\"state\",\"cliff\":"); Serial1.print(cliff() ? 1 : 0); Serial1.println("}"); }
  if (millis() - lastHello > 2000) hello();   // 머리가 나중에 켜져도 능력을 알 수 있게 주기적으로
}
