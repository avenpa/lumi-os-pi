// Example (not verified on hardware; the protocol side is tested against a fake serial port): Arduino + L298N two-wheel drive + ultrasonic sensor (HC-SR04).
// Lumi config: {"driver":"serial","path":"/dev/ttyUSB0","baud":115200}   Library: ArduinoJson 7
#include <ArduinoJson.h>
const int LF = 5, LB = 6, RF = 9, RB = 10, TRIG = 7, ECHO = 8;
unsigned long lastCmd = 0, lastState = 0;
void drive(float lin, float ang) {                 // -1..1, maxSpeed is already applied by Lumi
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
  if (millis() - lastCmd > 1000) drive(0, 0);      // stop if no command for over 1 s (safety on the body side)
  if (millis() - lastState > 200) { lastState = millis(); Serial.print("{\"t\":\"state\",\"distance_cm\":"); Serial.print(distanceCm()); Serial.println("}"); }
}
