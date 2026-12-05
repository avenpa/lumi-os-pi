// Reference firmware for the base module (RP2040 + DRV8833 + two N20 motors + two cliff IR sensors). Not verified on hardware; the protocol is tested against a fake serial port.
// Talks to the head over the pogo-pin UART (3.3 V, 115200). Lumi config: {"driver":"base"}   Library: ArduinoJson 7, board: Raspberry Pi Pico (earlephilhower)
#include <ArduinoJson.h>
const int AIN1 = 2, AIN2 = 3, BIN1 = 4, BIN2 = 5;   // DRV8833
const int CLIFF_L = 26, CLIFF_R = 27;               // TCRT5000 analog: low value when floor is present (tune CLIFF_TH by measurement)
const int CLIFF_TH = 2000, PWM_MAX = 190;           // PWM cap = current cap (stay under 2 A on the 5 V pogo pins)
unsigned long lastCmd = 0, lastState = 0, lastHello = 0; float lin = 0, ang = 0;
void motor(int a, int b, float v) { int d = constrain(abs(v) * PWM_MAX, 0, PWM_MAX); analogWrite(v > 0 ? a : b, d); analogWrite(v > 0 ? b : a, 0); }
bool cliff() { return analogRead(CLIFF_L) > CLIFF_TH || analogRead(CLIFF_R) > CLIFF_TH; }   // assumes no floor means weak reflection and a higher reading
void hello() { Serial1.println("{\"t\":\"hello\",\"caps\":{\"drive\":true,\"sensors\":[\"cliff\",\"battery\"]}}"); lastHello = millis(); }
void setup() {
  Serial1.setTX(0); Serial1.setRX(1); Serial1.begin(115200);   // UART wired to the pogo TX/RX
  for (int p : {AIN1, AIN2, BIN1, BIN2}) pinMode(p, OUTPUT);
  hello();
}
void loop() {
  if (Serial1.available()) {
    String line = Serial1.readStringUntil('\n'); JsonDocument d;
    if (!deserializeJson(d, line) && d["t"] == "drive") { lin = d["lin"] | 0.0f; ang = d["ang"] | 0.0f; lastCmd = millis(); }
  }
  bool stop = millis() - lastCmd > 1000 || (cliff() && lin > 0);   // stop when commands time out or moving forward at a cliff (regardless of head/AI)
  float l = stop ? 0 : constrain(lin - ang, -1, 1), r = stop ? 0 : constrain(lin + ang, -1, 1);
  motor(AIN1, AIN2, l); motor(BIN1, BIN2, r);
  if (millis() - lastState > 200) { lastState = millis(); Serial1.print("{\"t\":\"state\",\"cliff\":"); Serial1.print(cliff() ? 1 : 0); Serial1.println("}"); }
  if (millis() - lastHello > 2000) hello();   // repeat periodically so a head that boots later learns the capabilities
}
