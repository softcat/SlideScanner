#include <Arduino.h>
#include <M5Stack.h>
#include <WiFi.h>
#include "project.h"

extern Config settings;
extern Webmanager webmanager;

static char *buf;
static char *ap_entry;

void WiFiManager::begin()
{
  // WiFi
  wset = settings.get_wifi();

  WiFi.setHostname(CONFIG_SCANNER_NAME);

  if (wset.sta) {
    // Station only: APSTA would also start an access point with the last stored
    // settings, even if its password was changed in the meantime
    WiFi.mode(WIFI_MODE_STA);
    if (!start_STA()) {
      start_AP();     // if not connected to an AP start own AP
    }
  }
  else
  {
    WiFi.mode(WIFI_MODE_AP);
    start_AP();
  }
}

// Connects to the network again if it was not available at startup or got lost.
// Meanwhile the scanner can be reached with its own access point.
void WiFiManager::check_connection()
{
  uint32_t now = millis();

  // The library already reports WIFI_SCAN_FAILED after 6 seconds, but the result
  // may still arrive later if somebody is connected to the own AP
  if (scan_active && (now - scan_started > WIFI_MANAGER_SCAN_TIMEOUT_MS) && (WiFi.scanComplete() < 0)) {
    scan_active = false;
  }

  if (!wset.sta) {
    return;
  }

  if (WiFi.status() == WL_CONNECTED) {
    last_connected = now;
    if (wifi_mode != WIFIMANAGER_MODE_STA) {
      Serial.println("WiFi connected, stopping own AP");
      retry_active = false;
      WiFi.mode(WIFI_MODE_STA);
      wifi_mode = WIFIMANAGER_MODE_STA;
    }
    return;
  }

  if (wifi_mode == WIFIMANAGER_MODE_STA) {
    // The WiFi library already tries to reconnect
    if (now - last_connected > WIFI_MANAGER_STA_LOST_TIMEOUT_MS) {
      Serial.println("WiFi connection lost");
      WiFi.disconnect();
      start_AP();
      last_retry = now;
    }
    return;
  }

  // An attempt changes the channel and disturbs the own AP, therefore only try
  // while nobody uses it
  bool ap_used = (WiFi.softAPgetStationNum() > 0);

  if (retry_active) {
    if (ap_used || (now - last_retry > WIFI_MANAGER_STA_RETRY_TIMEOUT_MS)) {
      WiFi.disconnect();
      retry_active = false;
      last_retry = now;
    }
  } else if (!ap_used && !scan_active && (now - last_retry > WIFI_MANAGER_STA_RETRY_INTERVAL_MS)) {
    Serial.println("Trying to connect to WiFi again");
    WiFi.begin(wset.sta_ssid.c_str(), wset.sta_password.c_str());
    retry_active = true;
    last_retry = now;
  }
}

String WiFiManager::getOwnIP()
{ 
  switch (wifi_mode){
    case WIFIMANAGER_MODE_AP:
      return WiFi.softAPIP().toString();
      break;

    case WIFIMANAGER_MODE_STA:
      return WiFi.localIP().toString();
      break;

    case WIFIMANAGER_MODE_NONE:
    default:
      return "Not connected";
      break;
  }

  return WiFi.softAPIP().toString();
}

wifimanager_mode_t WiFiManager::getMode() {
  return wifi_mode;
}

void WiFiManager::start_AP() {
  Serial.print("Starting AP...");

  WiFi.mode(WIFI_MODE_APSTA);
  WiFi.softAP(wset.ap_ssid.c_str(), wset.ap_password.c_str());

  wifi_mode = WIFIMANAGER_MODE_AP;

  IPAddress IP = WiFi.softAPIP();
  Serial.print("AP IP address: ");
  Serial.println(IP);

  Serial.print("ssid ");
  Serial.println(wset.ap_ssid);
  Serial.print("password ");
  Serial.println(wset.ap_password);
}

bool WiFiManager::start_STA()
{
  Serial.print("Starting STA...");

  WiFi.begin(wset.sta_ssid.c_str(), wset.sta_password.c_str());

  long startTime = millis();
  while (WiFi.status() != WL_CONNECTED) {
    if ((millis() - startTime) > WIFI_MANAGER_STA_CONNECTION_TIMEOUT_MS) {
      WiFi.disconnect();      // Connection to AP failed => start in AP mode
      last_retry = millis();
      return false;
    }
    delay(10);
  }
  last_connected = millis();
  wifi_mode = WIFIMANAGER_MODE_STA;
  return true;
}

void WiFiManager::scan_networks()
{
  Serial.println("Disconnecting...");
  if (retry_active) {         // No scan is possible while connecting
    WiFi.disconnect();
    retry_active = false;
    last_retry = millis();
  }
  delay(100);
  Serial.println("Start WiFi scan...");
  WiFi.scanNetworks(true, false, true);    // Start async network scan
  scan_started = millis();
  scan_active = true;
}

// True if a stronger access point with the same SSID is already in the list
// (repeater, mesh). The scan results are sorted by signal strength.
static bool is_duplicate(int16_t n) {
  for (int16_t i = 0; i < n; i++) {
    if (WiFi.SSID(i) == WiFi.SSID(n)) {
      return true;
    }
  }
  return false;
}

void WiFiManager::loop() {
  if (scan_active) {
    int16_t nets = WiFi.scanComplete();
    if (nets >= 0) {
      Serial.println("scanNetworks OK");
      ap_entry = (char *) calloc(128, 1);    // SSID can be up to 96 characters when encoded
      buf = (char *) calloc(WEBMANAGER_WS_BUFFER_SIZE, 1);
      scan_active = false;

      // Count the different SSIDs, stop if the list is full
      uint8_t count = 0;
      for (int16_t n = 0; n < nets; n++) {
        if (is_duplicate(n)) {
          continue;
        }
        if (count == WIFI_MANAGER_SCAN_MAX_AP) {
          nets = n;
          break;
        }
        count++;
      }

      sprintf((char *) buf, "NetworksFound,%u", count);
      for (int16_t n = 0; n < nets; n++) {
        if (is_duplicate(n)) {
          continue;
        }
        Serial.printf("AP ssid:%s  |  rssi:%d\n\r", WiFi.SSID(n).c_str(), WiFi.RSSI(n));
        sprintf(ap_entry, ",%s,%d", csv_encode(WiFi.SSID(n)).c_str(), WiFi.RSSI(n));
        strcat((char *) buf, ap_entry);   
      }
      webmanager.ws_async_send(buf);
      free(ap_entry);
      free(buf);
      WiFi.scanDelete();
    }
  }
}
