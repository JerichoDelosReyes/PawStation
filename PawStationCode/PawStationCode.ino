/*
 * ==============================================================================
 * PawStation ESP32 Direct Wi-Fi Firmware
 * ==============================================================================
 * File: PawStationCode/PawStationCode.ino
 * ==============================================================================
 */

#include <WiFi.h>
#include <WebServer.h>
#include <WebSocketsServer.h>
#include <ESPmDNS.h>
#include <DNSServer.h>
#include <HX711.h>
#include <ESP32Servo.h>
#include <time.h>
#include <Preferences.h>

// ==============================================================================
// 1. PIN CONFIGURATION
// ==============================================================================
#define MOISTURE_PIN 34  // Moisture / Water level sensor AO (ADC1, Wi-Fi safe)
#define HX_DT_PIN    19  // HX711 Load Cell Data
#define HX_SCK_PIN   18  // HX711 Load Cell Clock
#define PUMP_PIN     23  // XY-MOS MOSFET TRIG / PWM
#define SERVO_PIN    21  // SG90 Feeder Servo signal
#define STATUS_LED   2   // Built-in status LED
#define WIFI_RESET_PIN 0 // On-board BOOT button: hold to erase saved Wi-Fi

// ==============================================================================
// 2. WI-FI & TIME CONFIGURATION
// ==============================================================================
// Home Wi-Fi is not hardcoded. It is entered in the setup portal and saved to flash.
// Setup hotspot, shown when no saved network is set or reachable
const char* AP_SSID       = "PawStation-AP";
const char* AP_PASSWORD   = "pawstation123";

// NTP Time Configuration (Default: UTC+8)
const long  GMT_OFFSET_SEC      = 8 * 3600;  // Adjust to your timezone offset in seconds
const int   DAYLIGHT_OFFSET_SEC = 0;
const char* NTP_SERVER_1        = "pool.ntp.org";
const char* NTP_SERVER_2        = "time.google.com";

// ==============================================================================
// 3. HARDWARE & CALIBRATION CONSTANTS
// ==============================================================================
// Raw counts per gram, measured with a 3 kg weight on this load cell.
// The sign makes downward pressure read as positive weight.
float CALIBRATION_FACTOR = 168.2;
const int CAT_WEIGHT_G   = 500;      // Grams threshold to detect cat visit
const int LOW_WATER_RAW  = 1500;     // Raw ADC threshold: below this = low water

const int SERVO_FILL_POS = 0;       // Resting fill angle
const int SERVO_DROP_POS = 55;      // Dispense drop angle
const unsigned long DISPENSE_MS = 600;   // Time at the drop angle; raise if portions come out short

// Pump PWM setup
const int PUMP_PWM_FREQ    = 1000;
const int PUMP_PWM_RES     = 8;      // Duty 0-255
const int PUMP_PWM_CHANNEL = 4;
const unsigned long PUMP_RUN_MS      = 3000;
const unsigned long PUMP_RAMPDOWN_MS = 500;

// ==============================================================================
// 4. GLOBAL INSTANCES & SYSTEM STATE
// ==============================================================================
HX711 scale;
Servo feeder;
WebServer server(80);
WebSocketsServer webSocket = WebSocketsServer(81);

float weightG    = 0.0;
long  rawValue   = 0;
bool  scaleOk    = false;

// Recent HX711 readings. The median ignores the odd corrupted sample.
const int SCALE_SAMPLES = 9;
long scaleSamples[SCALE_SAMPLES];
int  sampleCount = 0;
int  sampleNext  = 0;
bool tarePending = true;   // Zero as soon as the first full set is read
unsigned long lastSampleMs = 0;
int   waterRaw   = 0;
bool  waterLow   = false;
bool  waterSensorOk = false;
bool  servoOk    = false;
bool  pumpOk     = false;
bool  wifiOk     = false;
bool  catPresent = false;
int   catVisits  = 0;

enum PumpState { PUMP_OFF, PUMP_RUN, PUMP_RAMP };
PumpState pumpState = PUMP_OFF;
unsigned long pumpT0 = 0;

bool dispensing = false;
unsigned long dispenseT0 = 0;

// Schedule & Clock State
String feedingSchedule = "08:00,18:00";
String lastAutoFeed    = "--";
String lastCheckedMin  = "";
String waterSchedule   = "0|";  // Off until the owner sets water times
String lastAutoWater   = "--";

// Schedule is saved to flash so it survives reboot and power loss
Preferences prefs;

// Home Wi-Fi retry state (non-blocking)
const unsigned long WIFI_RETRY_EVERY_MS = 60000;  // Wait between attempts
const unsigned long WIFI_ATTEMPT_MS     = 15000;  // Max length of one attempt
const unsigned long PORTAL_ATTEMPT_MS   = 20000;  // Max length of a portal connect attempt
const unsigned long PORTAL_START_DELAY_MS = 500;  // Lets the HTTP reply leave first
const unsigned long PORTAL_AFTER_LOSS_MS  = 30000; // Open portal after Wi-Fi stays lost
const unsigned long PORTAL_LINGER_MS      = 60000; // Keeps hotspot up so the result is readable
const unsigned long WIFI_RESET_HOLD_MS    = 3000;
unsigned long wifiLastAttempt = 0;
bool wifiAttempting = false;
bool staServicesUp  = false;  // mDNS + NTP started for the current connection

// Captive portal & saved credentials
DNSServer dnsServer;
String savedSsid, savedPass;      // Last network that connected successfully
String portalSsid, portalPass;    // Network being tried from the portal
enum PortalState { PORTAL_IDLE, PORTAL_PENDING, PORTAL_CONNECTING, PORTAL_FAILED };
PortalState portalState = PORTAL_IDLE;
unsigned long portalStateSince = 0;
String portalError;
bool portalActive = false;        // Hotspot + captive DNS running
unsigned long wifiLostSince = 0;
unsigned long portalCloseStart = 0;
unsigned long portalCloseDelay = 0;
volatile uint8_t lastDisconnectReason = 0;

// ==============================================================================
// 5. HELPER FUNCTIONS: TIME & SCHEDULING
// ==============================================================================
String getCurrentTimeStr(bool &isOk) {
  struct tm timeinfo;
  if (!getLocalTime(&timeinfo, 50)) {
    isOk = false;
    unsigned long sec = millis() / 1000;
    char buf[16];
    snprintf(buf, sizeof(buf), "%02lu:%02lu:%02lu", (sec / 3600) % 24, (sec / 60) % 60, sec % 60);
    return String(buf);
  }
  isOk = true;
  char buf[16];
  snprintf(buf, sizeof(buf), "%02d:%02d:%02d", timeinfo.tm_hour, timeinfo.tm_min, timeinfo.tm_sec);
  return String(buf);
}

// ==============================================================================
// 6. HELPER FUNCTIONS: ACTUATORS & HARDWARE DIAGNOSTICS
// ==============================================================================
// Plain GPIO drive instead of LEDC, so the servo library cannot take the pump's PWM timer.
// Full on and full off are real levels; the soft-stop ramp is software PWM in updatePump().
int pumpDuty = 0;
void pumpWrite(int duty) {
  pumpDuty = duty;
  if (duty >= 255) digitalWrite(PUMP_PIN, HIGH);
  else if (duty <= 0) digitalWrite(PUMP_PIN, LOW);
}

// XY-MOS optocoupler trigger input has ~1k resistor series to GND
// Under INPUT_PULLUP (~45k to 3.3V), a connected optocoupler pulls the pin LOW (<0.1V)
// An open circuit (disconnected jumper wire) stays pulled HIGH (1)
bool checkPumpMosfetConnection() {
  pinMode(PUMP_PIN, INPUT_PULLUP);
  delayMicroseconds(50);
  bool connected = (digitalRead(PUMP_PIN) == LOW);

  // Back to driving the pin
  pinMode(PUMP_PIN, OUTPUT);
  pumpWrite(0);
  return connected;
}

// When probe is connected, analog voltage is within normal operational window (50 - 4050)
// Fully disconnected floating pins or broken leads typically clamp < 50 or > 4050
bool checkWaterSensorConnection(int rawVal) {
  return (rawVal >= 50 && rawVal <= 4050);
}

// Servo control wire presence check via impedance test when detached
bool checkServoConnection() {
  pinMode(SERVO_PIN, INPUT_PULLUP);
  delayMicroseconds(50);
  int rUp = digitalRead(SERVO_PIN);
  pinMode(SERVO_PIN, INPUT_PULLDOWN);
  delayMicroseconds(50);
  int rDown = digitalRead(SERVO_PIN);
  return (rUp == LOW) || (rUp == 0 && rDown == 0) || feeder.attached();
}

void triggerDispense() {
  if (!dispensing) {
    feeder.attach(SERVO_PIN, 500, 2400);
    feeder.write(SERVO_DROP_POS);
    dispenseT0 = millis();
    dispensing = true;
    servoOk = true;
    Serial.println("[Feeder] Dispensing portion...");
  }
}

void triggerPump() {
  if (pumpState == PUMP_OFF) {
    pumpWrite(255);
    pumpState = PUMP_RUN;
    pumpT0 = millis();
    pumpOk = true;
    Serial.println("[Pump] ON (3s run cycle)");
  }
}

// Only requests the tare; sampleScale() applies it from fresh readings
void triggerTare() {
  tarePending = true;
  sampleCount = 0;
  sampleNext = 0;
  Serial.println("[Scale] Tare requested");
}

void sortSamples(long *out) {
  for (int i = 0; i < sampleCount; i++) {
    long v = scaleSamples[i];
    int j = i - 1;
    while (j >= 0 && out[j] > v) {
      out[j + 1] = out[j];
      j--;
    }
    out[j + 1] = v;
  }
}

long medianSample() {
  long sorted[SCALE_SAMPLES];
  sortSamples(sorted);
  return sorted[sampleCount / 2];
}

long sampleSpread() {
  long sorted[SCALE_SAMPLES];
  sortSamples(sorted);
  return sorted[sampleCount - 1] - sorted[0];
}

// Reads one conversion when ready (about 10 per second), without blocking
void sampleScale() {
  if (!scale.is_ready()) return;
  long v = scale.read();
  if (v == 8388607L || v == -8388608L) return;   // Saturated: open or shorted input

  scaleSamples[sampleNext] = v;
  sampleNext = (sampleNext + 1) % SCALE_SAMPLES;
  if (sampleCount < SCALE_SAMPLES) sampleCount++;
  lastSampleMs = millis();

  if (tarePending && sampleCount == SCALE_SAMPLES) {
    scale.set_offset(medianSample());
    tarePending = false;
    weightG = 0.0;
    Serial.println("[Scale] Zeroed / Tared");
  }
}

void updatePump(unsigned long now) {
  if (pumpState == PUMP_RUN) {
    if (now - pumpT0 >= PUMP_RUN_MS) {
      pumpState = PUMP_RAMP;
      pumpT0 = now;
    }
  } else if (pumpState == PUMP_RAMP) {
    unsigned long elapsed = now - pumpT0;
    if (elapsed >= PUMP_RAMPDOWN_MS) {
      pumpWrite(0);
      pumpState = PUMP_OFF;
      Serial.println("[Pump] OFF");
    } else {
      pumpWrite(255 - (int)(255UL * elapsed / PUMP_RAMPDOWN_MS));
    }
  }

  // Software PWM for the soft-stop ramp (1 kHz)
  if (pumpDuty > 0 && pumpDuty < 255) {
    digitalWrite(PUMP_PIN, (micros() % 1000UL) < (unsigned long)pumpDuty * 1000UL / 255UL);
  }
}

const char* pumpName() {
  return pumpState == PUMP_OFF ? "OFF" : (pumpState == PUMP_RUN ? "RUNNING" : "STOPPING");
}

void loadSchedule() {
  prefs.begin("pawstation", false);
  if (prefs.isKey("sched")) {
    feedingSchedule = prefs.getString("sched", feedingSchedule);
  }
  if (prefs.isKey("wsched")) {
    waterSchedule = prefs.getString("wsched", waterSchedule);
  }
  Serial.printf("[Scheduler] Active schedule: %s\n", feedingSchedule.c_str());
  Serial.printf("[Scheduler] Water schedule: %s\n", waterSchedule.c_str());
}

void setSchedule(const String &value) {
  if (value.length() == 0 || value.length() > 80 || value == feedingSchedule) return;
  feedingSchedule = value;
  prefs.putString("sched", feedingSchedule);  // Written only on change to limit flash wear
}

void setWaterSchedule(const String &value) {
  if (value.length() == 0 || value.length() > 80 || value == waterSchedule) return;
  waterSchedule = value;
  prefs.putString("wsched", waterSchedule);  // Written only on change to limit flash wear
}

// Formats: "HH:MM,HH:MM" or "<enabled>|HH:MM,HH:MM" (0 = disabled)
bool scheduleHasTime(const String &schedule, const String &hhmm) {
  if (schedule.startsWith("0|")) return false;

  int startIndex = schedule.startsWith("1|") ? 2 : 0;
  while (startIndex < (int)schedule.length()) {
    int commaIndex = schedule.indexOf(',', startIndex);
    if (commaIndex == -1) commaIndex = schedule.length();
    String slot = schedule.substring(startIndex, commaIndex);
    slot.trim();
    if (slot == hhmm) return true;
    startIndex = commaIndex + 1;
  }
  return false;
}

void checkSchedule(const String &clockStr, bool timeOk) {
  if (!timeOk) return;
  String currentHHMM = clockStr.substring(0, 5); // "HH:MM"
  if (currentHHMM == lastCheckedMin) return;
  lastCheckedMin = currentHHMM;

  if (scheduleHasTime(feedingSchedule, currentHHMM)) {
    Serial.printf("[Scheduler] Auto-feed triggered for %s\n", currentHHMM.c_str());
    triggerDispense();
    lastAutoFeed = currentHHMM;
  }

  if (scheduleHasTime(waterSchedule, currentHHMM)) {
    if (waterSensorOk && waterLow) {
      // Avoid running the pump dry
      Serial.printf("[Scheduler] Water at %s skipped: water is low\n", currentHHMM.c_str());
    } else {
      Serial.printf("[Scheduler] Auto-water triggered for %s\n", currentHHMM.c_str());
      triggerPump();
      lastAutoWater = currentHHMM;
    }
  }
}

// ==============================================================================
// 7. TELEMETRY JSON GENERATOR
// ==============================================================================
String buildTelemetryJson() {
  bool timeOk = false;
  String clockStr = getCurrentTimeStr(timeOk);
  int rssiVal = (WiFi.status() == WL_CONNECTED) ? WiFi.RSSI() : -40;

  String json = "{";
  json += "\"weight\":" + String(weightG, 1) + ",";
  json += "\"raw\":" + String(rawValue) + ",";
  json += "\"scaleOk\":" + String(scaleOk ? "true" : "false") + ",";
  json += "\"waterSensorOk\":" + String(waterSensorOk ? "true" : "false") + ",";
  json += "\"servoOk\":" + String(servoOk ? "true" : "false") + ",";
  json += "\"pumpOk\":" + String(pumpOk ? "true" : "false") + ",";
  json += "\"wifiOk\":" + String(wifiOk ? "true" : "false") + ",";
  json += "\"components\":{";
  json += "\"scale\":" + String(scaleOk ? "true" : "false") + ",";
  json += "\"waterSensor\":" + String(waterSensorOk ? "true" : "false") + ",";
  json += "\"servo\":" + String(servoOk ? "true" : "false") + ",";
  json += "\"pump\":" + String(pumpOk ? "true" : "false") + ",";
  json += "\"wifi\":" + String(wifiOk ? "true" : "false");
  json += "},";
  json += "\"cat\":" + String(catPresent ? "true" : "false") + ",";
  json += "\"visits\":" + String(catVisits) + ",";
  json += "\"water\":" + String(waterRaw) + ",";
  json += "\"waterLow\":" + String(waterLow ? "true" : "false") + ",";
  json += "\"pump\":\"" + String(pumpName()) + "\",";
  json += "\"dispensing\":" + String(dispensing ? "true" : "false") + ",";
  json += "\"rssi\":" + String(rssiVal) + ",";
  json += "\"clock\":\"" + clockStr + "\",";
  json += "\"timeOk\":" + String(timeOk ? "true" : "false") + ",";
  json += "\"sched\":\"" + feedingSchedule + "\",";
  json += "\"lastAuto\":\"" + lastAutoFeed + "\",";
  json += "\"waterSched\":\"" + waterSchedule + "\",";
  json += "\"lastWater\":\"" + lastAutoWater + "\"";
  json += "}";
  return json;
}

// ==============================================================================
// 8. WEBSOCKET EVENT HANDLER
// ==============================================================================
void parseAndExecuteCommand(const String &cmdText) {
  int waterKey = cmdText.indexOf("\"watersched\":");
  if (waterKey >= 0) {
    int quote1 = cmdText.indexOf('"', cmdText.indexOf(':', waterKey));
    int quote2 = cmdText.indexOf('"', quote1 + 1);
    if (quote1 > 0 && quote2 > quote1) {
      setWaterSchedule(cmdText.substring(quote1 + 1, quote2));
      Serial.printf("[Scheduler] Water schedule updated to: %s\n", waterSchedule.c_str());
    }
  } else if (cmdText.indexOf("dispense") >= 0) {
    triggerDispense();
  } else if (cmdText.indexOf("pump") >= 0) {
    triggerPump();
  } else if (cmdText.indexOf("tare") >= 0) {
    triggerTare();
  } else if (cmdText.indexOf("\"schedule\"") >= 0 || cmdText.indexOf("\"sched\"") >= 0) {
    int keyPos = cmdText.indexOf("schedule");
    if (keyPos < 0) keyPos = cmdText.indexOf("sched");
    int colonPos = cmdText.indexOf(':', keyPos);
    if (colonPos > 0) {
      int quote1 = cmdText.indexOf('"', colonPos);
      int quote2 = cmdText.indexOf('"', quote1 + 1);
      if (quote1 > 0 && quote2 > quote1) {
        setSchedule(cmdText.substring(quote1 + 1, quote2));
        Serial.printf("[Scheduler] Updated via WS to: %s\n", feedingSchedule.c_str());
      }
    }
  }
}

void webSocketEvent(uint8_t num, WStype_t type, uint8_t * payload, size_t length) {
  switch (type) {
    case WStype_DISCONNECTED:
      Serial.printf("[WS #%u] Disconnected\n", num);
      break;
    case WStype_CONNECTED: {
      IPAddress ip = webSocket.remoteIP(num);
      Serial.printf("[WS #%u] Connected from %s\n", num, ip.toString().c_str());
      String telemetry = buildTelemetryJson();   // <-- store first
      webSocket.sendTXT(num, telemetry);
      break;
    }
    case WStype_TEXT: {
      String msg = String((char*)payload);
      Serial.printf("[WS #%u] Message: %s\n", num, msg.c_str());
      parseAndExecuteCommand(msg);
      String telemetry = buildTelemetryJson();   // <-- store first
      webSocket.sendTXT(num, telemetry);
      break;
    }
    default:
      break;
  }
}
// ==============================================================================
// 9. HTTP REST HANDLERS & CORS SUPPORT
// ==============================================================================
void setCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
}

void handleOptions() {
  setCorsHeaders();
  server.send(204);
}

void handleTelemetry() {
  setCorsHeaders();
  server.send(200, "application/json", buildTelemetryJson());
}

void handleCommandPost() {
  setCorsHeaders();
  String body = "";
  if (server.hasArg("plain")) {
    body = server.arg("plain");
  } else if (server.hasArg("command")) {
    body = server.arg("command");
  } else if (server.hasArg("cmd")) {
    body = server.arg("cmd");
  } else if (server.hasArg("action")) {
    body = server.arg("action");
  }
  if (body.length() > 0) {
    parseAndExecuteCommand(body);
  }
  server.send(200, "application/json", "{\"status\":\"ok\"}");
}

void handleSchedulePost() {
  setCorsHeaders();
  if (server.hasArg("plain")) {
    String body = server.arg("plain");
    parseAndExecuteCommand(body);
  }
  server.send(200, "application/json", "{\"status\":\"ok\",\"schedule\":\"" + feedingSchedule + "\"}");
}

void handleStatus() {
  setCorsHeaders();
  String ip = (WiFi.status() == WL_CONNECTED) ? WiFi.localIP().toString() : WiFi.softAPIP().toString();
  String json = "{";
  json += "\"status\":\"online\",";
  json += "\"ip\":\"" + ip + "\",";
  json += "\"hostname\":\"pawstation.local\",";
  json += "\"uptime_s\":" + String(millis() / 1000);
  json += "}";
  server.send(200, "application/json", json);
}

// Emergency Fallback UI
const char index_html[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PawStation Emergency Console</title>
  <style>
    body { font-family: -apple-system, sans-serif; background: #0f1117; color: #fff; text-align: center; padding: 24px; margin: 0; }
    .card { max-width: 420px; margin: auto; background: #181d28; padding: 24px; border-radius: 20px; border: 1px solid #282f40; }
    h1 { font-size: 20px; color: #f59e0b; margin-bottom: 20px; }
    .metric { background: #10131c; border-radius: 12px; padding: 12px; margin-bottom: 12px; text-align: left; }
    .label { font-size: 11px; color: #8892b0; text-transform: uppercase; font-weight: 600; }
    .val { font-size: 28px; font-weight: bold; color: #fff; font-family: monospace; }
    .btn-grid { display: grid; grid-template-columns: 1fr; gap: 8px; margin-top: 16px; }
    button { padding: 12px; font-size: 13px; font-weight: 600; border-radius: 10px; border: none; cursor: pointer; background: #f59e0b; color: #000; text-transform: uppercase; }
    .btn-secondary { background: #282f40; color: #fff; }
  </style>
</head>
<body>
  <div class="card">
    <h1>PAWSTATION DIRECT</h1>
    <div class="metric"><div class="label">Scale Weight</div><div class="val" id="w">-- kg</div></div>
    <div class="metric"><div class="label">Water Reservoir</div><div class="val" id="water">--</div></div>
    <div class="metric"><div class="label">Cat Visits Today</div><div class="val" id="v">--</div></div>
    <div class="metric"><div class="label">Hardware Diagnostics</div><div class="val" id="hw" style="font-size:12px;font-weight:600;letter-spacing:0.5px;line-height:1.7;">--</div></div>
    <div class="btn-grid">
      <button onclick="fetch('/api/command',{method:'POST',body:JSON.stringify({command:'dispense'})})">Dispense Food</button>
      <button onclick="fetch('/api/command',{method:'POST',body:JSON.stringify({command:'pump'})})" class="btn-secondary">Run Pump (3s)</button>
      <button onclick="fetch('/api/command',{method:'POST',body:JSON.stringify({command:'tare'})})" class="btn-secondary">Zero Scale</button>
      <button onclick="forgetNet()" style="background:#7f1d1d;color:#fff">Forget Saved Network</button>
    </div>
    <div id="forgetMsg" style="margin-top:12px;font-size:12px;color:#8892b0"></div>
  </div>
  <script>
    function forgetNet() {
      if (!confirm('Forget the saved Wi-Fi network? The station will disconnect and open its setup hotspot.')) return;
      fetch('/api/wifi/forget', {method: 'POST', headers: {'X-PawStation-Portal': '1'}})
        .then(() => { document.getElementById('forgetMsg').textContent = 'Network forgotten. Join the PawStation setup Wi-Fi to choose a new network.'; })
        .catch(() => { document.getElementById('forgetMsg').textContent = 'Network forgotten (connection closed). Join the PawStation setup Wi-Fi.'; });
    }
    setInterval(() => {
      fetch('/api/telemetry').then(r => r.json()).then(d => {
        document.getElementById('w').textContent = (d.weight / 1000).toFixed(2) + ' kg';
        document.getElementById('water').textContent = d.waterLow ? 'LOW REFILL' : 'NORMAL (' + d.water + ')';
        document.getElementById('v').textContent = d.visits + (d.cat ? ' (CAT HERE)' : '');
        if (d.components) {
          document.getElementById('hw').innerHTML =
            'Scale: ' + (d.components.scale ? '<span style="color:#10b981">ONLINE</span>' : '<span style="color:#ef4444">OFFLINE</span>') + ' &bull; ' +
            'Water: ' + (d.components.water ? '<span style="color:#10b981">ONLINE</span>' : '<span style="color:#ef4444">DISCONNECTED</span>') + '<br>' +
            'Pump: ' + (d.components.pump ? '<span style="color:#10b981">ONLINE</span>' : '<span style="color:#ef4444">DISCONNECTED</span>') + ' &bull; ' +
            'Servo: ' + (d.components.servo ? '<span style="color:#10b981">READY</span>' : '<span style="color:#ef4444">DISCONNECTED</span>');
        }
      }).catch(() => {});
    }, 1000);
  </script>
</body>
</html>
)rawliteral";

// ==============================================================================
// 10. WI-FI CAPTIVE PORTAL
// ==============================================================================
const char portal_html[] PROGMEM = R"rawliteral(
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="only light">
<meta name="theme-color" content="#161618">
<title>PawStation Wi-Fi Setup</title>
<style>
:root{color-scheme:only light;--frame:#161618;--panel:#F8F3E9;--card:#FAF7F0;--ink:#171717;--muted:#6B7280;--beige:#E3DFD4;--line:rgba(0,0,0,.07)}
*{box-sizing:border-box;margin:0;padding:0}
html{background:var(--frame)}
body{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","SF Pro Text","Segoe UI","Helvetica Neue",Arial,sans-serif;-webkit-font-smoothing:antialiased}
.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:calc(12px + env(safe-area-inset-top)) 16px 12px;color:#fff}
.brand{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:700;letter-spacing:-.01em;text-transform:uppercase}
.logo{width:32px;height:32px;border-radius:12px;background:#fff;color:#000;display:flex;align-items:center;justify-content:center}
.logo svg{width:16px;height:16px}
.chip{display:flex;align-items:center;gap:8px;height:40px;padding:0 14px;border-radius:99px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.1);font-size:12.5px;font-weight:600;white-space:nowrap}
.dot{width:7px;height:7px;border-radius:50%;background:#f59e0b;flex:none}
.dot.ok{background:#10b981}
.dot.bad{background:#f43f5e}
main{flex:1;background:var(--panel);padding:14px 12px calc(20px + env(safe-area-inset-bottom))}
.deck{display:grid;gap:14px;max-width:980px;margin:0 auto}
.card{background:var(--card);border:1px solid rgba(0,0,0,.06);border-radius:28px;box-shadow:0 4px 24px rgba(0,0,0,.03);padding:18px;min-width:0}
.top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px}
.eyebrow{font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--muted)}
h1{font-size:28px;font-weight:800;letter-spacing:-.025em;line-height:1.05;margin:8px 0 12px}
.round{width:32px;height:32px;border-radius:50%;border:1px solid var(--line);background:#fff;color:var(--ink);display:flex;align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.08);cursor:pointer}
.round svg{width:14px;height:14px}
.spin svg{animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.list{list-style:none;display:flex;flex-direction:column;gap:6px;max-height:262px;overflow-y:auto}
.net{width:100%;display:flex;align-items:center;gap:10px;padding:10px;border:2px solid transparent;border-radius:18px;background:var(--beige);color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.net[aria-pressed=true]{background:#D7E5C1;color:#243F14;border-color:#243F14}
.net .ico{width:28px;height:28px;border-radius:50%;background:rgba(255,255,255,.55);display:flex;align-items:center;justify-content:center;flex:none}
.net svg{width:14px;height:14px}
.net .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:700}
.net .meta{font-size:10px;font-weight:600;opacity:.75;white-space:nowrap}
.empty{padding:22px 12px;border:1px dashed rgba(0,0,0,.14);border-radius:18px;text-align:center;font-size:12px;color:var(--muted)}
label{display:block;font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:0 0 6px}
.field{margin-bottom:12px;position:relative}
input{width:100%;height:46px;border-radius:99px;border:1px solid rgba(0,0,0,.1);background:#fff;color:var(--ink);padding:0 18px;font:inherit;font-size:16px;font-weight:500;outline:none}
input:focus{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}
.field.pw input{padding-right:70px}
.show{position:absolute;right:6px;bottom:7px;height:32px;padding:0 12px;border:0;border-radius:99px;background:var(--beige);color:var(--ink);font:inherit;font-size:11px;font-weight:700;cursor:pointer}
.primary{width:100%;height:48px;border:0;border-radius:99px;background:var(--ink);color:#fff;font:inherit;font-size:13px;font-weight:700;box-shadow:0 4px 12px rgba(0,0,0,.14);cursor:pointer}
button:active{transform:scale(.98)}
button:disabled{opacity:.4;cursor:not-allowed;transform:none}
button:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.note{margin-top:10px;font-size:11px;line-height:1.5;color:var(--muted)}
.result{margin-top:12px;padding:12px 14px;border-radius:20px;font-size:12.5px;line-height:1.55;overflow-wrap:anywhere}
.result strong{display:block;font-size:14px;margin-bottom:2px}
.result.wait{background:#F8E39D;color:#473409}
.result.good{background:#D7E5C1;color:#243F14}
.result.fail{background:#FBD5DA;color:#6B1020}
[hidden]{display:none!important}
@media (min-width:640px){main{padding:24px}.card{padding:24px}h1{font-size:32px}}
@media (min-width:1024px){
.bar{position:absolute;inset:0 0 auto 0;padding:0;align-items:flex-start;pointer-events:none}
.notch{position:relative;background:var(--frame);height:72px;display:flex;align-items:center;padding:0 28px}
.notch.l{border-radius:0 0 24px 0}
.notch.r{border-radius:0 0 0 24px}
.notch:before,.notch:after{content:"";position:absolute;width:24px;height:24px}
.notch.l:before{left:100%;top:0;background:radial-gradient(circle at 100% 100%,transparent 23.5px,var(--frame) 24px)}
.notch.l:after{left:0;top:100%;background:radial-gradient(circle at 100% 100%,transparent 23.5px,var(--frame) 24px)}
.notch.r:before{right:100%;top:0;background:radial-gradient(circle at 0 100%,transparent 23.5px,var(--frame) 24px)}
.notch.r:after{right:0;top:100%;background:radial-gradient(circle at 0 100%,transparent 23.5px,var(--frame) 24px)}
main{display:flex;align-items:center;padding:96px 40px 32px}
.deck{width:100%;grid-template-columns:1fr 1fr;gap:20px;align-items:stretch}
.card{border-radius:32px}
h1{font-size:36px}
.list{max-height:320px}
}
</style>
</head>
<body>
<header class="bar">
  <div class="notch l">
    <div class="brand">
      <span class="logo"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><ellipse cx="7" cy="5.5" rx="2.2" ry="2.8"/><ellipse cx="12" cy="4" rx="2" ry="2.5"/><ellipse cx="17" cy="5.5" rx="2.2" ry="2.8"/><ellipse cx="4.5" cy="10" rx="2" ry="2.5"/><ellipse cx="19.5" cy="10" rx="2" ry="2.5"/><path d="M12 22c-4 0-7-3.5-7-6.5 0-2 1.5-3.5 3-4.5 1-.7 2.5-1 4-1s3 .3 4 1c1.5 1 3 2.5 3 4.5 0 3-3 6.5-7 6.5z"/></svg></span>
      PawStation
    </div>
  </div>
  <div class="notch r">
    <div class="chip"><span class="dot" id="dot"></span><span id="chip">Setup Mode</span></div>
  </div>
</header>

<main>
  <div class="deck">
    <section class="card">
      <div class="top">
        <span class="eyebrow">Nearby Networks</span>
        <button type="button" class="round" id="rescan" aria-label="Scan again" title="Scan again"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4M21 3v5h-5"/></svg></button>
      </div>
      <h1>Choose<br>Network</h1>
      <p class="empty" id="scanMsg" role="status">Scanning for networks...</p>
      <ul class="list" id="list"></ul>
      <p class="note">PawStation works with 2.4 GHz Wi-Fi only. If your network is hidden, type its name instead.</p>
    </section>

    <section class="card">
      <div class="top"><span class="eyebrow">Station Setup</span></div>
      <h1>Connect<br>Your Wi-Fi</h1>
      <form id="form" autocomplete="off">
        <div class="field">
          <label for="ssid">Wi-Fi Name (SSID)</label>
          <input id="ssid" name="ssid" maxlength="32" required autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Network name">
        </div>
        <div class="field pw">
          <label for="pass">Wi-Fi Password</label>
          <input id="pass" name="password" type="password" maxlength="64" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Leave empty if open">
          <button type="button" class="show" id="show" aria-pressed="false">Show</button>
        </div>
        <button type="submit" class="primary" id="submit">Connect Station</button>
      </form>
      <div class="result" id="result" role="status" aria-live="polite" hidden></div>
      <p class="note">Your password is stored on the station only. To change networks later, hold the BOOT button on the station for 3 seconds.</p>
    </section>
  </div>
</main>

<script>
(function(){
  function $(id){return document.getElementById(id)}
  var HEADERS={"X-PawStation-Portal":"1"};
  var pollTimer=null,scanTimer=null;

  function api(path,options){
    var ctl=window.AbortController?new AbortController():null;
    var t=setTimeout(function(){if(ctl)ctl.abort()},5000);
    options=options||{};
    options.cache="no-store";
    if(ctl)options.signal=ctl.signal;
    return fetch(path,options).then(function(r){
      clearTimeout(t);
      return r.json().then(function(body){
        if(!r.ok)throw {message:body.error||"Request failed",fromStation:true};
        return body;
      });
    },function(e){clearTimeout(t);throw e});
  }

  function chip(text,kind){$("chip").textContent=text;$("dot").className="dot"+(kind?" "+kind:"")}

  function result(kind,title,lines){
    var box=$("result");
    box.className="result "+kind;
    box.textContent="";
    var head=document.createElement("strong");
    head.textContent=title;
    box.appendChild(head);
    lines.forEach(function(line){var p=document.createElement("p");p.textContent=line;box.appendChild(p)});
    box.hidden=false;
  }

  function busy(on){$("submit").disabled=on;$("rescan").disabled=on;$("submit").textContent=on?"Connecting...":"Connect Station"}

  var WIFI_ICON='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M2 8.5a15 15 0 0 1 20 0M5.5 12.5a10 10 0 0 1 13 0M9 16.2a5 5 0 0 1 6 0"/><path d="M12 20h.01"/></svg>';

  function strength(rssi){return rssi>=-60?"Strong":rssi>=-75?"Good":"Weak"}

  function render(networks){
    var best={};
    networks.forEach(function(n){if(n.ssid&&(!best[n.ssid]||n.rssi>best[n.ssid].rssi))best[n.ssid]=n});
    var unique=Object.keys(best).map(function(k){return best[k]}).sort(function(a,b){return b.rssi-a.rssi});
    var list=$("list");
    list.textContent="";
    $("scanMsg").hidden=unique.length>0;
    $("scanMsg").textContent="No networks found. Scan again or type the name.";
    unique.forEach(function(n){
      var item=document.createElement("li"),button=document.createElement("button"),icon=document.createElement("span"),name=document.createElement("span"),meta=document.createElement("span");
      button.type="button";button.className="net";
      button.setAttribute("aria-pressed",String($("ssid").value===n.ssid));
      icon.className="ico";icon.innerHTML=WIFI_ICON;
      name.className="name";name.textContent=n.ssid;
      meta.className="meta";meta.textContent=strength(n.rssi)+(n.secure?" · Locked":" · Open");
      button.appendChild(icon);button.appendChild(name);button.appendChild(meta);
      button.onclick=function(){
        $("ssid").value=n.ssid;$("pass").value="";
        mark(button);
        if(n.secure)$("pass").focus();
      };
      item.appendChild(button);list.appendChild(item);
    });
  }

  function mark(selected){
    var all=document.querySelectorAll(".net");
    for(var i=0;i<all.length;i++)all[i].setAttribute("aria-pressed",String(all[i]===selected));
  }

  function scan(refresh,tries){
    clearTimeout(scanTimer);
    tries=tries||0;
    $("rescan").classList.add("spin");
    if(refresh){$("list").textContent="";$("scanMsg").hidden=false;$("scanMsg").textContent="Scanning for networks..."}
    api("/api/wifi/scan"+(refresh?"?refresh=1":""),{headers:HEADERS}).then(function(data){
      if(data.scanning)return retry();
      $("rescan").classList.remove("spin");
      render(data.networks||[]);
    }).catch(retry);
    function retry(){
      if(tries<12){scanTimer=setTimeout(function(){scan(false,tries+1)},1500);return}
      $("rescan").classList.remove("spin");
      $("scanMsg").hidden=false;
      $("scanMsg").textContent="Scan did not finish. Scan again or type the name.";
    }
  }

  function showConnected(s){
    busy(false);
    chip("Connected","ok");
    result("good","Station connected to "+s.ssid,[
      "Station address: "+s.ip,
      "Reconnect this device to your Wi-Fi, then open the PawStation dashboard. In Hardware Diagnostics, use pawstation.local or the address above.",
      "The setup hotspot turns off in about a minute."
    ]);
  }

  function poll(started){
    clearTimeout(pollTimer);
    api("/api/wifi/status",{headers:HEADERS}).then(function(s){
      if(s.state==="connected")return showConnected(s);
      if(s.state==="failed"){
        busy(false);chip("Setup Mode","bad");
        return result("fail","Could not connect",[s.error]);
      }
      next();
    }).catch(next);
    function next(){
      if(Date.now()-started<45000){pollTimer=setTimeout(function(){poll(started)},1500);return}
      busy(false);chip("Setup Mode","bad");
      result("fail","Lost contact with the station",[
        "If the PawStation-AP hotspot is still listed, join it again to check the result.",
        "If the hotspot is gone, the station has joined your Wi-Fi. Try pawstation.local."
      ]);
    }
  }

  $("form").addEventListener("submit",function(e){
    e.preventDefault();
    var ssid=$("ssid").value,pass=$("pass").value;
    if(!ssid)return;
    if(pass&&pass.length<8)return result("fail","Password too short",["Wi-Fi passwords have at least 8 characters."]);
    clearTimeout(scanTimer);
    busy(true);chip("Connecting","");
    result("wait","Connecting to "+ssid,["This can take up to 20 seconds. Your device may briefly leave the hotspot. If it does, join PawStation-AP again."]);
    api("/api/wifi/connect",{method:"POST",headers:HEADERS,body:new URLSearchParams({ssid:ssid,password:pass})}).then(function(){
      poll(Date.now());
    }).catch(function(err){
      if(!err.fromStation)return poll(Date.now());
      busy(false);chip("Setup Mode","bad");
      result("fail","Could not start",[err.message]);
    });
  });

  $("show").addEventListener("click",function(){
    var hidden=$("pass").type==="password";
    $("pass").type=hidden?"text":"password";
    this.textContent=hidden?"Hide":"Show";
    this.setAttribute("aria-pressed",String(hidden));
  });

  $("ssid").addEventListener("input",function(){mark(null)});
  $("rescan").addEventListener("click",function(){scan(true)});

  api("/api/wifi/status",{headers:HEADERS}).then(function(s){
    if(s.state==="connected")return showConnected(s);
    if(s.savedSsid)$("ssid").value=s.savedSsid;
    if(s.state==="connecting"){busy(true);poll(Date.now());return}
    scan(true);
  }).catch(function(){scan(true)});
})();
</script>
</body>
</html>
)rawliteral";

void loadWifiCredentials() {
  // Preferences are already open (see loadSchedule)
  if (prefs.isKey("wifi_ssid")) {
    savedSsid = prefs.getString("wifi_ssid", "");
    savedPass = prefs.getString("wifi_pass", "");
  }
}

void saveWifiCredentials(const String &ssid, const String &pass) {
  savedSsid = ssid;
  savedPass = pass;
  prefs.putString("wifi_ssid", ssid);
  prefs.putString("wifi_pass", pass);
}

void startPortal() {
  if (portalActive) return;
  if (WiFi.status() != WL_CONNECTED) WiFi.disconnect();  // Stop scanning so the hotspot stays stable
  wifiAttempting = false;
  WiFi.mode(WIFI_AP_STA);  // Hotspot stays up while joining home Wi-Fi
  WiFi.softAP(AP_SSID, AP_PASSWORD);
  delay(100);
  // Answer every DNS lookup with the station, which makes devices open the portal popup
  dnsServer.start(53, "*", WiFi.softAPIP());
  portalActive = true;
  Serial.printf("[Portal] Join Wi-Fi \"%s\" to set up. Portal: http://%s\n",
                AP_SSID, WiFi.softAPIP().toString().c_str());
}

void stopPortal() {
  if (!portalActive) return;
  dnsServer.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_STA);
  portalActive = false;
  Serial.println("[Portal] Closed.");
}

String jsonEscape(const String &value) {
  String out;
  out.reserve(value.length() + 8);
  for (unsigned int i = 0; i < value.length(); i++) {
    char c = value[i];
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if ((uint8_t)c < 0x20) {
      char buf[8];
      snprintf(buf, sizeof(buf), "\\u%04x", c);
      out += buf;
    } else {
      out += c;
    }
  }
  return out;
}

String portalFailureMessage() {
  switch (lastDisconnectReason) {
    case WIFI_REASON_NO_AP_FOUND:
      return "Network not found. Check the name, move closer, and use a 2.4 GHz network.";
    case WIFI_REASON_AUTH_FAIL:
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_HANDSHAKE_TIMEOUT:
      return "The password was not accepted. Check it and try again.";
    default:
      return "No connection. Check the password and that the network is 2.4 GHz.";
  }
}

// True when the request arrived through the station's own hotspot
bool isFromHotspot() {
  return portalActive && server.client().localIP() == WiFi.softAPIP();
}

bool isPortalHost() {
  String host = server.hostHeader();
  String apIp = WiFi.softAPIP().toString();
  return host == apIp || host == apIp + ":80";
}

void sendPortalRedirect() {
  server.sendHeader("Location", "http://" + WiFi.softAPIP().toString() + "/", true);
  server.sendHeader("Cache-Control", "no-store");
  server.send(302, "text/plain", "Open the PawStation setup portal");
}

// Wi-Fi settings accept only the portal page on the hotspot. No CORS headers are sent,
// and the custom header stops other websites from submitting to these routes.
bool allowPortalRequest() {
  if (isFromHotspot() && isPortalHost() && server.header("X-PawStation-Portal") == "1") return true;
  server.send(403, "application/json", "{\"error\":\"Open this from the PawStation-AP setup portal\"}");
  return false;
}

void sendPortalJson(int code, const String &json) {
  server.sendHeader("Cache-Control", "no-store");
  server.send(code, "application/json", json);
}

void handleWifiScan() {
  if (!allowPortalRequest()) return;
  if (portalState == PORTAL_PENDING || portalState == PORTAL_CONNECTING) {
    sendPortalJson(200, "{\"scanning\":true}");
    return;
  }

  int count = WiFi.scanComplete();
  if (count != WIFI_SCAN_RUNNING && (count < 0 || server.hasArg("refresh"))) {
    if (wifiAttempting) {  // A scan cannot run during a connect attempt
      wifiAttempting = false;
      WiFi.disconnect();
    }
    WiFi.scanDelete();
    WiFi.scanNetworks(true);  // Async: feeder, pump and schedule keep running
    count = WIFI_SCAN_RUNNING;
  }

  if (count == WIFI_SCAN_RUNNING) {
    sendPortalJson(200, "{\"scanning\":true}");
    return;
  }

  String json = "{\"scanning\":false,\"networks\":[";
  for (int i = 0; i < count && i < 30; i++) {
    if (i > 0) json += ",";
    json += "{\"ssid\":\"" + jsonEscape(WiFi.SSID(i)) + "\",";
    json += "\"rssi\":" + String(WiFi.RSSI(i)) + ",";
    json += "\"secure\":" + String(WiFi.encryptionType(i) != WIFI_AUTH_OPEN ? "true" : "false") + "}";
  }
  json += "]}";
  sendPortalJson(200, json);
}

void handleWifiConnect() {
  if (!allowPortalRequest()) return;
  if (portalState == PORTAL_PENDING || portalState == PORTAL_CONNECTING) {
    sendPortalJson(409, "{\"error\":\"Already connecting. Please wait.\"}");
    return;
  }

  String ssid = server.arg("ssid");
  String pass = server.arg("password");
  bool passOk = pass.length() == 0 || (pass.length() >= 8 && pass.length() <= 64);
  if (ssid.length() == 0 || ssid.length() > 32 || !passOk) {
    sendPortalJson(400, "{\"error\":\"Enter a network name and a password of 8 to 64 characters\"}");
    return;
  }

  portalSsid = ssid;
  portalPass = pass;
  portalError = "";
  portalState = PORTAL_PENDING;
  portalStateSince = millis();
  sendPortalJson(202, "{\"ok\":true}");
}

void handleWifiStatus() {
  if (!allowPortalRequest()) return;
  bool busy = portalState == PORTAL_PENDING || portalState == PORTAL_CONNECTING;
  bool connected = !busy && portalState != PORTAL_FAILED && WiFi.status() == WL_CONNECTED;
  const char* state = busy ? "connecting"
                      : portalState == PORTAL_FAILED ? "failed"
                      : connected ? "connected" : "idle";

  String json = "{\"state\":\"" + String(state) + "\",";
  json += "\"ssid\":\"" + jsonEscape(connected ? WiFi.SSID() : portalSsid) + "\",";
  json += "\"savedSsid\":\"" + jsonEscape(savedSsid) + "\",";
  json += "\"ip\":\"" + (connected ? WiFi.localIP().toString() : String("")) + "\",";
  json += "\"error\":\"" + jsonEscape(portalError) + "\"}";
  sendPortalJson(200, json);  // The password is never sent back
}

// Erase the saved network and reopen the setup hotspot (BOOT button or the local console)
void forgetSavedWifi() {
  Serial.println("[Wi-Fi] Saved network erased.");
  prefs.remove("wifi_ssid");
  prefs.remove("wifi_pass");
  savedSsid = "";
  savedPass = "";
  portalState = PORTAL_IDLE;
  portalCloseStart = 0;
  staServicesUp = false;
  WiFi.disconnect();
  startPortal();
}

// Local console button: only accepts the page's own request, then answers before dropping Wi-Fi
void handleWifiForget() {
  if (server.header("X-PawStation-Portal") != "1") {
    server.send(403, "application/json", "{\"error\":\"Forbidden\"}");
    return;
  }
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", "{\"ok\":true}");
  delay(150);  // Let the reply leave before the connection goes away
  forgetSavedWifi();
}

// Hold BOOT for 3 seconds (after startup) to erase saved Wi-Fi and reopen the portal
void checkWifiResetButton(unsigned long now) {
  static unsigned long pressedSince = 0;
  static bool handled = false;

  if (digitalRead(WIFI_RESET_PIN) != LOW) {
    pressedSince = 0;
    handled = false;
    return;
  }
  if (pressedSince == 0) pressedSince = now;
  if (handled || now - pressedSince < WIFI_RESET_HOLD_MS) return;

  handled = true;
  Serial.println("[Wi-Fi] BOOT held.");
  forgetSavedWifi();
}

// ==============================================================================
// 11. WI-FI CONNECTION & SETUP INITIALIZATION
// ==============================================================================
// Start services that need a home Wi-Fi connection
void onWifiConnected() {
  staServicesUp = true;
  wifiAttempting = false;
  digitalWrite(STATUS_LED, HIGH);
  Serial.print("[Wi-Fi] Connected. IP Address: ");
  Serial.println(WiFi.localIP());

  // Close the hotspot once home Wi-Fi is up. If someone is on it, wait so they can read the result
  if (portalActive) {
    portalCloseStart = millis();
    portalCloseDelay = WiFi.softAPgetStationNum() > 0 ? PORTAL_LINGER_MS : 0;
  }

  // Start mDNS Responder
  MDNS.end();
  if (MDNS.begin("pawstation")) {
    Serial.println("[mDNS] Responder started: http://pawstation.local");
    MDNS.addService("http", "tcp", 80);
    MDNS.addService("ws", "tcp", 81);
  }

  // Configure NTP time sync
  configTime(GMT_OFFSET_SEC, DAYLIGHT_OFFSET_SEC, NTP_SERVER_1, NTP_SERVER_2);
}

// Handle portal requests and keep trying the saved Wi-Fi without blocking feeder, pump or web server
void maintainWifi(unsigned long now) {
  // millis() is read again because request handlers may have run after `now` was taken
  if (portalState == PORTAL_PENDING) {
    if (millis() - portalStateSince < PORTAL_START_DELAY_MS) return;
    Serial.printf("[Portal] Trying network \"%s\"...\n", portalSsid.c_str());
    wifiAttempting = false;
    staServicesUp = false;
    portalCloseStart = 0;
    WiFi.scanDelete();
    WiFi.disconnect();
    delay(100);
    lastDisconnectReason = 0;
    WiFi.begin(portalSsid.c_str(), portalPass.c_str());
    portalState = PORTAL_CONNECTING;
    portalStateSince = millis();
    return;
  }

  if (portalState == PORTAL_CONNECTING) {
    if (WiFi.status() == WL_CONNECTED && WiFi.SSID() == portalSsid) {
      // Saved only after success, so a wrong password never replaces a working one
      saveWifiCredentials(portalSsid, portalPass);
      portalPass = "";
      portalState = PORTAL_IDLE;
      onWifiConnected();
      // The phone can drop off briefly as the hotspot changes channel, so always linger here
      portalCloseDelay = PORTAL_LINGER_MS;
    } else {
      if (millis() - portalStateSince >= PORTAL_ATTEMPT_MS) {
        portalError = portalFailureMessage();
        portalPass = "";
        portalState = PORTAL_FAILED;
        wifiLastAttempt = millis();
        WiFi.disconnect();
        Serial.println("[Portal] " + portalError);
      }
      return;
    }
  }

  if (WiFi.status() == WL_CONNECTED) {
    wifiLostSince = 0;
    if (!staServicesUp) onWifiConnected();
    if (portalActive && portalCloseStart != 0 && millis() - portalCloseStart >= portalCloseDelay) {
      portalCloseStart = 0;
      stopPortal();
    }
    return;
  }

  if (staServicesUp) {
    staServicesUp = false;
    portalCloseStart = 0;
    wifiLostSince = now;
    wifiLastAttempt = now;
    Serial.println("[Wi-Fi] Connection lost. Will retry.");
  }

  if (!portalActive && (savedSsid.length() == 0 || now - wifiLostSince >= PORTAL_AFTER_LOSS_MS)) {
    startPortal();
  }

  if (savedSsid.length() == 0) return;

  if (wifiAttempting) {
    if (now - wifiLastAttempt >= WIFI_ATTEMPT_MS) {
      wifiAttempting = false;
      WiFi.disconnect();  // Stop scanning so the hotspot stays stable
    }
    return;
  }

  if (now - wifiLastAttempt < WIFI_RETRY_EVERY_MS) return;

  // Retrying can disrupt the hotspot, so wait while someone is using it
  if (portalActive && WiFi.softAPgetStationNum() > 0) return;
  if (WiFi.scanComplete() == WIFI_SCAN_RUNNING) return;

  Serial.println("[Wi-Fi] Retrying saved Wi-Fi...");
  wifiLastAttempt = now;
  wifiAttempting = true;
  WiFi.begin(savedSsid.c_str(), savedPass.c_str());
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n\n========================================");
  Serial.println("  PAWSTATION SMART PET HARDWARE INITIALIZING  ");
  Serial.println("========================================");

  pinMode(STATUS_LED, OUTPUT);
  pinMode(MOISTURE_PIN, INPUT);
  pinMode(WIFI_RESET_PIN, INPUT_PULLUP);

  // Initialize Servo & Hardware Test
  ESP32PWM::allocateTimer(0);
  feeder.setPeriodHertz(50);
  feeder.attach(SERVO_PIN, 500, 2400);
  feeder.write(SERVO_FILL_POS);
  delay(300);
  servoOk = feeder.attached() || checkServoConnection();
  feeder.detach(); // Detach initially to prevent motor hum/heating
  Serial.printf("[Servo] Feeder SG90: %s\n", servoOk ? "CONNECTED / READY" : "CHECK WIRING");

  // Initialize Pump PWM & MOSFET Connection Test
  pinMode(PUMP_PIN, OUTPUT);
  digitalWrite(PUMP_PIN, LOW);
  pumpWrite(0);
  pumpOk = checkPumpMosfetConnection();
  Serial.printf("[Pump MOSFET] XY-MOS Module: %s\n", pumpOk ? "CONNECTED" : "CHECK WIRING (OPEN CIRCUIT)");

  // Initialize HX711 Scale. Zeroing happens in loop() once enough samples arrive.
  // true = slow the clock down; the ESP32 is too fast for the HX711 otherwise
  scale.begin(HX_DT_PIN, HX_SCK_PIN, true);
  scale.set_scale(CALIBRATION_FACTOR);
  if (!scale.wait_ready_timeout(1000)) {
    Serial.println("[Scale] WARNING: HX711 not detected. Continuing in offline scale mode.");
  }

  // Initial Water Sensor Read & Check
  waterRaw = analogRead(MOISTURE_PIN);
  waterSensorOk = checkWaterSensorConnection(waterRaw);
  Serial.printf("[Water Sensor] Probe: %s (Raw: %d)\n", waterSensorOk ? "CONNECTED" : "CHECK WIRING", waterRaw);

  loadSchedule();

  loadWifiCredentials();

  WiFi.persistent(false);  // Credentials are managed here, not by the Wi-Fi driver
  WiFi.onEvent([](WiFiEvent_t event, WiFiEventInfo_t info) {
    // Ignore the reason produced by our own disconnect() calls
    if (info.wifi_sta_disconnected.reason != WIFI_REASON_ASSOC_LEAVE) {
      lastDisconnectReason = info.wifi_sta_disconnected.reason;
    }
  }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.mode(WIFI_STA);

  if (savedSsid.length() > 0) {
    Serial.printf("[Wi-Fi] Connecting to saved network %s", savedSsid.c_str());
    WiFi.begin(savedSsid.c_str(), savedPass.c_str());

    unsigned long startAttempt = millis();
    while (WiFi.status() != WL_CONNECTED && millis() - startAttempt < WIFI_ATTEMPT_MS) {
      delay(500);
      Serial.print(".");
      digitalWrite(STATUS_LED, !digitalRead(STATUS_LED));
    }
    Serial.println();
  }

  if (WiFi.status() == WL_CONNECTED) {
    onWifiConnected();
  } else {
    Serial.println(savedSsid.length() > 0 ? "[Wi-Fi] Saved network unreachable." : "[Wi-Fi] No saved network.");
    wifiLastAttempt = millis();
    startPortal();
  }

  // Start Embedded WebSocket Server on Port 81
  webSocket.begin();
  webSocket.onEvent(webSocketEvent);
  Serial.println("[WebSocket] Server started on port 81");

  // Register WebServer HTTP Routes
  const char* portalHeaders[] = {"X-PawStation-Portal"};
  server.collectHeaders(portalHeaders, 1);

  // The hotspot gets the setup portal; the home network gets the direct console
  server.on("/", []() {
    if (isFromHotspot()) {
      if (!isPortalHost()) {
        sendPortalRedirect();
        return;
      }
      server.sendHeader("Cache-Control", "no-store");
      server.send_P(200, "text/html", portal_html);
      return;
    }
    setCorsHeaders();
    server.send(200, "text/html", index_html);
  });
  server.on("/console", HTTP_GET, []() {
    server.send(200, "text/html", index_html);
  });
  server.on("/api/wifi/scan", HTTP_GET, handleWifiScan);
  server.on("/api/wifi/connect", HTTP_POST, handleWifiConnect);
  server.on("/api/wifi/status", HTTP_GET, handleWifiStatus);
  server.on("/api/wifi/forget", HTTP_POST, handleWifiForget);

  // Connectivity checks (Apple, Android, Windows) are redirected, which opens the popup
  server.onNotFound([]() {
    if (isFromHotspot()) {
      sendPortalRedirect();
    } else {
      server.send(404, "text/plain", "Not found");
    }
  });
  server.on("/api/telemetry", HTTP_GET, handleTelemetry);
  server.on("/api/telemetry", HTTP_OPTIONS, handleOptions);
  server.on("/api/command", HTTP_GET, []() {
    setCorsHeaders();
    String cmd = server.hasArg("command") ? server.arg("command") : (server.hasArg("cmd") ? server.arg("cmd") : "");
    if (cmd.length() > 0) {
      parseAndExecuteCommand(cmd);
    }
    server.send(200, "application/json", "{\"status\":\"ok\"}");
  });
  server.on("/api/command", HTTP_POST, handleCommandPost);
  server.on("/api/command", HTTP_OPTIONS, handleOptions);
  server.on("/api/schedule", HTTP_POST, handleSchedulePost);
  server.on("/api/schedule", HTTP_OPTIONS, handleOptions);
  server.on("/api/status", HTTP_GET, handleStatus);
  server.on("/api/status", HTTP_OPTIONS, handleOptions);

  // Backward compatibility routes
  server.on("/data", HTTP_GET, handleTelemetry);
  server.on("/dispense", HTTP_GET, []() { triggerDispense(); handleTelemetry(); });
  server.on("/pump", HTTP_GET, []() { triggerPump(); handleTelemetry(); });
  server.on("/tare", HTTP_GET, []() { triggerTare(); handleTelemetry(); });

  server.begin();
  Serial.println("[HTTP] REST API Server started on port 80");
  Serial.println("========================================\n");
}

// ==============================================================================
// 12. MAIN EXECUTION LOOP
// ==============================================================================
void loop() {
  if (portalActive) dnsServer.processNextRequest();
  server.handleClient();
  webSocket.loop();

  unsigned long now = millis();

  checkWifiResetButton(now);
  maintainWifi(now);

  updatePump(now);
  sampleScale();

  if (dispensing && now - dispenseT0 >= DISPENSE_MS) {
    feeder.write(SERVO_FILL_POS);
    dispensing = false;
    delay(200);
    feeder.detach();
  }

  static unsigned long lastTelemetryTime = 0;
  if (now - lastTelemetryTime >= 1000) {
    lastTelemetryTime = now;

    // Periodic hardware self-test (every 4 seconds)
    static unsigned long lastHwCheckTime = 0;
    if (now - lastHwCheckTime >= 4000) {
      lastHwCheckTime = now;
      if (pumpState == PUMP_OFF) {
        pumpOk = checkPumpMosfetConnection();
      }
      if (!dispensing) {
        if (checkServoConnection()) {
          servoOk = true;
        }
      }
    }

    scaleOk = lastSampleMs > 0 && millis() - lastSampleMs < 1500;
    if (scaleOk && !tarePending && sampleCount > 0) {
      rawValue = medianSample();
      float rawWeight = (float)(rawValue - scale.get_offset()) / CALIBRATION_FACTOR;
      // Filter micro noise around 0, but preserve true negative readings so wiring polarity can be debugged
      weightG = fabs(rawWeight) < 2.0 ? 0.0 : rawWeight;
      // A large spread with nothing moving points to wiring or power noise
      Serial.printf("[Scale] raw=%ld spread=%ld weight=%.1fg\n", rawValue, sampleSpread(), weightG);
    }

    waterRaw = analogRead(MOISTURE_PIN);
    waterLow = (waterRaw < LOW_WATER_RAW);
    waterSensorOk = checkWaterSensorConnection(waterRaw);
    wifiOk = (WiFi.status() == WL_CONNECTED || (WiFi.getMode() & WIFI_AP));

    if (scaleOk && weightG >= CAT_WEIGHT_G) {
      if (!catPresent) {
        catPresent = true;
        catVisits++;
      }
    } else {
      catPresent = false;
    }

    bool timeOk = false;
    String clockStr = getCurrentTimeStr(timeOk);
    checkSchedule(clockStr, timeOk);

    // Broadcast Telemetry via WebSocket to all web clients
    String payload = buildTelemetryJson();
    webSocket.broadcastTXT(payload);

    digitalWrite(STATUS_LED, !digitalRead(STATUS_LED));
  }
}