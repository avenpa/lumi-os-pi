// 예제(하드웨어에서는 검증 안 됨): ESP32 웹서버 로봇. 루미 설정: {"driver":"http","url":"http://192.168.0.50","token":"비밀"}
// 루미가 GET /state 로 센서를, POST /cmd 로 {"t":"drive","lin":..,"ang":..} 를 보낸다
#include <WiFi.h>
#include <WebServer.h>
#include <ArduinoJson.h>
WebServer web(80); const char* TOKEN = "비밀"; unsigned long lastCmd = 0;
bool ok() { return web.header("Authorization") == String("Bearer ") + TOKEN; }
void drive(float lin, float ang) { /* 내 모터 드라이버에 맞게 */ }
void setup() {
  WiFi.begin("ssid", "password"); while (WiFi.status() != WL_CONNECTED) delay(200);
  const char* keys[] = {"Authorization"}; web.collectHeaders(keys, 1);
  web.on("/state", HTTP_GET, [] { if (!ok()) return web.send(401); web.send(200, "application/json", "{\"battery\":90,\"caps\":{\"drive\":true}}"); });
  web.on("/cmd", HTTP_POST, [] { if (!ok()) return web.send(401); JsonDocument d; deserializeJson(d, web.arg("plain"));
    if (d["t"] == "drive") { drive(d["lin"] | 0.0f, d["ang"] | 0.0f); lastCmd = millis(); } web.send(200, "application/json", "{}"); });
  web.begin();
}
void loop() { web.handleClient(); if (millis() - lastCmd > 1000) drive(0, 0); }
