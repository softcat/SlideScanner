#ifndef __WIFI_MANAGER_H
#define __WIFI_MANAGER_H

#define WIFI_MANAGER_STA_MAXIMUM_RETRY          5 
#define WIFI_MANAGER_SCAN_MAX_AP                15
#define WIFI_MANAGER_STA_CONNECTION_TIMEOUT_MS  5000
#define WIFI_MANAGER_SCAN_TIMEOUT_MS            20000
#define WIFI_MANAGER_STA_LOST_TIMEOUT_MS        60000     // Start own AP after this time without connection
#define WIFI_MANAGER_STA_RETRY_INTERVAL_MS      60000     // Pause between two attempts while the own AP is active
#define WIFI_MANAGER_STA_RETRY_TIMEOUT_MS       10000     // Duration of an attempt

typedef enum {
  WIFIMANAGER_MODE_NONE,
  WIFIMANAGER_MODE_AP,
  WIFIMANAGER_MODE_STA,
} wifimanager_mode_t;

class WiFiManager {
  public:
    void begin();
    String getOwnIP();
    wifimanager_mode_t getMode();
    void scan_networks();
    void start_AP();
    bool start_STA();
    void loop();
    void check_connection();

  private:
   config_wifi_t wset;
   bool scan_active = false;
   volatile bool retry_active = false;
   uint32_t last_connected = 0;
   uint32_t last_retry = 0;
   uint32_t scan_started = 0;
   wifimanager_mode_t wifi_mode = WIFIMANAGER_MODE_NONE;
};

#endif
