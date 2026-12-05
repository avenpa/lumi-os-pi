// 예제(하드웨어에서는 검증 안 됨. 프로토콜 쪽은 robot.test.cjs 가 가짜 시리얼로 시험): Arduino + L298N 두 바퀴 + 초음파(HC-SR04)
// 루미 설정: {"driver":"serial","path":"/dev/ttyUSB0","baud":115200}   라이브러리: ArduinoJson 7
#include <ArduinoJson.h>
const int LF = 5, LB = 6, RF = 9, RB = 10, TRIG = 7, ECHO = 8;
unsigned long lastCmd = 0, lastState = 0;
void drive(float lin, float ang) {                 // -1..1, 루미가 maxSpeed 를 이미 곱해서 보냄
  float l = constrain(lin - ang, -1, 1), r = constrain(lin + ang, -1, 1);
  analogWrite(LF, l > 0 ? l * 255 : 0); analogWrite(LB, l < 0 ? -l * 255 : 0);
  analogWrite(RF, r > 0 ? r * 255 : 0); analogWrite(RB, r < 0 ? -r * 255 : 0);
}
float distanceCm() { digitalWrite(TRIG, LOW); delayMicroseconds(2); digitalWrite(TRIG, HIGH); delayMicroseconds(10); digitalWrite(TRIG, LOW);
  long us = pulseIn(ECHO, HIGH, 25000); return us ? us * 0.0343 / 2 : 400; }
void setup() {
  Serial.begin(115200); pinMode(TRIG, OUTPUT); pinMode(ECHO, INPUT);
  Serial.println("{\"t\":\"hello\",\"caps\":{\"drive\":true,\"sensors\":[\"distance_cm\"]}}");
}
void loop() {
  if (Serial.available()) {
    String line = Serial.readStringUntil('\n'); JsonDocument d;
    if (!deserializeJson(d, line) && d["t"] == "drive") { drive(d["lin"] | 0.0f, d["ang"] | 0.0f); lastCmd = millis(); }
  }
  if (millis() - lastCmd > 1000) drive(0, 0);      // 1초 넘게 명령이 없으면 선다(몸 쪽 안전)
  if (millis() - lastState > 200) { lastState = millis(); Serial.print("{\"t\":\"state\",\"distance_cm\":"); Serial.print(distanceCm()); Serial.println("}"); }
}
