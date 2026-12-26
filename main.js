const { app, BrowserWindow, dialog, ipcMain, nativeImage, safeStorage, shell } = require("electron");
const { createClient } = require("@supabase/supabase-js");
const WebSocket = require("ws");
const { autoUpdater } = require("electron-updater");
const { execFile } = require("child_process");
const { createGameLibrary } = require("./game-library");
const { createGameModeService } = require("./game-mode-service");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { createSocialService } = require("./social-service");

const OAUTH_PORT = 43821;
const REDIRECT_URI = `http://127.0.0.1:${OAUTH_PORT}/oauth/callback`;
const UNAUTHORIZED_MESSAGE = "Dein Discord-Konto wurde noch nicht freigeschaltet. Bitte wende dich an den Administrator.";
const DISCORD_USER_ID_PATTERN = /^\d{17,20}$/;
const DISCORD_USERNAME_PATTERN = /^[a-z0-9_][a-z0-9_.]{0,30}[a-z0-9_]$/;
const pendingAuthorizations = new Map();
let supabase;
let mainWindow;
let updateWindow;
let systemScanInFlight;
let gameLibrary;
let gameModeService;
let socialService;
let gameModeShutdownCompleted = false;
let updateCheckInProgress = false;
let allowUpdateWindowClose = false;
let updaterState = {
  status: "checking",
  version: "",
  releaseNotes: "Release Notes werden geprüft.",
  progress: 0,
  error: "",
};

const WINDOWS_SCAN_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Read-RegistryValue {
  param([string]$Path, [string]$Name)
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  $entry = Get-ItemProperty -LiteralPath $Path -ErrorAction Stop
  $property = $entry.PSObject.Properties[$Name]
  if ($null -eq $property) { return $null }
  return $property.Value
}

$os = Get-CimInstance -ClassName Win32_OperatingSystem
$cpu = Get-CimInstance -ClassName Win32_Processor | Select-Object -First 1
$cpuLoadPercent = if ($null -ne $cpu.LoadPercentage) { [int]$cpu.LoadPercentage } else { $null }
$gpus = @(Get-CimInstance -ClassName Win32_VideoController | ForEach-Object { $_.Name } | Where-Object { $_ })
$drive = Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' |
  Where-Object { $_.DeviceID -eq $env:SystemDrive } | Select-Object -First 1
$drives = @(Get-CimInstance -ClassName Win32_LogicalDisk -Filter 'DriveType=3' |
  ForEach-Object {
    [ordered]@{ name = $_.DeviceID; sizeBytes = [double]$_.Size; freeBytes = [double]$_.FreeSpace }
  })
$networkAdapter = Get-CimInstance -ClassName Win32_NetworkAdapterConfiguration -Filter 'IPEnabled=True' |
  Where-Object { $_.DefaultIPGateway } | Select-Object -First 1
$securityProducts = @()
$securityProductsAvailable = $true
try {
  $securityProducts = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction Stop |
    ForEach-Object { $_.displayName } | Where-Object { $_ })
} catch {
  $securityProductsAvailable = $false
}
$startupCount = @(Get-CimInstance -ClassName Win32_StartupCommand).Count
$startupItems = @(Get-CimInstance -ClassName Win32_StartupCommand |
  Select-Object Name, Command, Location, User)
$uptimeHours = [Math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 1)
$processCount = @(Get-Process -ErrorAction SilentlyContinue).Count
$pendingReboot = [bool]((
  Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending'
) -or (
  Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired'
))
$pendingRebootFile = Read-RegistryValue 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager' 'PendingFileRenameOperations'
if ($null -ne $pendingRebootFile) { $pendingReboot = $true }
$services = @(Get-CimInstance -ClassName Win32_Service -Filter "Name='SysMain' OR Name='WSearch' OR Name='Spooler' OR Name='bthserv' OR Name='lfsvc' OR Name='Fax' OR Name='RemoteRegistry' OR Name='XblAuthManager' OR Name='XblGameSave' OR Name='XboxNetApiSvc' OR Name='XboxGipSvc'" |
  Select-Object Name, State, StartMode)
$driveInfo = $null
if ($drive) {
  $driveInfo = [ordered]@{
    name = $drive.DeviceID
    sizeBytes = [double]$drive.Size
    freeBytes = [double]$drive.FreeSpace
  }
}

[ordered]@{
  system = [ordered]@{
    osName = $os.Caption
    osVersion = $os.Version
    osBuild = $os.BuildNumber
    cpuName = $cpu.Name
    cpuCores = $cpu.NumberOfCores
    cpuThreads = $cpu.NumberOfLogicalProcessors
    cpuLoadPercent = $cpuLoadPercent
    cpuTemperatureC = $null
    gpus = $gpus
    gpuLoadPercent = $null
    gpuTemperatureC = $null
    systemDrive = $driveInfo
    drives = $drives
    network = [ordered]@{
      connected = [bool]$networkAdapter
      adapter = if ($networkAdapter) { $networkAdapter.Description } else { $null }
    }
    securityProducts = $securityProducts
    securityProductsAvailable = $securityProductsAvailable
    startupCount = $startupCount
    startupItems = $startupItems
    uptimeHours = $uptimeHours
    processCount = $processCount
    pendingReboot = $pendingReboot
    services = $services
  }
  settings = [ordered]@{
    gameModeAllowed = Read-RegistryValue 'HKCU:\Software\Microsoft\GameBar' 'AllowAutoGameMode'
    autoGameModeEnabled = Read-RegistryValue 'HKCU:\Software\Microsoft\GameBar' 'AutoGameModeEnabled'
    gameDvrEnabled = Read-RegistryValue 'HKCU:\System\GameConfigStore' 'GameDVR_Enabled'
    appCaptureEnabled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'AppCaptureEnabled'
    gpuScheduling = Read-RegistryValue 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode'
    mouseSpeed = Read-RegistryValue 'HKCU:\Control Panel\Mouse' 'MouseSpeed'
    mouseThreshold1 = Read-RegistryValue 'HKCU:\Control Panel\Mouse' 'MouseThreshold1'
    mouseThreshold2 = Read-RegistryValue 'HKCU:\Control Panel\Mouse' 'MouseThreshold2'
    menuShowDelay = Read-RegistryValue 'HKCU:\Control Panel\Desktop' 'MenuShowDelay'
    advertisingIdEnabled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\AdvertisingInfo' 'Enabled'
    hiberbootEnabled = Read-RegistryValue 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' 'HiberbootEnabled'
    telemetry = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry'
    activityFeed = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' 'EnableActivityFeed'
    publishUserActivities = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' 'PublishUserActivities'
    uploadUserActivities = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' 'UploadUserActivities'
    searchSuggestionsDisabled = Read-RegistryValue 'HKCU:\Software\Policies\Microsoft\Windows\Explorer' 'DisableSearchBoxSuggestions'
    explorerLaunchTo = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'LaunchTo'
    classicContextMenu = Test-Path -LiteralPath 'HKCU:\Software\Classes\CLSID\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\InprocServer32'
  }
} | ConvertTo-Json -Compress -Depth 6
`;

function numericValue(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function makeScanCheck(key, title, values, isApplied, statusWhenNotApplied = "optional", detailWhenNotApplied = "Diese Einstellung entspricht nicht dem geprüften Zielwert.") {
  if (values.some(value => value === null || value === undefined)) {
    return { key, title, status: "unknown", detail: "Windows stellt für diese Einstellung keinen eindeutigen Wert bereit." };
  }
  return isApplied(values)
    ? { key, title, status: "applied", detail: "Der geprüfte Zielwert ist gesetzt." }
    : { key, title, status: statusWhenNotApplied, detail: detailWhenNotApplied };
}

function buildSystemScan(inventory) {
  const rawSystem = inventory.system || {};
  const settings = inventory.settings || {};
  const totalMemoryBytes = os.totalmem();
  const freeMemoryBytes = os.freemem();
  const systemDrive = rawSystem.systemDrive || null;
  const serviceRows = Array.isArray(rawSystem.services)
    ? rawSystem.services
    : rawSystem.services ? [rawSystem.services] : [];
  const serviceByName = name => serviceRows.find(service => service.Name === name) || null;
  const registryNumber = name => numericValue(settings[name]);
  const checks = [];
  const addCheck = (key, title, names, test, notAppliedStatus, notAppliedDetail) => {
    const values = names.map(registryNumber);
    checks.push(makeScanCheck(key, title, values, test, notAppliedStatus, notAppliedDetail));
  };
  const serviceCheck = (key, title, names, test, detail) => {
    const services = names.map(serviceByName);
    if (services.some(service => !service)) {
      checks.push({ key, title, status: "unknown", detail: "Der zugehörige Windows-Dienst ist auf diesem System nicht eindeutig vorhanden." });
      return;
    }
    const applied = test(services);
    checks.push({
      key, title, status: applied ? "applied" : "optional",
      detail: applied ? "Der geprüfte Dienststatus entspricht dem Zielwert." : detail,
    });
  };

  addCheck(
    "gaming:0", "Windows Game Mode",
    ["gameModeAllowed", "autoGameModeEnabled"],
    values => values.every(value => value === 1),
    "recommended", "Der Spielmodus ist nicht eindeutig aktiviert. Prüfe ihn in Windows unter Einstellungen → Gaming → Spielmodus.",
  );
  addCheck(
    "gaming:2", "Game DVR / Game Bar",
    ["gameDvrEnabled", "appCaptureEnabled"],
    values => values.every(value => value === 0),
    "optional", "Aufnahmen sind möglicherweise aktiviert. Nur ändern, wenn du Game Bar-Aufnahmen nicht nutzt.",
  );
  checks.push((() => {
    const value = registryNumber("gpuScheduling");
    if (value === null) return { key: "gpu:0", title: "Hardware-GPU-Scheduling", status: "unknown", detail: "Windows stellt keinen expliziten Scheduling-Wert bereit." };
    if (value === 2) return { key: "gpu:0", title: "Hardware-GPU-Scheduling", status: "applied", detail: "Der Registry-Wert steht explizit auf aktiviert." };
    return { key: "gpu:0", title: "Hardware-GPU-Scheduling", status: "optional", detail: "Windows verwendet einen anderen oder den Standardwert; die optimale Einstellung hängt von GPU und Treiber ab." };
  })());
  addCheck(
    "input:0", "Mausbeschleunigung",
    ["mouseSpeed", "mouseThreshold1", "mouseThreshold2"],
    values => values.every(value => value === 0),
    "optional", "Mausbeschleunigung ist aktiv. Das Abschalten ist eine persönliche Präferenz, besonders bei kompetitiven Spielen.",
  );
  addCheck(
    "registry:0", "Menüverzögerung",
    ["menuShowDelay"],
    values => values[0] === 0,
    "optional", "Die Windows-Menüverzögerung ist nicht auf 0 ms gesetzt; das ist eine reine Komforteinstellung.",
  );
  addCheck(
    "privacy:1", "Werbe-ID",
    ["advertisingIdEnabled"],
    values => values[0] === 0,
    "recommended", "Die Windows-Werbe-ID ist nicht deaktiviert. Du kannst sie unter Einstellungen → Datenschutz & Sicherheit ausschalten.",
  );
  addCheck(
    "power:1", "Schnellstart",
    ["hiberbootEnabled"],
    values => values[0] === 0,
    "optional", "Windows-Schnellstart ist aktiviert. Das ist nicht grundsätzlich problematisch und bleibt deine Entscheidung.",
  );
  addCheck(
    "privacy:0", "Telemetrie-Richtlinie",
    ["telemetry"],
    values => values[0] === 0,
    "optional", "Es ist keine minimale Telemetrie-Richtlinie erkannt. Die möglichen Werte hängen von deiner Windows-Edition ab.",
  );
  addCheck(
    "privacy:3", "Aktivitätsverlauf",
    ["activityFeed", "publishUserActivities", "uploadUserActivities"],
    values => values.every(value => value === 0),
    "optional", "Mindestens ein Aktivitätsverlauf-Wert ist nicht explizit deaktiviert.",
  );
  addCheck(
    "windows:1", "Websuche im Startmenü",
    ["searchSuggestionsDisabled"],
    values => values[0] === 1,
    "optional", "Windows-Suchvorschläge sind nicht per Richtlinie deaktiviert.",
  );
  addCheck(
    "windows:5", "Explorer-Startansicht",
    ["explorerLaunchTo"],
    values => values[0] === 1,
    "optional", "Der Explorer startet nicht explizit mit „Dieser PC“.",
  );
  const classicMenu = settings.classicContextMenu;
  checks.push(classicMenu === true
    ? { key: "windows:2", title: "Klassisches Kontextmenü", status: "applied", detail: "Der bekannte Registry-Schlüssel für das klassische Menü ist vorhanden." }
    : classicMenu === false
      ? { key: "windows:2", title: "Klassisches Kontextmenü", status: "optional", detail: "Der Registry-Schlüssel für das klassische Menü ist nicht vorhanden." }
      : { key: "windows:2", title: "Klassisches Kontextmenü", status: "unknown", detail: "Der Windows-Status konnte nicht gelesen werden." });
  serviceCheck(
    "performance:4", "SysMain / Superfetch",
    ["SysMain"], services => services[0].StartMode === "Disabled",
    "SysMain läuft mit einem anderen Starttyp. Das Abschalten wird nicht pauschal empfohlen.",
  );
  serviceCheck(
    "services:0", "Windows Search Indexer",
    ["WSearch"], services => services[0].StartMode === "Manual",
    "Der Suchdienst verwendet einen anderen Starttyp; das kann die Windows-Suche beeinflussen.",
  );
  serviceCheck(
    "services:1", "Druckwarteschlange",
    ["Spooler"], services => services[0].StartMode === "Disabled",
    "Der Druckdienst ist nicht deaktiviert. Nur ändern, wenn du sicher keinen Drucker verwendest.",
  );
  serviceCheck(
    "services:2", "Bluetooth-Dienst",
    ["bthserv"], services => services[0].StartMode === "Disabled",
    "Der Bluetooth-Dienst ist nicht deaktiviert. Nur ändern, wenn du keine Bluetooth-Geräte verwendest.",
  );
  serviceCheck(
    "services:3", "Geolocation-Dienst",
    ["lfsvc"], services => services[0].StartMode === "Disabled",
    "Der Standortdienst ist nicht deaktiviert.",
  );
  serviceCheck(
    "services:4", "Fax / Remote Registry",
    ["Fax", "RemoteRegistry"], services => services.every(service => service.StartMode === "Disabled"),
    "Mindestens einer der beiden Dienste ist nicht deaktiviert.",
  );
  serviceCheck(
    "services:5", "Xbox-Dienste",
    ["XblAuthManager", "XblGameSave", "XboxNetApiSvc", "XboxGipSvc"],
    services => services.every(service => service.StartMode === "Disabled"),
    "Mindestens ein Xbox-Dienst ist nicht deaktiviert. Das kann Xbox- oder Game-Pass-Funktionen beeinträchtigen.",
  );

  const memoryFreePercent = totalMemoryBytes > 0 ? freeMemoryBytes / totalMemoryBytes * 100 : null;
  const diskSizeBytes = numericValue(systemDrive?.sizeBytes);
  const diskFreeBytes = numericValue(systemDrive?.freeBytes);
  const diskFreePercent = diskSizeBytes > 0 && diskFreeBytes !== null ? diskFreeBytes / diskSizeBytes * 100 : null;
  const diskFreeGiB = diskFreeBytes === null ? null : diskFreeBytes / (1024 ** 3);
  const diskNeedsAttention = diskFreeGiB !== null &&
    (diskFreeGiB < 25 || (diskFreePercent !== null && diskFreePercent < 10 && diskFreeGiB < 50));
  const startupCount = numericValue(rawSystem.startupCount);
  const uptimeHours = numericValue(rawSystem.uptimeHours);
  const processCount = numericValue(rawSystem.processCount);
  const cpuLoadPercent = numericValue(rawSystem.cpuLoadPercent);
  const issues = [];
  let score = 100;
  let scoreFactors = 0;
  if (memoryFreePercent !== null) {
    scoreFactors += 1;
    if (memoryFreePercent < 10) {
      score -= 25;
      issues.push({ severity:"critical", category:"Arbeitsspeicher", title:"Sehr wenig freier RAM", detail:`Nur ${memoryFreePercent.toFixed(0)} % des Arbeitsspeichers sind frei.`, action:"Prüfe RAM-Auslastung und unnötige Autostartprogramme." });
    } else if (memoryFreePercent < 20) {
      score -= 15;
      issues.push({ severity:"high", category:"Arbeitsspeicher", title:"Arbeitsspeicher knapp", detail:`Noch ${memoryFreePercent.toFixed(0)} % RAM sind frei.`, action:"Beende nicht benötigte Programme oder prüfe den Autostart." });
    } else if (memoryFreePercent < 30) {
      score -= 8;
      issues.push({ severity:"medium", category:"Arbeitsspeicher", title:"Mittlere Speicherbelastung", detail:`${memoryFreePercent.toFixed(0)} % des Arbeitsspeichers sind derzeit frei.`, action:"Bei Verzögerungen laufende Anwendungen kontrollieren." });
    }
  }
  if (diskFreePercent !== null) {
    scoreFactors += 1;
    if (diskFreeGiB !== null && diskFreeGiB < 8) {
      score -= 25;
      issues.push({ severity:"critical", category:"Speicherplatz", title:"Systemlaufwerk kritisch voll", detail:`Nur ${diskFreeGiB.toFixed(1)} GB (${diskFreePercent.toFixed(0)} %) Speicher frei.`, action:"Windows-Speicherübersicht prüfen und nur selbst ausgewählte Dateien bereinigen." });
    } else if (diskFreeGiB !== null && diskFreeGiB < 15) {
      score -= 18;
      issues.push({ severity:"high", category:"Speicherplatz", title:"Wenig Platz auf dem Systemlaufwerk", detail:`Nur ${diskFreeGiB.toFixed(1)} GB (${diskFreePercent.toFixed(0)} %) Speicher frei.`, action:"Speicherplatz in den Windows-Einstellungen überprüfen." });
    } else if (diskNeedsAttention) {
      score -= 8;
      issues.push({ severity:"medium", category:"Speicherplatz", title:"Speicherplatz wird knapp", detail:`Noch ${diskFreeGiB.toFixed(1)} GB (${diskFreePercent.toFixed(0)} %) frei.`, action:"Große Dateien und nicht benötigte Downloads prüfen." });
    }
  }
  if (startupCount !== null) {
    scoreFactors += 1;
    if (startupCount > 20) {
      score -= 15;
      issues.push({ severity:"high", category:"Autostart", title:"Viele Autostart-Einträge", detail:`Windows meldet ${startupCount} Einträge.`, action:"Prüfe im Task-Manager nur Apps, die du nicht direkt nach der Anmeldung brauchst." });
    } else if (startupCount > 12) {
      score -= 8;
      issues.push({ severity:"medium", category:"Autostart", title:"Mehrere Autostart-Einträge", detail:`Windows meldet ${startupCount} Einträge.`, action:"Programme prüfen, die das Hochfahren verlangsamen könnten." });
    } else if (startupCount > 8) score -= 4;
  }
  if (cpuLoadPercent !== null && cpuLoadPercent >= 90) {
    issues.push({
      severity:"medium", category:"Prozessor", title:"Prozessor gerade stark ausgelastet",
      detail:`Windows meldet ${cpuLoadPercent} % CPU-Auslastung als Momentaufnahme; das ist kein Langzeitwert.`,
      action:"Prüfe im Task-Manager, welche Anwendungen gerade Rechenleistung nutzen, und starte den Scan bei Bedarf erneut.",
    });
  }
  if (rawSystem.pendingReboot === true) {
    issues.push({ severity:"medium", category:"Windows", title:"Neustart ausstehend", detail:"Windows meldet Änderungen, die einen Neustart erfordern.", action:"Ein Neustart kann offene Updates oder Treiberänderungen abschließen." });
  }

  const recommendations = [];
  if (memoryFreePercent !== null && memoryFreePercent < 30) {
    recommendations.push({
      severity: memoryFreePercent < 20 ? "high" : "medium", category: "Speicher", title: "Arbeitsspeicher prüfen",
      detail: `Beim Scan waren ${memoryFreePercent.toFixed(0)} % des Arbeitsspeichers frei. Prüfe laufende Programme und den Autostart.`,
      action: "Task-Manager öffnen und Prozesse nach Speicherverbrauch sortieren.",
    });
  }
  if (diskNeedsAttention && diskFreeGiB !== null && diskFreePercent !== null) {
    recommendations.push({
      severity: diskFreeGiB < 15 ? "high" : "medium", category: "Speicher", title: `Freien Speicher auf ${systemDrive?.name || "dem Systemlaufwerk"} prüfen`,
      detail: `Auf dem Systemlaufwerk sind ${diskFreeGiB.toFixed(1)} GB (${diskFreePercent.toFixed(0)} %) frei. Prüfe Windows Speicheroptimierung, bevor du Dateien löschst.`,
      action: "Windows Einstellungen → System → Speicher prüfen.",
    });
  }
  if (startupCount !== null && startupCount > 12) {
    recommendations.push({
      severity: startupCount > 20 ? "high" : "medium", category: "Autostart", title: "Autostart überprüfen",
      detail: `Windows meldet ${startupCount} Autostart-Einträge. Deaktiviere nur Programme, die du nicht direkt nach dem Start brauchst.`,
      action: "Task-Manager → Autostart oder Windows Einstellungen → Apps → Autostart prüfen.",
    });
  }
  if (cpuLoadPercent !== null && cpuLoadPercent >= 90) {
    recommendations.push({
      severity: "medium", category: "Prozessor", title: "Hohe CPU-Auslastung prüfen",
      detail: `Die CPU-Auslastung lag während des Scans kurzzeitig bei ${cpuLoadPercent} %.`,
      action: "Task-Manager öffnen oder den Scan nach kurzer Wartezeit wiederholen.",
    });
  }
  if (rawSystem.pendingReboot === true) {
    recommendations.push({
      severity: "medium", category: "Windows", title: "Ausstehenden Neustart durchführen",
      detail: "Windows meldet ausstehende Änderungen oder Updates.",
      action: "Alle wichtigen Programme schließen und Windows anschließend neu starten.",
    });
  }
  for (const check of checks) {
    if (check.status === "recommended") recommendations.push({
      severity: "medium", category: check.title, title: check.title, detail: check.detail,
      action: "In den Windows-Einstellungen oder der entsprechenden Kategorie manuell prüfen.",
    });
  }

  const gpuNames = Array.isArray(rawSystem.gpus)
    ? rawSystem.gpus
    : rawSystem.gpus ? [rawSystem.gpus] : [];
  return {
    scannedAt: new Date().toISOString(),
    system: {
      osName: rawSystem.osName || "Nicht erkannt",
      osVersion: rawSystem.osVersion || "",
      osBuild: rawSystem.osBuild || "",
      cpuName: rawSystem.cpuName || "Nicht erkannt",
      cpuCores: numericValue(rawSystem.cpuCores),
      cpuThreads: numericValue(rawSystem.cpuThreads),
      cpuLoadPercent,
      cpuTemperatureC: numericValue(rawSystem.cpuTemperatureC),
      gpus: gpuNames.filter(name => typeof name === "string" && name.trim()),
      gpuLoadPercent: numericValue(rawSystem.gpuLoadPercent),
      gpuTemperatureC: numericValue(rawSystem.gpuTemperatureC),
      memory: { totalBytes: totalMemoryBytes, freeBytes: freeMemoryBytes },
      systemDrive,
      drives: Array.isArray(rawSystem.drives)
        ? rawSystem.drives.filter(drive => drive && typeof drive.name === "string")
          .map(drive => ({
            name: drive.name,
            sizeBytes: numericValue(drive.sizeBytes),
            freeBytes: numericValue(drive.freeBytes),
          }))
        : [],
      network: {
        connected: rawSystem.network?.connected === true,
        adapter: typeof rawSystem.network?.adapter === "string" ? rawSystem.network.adapter : null,
      },
      securityProducts: Array.isArray(rawSystem.securityProducts)
        ? rawSystem.securityProducts.filter(name => typeof name === "string" && name.trim()).slice(0, 12)
        : [],
      securityProductsAvailable: rawSystem.securityProductsAvailable === true,
      startupCount,
      startupItems: Array.isArray(rawSystem.startupItems)
        ? rawSystem.startupItems.filter(item => item && typeof item.Name === "string").slice(0, 20)
        : [],
      uptimeHours,
      processCount,
      pendingReboot: rawSystem.pendingReboot === true,
      services: serviceRows.map(service => ({
        name: service.Name, state: service.State, startMode: service.StartMode,
      })),
    },
    checks,
    issues,
    recommendations,
    score: {
      value: scoreFactors ? Math.max(0, Math.round(score)) : null,
      factorsMeasured: scoreFactors,
      factorsTotal: 3,
      note: "Der Score bewertet freien RAM, freien Systemspeicher und die Anzahl der Autostart-Einträge. Er ist kein FPS- oder Benchmarkwert.",
    },
  };
}

function dashboardStatePath() {
  return path.join(app.getPath("userData"), "dashboard-state.json");
}

function readDashboardState() {
  const filePath = dashboardStatePath();
  let contents;
  try {
    contents = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return { lastScan: null, history: [] };
    throw error;
  }
  let stored;
  try {
    stored = JSON.parse(contents);
  } catch (error) {
    throw new Error(`Gespeicherte Dashboard-Daten sind ungültig: ${error.message}`);
  }
  if (!stored || typeof stored !== "object" || !Array.isArray(stored.history) ||
      stored.lastScan !== null && typeof stored.lastScan !== "object") {
    throw new Error("Gespeicherte Dashboard-Daten haben ein ungültiges Format.");
  }
  return {
    lastScan: stored.lastScan || null,
    history: stored.history.filter(item => item && typeof item.scannedAt === "string").slice(-60),
  };
}

function saveDashboardState(state) {
  const filePath = dashboardStatePath();
  const temporaryPath = `${filePath}.tmp`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(temporaryPath, JSON.stringify(state), { encoding: "utf8", mode: 0o600 });
  try {
    fs.renameSync(temporaryPath, filePath);
  } catch (error) {
    try { fs.unlinkSync(temporaryPath); } catch (cleanupError) {
      if (cleanupError.code !== "ENOENT") console.error("Temporäre Dashboard-Datei konnte nicht entfernt werden:", cleanupError.message);
    }
    throw error;
  }
}

function persistDashboardScan(result) {
  const previous = readDashboardState();
  const historyItem = {
    scannedAt: result.scannedAt,
    cpuLoadPercent: result.system.cpuLoadPercent,
    gpuLoadPercent: result.system.gpuLoadPercent,
  };
  saveDashboardState({
    lastScan: result,
    history: [...previous.history, historyItem].slice(-60),
  });
}

function scanWindowsSystem(webContents) {
  if (process.platform !== "win32") {
    return Promise.reject(new Error("Der Systemscan ist nur unter Windows verfügbar."));
  }
  if (systemScanInFlight) return systemScanInFlight;

  const sendProgress = (percent, label) => {
    if (webContents && !webContents.isDestroyed()) {
      webContents.send("system:scan-progress", { percent, label });
    }
  };
  sendProgress(8, "Hardware- und Windows-Daten werden gelesen");

  systemScanInFlight = new Promise((resolve, reject) => {
    execFile("powershell.exe", [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCAN_SCRIPT,
    ], { windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`Windows-Systemscan fehlgeschlagen: ${stderr.trim() || error.message}`));
        return;
      }
      try {
        sendProgress(72, "Registry und Dienste werden ausgewertet");
        const result = buildSystemScan(JSON.parse(stdout));
        try {
          persistDashboardScan(result);
        } catch (storageError) {
          result.persistenceWarning = `Der Scan war erfolgreich, konnte aber nicht lokal gespeichert werden: ${storageError.message}`;
          console.error("Ghost Core: Scan-Ergebnis konnte nicht gespeichert werden:", storageError.message);
        }
        sendProgress(92, "Probleme und Empfehlungen werden sortiert");
        sendProgress(100, "Systemscan abgeschlossen");
        resolve(result);
      } catch (parseError) {
        reject(new Error(`Windows-Systemscan lieferte ungültige Daten: ${parseError.message}`));
      }
    });
  }).finally(() => {
    systemScanInFlight = null;
  });
  return systemScanInFlight;
}

function requireGameLibrary() {
  if (!gameLibrary) throw new Error("Die lokale Spielbibliothek ist noch nicht bereit.");
  return gameLibrary;
}

function gameLibraryForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Spielbibliothek-Aufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  return requireGameLibrary();
}

function dashboardStateForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Dashboard-Aufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  return readDashboardState();
}

function socialServiceForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Sozialer Aufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  if (!socialService) throw new Error("Der soziale Dienst ist noch nicht bereit.");
  return socialService;
}

function gameModeForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Game-Mode-Aufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  if (!gameModeService) throw new Error("Der Game-Mode-Dienst ist noch nicht bereit.");
  return gameModeService;
}

function readSupabaseConfig() {
  const file = path.join(__dirname, "supabase-config.json");
  let local = {};
  try { local = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return {
    url: process.env.GHOSTCORE_SUPABASE_URL || local.url || "",
    key: process.env.GHOSTCORE_SUPABASE_KEY || local.publishableKey || "",
  };
}

function readSecureValues(filePath) {
  let encrypted;
  try {
    encrypted = fs.readFileSync(filePath);
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }

  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows kann die Supabase-Sitzung nicht sicher entschlüsseln.");
  }

  let values;
  try {
    values = JSON.parse(safeStorage.decryptString(encrypted));
  } catch (error) {
    throw new Error(`Die gespeicherte Supabase-Sitzung ist ungültig: ${error.message}`);
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new Error("Die gespeicherte Supabase-Sitzung hat ein ungültiges Format.");
  }
  return values;
}

function createSecureStorage() {
  const filePath = path.join(app.getPath("userData"), "supabase-session.bin");
  const writeValues = (values) => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Windows kann die Supabase-Sitzung nicht sicher verschlüsseln.");
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, safeStorage.encryptString(JSON.stringify(values)));
  };

  return {
    getItem(key) {
      const values = readSecureValues(filePath);
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null;
    },
    setItem(key, value) {
      const values = readSecureValues(filePath);
      values[key] = value;
      writeValues(values);
    },
    removeItem(key) {
      const values = readSecureValues(filePath);
      delete values[key];
      if (Object.keys(values).length > 0) {
        writeValues(values);
        return;
      }
      try {
        fs.unlinkSync(filePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    },
  };
}

function getSupabase() {
  if (supabase) return supabase;
  const config = readSupabaseConfig();
  if (!config.url || !config.key) {
    throw new Error("Supabase ist noch nicht konfiguriert. Trage Projekt-URL und Publishable Key in supabase-config.json ein.");
  }
  supabase = createClient(config.url, config.key, {
    auth: { storage: createSecureStorage(), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "pkce" },
    realtime: { transport: WebSocket },
  });
  return supabase;
}

const APP_ICON_PATH = path.join(__dirname, "app", "assets", "icon.ico");

function createWindow() {
  const win = mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 860, minHeight: 600,
    frame: false, backgroundColor: "#07060b", title: "Ghost Core", icon: APP_ICON_PATH, show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, "app", "index.html"));
  win.once("ready-to-show", () => win.show());
  win.webContents.once("destroyed", () => cancelAuthorization(win.webContents.id));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("closed", () => { if (mainWindow === win) mainWindow = null; });
}

function formatReleaseNotes(releaseNotes) {
  if (Array.isArray(releaseNotes)) {
    const text = releaseNotes
      .map(note => typeof note === "string" ? note : note?.note)
      .filter(note => typeof note === "string" && note.trim())
      .join("\n");
    return text.trim() || "Keine Release Notes vorhanden.";
  }
  if (typeof releaseNotes === "string" && releaseNotes.trim()) return releaseNotes.trim();
  return "Keine Release Notes vorhanden.";
}

function createUpdateWindow() {
  if (updateWindow && !updateWindow.isDestroyed()) {
    updateWindow.show();
    return;
  }
  updateWindow = new BrowserWindow({
    width: 620,
    height: 520,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: "#07060b",
    title: "Update erforderlich",
    icon: APP_ICON_PATH,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  updateWindow.loadFile(path.join(__dirname, "app", "update.html"));
  updateWindow.once("ready-to-show", () => updateWindow.show());
  updateWindow.on("close", event => {
    if (!allowUpdateWindowClose) event.preventDefault();
  });
  updateWindow.on("closed", () => { updateWindow = null; });
}

function sendUpdaterState() {
  if (updateWindow && !updateWindow.isDestroyed()) {
    updateWindow.webContents.send("updater:state", updaterState);
  }
}

function showUpdaterError(error) {
  updaterState.status = "error";
  updaterState.progress = 0;
  updaterState.error = error?.message
    ? `Das Update konnte nicht geprüft oder heruntergeladen werden: ${error.message}`
    : "Das Update konnte nicht geprüft oder heruntergeladen werden.";
  sendUpdaterState();
  console.error("Ghost Core updater:", updaterState.error);
}

async function checkForGhostCoreUpdate() {
  if (updateCheckInProgress) return;
  updateCheckInProgress = true;
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    showUpdaterError(error);
  } finally {
    updateCheckInProgress = false;
  }
}

function configureAutoUpdates() {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_DIR) {
    createWindow();
    return;
  }
  const configPath = path.join(process.resourcesPath, "app-update.yml");
  if (!fs.existsSync(configPath)) {
    createWindow();
    return;
  }

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  createUpdateWindow();
  autoUpdater.removeAllListeners();
  autoUpdater.on("checking-for-update", () => {
    updaterState = { status: "checking", version: "", releaseNotes: "Release Notes werden geprüft.", progress: 0, error: "" };
    sendUpdaterState();
  });
  autoUpdater.on("update-available", info => {
    updaterState = {
      status: "downloading",
      version: info.version,
      releaseNotes: formatReleaseNotes(info.releaseNotes),
      progress: 0,
      error: "",
    };
    sendUpdaterState();
    autoUpdater.downloadUpdate().catch(error => showUpdaterError(error));
  });
  autoUpdater.on("update-not-available", () => {
    allowUpdateWindowClose = true;
    if (updateWindow && !updateWindow.isDestroyed()) updateWindow.close();
    updateWindow = null;
    allowUpdateWindowClose = false;
    createWindow();
  });
  autoUpdater.on("download-progress", progress => {
    updaterState.status = "downloading";
    updaterState.progress = Math.max(0, Math.min(100, progress.percent || 0));
    sendUpdaterState();
  });
  autoUpdater.on("update-downloaded", info => {
    updaterState.status = "downloaded";
    updaterState.version = info.version;
    updaterState.progress = 100;
    if (!updaterState.releaseNotes || updaterState.releaseNotes === "Release Notes werden geprüft.") {
      updaterState.releaseNotes = formatReleaseNotes(info.releaseNotes);
    }
    sendUpdaterState();
  });
  autoUpdater.on("error", error => showUpdaterError(error));

  checkForGhostCoreUpdate();
}

function respond(response, status, title, message) {
  response.writeHead(status, { "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", Connection: "close", "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" });
  response.end(`<!doctype html><html lang="de"><meta charset="utf-8"><title>Ghost Core</title><body style="background:#101014;color:#eee;font:16px Segoe UI,sans-serif;text-align:center;padding:12vh 20px"><h2>${title}</h2><p>${message}</p></body></html>`);
}

function waitForCode(server, signal) {
  let onRequest;
  let cancel;
  const promise = new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, code) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      server.off("request", onRequest);
      signal.removeEventListener("abort", onAbort);
      error ? reject(error) : resolve(code);
    };
    onRequest = (request, response) => {
      const url = new URL(request.url, REDIRECT_URI);
      if (request.method !== "GET" || request.headers.host !== `127.0.0.1:${OAUTH_PORT}` || url.pathname !== "/oauth/callback") {
        respond(response, 404, "Nicht gefunden", "Kehre zu Ghost Core zurück.");
        return;
      }
      const error = url.searchParams.get("error_description") || url.searchParams.get("error");
      if (error) {
        respond(response, 400, "Anmeldung fehlgeschlagen", "Discord oder Supabase hat die Anmeldung abgelehnt.");
        finish(new Error(error));
        return;
      }
      const code = url.searchParams.get("code");
      if (!code) {
        respond(response, 400, "Anmeldung fehlgeschlagen", "Supabase hat keinen Anmeldecode zurückgegeben.");
        finish(new Error("Supabase hat keinen Anmeldecode zurückgegeben."));
        return;
      }
      respond(response, 200, "Ghost Core verbunden", "Du kannst zu Ghost Core zurückkehren.");
      finish(null, code);
    };
    const onAbort = () => finish(new Error("Anmeldung abgebrochen."));
    cancel = onAbort;
    const timeout = setTimeout(() => finish(new Error("Zeitüberschreitung bei der Anmeldung.")), 3 * 60 * 1000);
    server.on("request", onRequest);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return { promise, cancel: () => cancel?.() };
}

function cancelAuthorization(senderId) { pendingAuthorizations.get(senderId)?.abort(); }

async function connectDiscord(sender) {
  const client = getSupabase();
  if (pendingAuthorizations.has(sender.id)) throw new Error("Eine Anmeldung läuft bereits.");
  const controller = new AbortController();
  pendingAuthorizations.set(sender.id, controller);
  const server = http.createServer();
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(OAUTH_PORT, "127.0.0.1", () => { server.off("error", reject); resolve(); });
    });
    const callback = waitForCode(server, controller.signal);
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "discord",
      options: { redirectTo: REDIRECT_URI, scopes: "identify", skipBrowserRedirect: true },
    });
    if (error) throw error;
    await shell.openExternal(data.url);
    const code = await callback.promise;
    const { data: sessionData, error: exchangeError } = await client.auth.exchangeCodeForSession(code);
    if (exchangeError) throw exchangeError;
    if (!sessionData?.user) throw new Error("Supabase hat keine angemeldete Discord-Sitzung zurückgegeben.");
    const discordId = await requireGhostCoreAccess(client, sessionData.user);
    return await syncProfile(client, sessionData.user, discordId);
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    pendingAuthorizations.delete(sender.id);
  }
}

function getDiscordIdentity(user) {
  return Array.isArray(user?.identities)
    ? user.identities.find(identity => identity.provider === "discord")
    : null;
}

function normalizeDiscordUsername(value) {
  const username = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!DISCORD_USERNAME_PATTERN.test(username) || username.includes("..")) {
    throw new Error("Dein eindeutiger Discord-Benutzername konnte nicht gelesen werden. Bitte melde dich erneut mit Discord an.");
  }
  return username;
}

async function rejectSession(client, message) {
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) {
    throw new Error(`${message} Die lokale Sitzung konnte nicht gelöscht werden: ${error.message}`);
  }
  throw new Error(message);
}

async function requireGhostCoreAccess(client, user) {
  const identity = getDiscordIdentity(user);
  const discordId = identity?.identity_data?.provider_id;
  if (typeof discordId !== "string" || !DISCORD_USER_ID_PATTERN.test(discordId)) {
    return rejectSession(client, UNAUTHORIZED_MESSAGE);
  }

  const { data, error } = await client.rpc("has_ghostcore_access");
  if (error) {
    return rejectSession(
      client,
      `Die Freischaltung konnte nicht geprüft werden. Bitte wende dich an den Administrator. (${error.message})`,
    );
  }
  if (data !== true) return rejectSession(client, UNAUTHORIZED_MESSAGE);
  return discordId;
}

async function syncProfile(client, user, discordId) {
  const identity = getDiscordIdentity(user);
  const info = {
    ...(user.user_metadata && typeof user.user_metadata === "object" ? user.user_metadata : {}),
    ...(identity?.identity_data && typeof identity.identity_data === "object" ? identity.identity_data : {}),
  };
  const username = normalizeDiscordUsername(info.user_name || info.username);
  const displayNameValue = info.full_name || info.global_name || info.name || username;
  const displayName = (typeof displayNameValue === "string" ? displayNameValue : username).trim().slice(0, 48) || username;
  const avatarUrl = info.avatar_url || info.picture || null;
  const profileValues = {
    id: user.id, username, ghostcore_username: username, display_name: displayName, avatar_url: avatarUrl,
    updated_at: new Date().toISOString(),
  };
  const { error: profileError } = await client.from("profiles").upsert(profileValues, { onConflict: "id" });
  let socialUsernameSynced = true;
  if (profileError) {
    const oldSchema = (profileError.code === "PGRST204" || profileError.code === "23514") &&
      /ghostcore_username|profiles_ghostcore_username_format/i.test(
        `${profileError.message || ""} ${profileError.constraint || ""}`,
      );
    const usernameConflict = profileError.code === "23505" &&
      /profiles_ghostcore_username_lower_uidx/i.test(
        `${profileError.message || ""} ${profileError.constraint || ""}`,
      );
    if (!oldSchema && !usernameConflict) throw profileError;
    socialUsernameSynced = false;
    if (oldSchema) {
      const { error: fallbackError } = await client.from("profiles").upsert({
        id: user.id, username, display_name: displayName, avatar_url: avatarUrl,
        updated_at: profileValues.updated_at,
      }, { onConflict: "id" });
      if (fallbackError) throw fallbackError;
    }
  }
  const { data: linked, error: lookupError } = await client.from("linked_accounts")
    .select("id").eq("user_id", user.id).eq("provider", "discord").maybeSingle();
  if (lookupError) throw lookupError;
  if (!linked) {
    const { error: linkError } = await client.from("linked_accounts").insert({
      user_id: user.id, provider: "discord", provider_user_id: discordId, provider_username: username,
    });
    if (linkError) throw linkError;
  }
  return { id: discordId, username, displayName, avatarUrl, socialUsernameSynced };
}

async function currentProfile() {
  const client = getSupabase();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const user = data.session?.user;
  if (!user) return null;
  const discordId = await requireGhostCoreAccess(client, user);
  const profile = await syncProfile(client, user, discordId);
  return profile;
}

ipcMain.handle("discord:connect", event => connectDiscord(event.sender));
ipcMain.handle("discord:get-profile", () => currentProfile());
ipcMain.handle("system:dashboard-state", event => dashboardStateForEvent(event));
ipcMain.handle("system:scan", event => scanWindowsSystem(event.sender));
ipcMain.handle("games:list", event => gameLibraryForEvent(event).list());
ipcMain.handle("games:recent", event => gameLibraryForEvent(event).recent());
ipcMain.handle("games:icon", (event, gameId) => gameLibraryForEvent(event).getIcon(gameId));
ipcMain.handle("games:add", async event => {
  const library = gameLibraryForEvent(event);
  const added = await library.add(BrowserWindow.fromWebContents(event.sender));
  return added ? { id: added, games: await library.list() } : null;
});
ipcMain.handle("games:remove", (event, gameId) => gameLibraryForEvent(event).remove(gameId));
ipcMain.handle("games:settings", (event, gameId) => gameLibraryForEvent(event).openSettings(gameId));
ipcMain.handle("games:select-game-path", event =>
  gameLibraryForEvent(event).selectGamePath(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle("games:select-artwork", event =>
  gameLibraryForEvent(event).selectArtwork(BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle("games:save-details", (event, gameId, details) =>
  gameLibraryForEvent(event).saveDetails(gameId, details));
ipcMain.handle("games:hidden-count", event => gameLibraryForEvent(event).hiddenGameCount());
ipcMain.handle("games:restore-hidden", event => gameLibraryForEvent(event).restoreHiddenGames());
ipcMain.handle("games:save-settings", (event, gameId, settings) =>
  gameLibraryForEvent(event).saveSettings(gameId, settings, BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle("games:reset-settings", (event, gameId) => gameLibraryForEvent(event).resetSettings(gameId));
ipcMain.handle("games:background-options", event => gameLibraryForEvent(event).getBackgroundOptions());
ipcMain.handle("games:launch", (event, gameId) =>
  gameLibraryForEvent(event).launch(gameId, BrowserWindow.fromWebContents(event.sender)));
ipcMain.handle("gamemode:state", event => gameModeForEvent(event).getState());
ipcMain.handle("gamemode:metrics", event => gameModeForEvent(event).getMetrics());
ipcMain.handle("gamemode:enable", event => gameModeForEvent(event).enable());
ipcMain.handle("gamemode:disable", event => gameModeForEvent(event).disable());
ipcMain.handle("gamemode:set-profile", (event, profileId) => gameModeForEvent(event).setProfile(profileId));
ipcMain.handle("gamemode:set-option", (event, optionId, enabled) => gameModeForEvent(event).setOption(optionId, enabled));
ipcMain.handle("gamemode:set-auto", (event, enabled) => gameModeForEvent(event).setAutoActivate(enabled));
ipcMain.handle("gamemode:add-game", (event, gameId, profile) => gameModeForEvent(event).addSelectedGame(gameId, profile));
ipcMain.handle("gamemode:remove-game", (event, gameId) => gameModeForEvent(event).removeSelectedGame(gameId));
ipcMain.handle("gamemode:set-game-profile", (event, gameId, profile) => gameModeForEvent(event).setSelectedGameProfile(gameId, profile));
ipcMain.handle("gamemode:request-elevation", event => gameModeForEvent(event).requestElevation());
ipcMain.handle("social:start", async event => {
  await currentProfile();
  return socialServiceForEvent(event).start();
});
ipcMain.handle("social:stop", event => socialServiceForEvent(event).stop());
ipcMain.handle("social:profile", event => socialServiceForEvent(event).getProfile());
ipcMain.handle("social:privacy", event => socialServiceForEvent(event).getPrivacy());
ipcMain.handle("social:update-profile", (event, username, displayName) =>
  socialServiceForEvent(event).updateProfile(username, displayName));
ipcMain.handle("social:update-privacy", (event, settings) =>
  socialServiceForEvent(event).updatePrivacy(settings));
ipcMain.handle("social:search-users", (event, query) =>
  socialServiceForEvent(event).searchUsers(query));
ipcMain.handle("social:list-connections", event => socialServiceForEvent(event).listConnections());
ipcMain.handle("social:send-friend-request", (event, username) =>
  socialServiceForEvent(event).sendFriendRequest(username));
ipcMain.handle("social:respond-friend-request", (event, requestId, accept) =>
  socialServiceForEvent(event).respondFriendRequest(requestId, accept));
ipcMain.handle("social:remove-friend", (event, username) =>
  socialServiceForEvent(event).removeFriend(username));
ipcMain.handle("social:block-user", (event, username) =>
  socialServiceForEvent(event).blockUser(username));
ipcMain.handle("social:unblock-user", (event, username) =>
  socialServiceForEvent(event).unblockUser(username));
ipcMain.handle("social:list-blocks", event => socialServiceForEvent(event).listBlocks());
ipcMain.handle("social:report-user", (event, username, category, details) =>
  socialServiceForEvent(event).reportUser(username, category, details));
ipcMain.handle("social:create-conversation", (event, username) =>
  socialServiceForEvent(event).createConversation(username));
ipcMain.handle("social:list-conversations", event => socialServiceForEvent(event).listConversations());
ipcMain.handle("social:watch-conversation", (event, conversationId) =>
  socialServiceForEvent(event).watchConversation(conversationId));
ipcMain.handle("social:list-messages", (event, conversationId) =>
  socialServiceForEvent(event).listMessages(conversationId));
ipcMain.handle("social:send-message", (event, conversationId, body) =>
  socialServiceForEvent(event).sendMessage(conversationId, body));
ipcMain.handle("social:toggle-reaction", (event, messageId, conversationId, emoji) =>
  socialServiceForEvent(event).toggleReaction(messageId, conversationId, emoji));
ipcMain.handle("social:list-presence", event => socialServiceForEvent(event).listFriendPresence());
ipcMain.handle("updater:get-state", () => updaterState);
ipcMain.on("updater:retry", () => {
  updaterState = { status: "checking", version: "", releaseNotes: "Release Notes werden geprüft.", progress: 0, error: "" };
  sendUpdaterState();
  checkForGhostCoreUpdate();
});
ipcMain.on("updater:install", () => {
  if (updaterState.status !== "downloaded") return;
  autoUpdater.quitAndInstall(false, true);
});
ipcMain.on("updater:quit", () => app.quit());
ipcMain.handle("discord:disconnect", async event => {
  cancelAuthorization(event.sender.id);
  const { error } = await getSupabase().auth.signOut();
  if (error) throw error;
});
ipcMain.on("discord:cancel", event => cancelAuthorization(event.sender.id));

ipcMain.on("win:minimize", event => BrowserWindow.fromWebContents(event.sender)?.minimize());
ipcMain.on("win:toggle-maximize", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.isMaximized() ? win.unmaximize() : win.maximize();
});
ipcMain.on("win:close", event => BrowserWindow.fromWebContents(event.sender)?.close());

app.whenReady().then(() => {
  gameLibrary = createGameLibrary({ app, dialog, shell, nativeImage });
  gameModeService = createGameModeService({
    app,
    getWindow: () => mainWindow,
    getGameLibrary: requireGameLibrary,
  });
  gameModeService.init().catch(error =>
    console.error("Ghost Core: Game Mode konnte nicht initialisiert werden:", error.message));
  socialService = createSocialService({
    getClient: getSupabase,
    getWindow: () => mainWindow,
    getGameLibrary: requireGameLibrary,
  });
  configureAutoUpdates();
});
app.on("before-quit", event => {
  socialService?.stop().catch(error =>
    console.error("Ghost Core: sozialer Dienst konnte nicht sauber beendet werden:", error.message));
  if (gameModeService && !gameModeShutdownCompleted) {
    event.preventDefault();
    gameModeShutdownCompleted = true;
    gameModeService.shutdown()
      .catch(error => console.error("Ghost Core: Game-Mode-Rollback beim Beenden fehlgeschlagen:", error.message))
      .finally(() => app.quit());
  }
});
app.on("window-all-closed", () => {
  app.quit();
});
