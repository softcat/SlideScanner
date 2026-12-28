// Variables
let slideCurrent = 0;

// LOAD Event
window.addEventListener("load", function(event) {
  connect();
  setInterval(checkConnection, CONNECTION_CHECK_MS);
});


// Websocket
const RECONNECT_DELAY_MS = 2000;
const CONNECTION_CHECK_MS = 5000;
const SAVE_TIMEOUT_MS = 5000;

let ws_connected = false;
let ws_path = "ws://" + window.location.hostname + "/ws";
let socket = null;
let reconnectTimer = null;
let unansweredChecks = 0;
let poweredOff = false;
let configLoaded = false;       // The form contains the values of the scanner
let pendingSave = null;         // Form values and timer while a save is running

function connect() {
  clearTimeout(reconnectTimer);
  unansweredChecks = 0;
  socket = new WebSocket(ws_path);
  socket.onopen = socketOpen;
  socket.onmessage = socketMessage;
  socket.onclose = connectionLost;    // Also called after an error
}

function socketOpen() {
  console.log("Websocket connection established [open]");
  ws_connected = true;
  setLinkIcon("connected");
  showStatus("");
  if (!configLoaded) {                // Do not overwrite entries after a reconnect
    document.getElementById("cable-selected-code").options.length = 0;
    document.getElementById("ir-selected-code").options.length = 0;
    requestCableReleaseNames();
    requestIrReleaseNames();
    requestWiFiConfig();
    requestScannerConfig();
  }
}

function connectionLost() {
  console.log("[close] Connection lost");
  // The old socket may need a long time to close, ignore its events
  socket.onopen = socket.onmessage = socket.onclose = null;
  socket.close();
  ws_connected = false;
  setLinkIcon("disconnected");
  if (poweredOff) { return; }

  if (pendingSave) {
    finishSave("Connection lost while saving. Please check the settings and save again.", "error");
  } else {
    showStatus("No connection to the scanner, reconnecting...", "error");
  }
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS);
}

// A restarted scanner does not close the connection. Therefore request
// something regularly, every message resets the counter.
function checkConnection() {
  if (!ws_connected && socket.readyState !== WebSocket.CONNECTING) { return; }
  if (unansweredChecks >= 2) {
    connectionLost();
    return;
  }
  unansweredChecks++;
  if (ws_connected) { send("getCurrentSlide"); }
}

// Returns false if there is no connection
function send(payload) {
  if (!socket || socket.readyState !== WebSocket.OPEN) {
    showStatus("No connection to the scanner, nothing was sent.", "error");
    return false;
  }
  socket.send(payload);
  return true;
}

let statusTimer = null;

function showStatus(text, type) {
  let elem = document.getElementById("status");

  clearTimeout(statusTimer);
  elem.textContent = text;
  elem.className = type || "";
  if (type === "ok") {
    statusTimer = setTimeout(showStatus, 6000, "");
  }
}

function socketMessage(event) {
  unansweredChecks = 0;
  console.log(`[message] Data received from server: ${event.data}`);
  let id = event.data.substr(0, event.data.indexOf(","));
  switch (id) {
    case "WiFiCfg":
      console.log("SOCKET Event: WiFiCfg");
      parseWiFiConfig(event.data);
      break;

    case "ScannerCfg":
      console.log("SOCKET Event: ScannerCfg");
      parseScannerConfig(event.data);
      configLoaded = true;
      checkSaved();
      break;

    case "getCableRelNames":
      console.log("SOCKET Event: getCableRelNames");
      parseCableReleaseNames(event.data);
      break;

    case "getIrRelNames":
      console.log("SOCKET Event: getIrRelNames");
      parseIrReleaseNames(event.data);
      break;
  
    case "CurrentSlide":
      console.log("SOCKET Event: CurrentSlide");
      parseCurrentSlide(event.data);
      break;

    case "AutoScan":
      console.log("SOCKET Event: AutoScan");
      parseAutoScan(event.data);
      break;
      
    case "NetworksFound":
      console.log("SOCKET Event: NetworksFound");
      console.log(event.data);
      parseNetworksFound(event.data);
      break;

    case "ERROR":
      console.log("SOCKET Event: Error");
      if (pendingSave) { pendingSave.failed = true; }
      break;

    case "OK":
      console.log("SOCKET Event: Last Command OK");
      break;

    default:
      console.log("SOCKET Event: DEFAULT (error)!");
      break;
  }
}


function setLinkIcon(state) {
  let elem = document.getElementById("link-icon");

  if (state === "connected") {
    elem.classList.remove("filter-inactive");
    elem.classList.add("filter-active");
  } else if (state === "disconnected") {
    elem.classList.remove("filter-active");
    elem.classList.add("filter-inactive");
  }
}

function setPowerButton(state) {
  let elem = document.getElementById("power-button");

  if (state === "on") {
    elem.classList.remove("filter-inactive");
    elem.classList.add("filter-active");
  } else if (state === "off") {
    elem.classList.remove("filter-active");
    elem.classList.add("filter-inactive");
  }
}

function updateSlidesCounter() {
  console.log(`Update Slides Counter`);
  console.log(document.getElementById('max-slides').value);
  document.getElementById("slides-counter").innerHTML = slideCurrent + " / " + document.getElementById('slides-to-scan').value;
}


function btnPressed(payload) {
  if (payload !== "") {
    console.log(`send socket Data payload = ${payload}`);
    send(payload);
  }
}

function btnReset() {
  send("setCurrentSlide,0");
}

function btnFindNetworks() {
  if (!send("findNetworks")) { return; }
  let elem = document.getElementById("sta-network");     // Delete all current entries
  while (elem.options.length > 0) {
    elem.remove(0);
  }
}

// Current values of all settings in the form
function formValues() {
  let ids = ["ap-ssid", "ap-pwd", "ap-enable", "sta-ssid", "sta-pwd", "sta-enable",
             "delay-slide-change", "time-slide-change-pulse", "delay-slide-scan", "slides-to-scan",
             "cable-selected-code", "ir-selected-code"];

  return ids.map(function(id) {
    let elem = document.getElementById(id);
    if (elem.type === "checkbox") { return elem.checked; }
    if (elem.type === "number") { return Number(elem.value); }
    return elem.value;
  }).join("\n");
}

function btnSaveConfig() {
  if (!ws_connected || !configLoaded) {
    showStatus("No connection to the scanner, the settings were NOT saved.", "error");
    return;
  }
  if (pendingSave) { return; }

  showStatus("Saving...");
  pendingSave = {
    values: formValues(),
    failed: false,
    timer: setTimeout(finishSave, SAVE_TIMEOUT_MS, "No answer from the scanner. Please check the settings and save again.", "error")
  };
  sendWiFiConfig();
  sendScannerConfig();
  sendSaveConfig();
  requestWiFiConfig();        // Re-read saved config
  requestScannerConfig();     // The answer calls checkSaved()
}

// Compares the settings read back from the scanner with the entered ones
function checkSaved() {
  if (!pendingSave) { return; }

  if (pendingSave.failed) {
    finishSave("The scanner could not save the settings.", "error");
  } else if (pendingSave.values !== formValues()) {
    finishSave("Saved, but the scanner did not accept all values. Please check the settings.", "error");
  } else {
    finishSave("Saved. WiFi changes are active after a reboot.", "ok");
  }
}

function finishSave(text, type) {
  clearTimeout(pendingSave.timer);
  pendingSave = null;
  showStatus(text, type);
}

function btnRestartSystem() {
  send("restartSystem");
}

function btnPowerOff() {
  if (!send("powerOff")) { return; }
  poweredOff = true;
  connectionLost();           // Do not wait, the scanner may not answer anymore
  setPowerButton("off");
}


function btnDeleteConfig() {
  send("deleteConfig");
}


function wifiModeChanged(chkBox) {
  var APchkBox = document.getElementById("ap-enable");
  var STAchkBox = document.getElementById("sta-enable");

  if (chkBox.id == "ap-enable") {
    STAchkBox.checked = false;
  } else if (chkBox.id == "sta-enable") {
    APchkBox.checked = false;
  }
}


function clickSlides() {
  console.log("Slides clicked");
  let dialog = document.getElementById("dialog-slides");
  document.getElementById("max-slides").value = document.getElementById("slides-to-scan").value;
  dialog.showModal();
}

function btnSlidesCancel() {
  console.log("Slides CANCEL clicked");
  let dialog = document.getElementById("dialog-slides");
  dialog.close();
}

function btnSlidesSave() {
  let val = document.getElementById('max-slides').value;

  console.log(`updateMaxSlides to ${val}`);
  if (val > 100) { val = 100; }
  else if (val < 1) { val = 1; }
  console.log("M" + val);
  document.getElementById("slides-to-scan").value = val;
  sendScannerConfig();
  updateSlidesCounter();
  document.getElementById("dialog-slides").close();
}


function staNetworkChanged() {
  let elem = document.getElementById("sta-network");
  document.getElementById("sta-ssid").value = elem.options[elem.selectedIndex].innerHTML;
}


// ---------------------
// ---- WiFi CONFIG ----
// ---------------------
function requestWiFiConfig() {
  // Send socket get command
  send("getWiFiCfg");
}

function parseWiFiConfig(payload) {
  let data = [];

  data = readCSV(payload);
  document.getElementById("ap-ssid").value = data[1];
  document.getElementById("ap-pwd").value = data[2];
  document.getElementById("sta-ssid").value = data[3];
  document.getElementById("sta-pwd").value = data[4];
  data[5] === "0" ? document.getElementById("ap-enable").checked = false : document.getElementById("ap-enable").checked = true;
  data[6] === "0" ? document.getElementById("sta-enable").checked = false : document.getElementById("sta-enable").checked = true;
}

function sendWiFiConfig() {
  let csv = escapeString(document.getElementById("ap-ssid").value) + ",";
  csv += escapeString(document.getElementById("ap-pwd").value) + ",";
  csv += escapeString(document.getElementById("sta-ssid").value) + ",";
  csv += escapeString(document.getElementById("sta-pwd").value) + ",";
  document.getElementById("ap-enable").checked === false ? csv += "0" : csv += "1";
  csv += ",";
  document.getElementById("sta-enable").checked === false ? csv += "0" : csv += "1";
  console.log(`send csv = ${csv}`);
  send("setWiFiCfg" + "," + csv);
}


// ------------------------
// ---- Scanner CONFIG ----
// ------------------------
function requestScannerConfig() {
  send("getScanCfg");
}

function parseScannerConfig(payload) {
  let data = [];

  data = readCSV(payload);
  document.getElementById("delay-slide-change").value = data[1];
  document.getElementById("time-slide-change-pulse").value = data[2];
  document.getElementById("delay-slide-scan").value = data[3];
  document.getElementById("slides-to-scan").value = data[4];

  let elementIr = document.getElementById("ir-selected-code");
  if (data[5] === "1") {
    elementIr.selectedIndex = data[6];
  } else {
    elementIr.selectedIndex = 0;
  }

  let elementCable = document.getElementById("cable-selected-code");
  if (data[7] === "1") {
    elementCable.selectedIndex = data[8];
  } else {
    elementCable.selectedIndex = 0;
  }

  updateSlidesCounter();
 
}

function sendScannerConfig() {
  let csv = escapeString(document.getElementById("delay-slide-change").value) + ",";
  csv += escapeString(document.getElementById("time-slide-change-pulse").value) + ",";
  csv += escapeString(document.getElementById("delay-slide-scan").value) + ",";
  csv += escapeString(document.getElementById("slides-to-scan").value) + ",";
  
  let element = document.getElementById("ir-selected-code");
  if (element.selectedIndex === 0) {
    csv += "0,";
    csv += "1,";
  } else {
    csv += "1,";
    csv += element.selectedIndex.toString() + ',';
  }

  element = document.getElementById("cable-selected-code");
  if (element.selectedIndex === 0) {
    csv += "0,";
    csv += "1,";
  } else {
    csv += "1,";
    csv += element.selectedIndex.toString();
  }
  console.log(`send csv = ${csv}`);
  send("setScanCfg" + "," + csv);

}


function requestCableReleaseNames() {
  send("getCableRelNames");
}


function parseCableReleaseNames(payload) {
  let data = [];
  let option = document.createElement("option");  


  console.log(`payload =`);
  console.log(payload);


  data = readCSV(payload);

  option.text = "OFF";
  option.value = "0";
  document.getElementById("cable-selected-code").add(option.cloneNode(true));

  for (n = 1; n < 33; n++) {
    option.innerHTML = data[n];
    option.value = n;
    document.getElementById("cable-selected-code").add(option.cloneNode(true));
  }
}


function requestIrReleaseNames() {
  send("getIrRelNames");
}


function parseIrReleaseNames(payload) {
  let data = [];
  let option = document.createElement("option");  

  console.log(`payload =`);
  console.log(payload);

  data = readCSV(payload);

  option.text = "OFF";
  option.value = "0";
  document.getElementById("ir-selected-code").add(option.cloneNode(true));

  for (n = 1; n < 33; n++) {
    option.innerHTML = data[n];
    option.value = n;
    document.getElementById("ir-selected-code").add(option.cloneNode(true));
  }
}


function sendSaveConfig() {
  send("saveConfig");
}


function parseCurrentSlide(payload) {
  let data = [];

  data = readCSV(payload);
  slideCurrent = data[1];
  updateSlidesCounter();
}


function parseAutoScan(payload) {
  let data = [];
  let elem = document.getElementById("btn-start-stop");

  data = readCSV(payload);
  if (data[1] === "1") {
    console.log(`parseAutoScan ===1`);
    elem.classList.add("auto-scan-bg-color");
  } else if (data[1] === "0") {
    console.log(`parseAutoScan data1 ===0`);
    elem.classList.remove("auto-scan-bg-color");
  }
}


function parseNetworksFound(payload) {
  let data = [];
  let elem = document.getElementById("sta-network");
  let option = document.createElement("option");  
  
  data = readCSV(payload);

  option.innerHTML = n;
  option.value = n;
  if (data[1]) {
    for (let n = 0; n < data[1]; n++) {
      option.innerHTML = data[2 + n * 2];
      option.value = n;
      elem.add(option.cloneNode(true));
    }
  } else {
    option.innerHTML = "None";
    option.value = 0;
  }
}


function escapeString(string) {
  let data = "";

  for (let n = 0; n < string.length; n++) {
    char = string.charAt(n);
    data += char;
    if (char === ",") { data+= ","; }
  }
  return data;
}


function readCSV(csv) {
  let string = "";
  let end = false;
  let data = [];

  for (let pos = 0; pos < csv.length; pos++) {
    let char = csv.charAt(pos);

    if (char !== ",") {
      string += char;
    }
    else if (csv.charAt(pos + 1) === ",") {
      while (csv.charAt(pos + 1) === ",") {
        string += char;
        pos++;
      }
    }
    else {
      end = true;
    }
    
    if (end || pos === (csv.length - 1)) {
      data.push(string);
      string = "";
      end = false;      
    }
  }
  return data;
}


function switchMenu(evt) {
  let control = document.getElementById("control");
  let config = document.getElementById("config");
  let title = document.getElementById("header-title");
  let menu = document.getElementById("menu-link");
 
  evt.preventDefault();
  if (control.style.display === "none") {
    // Show Control Menu
    control.style.display = "block";
    config.style.display = "none";
    title.innerHTML = "Scan";
    menu.innerHTML = "Config";
  }
  else {
    // Show Config Menu
    control.style.display = "none";
    config.style.display = "block";
    title.innerHTML = "Config";
    menu.innerHTML = "Scan";
  }
}

