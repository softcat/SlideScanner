#include <Arduino.h>
#include <M5Stack.h>
#include "SPIFFS.h"
#include "cable_release.h"
#include "ir_release.h"
#include "config.h"

// Classes
extern IrRelease ir_release;
extern CableRelease cable_release;

String csv_encode(const String &text) {
  String encoded = text;

  encoded.replace("%", "%25");    // must be the first
  encoded.replace(",", "%2C");
  return encoded;
}

static String csv_decode(const char *field) {
  String text = field;

  text.replace("%2C", ",");
  text.replace("%25", "%");       // must be the last
  return text;
}

// Splits the CSV string in place. Unlike strtok() empty fields are kept.
// Returns the number of fields found.
static uint8_t csv_split(char *csv, char *fields[], uint8_t max_fields) {
  uint8_t count = 0;

  // No strsep(): the version of the ESP32 does not return an empty last field
  while ((count < max_fields) && (csv != NULL)) {
    fields[count++] = csv;
    csv = strchr(csv, ',');
    if (csv != NULL) {
      *csv++ = 0;
    }
  }
  return count;
}

// An empty field keeps the current value
static uint32_t csv_number(const char *field, uint32_t current) {
  return (*field == '\0') ? current : strtoul(field, NULL, 10);
}


Config::Config(String filename) {
  this->filename = filename;
}


void Config::begin() {
  load_release_codes();

  if (!read()) {
    Serial.println("no valid config file found...");
    load_defaults();
    if (!write()) {
      Serial.println("Write Error...");
      return;
    }
    if (!read()) {
      Serial.println("Reread error...");
      return;
    }
  }
  Serial.println("Config init OK");
}

size_t Config::read() {
  File file = SPIFFS.open(filename, "rb");
  config_file_t data = {};
  size_t size = 0;

  if(file){
    // Files with another size or magic were written by an older firmware
    if (file.size() == sizeof(data)) {
      size = file.read((uint8_t *) &data, sizeof(data));
    }
    file.close();
  }

  if ((size != sizeof(data)) || (data.magic != CONFIG_FILE_MAGIC)) {
    return 0;
  }

  settings.wifi.ap_ssid = data.ap_ssid;
  settings.wifi.ap_password = data.ap_password;
  settings.wifi.sta_ssid = data.sta_ssid;
  settings.wifi.sta_password = data.sta_password;
  settings.wifi.ap = data.ap;
  settings.wifi.sta = data.sta;
  settings.control = data.control;
  return size;
}

size_t Config::write() {
  File file = SPIFFS.open(filename, "w");
  config_file_t data = {};
  size_t size = 0;

  data.magic = CONFIG_FILE_MAGIC;
  strlcpy(data.ap_ssid, settings.wifi.ap_ssid.c_str(), sizeof(data.ap_ssid));
  strlcpy(data.ap_password, settings.wifi.ap_password.c_str(), sizeof(data.ap_password));
  strlcpy(data.sta_ssid, settings.wifi.sta_ssid.c_str(), sizeof(data.sta_ssid));
  strlcpy(data.sta_password, settings.wifi.sta_password.c_str(), sizeof(data.sta_password));
  data.ap = settings.wifi.ap;
  data.sta = settings.wifi.sta;
  data.control = settings.control;

  if(file){
    size = file.write((uint8_t *) &data, sizeof(data));
    file.close();
  }
  return size;
}

bool Config::remove() {
  return SPIFFS.remove(filename);
}

void Config::load_defaults() {
  // WiFi settings
  settings.wifi.ap_ssid = CONFIG_SCANNER_AP_SSID;
  settings.wifi.ap_password = CONFIG_SCANNER_AP_PASSWORD;
  settings.wifi.sta_ssid = CONFIG_SCANNER_STA_SSID;
  settings.wifi.sta_password = CONFIG_SCANNER_STA_PASSWORD;
  settings.wifi.ap = CONFIG_SCANNER_AP_ENABLED;
  settings.wifi.sta = CONFIG_SCANNER_STA_ENABLED;
  // Control settings
  settings.control.delay_slide_change = CONFIG_DEFAULT_SLIDE_CHANGE_TIME;
  settings.control.time_slide_change_pulse = CONFIG_DEFAULT_SLIDE_CHANGE_PULSE_TIME;
  settings.control.delay_slide_scan = CONFIG_DEFAULT_SLIDE_SCAN_TIME;
  settings.control.slides_to_scan = CONFIG_DEFAULT_SLIDES_TO_SCAN;
  settings.control.ir = CONFIG_DEFAULT_IR_ENABLED;
  settings.control.ir_selected_code = CONFIG_DEFAULT_IR_SELECTED_CODE;
  settings.control.cable = CONFIG_DEFAULT_CABLE_ENABLED;
  settings.control.cable_selected_code = CONFIG_DEFAULT_CABLE_SELECTED_CODE;
}

void Config::load_release_codes() {
  uint8_t n;

  // IR Release settings
  for (n = 0; n < (uint8_t) ir_release_code_empty; n++) {
    settings.release.ir_codes[n] = ir_release.getCode((ir_release_codes_t) n);
  }
 
  for (; n < IR_RELEASE_CODES_SIZE; n++) {
    settings.release.ir_codes[n] = ir_release.getCode(ir_release_code_empty);
  }
 
  // Cable Release settings
  for (n = 0; n < (uint8_t) cable_release_code_empty; n++) {
    settings.release.cable_codes[n] = cable_release.getCode((cable_release_codes_t) n);
  }
 
  for (; n < CABLE_RELEASE_CODES_SIZE; n++) {
    settings.release.cable_codes[n] = cable_release.getCode(cable_release_code_empty);
  }

}

config_wifi_t Config::get_wifi() {
  return settings.wifi;
}

void Config::set_wifi(config_wifi_t data) {
  settings.wifi = data;
}

uint32_t Config::get_delay_slide_change() {
  return settings.control.delay_slide_change;
}

uint32_t Config::get_delay_slide_scan() {
  Serial.printf("config.control.delay_slide_scan=%u\n\r", settings.control.delay_slide_scan);
  return settings.control.delay_slide_scan;
}

uint8_t Config::get_slides_to_scan() {
  return settings.control.slides_to_scan;
}

// Changes and saves only the number of slides
bool Config::set_slides_to_scan(uint8_t slides) {
  settings.control.slides_to_scan = slides;
  return write() > 0;
}

uint32_t Config::get_time_slide_change_pulse() {
  return settings.control.time_slide_change_pulse;
}

bool Config::get_ir_active() {
  return settings.control.ir;
}

bool Config::get_cable_active() {
  return settings.control.cable;
}

uint8_t Config::get_cable_selected_code() {
  return settings.control.cable_selected_code;
}

String Config::get_cable_name(uint8_t code) {
  if ((code > 0) && (code <= IR_RELEASE_CODES_SIZE)) {
    code--;   // Array starts at [0]
  } else {
    code = 0;
  }
  return settings.release.cable_codes[code]->name;
}

uint8_t Config::get_ir_divider(uint8_t code) {
  if ((code > 0) && (code <= IR_RELEASE_CODES_SIZE)) {
    code--;   // Array starts at [0]
  } else {
    code = 0;
  }
  return settings.release.ir_codes[code]->divider;
}

uint32_t Config::get_ir_freq(uint8_t code) {
  if ((code > 0) && (code <= IR_RELEASE_CODES_SIZE)) {
    code--;   // Array starts at [0]
  } else {
    code = 0;
  }
  return settings.release.ir_codes[code]->freq;
}

uint8_t Config::get_ir_selected_code() {
  return settings.control.ir_selected_code;
}

String Config::get_ir_name(uint8_t code) {
  if ((code > 0) && (code <= IR_RELEASE_CODES_SIZE)) {
    code--;   // Array starts at [0]
  } else {
    code = 0;
  }
  return settings.release.ir_codes[code]->name;
}

rmt_item32_t *Config::get_ir_seq() {
  uint8_t code = settings.control.ir_selected_code;      // Attention code is in the range from 01...IR_RELEASE_CODES_SIZE

  if ((code > 0) && (code <= IR_RELEASE_CODES_SIZE)) {
    code--;   // Array starts at [0]
  } else {
    code = 0;
  }
  Serial.printf("IR send code=%u name=%s\n\r", code, settings.release.ir_codes[code]->name.c_str());
  return (rmt_item32_t *) (&settings.release.ir_codes[code]->ir_seq[0]);
}

void Config::set_cable_release() {
  uint8_t code = settings.control.cable_selected_code;      // Attention code is in the range from 01...CABLE_RELEASE_CODES_SIZE
  static uint8_t *testPtr;


  if ((code > 0) && (code < CABLE_RELEASE_CODES_SIZE)) {
    code--;   // Array starts at [0]
  } else {
    code = 0;
  }

  cable_release.set_seq((uint8_t *) &settings.release.cable_codes[code]->cable_seq[0]);
}

// The passwords are never sent, only their state:
// 0 = no password, 1 = password is set, 2 = default password is set
static uint8_t password_state(const String &password, const char *default_password) {
  if (password.length() == 0) {
    return 0;
  }
  return (password == default_password) ? 2 : 1;
}

void Config::get_csv_cfg_wifi(char *csv) {
  sprintf(csv, "WiFiCfg,%s,%u,%s,%u,%d,%d", 
          csv_encode(settings.wifi.ap_ssid).c_str(), 
          password_state(settings.wifi.ap_password, CONFIG_SCANNER_AP_PASSWORD),
          csv_encode(settings.wifi.sta_ssid).c_str(), 
          password_state(settings.wifi.sta_password, CONFIG_SCANNER_STA_PASSWORD),
          settings.wifi.ap,
          settings.wifi.sta);
}

// Password fields: empty = keep the current password, "=" = no password,
// "=text" = new password.
// Returns false and changes nothing if the data is not accepted.
bool Config::set_csv_cfg_wifi(char *csv) {
  char *fields[8];            // fields[0] = CMD not used here

  if (csv_split(csv, fields, 8) < 8) {
    Serial.println("setWiFiCfg: incomplete data ignored");
    return false;
  }

  config_wifi_t wifi = settings.wifi;
  String ap_ssid = csv_decode(fields[1]);
  String ap_password = csv_decode(fields[2]);
  String sta_ssid = csv_decode(fields[3]);
  String sta_password = csv_decode(fields[4]);

  // The access point does not start without SSID or with a password of 1...7
  // characters
  if (ap_ssid.length() > 0) {
    wifi.ap_ssid = ap_ssid;
  }
  if (ap_password.startsWith("=")) {
    wifi.ap_password = ap_password.substring(1);
    if ((wifi.ap_password.length() > 0) && (wifi.ap_password.length() < 8)) {
      return false;
    }
    // This password also protects the firmware update, therefore the current one
    // is needed to change it
    if ((wifi.ap_password != settings.wifi.ap_password) && (settings.wifi.ap_password.length() > 0) &&
        (csv_decode(fields[7]) != settings.wifi.ap_password)) {
      Serial.println("setWiFiCfg: wrong access point password");
      return false;
    }
  }

  wifi.ap = (strcmp(fields[5], "1") == 0);
  wifi.sta = (strcmp(fields[6], "1") == 0);

  // Station mode needs a SSID, without one keep the current network. The
  // network can be cleared if station mode is disabled.
  if ((sta_ssid.length() > 0) || !wifi.sta) {
    if (sta_password.startsWith("=")) {
      wifi.sta_password = sta_password.substring(1);
    } else if (sta_ssid != wifi.sta_ssid) {
      wifi.sta_password = "";     // Never use the password for another network
    }
    wifi.sta_ssid = sta_ssid;
  }
  settings.wifi = wifi;

  Serial.printf("ap_ssid = %s\n\r", settings.wifi.ap_ssid.c_str());
  Serial.printf("sta_ssid = %s\n\r", settings.wifi.sta_ssid.c_str());
  Serial.printf("ap = %u\n\r", settings.wifi.ap);
  Serial.printf("sta = %u\n\r", settings.wifi.sta);
  return true;
}

void Config::get_csv_cfg_scanner(char *csv) {
  sprintf(csv, "ScannerCfg,%u,%u,%u,%u,%d,%u,%d,%u", 
          settings.control.delay_slide_change,
          settings.control.time_slide_change_pulse,
          settings.control.delay_slide_scan, 
          settings.control.slides_to_scan,
          settings.control.ir,
          settings.control.ir_selected_code,
          settings.control.cable,
          settings.control.cable_selected_code);
}

void Config::set_csv_cfg_scanner(char *csv) {
  char *fields[9];            // fields[0] = CMD not used here
  config_control_t &control = settings.control;

  if (csv_split(csv, fields, 9) < 9) {
    Serial.println("setScanCfg: incomplete data ignored");
    return;
  }

  control.delay_slide_change = csv_number(fields[1], control.delay_slide_change);
  control.time_slide_change_pulse = csv_number(fields[2], control.time_slide_change_pulse);
  control.delay_slide_scan = csv_number(fields[3], control.delay_slide_scan);
  control.slides_to_scan = csv_number(fields[4], control.slides_to_scan);
  control.ir = (strcmp(fields[5], "1") == 0);
  control.ir_selected_code = csv_number(fields[6], control.ir_selected_code);
  control.cable = (strcmp(fields[7], "1") == 0);
  control.cable_selected_code = csv_number(fields[8], control.cable_selected_code);

  Serial.printf("delay_slide_change = %u\n\r", settings.control.delay_slide_change);
  Serial.printf("time_slide_change_pulse = %u\n\r", settings.control.time_slide_change_pulse);
  Serial.printf("delay_slide_scan = %u\n\r", settings.control.delay_slide_scan);
  Serial.printf("slides_to_scan = %u\n\r", settings.control.slides_to_scan);
  Serial.printf("ir = %u\n\r", settings.control.ir);
  Serial.printf("ir_selected_code = %u\n\r", settings.control.ir_selected_code);
  Serial.printf("cable = %u\n\r", settings.control.cable);
  Serial.printf("cable_selected_code = %u\n\r", settings.control.cable_selected_code);
}

void Config::get_csv_cable_release_names(char *csv, uint32_t bufferSize) {
  String tempStr = "getCableRelNames";

  for (uint8_t n = 0; n < CABLE_RELEASE_CODES_SIZE ; n++) {
    tempStr += "," + settings.release.cable_codes[n]->name;
  }
  tempStr.toCharArray(csv, bufferSize, 0);
}

void Config::get_csv_ir_release_names(char *csv, uint32_t bufferSize) {
  String tempStr = "getIrRelNames";
  
  for (uint8_t n = 0; n < IR_RELEASE_CODES_SIZE ; n++) {
    tempStr += "," + settings.release.ir_codes[n]->name;
  }
  tempStr.toCharArray(csv, bufferSize, 0);
}


