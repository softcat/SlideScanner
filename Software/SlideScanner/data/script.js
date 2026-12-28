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
let loadedValues = {};          // Form values as stored in the scanner
let pendingSlides = false;      // Waiting for the answer to setSlides
let networkTimer = null;
let passwordState = { ap: "0", sta: "0" };    // 0 = none, 1 = set, 2 = default
let setupSkipped = false;       // Do not open the setup page again
let setupDone = false;          // Setup is saved, the scanner restarts
let wifiSaved = false;          // The new WiFi settings are used after a restart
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
  // Load the settings again, the scanner may have been restarted. Entries which
  // are not saved yet are kept.
  if (!configLoaded || !hasUnsavedChanges()) {
    configLoaded = false;
    requestCableReleaseNames();
    requestIrReleaseNames();
    requestWiFiConfig();
    requestScannerConfig();
  }
  send("getCurrentSlide");
  send("getAutoScan");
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
  } else if (!setupDone) {      // The device has to change the network after the setup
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
  if (ws_connected) {
    send("getCurrentSlide");
    send("getAutoScan");
  }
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
      // Keep the entries if they were rejected, so that they can be corrected
      if (!pendingSave || !pendingSave.wifiFailed) { parseWiFiConfig(event.data); }
      break;

    case "ScannerCfg":
      console.log("SOCKET Event: ScannerCfg");
      let restart = pendingSave && pendingSave.restart;
      parseScannerConfig(event.data);
      storeLoadedValues(pendingSave && pendingSave.wifiFailed);
      let saved = checkSaved();
      configLoaded = true;
      updateSlidesCounter();
      if (saved && restart) { finishSetup(); }
      else { checkSetup(); }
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
      if (pendingSave) {
        if (readCSV(event.data)[1] === "WiFi") { pendingSave.wifiFailed = true; }
        else { pendingSave.failed = true; }
      }
      if (pendingSlides) {
        pendingSlides = false;
        showStatus("The scanner could not save the number of slides.", "error");
      }
      break;

    case "SlidesSaved":
      slidesSaved(event.data);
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
  document.getElementById("slides-counter").textContent = slideCurrent + " / " + (loadedValues["slides-to-scan"] || "-");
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
  setNetworkHint("Searching...");
  clearTimeout(networkTimer);
  networkTimer = setTimeout(setNetworkHint, 20000, "No answer, please search again");
}

// Deletes all networks and shows a text instead
function setNetworkHint(text) {
  let elem = document.getElementById("sta-network");

  elem.options.length = 0;
  elem.add(new Option(text, ""));
  fillSetupNetworks(text, []);
}

// Current values of all settings in the form
function formValues() {
  let ids = ["ap-ssid", "ap-pwd", "ap-open", "ap-enable", "sta-ssid", "sta-pwd", "sta-open", "sta-enable",
             "delay-slide-change", "time-slide-change-pulse", "delay-slide-scan", "slides-to-scan",
             "cable-selected-code", "ir-selected-code"];
  let values = {};

  ids.forEach(function(id) {
    let elem = document.getElementById(id);
    if (elem.type === "checkbox") { values[id] = elem.checked; }
    else if (elem.type === "number") { values[id] = Number(elem.value); }
    else { values[id] = elem.value; }
  });
  return values;
}

// The form now contains the values of the scanner, except for rejected WiFi settings
function storeLoadedValues(wifiRejected) {
  let values = formValues();

  if (wifiRejected) {
    Object.keys(values).filter((id) => /^(ap|sta)-/.test(id)).forEach((id) => values[id] = loadedValues[id]);
  }
  loadedValues = values;
}

function sameValues(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function hasUnsavedChanges() {
  return configLoaded && !sameValues(formValues(), loadedValues);
}

// Returns a message if a value can not be used, otherwise an empty string
function checkForm() {
  let numbers = {
    "delay-slide-change": "Slide Change Time",
    "time-slide-change-pulse": "Slide Change Pulse Time",
    "delay-slide-scan": "Scan Time",
    "slides-to-scan": "Slides to scan"
  };
  let values = formValues();

  for (let id in numbers) {
    let elem = document.getElementById(id);
    if (elem.value === "" || !elem.checkValidity()) {
      return `${numbers[id]} must be a number from ${elem.min} to ${elem.max}.`;
    }
  }
  if (values["time-slide-change-pulse"] >= values["delay-slide-change"]) {
    return "Slide Change Pulse Time must be shorter than Slide Change Time.";
  }
  if (values["ap-ssid"] === "") {
    return "The access point needs a SSID.";
  }
  if (values["ap-pwd"].length > 0 && values["ap-pwd"].length < 8) {
    return "The access point password needs at least 8 characters.";
  }
  if (passwordState.ap === "0" && !values["ap-open"] && values["ap-pwd"] === "") {
    return "Please enter a password for the access point.";
  }
  if (passwordState.ap !== "0" && passwordField("ap") !== "" && document.getElementById("ap-current").value === "") {
    return "Please enter the current access point password to change it." +
           (passwordState.ap === "2" ? " It is still the default password: filmolino" : "");
  }
  if (values["sta-enable"] && values["sta-ssid"] === "") {
    return "Station mode needs a SSID.";
  }
  if (values["sta-pwd"].length > 0 && values["sta-pwd"].length < 8) {
    return "The password of the network needs at least 8 characters.";
  }
  if (values["sta-enable"] && !values["sta-open"] && values["sta-pwd"] === "" &&
      (passwordState.sta === "0" || values["sta-ssid"] !== loadedValues["sta-ssid"])) {
    return "Please enter the password of the network.";
  }
  return "";
}

function btnSaveConfig() {
  if (!ws_connected || !configLoaded) {
    showStatus("No connection to the scanner, the settings were NOT saved.", "error");
    return;
  }
  if (pendingSave) { return; }

  let problem = checkForm();
  if (problem) {
    showStatus("Not saved. " + problem, "error");
    return;
  }

  showStatus("Saving...");
  pendingSave = {
    // Passwords are not sent back by the scanner
    values: Object.assign(formValues(), { "ap-pwd": "", "sta-pwd": "" }),
    failed: false,
    wifiFailed: false,
    timer: setTimeout(finishSave, SAVE_TIMEOUT_MS, "No answer from the scanner. Please check the settings and save again.", "error")
  };
  sendWiFiConfig();
  sendScannerConfig();
  sendSaveConfig();
  requestWiFiConfig();        // Re-read saved config
  requestScannerConfig();     // The answer calls checkSaved()
}

// Compares the settings read back from the scanner with the entered ones, returns
// true if they were saved
function checkSaved() {
  if (!pendingSave) { return false; }

  if (pendingSave.failed) {
    finishSave("The scanner could not save the settings.", "error");
  } else if (pendingSave.wifiFailed) {
    finishSave("The WiFi settings were NOT changed. If you want to change the access point password, please check the current one.", "error");
  } else if (!sameValues(pendingSave.values, formValues())) {
    finishSave("Saved, but the scanner did not accept all values. Please check the settings.", "error");
  } else {
    wifiSaved = true;
    finishSave("Saved. WiFi changes are active after a reboot.", "ok");
    return true;
  }
  return false;
}

function finishSave(text, type) {
  clearTimeout(pendingSave.timer);
  pendingSave = null;
  showStatus(text, type);
}

function btnRestartSystem() {
  if (!confirm(hasUnsavedChanges() ? "Reboot without saving your changes?" : "Reboot the scanner?")) { return; }
  if (send("restartSystem")) { waitForRestart(); }
}

// The scanner restarts without closing the connection
function waitForRestart() {
  configLoaded = false;       // Load the settings again after the restart
  wifiSaved = false;
  connectionLost();
  showStatus("The scanner restarts. If its WiFi settings have changed, connect to the new network.");
}

function btnPowerOff() {
  if (!confirm("Switch off the scanner?")) { return; }
  if (!send("powerOff")) { return; }
  poweredOff = true;
  connectionLost();           // Do not wait, the scanner may not answer anymore
  setPowerButton("off");
}


function btnDeleteConfig() {
  if (!confirm("Reset ALL settings including WiFi to the defaults and reboot? The scanner then opens its own access point.")) { return; }
  if (send("deleteConfig") && send("restartSystem")) { waitForRestart(); }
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
  if (!configLoaded) { return; }
  document.getElementById("max-slides").value = loadedValues["slides-to-scan"];
  document.getElementById("dialog-slides").showModal();
}

function btnSlidesCancel() {
  console.log("Slides CANCEL clicked");
  let dialog = document.getElementById("dialog-slides");
  dialog.close();
}

function btnSlidesSave() {
  let elem = document.getElementById("max-slides");
  let val = Math.round(Number(elem.value));

  val = Math.min(Math.max(val, Number(elem.min)), Number(elem.max));
  pendingSlides = send("setSlides," + val);
  document.getElementById("dialog-slides").close();
}

// Only the number of slides was saved, other changes in the form are kept
function slidesSaved(payload) {
  let val = Number(readCSV(payload)[1]);

  pendingSlides = false;
  document.getElementById("slides-to-scan").value = val;
  loadedValues["slides-to-scan"] = val;
  updateSlidesCounter();
  showStatus("Number of slides saved.", "ok");
}


function staNetworkChanged() {
  let elem = document.getElementById("sta-network");

  if (elem.value !== "") {    // First entry is only a hint
    document.getElementById("sta-ssid").value = elem.options[elem.selectedIndex].textContent;
    document.getElementById("sta-enable").checked = true;
    document.getElementById("ap-enable").checked = false;
  }
}


// ---------------------
// ---- WiFi CONFIG ----
// ---------------------
function requestWiFiConfig() {
  // Send socket get command
  send("getWiFiCfg");
}

function parseWiFiConfig(payload) {
  let data = readCSV(payload);

  document.getElementById("ap-ssid").value = data[1];
  document.getElementById("sta-ssid").value = data[3];
  document.getElementById("ap-enable").checked = data[5] !== "0";
  document.getElementById("sta-enable").checked = data[6] !== "0";
  document.getElementById("ap-current").value = "";
  showDefaultPassword(data[2] === "2");
  showPasswordState("ap", data[2]);
  showPasswordState("sta", data[4]);
}

function showDefaultPassword(active) {
  document.getElementById("default-password-warning").style.display = active ? "" : "none";
  document.getElementById("ap-default-hint").style.display = active ? "" : "none";
  document.getElementById("ap-current").placeholder = active ? "Default password: filmolino" : "";
}

// The scanner only sends if there is a password, not the password itself
function showPasswordState(network, state) {
  let elem = document.getElementById(network + "-pwd");

  passwordState[network] = state;
  elem.value = "";
  elem.placeholder = (state === "1" || network === "ap" && state === "2") ? "Saved, leave empty to keep it" : "";
  document.getElementById(network + "-open").checked = state === "0" && document.getElementById(network + "-ssid").value !== "";
  openNetworkChanged(network);
}

function openNetworkChanged(network) {
  let elem = document.getElementById(network + "-pwd");

  elem.disabled = document.getElementById(network + "-open").checked;
  if (elem.disabled) { elem.value = ""; }
}

// Empty = keep the password, "=" = no password, "=text" = new password
function passwordField(network) {
  let password = document.getElementById(network + "-pwd").value;

  if (document.getElementById(network + "-open").checked) {
    return passwordState[network] === "0" ? "" : "=";
  }
  return password === "" ? "" : "=" + password;
}

function sendWiFiConfig() {
  let fields = [
    document.getElementById("ap-ssid").value,
    passwordField("ap"),
    document.getElementById("sta-ssid").value,
    passwordField("sta"),
    document.getElementById("ap-enable").checked ? "1" : "0",
    document.getElementById("sta-enable").checked ? "1" : "0",
    document.getElementById("ap-current").value
  ];

  send("setWiFiCfg," + fields.map(escapeString).join(","));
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

  selectCode("ir-selected-code", data[5] === "1" ? data[6] : "0");
  selectCode("cable-selected-code", data[7] === "1" ? data[8] : "0");

  updateSlidesCounter();
 
}

function selectCode(id, code) {
  let elem = document.getElementById(id);

  elem.value = code;
  if (elem.selectedIndex < 0) { elem.value = "0"; }     // Not used code
}

// Returns "enabled,code"
function codeFields(id) {
  let code = document.getElementById(id).value;

  return code === "0" ? "0,1" : "1," + code;
}

// Fills a list with the names of the release codes, "Empty" codes are not shown
function fillCodeList(id, payload) {
  let elem = document.getElementById(id);
  let data = readCSV(payload);

  elem.options.length = 0;
  elem.add(new Option("OFF", "0"));
  for (let n = 1; n < data.length; n++) {
    if (data[n] !== "Empty") { elem.add(new Option(data[n], n)); }
  }
}

function sendScannerConfig() {
  let csv = escapeString(document.getElementById("delay-slide-change").value) + ",";
  csv += escapeString(document.getElementById("time-slide-change-pulse").value) + ",";
  csv += escapeString(document.getElementById("delay-slide-scan").value) + ",";
  csv += escapeString(document.getElementById("slides-to-scan").value) + ",";
  
  csv += codeFields("ir-selected-code") + ",";
  csv += codeFields("cable-selected-code");
  console.log(`send csv = ${csv}`);
  send("setScanCfg" + "," + csv);

}


function requestCableReleaseNames() {
  send("getCableRelNames");
}


function parseCableReleaseNames(payload) {
  fillCodeList("cable-selected-code", payload);
}


function requestIrReleaseNames() {
  send("getIrRelNames");
}


function parseIrReleaseNames(payload) {
  fillCodeList("ir-selected-code", payload);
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
  let elem = document.getElementById("sta-network");
  let data = readCSV(payload);
  let count = Number(data[1]);

  clearTimeout(networkTimer);
  setNetworkHint(count > 0 ? "Select network..." : "No networks found");
  for (let n = 0; n < count; n++) {
    elem.add(new Option(data[2 + n * 2], n));
  }
  fillSetupNetworks(elem.options[0].text, Array.from(elem.options).slice(1).map((option) => option.text));
}


// Encodes "," and "%" as %2C and %25, so that text can be used as a CSV field
function escapeString(string) {
  return string.replace(/[%,]/g, (char) => encodeURIComponent(char));
}


function readCSV(csv) {
  return csv.split(",").map((field) => decodeURIComponent(field));
}


function switchMenu(evt) {
  evt.preventDefault();
  if (document.getElementById("setup").style.display !== "none") {
    setupSkipped = true;
    showPage("control");
  } else {
    showPage(document.getElementById("control").style.display === "none" ? "control" : "config");
  }
}

function showPage(page) {
  const titles = { control: "Scan", config: "Config", setup: "Setup" };
  const links = { control: "Config", config: "Scan", setup: "Skip" };

  for (let id in titles) {
    document.getElementById(id).style.display = (id === page) ? "block" : "none";
  }
  document.getElementById("header-title").textContent = titles[page];
  document.getElementById("menu-link").textContent = links[page];
}


// ---------------
// ---- SETUP ----
// ---------------
// Called when the settings were loaded. A new or reset scanner still uses the
// default password, then start with the setup.
function checkSetup() {
  let failed = !wifiSaved && window.location.hostname === "192.168.4.1" && loadedValues["sta-enable"];

  document.getElementById("wifi-failed-ssid").textContent = loadedValues["sta-ssid"];
  document.getElementById("wifi-failed-warning").style.display = (failed && passwordState.ap !== "2") ? "" : "none";

  if (setupDone && !wifiSaved) {      // Connected again after the restart
    setupDone = false;
    showPage("control");
  }
  if (passwordState.ap === "2" && !setupSkipped && document.getElementById("control").style.display !== "none") {
    openSetup();
  }
}

function openSetup(event) {
  if (event) { event.preventDefault(); }
  document.getElementById("setup-form").style.display = "";
  document.getElementById("setup-done").style.display = "none";
  document.getElementById("setup-ap-pwd-row").style.display = (passwordState.ap === "2") ? "" : "none";
  showPage("setup");
  fillSetupNetworks("Select network...", []);
  btnFindNetworks();
}

function fillSetupNetworks(hint, names) {
  let elem = document.getElementById("setup-network");
  let selected = elem.value;

  elem.options.length = 0;
  elem.add(new Option(hint, ""));
  if (loadedValues["sta-enable"]) {
    elem.add(new Option("Keep " + loadedValues["sta-ssid"], "keep"));
  }
  names.forEach((name) => elem.add(new Option(name, "ssid:" + name)));
  elem.add(new Option("Other network...", "other"));
  elem.add(new Option("None, only use the scanner's own WiFi", "none"));
  elem.value = selected;
  if (elem.selectedIndex < 0) { elem.value = ""; }
  setupNetworkChanged();
}

function setupNetworkChanged() {
  let network = document.getElementById("setup-network").value;

  document.getElementById("setup-ssid-row").style.display = (network === "other") ? "" : "none";
  document.getElementById("setup-pwd-row").style.display = (network === "other" || network.startsWith("ssid:")) ? "" : "none";
}

// Puts the entries into the form of the config page and saves it
function saveSetup(event) {
  let network = document.getElementById("setup-network").value;
  let ssid = network === "other" ? document.getElementById("setup-ssid").value : network.substring(5);
  let password = document.getElementById("setup-pwd").value;
  let apPassword = document.getElementById("setup-ap-pwd").value;
  let newNetwork = network === "other" || network.startsWith("ssid:");
  let problem = "";

  event.preventDefault();
  if (pendingSave) { return; }

  if (network === "") { problem = "Please select a WiFi."; }
  else if (newNetwork && ssid === "") { problem = "Please enter the name of the WiFi."; }
  else if (newNetwork && password !== "" && password.length < 8) { problem = "The password of the WiFi needs at least 8 characters."; }
  else if (passwordState.ap === "2" && apPassword.length < 8) { problem = "The new scanner password needs at least 8 characters."; }
  else if (passwordState.ap === "2" && apPassword === "filmolino") { problem = "Please choose another scanner password, this is the default one."; }
  if (problem) {
    showStatus(problem, "error");
    return;
  }
  if (newNetwork && password === "" && !confirm("Is " + ssid + " an open WiFi without password?")) { return; }

  if (newNetwork) {
    document.getElementById("sta-ssid").value = ssid;
    document.getElementById("sta-open").checked = password === "";
    openNetworkChanged("sta");
    document.getElementById("sta-pwd").value = password;
  }
  document.getElementById("sta-enable").checked = network !== "none";
  document.getElementById("ap-enable").checked = network === "none";
  if (passwordState.ap === "2") {
    document.getElementById("ap-open").checked = false;
    openNetworkChanged("ap");
    document.getElementById("ap-pwd").value = apPassword;
    document.getElementById("ap-current").value = "filmolino";
  }
  btnSaveConfig();
  if (pendingSave) { pendingSave.restart = true; }
}

// The settings are saved, restart and explain how to reach the scanner
function finishSetup() {
  let station = document.getElementById("sta-enable").checked;

  document.getElementById("setup-done-ssid").textContent = document.getElementById("sta-ssid").value;
  document.querySelectorAll(".setup-done-ap").forEach((elem) => elem.textContent = document.getElementById("ap-ssid").value);
  document.getElementById("setup-done-station").style.display = station ? "" : "none";
  document.getElementById("setup-done-ap").style.display = station ? "none" : "";
  document.getElementById("setup-pwd").value = "";
  document.getElementById("setup-ap-pwd").value = "";
  document.getElementById("setup-form").style.display = "none";
  document.getElementById("setup-done").style.display = "";
  setupDone = true;
  if (send("restartSystem")) {
    waitForRestart();
    showStatus("");
  }
}
