// ==========================================
// 1. FIREBASE CONFIGURATION
// ==========================================
const firebaseConfig = {
  apiKey: "AIzaSyCZKzdMSnGn9Cnw9QkzzDLTaCl_9uPDvf8",
  authDomain: "farmjadu-329af.firebaseapp.com",
  databaseURL: "https://farmjadu-329af-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "farmjadu-329af",
  storageBucket: "farmjadu-329af.firebasestorage.app",
  messagingSenderId: "353997092031",
  appId: "1:353997092031:web:799de4298ad1a745f3c20a",
  measurementId: "G-Q1FBFKLK7V"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const database = firebase.database();

// ==========================================
// 2. GLOBAL VARIABLES
// ==========================================
let currentUserData = { role: null, activeDevice: null, activePump: null };
let isMqttConnected = false;
let currentRawData = {};
let lastCommand = "";

let deviceSettings = {
    sensors: [
        { air: 30000, water: 10000 },
        { air: 30000, water: 10000 },
        { air: 30000, water: 10000 },
        { air: 30000, water: 10000 }
    ],
    thresholds: { min: 20, max: 80 },
    activeSensors: [true, true, true, true] 
};

// MQTT Credentials
const mqttHost = "78dfe086631c432fbd65eba9208b3539.s1.eu.hivemq.cloud";
const mqttPort = 8884;
const mqttUser = "FarmJADU";
const mqttPass = "Startup@123";
let mqttClientId = "FarmJADU_Web_" + Math.random().toString(16).substr(2, 8);


// ==========================================
// 3. AUTHENTICATION & RBAC LOGIC
// ==========================================
function togglePasswordVisibility() {
    const pwdInput = document.getElementById("passwordInput");
    const toggleIcon = document.getElementById("togglePassword");
    
    if (pwdInput.type === "password") {
        pwdInput.type = "text"; 
        toggleIcon.classList.remove("fa-eye");
        toggleIcon.classList.add("fa-eye-slash"); 
    } else {
        pwdInput.type = "password"; 
        toggleIcon.classList.remove("fa-eye-slash");
        toggleIcon.classList.add("fa-eye"); 
    }
}

function login() {
    const email = document.getElementById("emailInput").value;
    const pass = document.getElementById("passwordInput").value;
    showError("");
    auth.signInWithEmailAndPassword(email, pass).catch(e => showError(e.message));
}

function signup() {
    const email = document.getElementById("emailInput").value;
    const pass = document.getElementById("passwordInput").value;
    showError("");

    auth.createUserWithEmailAndPassword(email, pass)
        .then((userCredential) => {
            const uid = userCredential.user.uid;
            database.ref('users/' + uid).set({
                email: email,
                role: 'user',
                devices: { "DEMO_DEVICE_123": true }
            });
        })
        .catch(e => showError(e.message));
}

function logout() {
    auth.signOut().then(() => {
        if (window.mqttClient) window.mqttClient.disconnect();
        isMqttConnected = false;
        currentUserData = { role: null, activeDevice: null, activePump: null };
    });
}

function showError(msg) {
    const box = document.getElementById("authError");
    box.innerText = msg;
    box.style.display = msg ? "block" : "none";
}

// 🟢 FIX 1: Admin gets control, User gets locked out
function applyRolePermissions() {
    const isStandardUser = (currentUserData.role === 'user');

    document.getElementById("userMin").disabled = isStandardUser;
    document.getElementById("userMax").disabled = isStandardUser;
    document.getElementById("userSaveBtn").disabled = isStandardUser;
    for(let i=0; i<4; i++) {
        document.getElementById("chk" + i).disabled = isStandardUser;
    }

    const saveBtn = document.getElementById("userSaveBtn");
    if (isStandardUser) {
        saveBtn.innerText = "🔒 Read-Only (Admin Access Only)";
        saveBtn.style.opacity = "0.5";
        saveBtn.style.cursor = "not-allowed";
        saveBtn.style.background = "#95a5a6"; 
    } else {
        saveBtn.innerText = "Save Settings to Cloud";
        saveBtn.style.opacity = "1";
        saveBtn.style.cursor = "pointer";
        saveBtn.style.background = "var(--accent)"; 
    }
}

auth.onAuthStateChanged((user) => {
    if (user) {
        document.getElementById("userEmailDisplay").innerText = user.email;
        document.getElementById("logoutBtn").style.display = "inline-block";

        database.ref('users/' + user.uid).once('value').then((snapshot) => {
            const data = snapshot.val() || { role: 'user' };
            currentUserData.role = data.role;

            const badge = document.getElementById("userRoleBadge");
            badge.innerText = data.role;
            badge.style.display = "inline-block";

            applyRolePermissions(); 

            if (data.role === 'admin' || data.role === 'super_admin') {
                document.getElementById("adminNav").style.display = "flex";
                document.getElementById("userDeviceSelect").style.display = "none";
                loadAllDevicesForAdmin();
                switchView('installerPage');
            } else {
                document.getElementById("adminNav").style.display = "none";
                const userDropdown = document.getElementById("userDeviceSelect");

                if (data.devices) {
                    userDropdown.style.display = "inline-block";
                    userDropdown.innerHTML = ''; 

                    let firstDevice = null;
                    for (const deviceId in data.devices) {
                        if (!firstDevice) firstDevice = deviceId;
                        let opt = document.createElement('option');
                        opt.value = deviceId;
                        opt.innerHTML = "Farm ID: " + deviceId;
                        userDropdown.appendChild(opt);
                    }

                    currentUserData.activeDevice = firstDevice;
                    loadDeviceDataFromCloud(firstDevice);
                } else {
                    userDropdown.style.display = "none";
                }
                switchView('userPage');
            }
        });
    } else {
        document.getElementById("logoutBtn").style.display = "none";
        document.getElementById("adminNav").style.display = "none";
        document.getElementById("userRoleBadge").style.display = "none";
        document.getElementById("userDeviceSelect").style.display = "none";
        document.getElementById("userEmailDisplay").innerText = "";
        switchView('authPage');
    }
});

function userSelectDevice() {
    const selected = document.getElementById("userDeviceSelect").value;
    if (selected) {
        currentUserData.activeDevice = selected;
        loadDeviceDataFromCloud(selected);
    }
}

function adminSelectDevice() {
    const selected = document.getElementById("adminDeviceSelect").value;
    if (selected) {
        currentUserData.activeDevice = selected;
        loadDeviceDataFromCloud(selected);
    }
}

function loadAllDevicesForAdmin() {
    database.ref('users').once('value').then((snapshot) => {
        const select = document.getElementById("adminDeviceSelect");
        select.innerHTML = '<option value="">Select a User\'s Device...</option>';

        snapshot.forEach((userNode) => {
            const userData = userNode.val();
            if (userData.devices) {
                let optgroup = document.createElement('optgroup');
                optgroup.label = "👤 " + (userData.email || "Unknown User");

                for (const deviceId in userData.devices) {
                    let opt = document.createElement('option');
                    opt.value = deviceId;
                    opt.innerHTML = "↳ Device: " + deviceId;
                    optgroup.appendChild(opt);
                }
                select.appendChild(optgroup);
            }
        });
    });
}

// ==========================================
// 4. DATABASE SYNC & HARDWARE RULEBOOK
// ==========================================
function loadDeviceDataFromCloud(deviceId) {
    if (!deviceId) return;

    if (isMqttConnected && window.mqttClient) window.mqttClient.disconnect();
    isMqttConnected = false;
    currentRawData = {}; 

    deviceSettings = {
        sensors: [
            { air: 30000, water: 10000 },
            { air: 30000, water: 10000 },
            { air: 30000, water: 10000 },
            { air: 30000, water: 10000 }
        ],
        thresholds: { min: 20, max: 80 },
        activeSensors: [true, true, true, true]
    };

    for (let i = 0; i < 4; i++) {
        document.getElementById("raw" + i).innerText = "--";
        document.getElementById("val" + i).innerText = "--";
        document.getElementById("status" + i).innerText = "Waiting...";
        document.getElementById("status" + i).className = "status-badge status-normal";
    }
    document.getElementById("systemMasterStatus").innerText = "Waiting for data...";
    document.getElementById("systemMasterStatus").className = "status-badge status-normal";

    database.ref('devices/' + deviceId).once('value').then((snapshot) => {
        if (snapshot.exists()) {
            const data = snapshot.val();

            if (data.settings) {
                if (data.settings.sensors) deviceSettings.sensors = data.settings.sensors;
                if (data.settings.thresholds) deviceSettings.thresholds = data.settings.thresholds;
                
                if (data.settings.activeSensors) {
                    deviceSettings.activeSensors = data.settings.activeSensors;
                } else {
                    database.ref('devices/' + deviceId + '/settings/activeSensors').set([true, true, true, true]);
                }
            }

            if (data.linked_pump) {
                currentUserData.activePump = data.linked_pump;
            } else {
                currentUserData.activePump = null;
                console.warn("No Receiver Pump linked to this Sensor in Firebase!");
            }
        } else {
            database.ref('devices/' + deviceId + '/settings').set(deviceSettings);
        }

        document.getElementById("userMin").value = deviceSettings.thresholds.min;
        document.getElementById("userMax").value = deviceSettings.thresholds.max;
        
        loadCalibrationUI();
        syncVisibilities(); 
        connectMQTT(deviceId);
    });
}

function publishSettingsToHardware() {
    if (!isMqttConnected || !currentUserData.activePump || !currentUserData.activeDevice) return;

    let payload = JSON.stringify({
        sensorTopic: `farmjadu/${currentUserData.activeDevice}/soil`,
        min: deviceSettings.thresholds.min,
        max: deviceSettings.thresholds.max,
        active: deviceSettings.activeSensors,
        sensors: deviceSettings.sensors
    });

    let message = new Paho.MQTT.Message(payload);
    message.destinationName = `farmjadu/${currentUserData.activePump}/settings`;
    message.retained = true; 

    if (window.mqttClient && window.mqttClient.isConnected()) {
        window.mqttClient.send(message);
        console.log("Autonomous Rulebook pushed to hardware!");
    }
}

function saveThresholdsToCloud() {
    if (!currentUserData.activeDevice) return;
    
    // 🟢 FIX 1: Prevent standard Users from saving
    if (currentUserData.role === 'user') {
        alert("Only Admins are allowed to change Farmer logic settings.");
        return;
    }

    deviceSettings.thresholds.min = parseFloat(document.getElementById("userMin").value);
    deviceSettings.thresholds.max = parseFloat(document.getElementById("userMax").value);

    database.ref('devices/' + currentUserData.activeDevice + '/settings/thresholds').set(deviceSettings.thresholds)
        .then(() => {
            publishSettingsToHardware(); 
            alert("Cloud Settings Saved! Hardware updated autonomously.");
        })
        .catch(e => alert("Error saving: " + e.message));
}

function loadCalibrationUI() {
    const idx = document.getElementById("instSensorSelect").value;
    document.getElementById("calibAir").value = deviceSettings.sensors[idx].air;
    document.getElementById("calibWater").value = deviceSettings.sensors[idx].water;
}

function saveCalibrationToCloud() {
    if (!currentUserData.activeDevice) return alert("Select a device first");
    const idx = document.getElementById("instSensorSelect").value;
    deviceSettings.sensors[idx].air = parseInt(document.getElementById("calibAir").value);
    deviceSettings.sensors[idx].water = parseInt(document.getElementById("calibWater").value);

    database.ref('devices/' + currentUserData.activeDevice + '/settings/sensors/' + idx).set(deviceSettings.sensors[idx])
        .then(() => {
            publishSettingsToHardware();
            alert(`Sensor ${parseInt(idx) + 1} Calibration Saved! Hardware updated.`);
        });
}


// ==========================================
// 5. MQTT PROTOCOLS
// ==========================================
function connectMQTT(deviceId) {
    document.getElementById("connectionStatus").innerText = "MQTT: Connecting to " + deviceId + "...";
    window.mqttClient = new Paho.MQTT.Client(mqttHost, mqttPort, mqttClientId);

    window.mqttClient.onConnectionLost = (resp) => {
        if (auth.currentUser && currentUserData.activeDevice) {
            document.getElementById("connectionStatus").innerText = "MQTT: Reconnecting...";
            setTimeout(() => connectMQTT(currentUserData.activeDevice), 5000);
        }
    };

    window.mqttClient.onMessageArrived = (msg) => {
        // 🟢 FIX 2: Hardware Source of Truth (Intercepts /status channel)
        if (msg.destinationName.endsWith("/status")) {
            let masterStatus = document.getElementById("systemMasterStatus");
            if (msg.payloadString === "ON") {
                masterStatus.className = "status-badge status-alert";
                masterStatus.innerHTML = "⚠️ Watering (Pump Active)";
            } else if (msg.payloadString === "OFF") {
                masterStatus.className = "status-badge status-normal";
                masterStatus.innerHTML = "Optimal (Pump Idle)";
            } else if (msg.payloadString === "OFFLINE") {
                masterStatus.className = "status-badge status-info";
                masterStatus.style.background = "#7f8c8d";
                masterStatus.innerHTML = "🔌 Hardware Disconnected!";
            }
            return; 
        }

        try {
            currentRawData = JSON.parse(msg.payloadString);
            updateDisplay();
        } catch (e) { }
    };

    window.mqttClient.connect({
        useSSL: true, userName: mqttUser, password: mqttPass,
        onSuccess: () => {
            document.getElementById("connectionStatus").innerText = "MQTT: Connected ✅";
            const topic = `farmjadu/${deviceId}/soil`;
            window.mqttClient.subscribe(topic);
            
            // 🟢 FIX 2: Subscribe to the physical hardware's status
            if (currentUserData.activePump) {
                window.mqttClient.subscribe(`farmjadu/${currentUserData.activePump}/status`);
            }
            isMqttConnected = true;
        },
        onFailure: (err) => { document.getElementById("connectionStatus").innerText = "MQTT: Failed ❌"; }
    });
}

function sendControlCommand(command) {
    if (command === lastCommand || !isMqttConnected || !currentUserData.activePump) return;

    let message = new Paho.MQTT.Message(command);
    message.destinationName = `farmjadu/${currentUserData.activePump}/control`;

    if (window.mqttClient && window.mqttClient.isConnected()) {
        window.mqttClient.send(message);
        lastCommand = command;
    }
}


// ==========================================
// 6. UI UPDATES (No Active Hardware Triggering)
// ==========================================
function switchView(pageId) {
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active-page'));
    document.getElementById(pageId).classList.add('active-page');

    if (pageId === 'userPage') document.getElementById('pageTitle').innerText = "- Dashboard";
    else if (pageId === 'installerPage') document.getElementById('pageTitle').innerText = "- Calibration";
    else document.getElementById('pageTitle').innerText = "";
}

function syncVisibilities() {
    for (let i = 0; i < 4; i++) {
        const isVisible = deviceSettings.activeSensors[i];
        document.getElementById("chk" + i).checked = isVisible; 
        
        const card = document.getElementById("card" + i);
        if (isVisible) {
            card.style.display = 'block';
            card.classList.add('visible');
        } else {
            card.style.display = 'none';
            card.classList.remove('visible');
        }
    }
}

function toggleSensorActive(index) {
    if(!currentUserData.activeDevice) return;
    
    // 🟢 FIX 3: Block users, allow Admins to click checkboxes
    if (currentUserData.role === 'user') {
        alert("Only Admins can enable or disable sensors.");
        syncVisibilities();
        return;
    }
    
    const isChecked = document.getElementById("chk" + index).checked;
    deviceSettings.activeSensors[index] = isChecked;
    syncVisibilities();
    
    database.ref('devices/' + currentUserData.activeDevice + '/settings/activeSensors').set(deviceSettings.activeSensors);
    publishSettingsToHardware(); 
    updateDisplay(); 
}

function updateDisplay() {
    let activeCount = 0;

    for (let i = 0; i < 4; i++) {
        if (deviceSettings.activeSensors[i]) activeCount++;
    }

    let masterStatus = document.getElementById("systemMasterStatus");

    // 🟢 FIX 2: UI no longer guesses hardware status based on math
    if (activeCount === 0) {
        masterStatus.className = "status-badge status-info";
        masterStatus.innerText = "No Sensors Selected (System Idle)";
        return;
    } 
    else if (Object.keys(currentRawData).length === 0) {
        masterStatus.className = "status-badge status-info";
        masterStatus.innerText = "Waiting for data...";
        return; 
    }

    for (let i = 0; i < 4; i++) {
        const key = "sensor_" + i;
        const rawVal = currentRawData[key];

        if (rawVal !== undefined) {
            document.getElementById("raw" + i).innerText = rawVal;

            const s = deviceSettings.sensors[i];
            let pct = (rawVal - s.air) / (s.water - s.air) * 100;
            pct = Math.max(0, Math.min(100, pct));

            document.getElementById("val" + i).innerText = pct.toFixed(0);
            document.getElementById("gauge" + i).style.setProperty('--pct', pct.toFixed(0));

            let statusText = "Optimal"; let statusClass = "status-normal"; let gaugeColor = "var(--accent)";

            if (pct < deviceSettings.thresholds.min) { statusText = "Dry"; statusClass = "status-alert"; gaugeColor = "var(--danger)"; }
            else if (pct > deviceSettings.thresholds.max) { statusText = "Wet"; statusClass = "status-info"; gaugeColor = "#3498db"; }

            document.getElementById("status" + i).innerText = statusText;
            document.getElementById("status" + i).className = "status-badge " + statusClass;
            document.getElementById("gauge" + i).style.setProperty('--accent', gaugeColor);
        }
    }
}