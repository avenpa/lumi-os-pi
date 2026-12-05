// Example (not verified on hardware): ESP32 web-server robot. Lumi config: {"driver":"http","url":"http://192.168.0.50","token":"<same as TOKEN below>"}
// Lumi reads sensors with GET /state and sends {"t":"drive","lin":..,"ang":..} with POST /cmd.
#include <WiFi.h>
#include <WebServer.h>
#include <ArduinoJson.h>
WebServer web(80); const char* TOKEN = "비밀"; unsigned long lastCmd = 0;
bool ok() { return web.header("Authorization") == String("Bearer ") + TOKEN; }
void drive(float lin, float ang) { /* adapt to your motor driver */ }
void setup() {
  WiFi.begin("ssid", "password"); while (WiFi.status() != WL_CONNECTED) delay(200);
  const char* keys[] = {"Authorization"}; web.collectHeaders(keys, 1);
  web.on("/state", HTTP_GET, [] { if (!ok()) return web.send(401); web.send(200, "application/json", "{\"battery\":90,\"caps\":{\"drive\":true}}"); });
  web.on("/cmd", HTTP_POST, [] { if (!ok()) return web.send(401); JsonDocument d; deserializeJson(d, web.arg("plain"));
    if (d["t"] == "drive") { drive(d["lin"] | 0.0f, d["ang"] | 0.0f); lastCmd = millis(); } web.send(200, "application/json", "{}"); });
  web.begin();
}
void loop() { web.handleClient(); if (millis() - lastCmd > 1000) drive(0, 0); }
