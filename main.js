const { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, powerMonitor, safeStorage, shell, Tray } = require("electron");
const { createPlaytimeTracker } = require("./playtime-service");
const { createGameDnaService } = require("./game-dna-service");
const { createClient } = require("@supabase/supabase-js");
const WebSocket = require("ws");
const { autoUpdater } = require("electron-updater");
const { execFile } = require("child_process");
const { createGameLibrary } = require("./game-library");
const { createGpuService } = require("./gpu-service");
const { createGameModeService } = require("./game-mode-service");
const { createTweakService } = require("./tweak-service");
const { createMaintenanceService } = require("./maintenance-service");
const { createNetworkService } = require("./network-service");
const { createWindowsManagementService } = require("./windows-management-service");
const { createDriverService } = require("./driver-service");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { createSocialService } = require("./social-service");
const { createUpdateInstaller } = require("./app/update-lifecycle");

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
let gpuService;
let gameModeService;
let tweakService;
let maintenanceService;
let networkService;
let driverService;
let windowsManagementService;
let socialService;
let playtimeTracker=null, tray=null, quitting=false, trayHintShown=false;
let gameDnaService=null;
let shutdownPromise;
let shutdownComplete = false;
let updateInstallInProgress = false;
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

function Read-PowerCfgValue {
  param([string]$Subgroup, [string]$Setting)
  $out = (& powercfg /q SCHEME_CURRENT $Subgroup $Setting 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { return $null }
  $ac = $null
  $dc = $null
  $acMatch = [regex]::Match($out, '(?is)(?:Current AC|Netzbetrieb|AC Power).*?0x([0-9a-fA-F]+)')
  $dcMatch = [regex]::Match($out, '(?is)(?:Current DC|Batteriebetrieb|DC Power|Battery).*?0x([0-9a-fA-F]+)')
  if ($acMatch.Success) { $ac = [Convert]::ToInt32($acMatch.Groups[1].Value, 16) }
  if ($dcMatch.Success) { $dc = [Convert]::ToInt32($dcMatch.Groups[1].Value, 16) }
  foreach ($line in ($out -split "\r?\n")) {
    $hex = [regex]::Match([string]$line, '0x([0-9a-fA-F]+)')
    if (-not $hex.Success) { continue }
    if ($line -match '(?i)(AC|Netzbetrieb|Current.*Power)') {
      $ac = [Convert]::ToInt32($hex.Groups[1].Value, 16)
    } elseif ($line -match '(?i)(DC|Batterie|Battery|On Battery)') {
      $dc = [Convert]::ToInt32($hex.Groups[1].Value, 16)
    }
  }
  if ($null -eq $ac -or $null -eq $dc) {
    $matches = [regex]::Matches($out, '0x([0-9a-fA-F]+)')
    if ($matches.Count -ge 2) {
      if ($null -eq $ac) { $ac = [Convert]::ToInt32($matches[0].Groups[1].Value, 16) }
      if ($null -eq $dc) { $dc = [Convert]::ToInt32($matches[1].Groups[1].Value, 16) }
    }
  }
  if ($null -eq $ac -or $null -eq $dc) { return $null }
  return [ordered]@{ ac = [int]$ac; dc = [int]$dc }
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
    explorerHideFileExt = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'HideFileExt'
    explorerHiddenFiles = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'Hidden'
    explorerFullPath = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'FullPath'
    advertisingIdEnabled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\AdvertisingInfo' 'Enabled'
    gameDvrHistory = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\GameDVR' 'HistoricalCaptureEnabled'
    keyboardSpeed = Read-RegistryValue 'HKCU:\Control Panel\Keyboard' 'KeyboardSpeed'
    keyboardDelay = Read-RegistryValue 'HKCU:\Control Panel\Keyboard' 'KeyboardDelay'
    mouseTrails = Read-RegistryValue 'HKCU:\Control Panel\Mouse' 'MouseTrails'
    locationAccess = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\location' 'Value'
    feedbackCount = Read-RegistryValue 'HKCU:\Software\Microsoft\Siuf\Rules' 'NumberOfSIUFInPeriod'
    tipsSoftLanding = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'SoftLandingEnabled'
    tipsSubscribed338389 = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'SubscribedContent-338389Enabled'
    tipsSubscribed310093 = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'SubscribedContent-310093Enabled'
    tipsSystemPane = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'SystemPaneSuggestionsEnabled'
    appsSilent = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'SilentInstalledAppsEnabled'
    appsPreInstalled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'PreInstalledAppsEnabled'
    appsOemPreInstalled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'OemPreInstalledAppsEnabled'
    explorerShowRecent = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer' 'ShowRecent'
    explorerShowFrequent = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer' 'ShowFrequent'
    searchboxTaskbarMode = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Search' 'SearchboxTaskbarMode'
    startTrackDocs = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'Start_TrackDocs'
    hiberbootEnabled = Read-RegistryValue 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Power' 'HiberbootEnabled'
    screenSaveActive = Read-RegistryValue 'HKCU:\Control Panel\Desktop' 'ScreenSaveActive'
    screenSaveIsSecure = Read-RegistryValue 'HKCU:\Control Panel\Desktop' 'ScreenSaveIsSecure'
    screenSaveTimeOut = Read-RegistryValue 'HKCU:\Control Panel\Desktop' 'ScreenSaveTimeOut'
    displayOff = Read-PowerCfgValue '7516b95f-f776-4464-8c53-06167f40cc99' '3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e'
    sleepAfter = Read-PowerCfgValue '238c9fa8-0aad-41ed-83f4-97be242c8f20' '29f6c1db-86da-48c5-9fdb-f2b67b1f44da'
    diskOff = Read-PowerCfgValue '0012ee47-9041-4b5d-9b77-535fba8b1442' '6738e2c4-e8a5-4a42-b16a-e040e769756e'
    usbSuspend = Read-PowerCfgValue '2a737441-1930-4402-8d77-b2bebba308a3' '48e6b7a6-50f5-4782-a5d4-53bb8f07e226'
    displayOffShort = Read-PowerCfgValue '7516b95f-f776-4464-8c53-06167f40cc99' '3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e'
    displayOffNever = Read-PowerCfgValue '7516b95f-f776-4464-8c53-06167f40cc99' '3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e'
    sleepAfterShort = Read-PowerCfgValue '238c9fa8-0aad-41ed-83f4-97be242c8f20' '29f6c1db-86da-48c5-9fdb-f2b67b1f44da'
    sleepNever = Read-PowerCfgValue '238c9fa8-0aad-41ed-83f4-97be242c8f20' '29f6c1db-86da-48c5-9fdb-f2b67b1f44da'
    diskOffShort = Read-PowerCfgValue '0012ee47-9041-4b5d-9b77-535fba8b1442' '6738e2c4-e8a5-4a42-b16a-e040e769756e'
    diskNever = Read-PowerCfgValue '0012ee47-9041-4b5d-9b77-535fba8b1442' '6738e2c4-e8a5-4a42-b16a-e040e769756e'
    wakeTimers = Read-PowerCfgValue '238c9fa8-0aad-41ed-83f4-97be242c8f20' 'bd3b718a-0680-4d9d-8ab2-e1d2b4ac806d'
    pcieAspm = Read-PowerCfgValue '501a4d13-42af-4429-9fd1-a8218c268e20' 'ee12f906-d277-404b-b6da-e5fa1a576df5'
    hibernateEnabled = Read-RegistryValue 'HKLM:\SYSTEM\CurrentControlSet\Control\Power' 'HibernateEnabled'
    telemetry = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\DataCollection' 'AllowTelemetry'
    activityFeed = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' 'EnableActivityFeed'
    publishUserActivities = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' 'PublishUserActivities'
    uploadUserActivities = Read-RegistryValue 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\System' 'UploadUserActivities'
    searchSuggestionsDisabled = Read-RegistryValue 'HKCU:\Software\Policies\Microsoft\Windows\Explorer' 'DisableSearchBoxSuggestions'
    explorerLaunchTo = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'LaunchTo'
    lockScreenTipsOverlay = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'RotatingLockScreenOverlayEnabled'
    lockScreenTipsSubscribed = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'SubscribedContent-338387Enabled'
    spotlightEnabled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager' 'RotatingLockScreenEnabled'
    autoplayDisabled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\AutoplayHandlers' 'DisableAutoplay'
    startRecommendations = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'Start_IrisRecommendations'
    searchHighlights = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\SearchSettings' 'IsDynamicSearchBoxEnabled'
    gameBarTips = Read-RegistryValue 'HKCU:\Software\Microsoft\GameBar' 'ShowStartupPanel'
    animateMinimize = Read-RegistryValue 'HKCU:\Control Panel\Desktop\WindowMetrics' 'MinAnimate'
    enableTransparency = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' 'EnableTransparency'
    startupDelay = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'StartupDelayInMSec'
    waitForIdle = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Serialize' 'WaitForIdleState'
    backgroundAppsDisabled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\BackgroundAccessApplications' 'GlobalUserDisabled'
    taskbarAnimations = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarAnimations'
    mouseSensitivity = Read-RegistryValue 'HKCU:\Control Panel\Mouse' 'MouseSensitivity'
    wheelScrollLines = Read-RegistryValue 'HKCU:\Control Panel\Desktop' 'WheelScrollLines'
    tailoredExperiences = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Privacy' 'TailoredExperiencesWithDiagnosticDataEnabled'
    tailoredPolicy = Read-RegistryValue 'HKCU:\Software\Policies\Microsoft\Windows\CloudContent' 'DisableTailoredExperiencesWithDiagnosticData'
    startTrackProgs = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'Start_TrackProgs'
    clipboardHistory = Read-RegistryValue 'HKCU:\Software\Microsoft\Clipboard' 'EnableClipboardHistory'
    errorReportingDisabled = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\Windows Error Reporting' 'Disabled'
    onlineSpeechAccepted = Read-RegistryValue 'HKCU:\Software\Microsoft\Speech_OneCore\Settings\OnlineSpeechPrivacy' 'HasAccepted'
    inputTextRestricted = Read-RegistryValue 'HKCU:\Software\Microsoft\InputPersonalization' 'RestrictImplicitTextCollection'
    inputInkRestricted = Read-RegistryValue 'HKCU:\Software\Microsoft\InputPersonalization' 'RestrictImplicitInkCollection'
    inputHarvestContacts = Read-RegistryValue 'HKCU:\Software\Microsoft\InputPersonalization\TrainedDataStore' 'HarvestContacts'
    inputInkingValue = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CPSS\Store\InkingAndTypingPersonalization' 'Value'
    personalizationAccepted = Read-RegistryValue 'HKCU:\Software\Microsoft\Personalization\Settings' 'AcceptedPrivacyPolicy'
    webcamAccess = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam' 'Value'
    webcamNonPackaged = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam\NonPackaged' 'Value'
    microphoneAccess = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone' 'Value'
    microphoneNonPackaged = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged' 'Value'
    taskbarAl = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarAl'
    taskbarDa = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'TaskbarDa'
    showTaskViewButton = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'ShowTaskViewButton'
    showSecondsInSystemClock = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'ShowSecondsInSystemClock'
    useCompactMode = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'UseCompactMode'
    hideIcons = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'HideIcons'
    syncProviderNotifications = Read-RegistryValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced' 'ShowSyncProviderNotifications'
  }
} | ConvertTo-Json -Compress -Depth 6
`;

function numericValue(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object" && value !== null &&
      Number.isFinite(Number(value.ac)) && Number.isFinite(Number(value.dc))) {
    return value;
  }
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

  const addLooseCheck = (key, title, names, test, notAppliedStatus, notAppliedDetail) => {
    const values = names.map(registryNumber);
    if (values.some(value => value === null)) {
      checks.push({ key, title, status: notAppliedStatus, detail: notAppliedDetail });
      return;
    }
    checks.push(makeScanCheck(key, title, values, test, notAppliedStatus, notAppliedDetail));
  };
  const textValue = name => typeof settings[name] === "string" ? settings[name].toLowerCase() : null;
  const addTextCheck = (key, title, names, expected, appliedDetail, notAppliedDetail) => {
    const values = names.map(textValue);
    const applied = values.every(value => value === expected);
    checks.push({
      key, title, status: applied ? "applied" : "optional",
      detail: applied ? appliedDetail : notAppliedDetail,
    });
  };

  addLooseCheck(
    "gaming:0", "Windows Game Mode",
    ["autoGameModeEnabled"],
    values => values[0] === 1,
    "recommended", "Der Windows-Spielmodus ist nicht aktiviert. Prüfe ihn in Windows unter Einstellungen → Gaming → Spielmodus.",
  );
  addLooseCheck(
    "gaming:2", "Game DVR / Game Bar",
    ["gameDvrEnabled", "appCaptureEnabled"],
    values => values.every(value => value === 0),
    "optional", "Aufnahmen sind möglicherweise aktiviert. Nur ändern, wenn du Game Bar-Aufnahmen nicht nutzt.",
  );
  addLooseCheck(
    "gaming:1", "Game-DVR-Aufnahmeverlauf",
    ["gameDvrHistory"],
    values => values.every(value => value === 0),
    "optional", "Der historische Game-DVR-Aufnahmeverlauf ist nicht deaktiviert. Nicht ändern, wenn du Xbox-Aufnahmen nutzt.",
  );
  checks.push((() => {
    const value = registryNumber("gpuScheduling");
    if (value === null) return { key: "gpu:0", title: "Hardware-GPU-Scheduling", status: "unknown", detail: "Windows stellt keinen expliziten Scheduling-Wert bereit." };
    if (value === 2) return { key: "gpu:0", title: "Hardware-GPU-Scheduling", status: "applied", detail: "Der Registry-Wert steht explizit auf aktiviert." };
    return { key: "gpu:0", title: "Hardware-GPU-Scheduling", status: "optional", detail: "Windows verwendet einen anderen oder den Standardwert; die optimale Einstellung hängt von GPU und Treiber ab." };
  })());
  addLooseCheck(
    "input:0", "Mausbeschleunigung",
    ["mouseSpeed", "mouseThreshold1", "mouseThreshold2"],
    values => values.every(value => value === 0),
    "optional", "Mausbeschleunigung ist aktiv. Das Abschalten ist eine persönliche Präferenz, besonders bei kompetitiven Spielen.",
  );
  addLooseCheck(
    "input:1", "Tastatur-Wiederholung",
    ["keyboardSpeed", "keyboardDelay"],
    values => values[0] === 31 && values[1] === 0,
    "optional", "Die Tastatur-Wiederholung ist nicht auf die schnellste Stufe gesetzt.",
  );
  addLooseCheck(
    "input:2", "Mausspur",
    ["mouseTrails"],
    values => values[0] === 0,
    "optional", "Die sichtbare Mausspur ist nicht deaktiviert.",
  );
  addLooseCheck(
    "windows:0", "Windows-Tipps & Vorschläge",
    ["tipsSoftLanding", "tipsSubscribed338389", "tipsSubscribed310093", "tipsSystemPane"],
    values => values.every(value => value === 0),
    "optional", "Windows zeigt weiterhin Tipps und Vorschläge an.",
  );
  addLooseCheck(
    "windows:1", "Websuche im Startmenü",
    ["searchSuggestionsDisabled"],
    values => values[0] === 1,
    "optional", "Windows-Suchvorschläge sind nicht per Richtlinie deaktiviert.",
  );
  addLooseCheck(
    "windows:2", "Vorgeschlagene Apps",
    ["appsSilent", "appsPreInstalled", "appsOemPreInstalled"],
    values => values.every(value => value === 0),
    "optional", "Windows darf weiterhin vorgeschlagene Apps im Hintergrund installieren.",
  );
  addLooseCheck(
    "windows:3", "Zuletzt verwendete Dokumente",
    ["startTrackDocs"],
    values => values[0] === 0,
    "optional", "Windows verfolgt zuletzt geöffnete Dokumente für Startmenü und Sprunglisten.",
  );
  addLooseCheck(
    "windows:4", "Explorer-Startansicht",
    ["explorerLaunchTo"],
    values => values[0] === 1,
    "optional", "Der Explorer startet nicht explizit mit „Dieser PC“.",
  );
  addLooseCheck(
    "windows:5", "Sperrbildschirm-Tipps",
    ["lockScreenTipsOverlay", "lockScreenTipsSubscribed"],
    values => values.every(value => value === 0),
    "optional", "Windows zeigt auf dem Sperrbildschirm weiterhin Tipps und Hinweise an.",
  );
  addLooseCheck(
    "windows:6", "Sperrbildschirm-Spotlight",
    ["spotlightEnabled"],
    values => values[0] === 0,
    "optional", "Windows Spotlight ist auf dem Sperrbildschirm nicht deaktiviert.",
  );
  addLooseCheck(
    "windows:7", "AutoPlay",
    ["autoplayDisabled"],
    values => values[0] === 1,
    "optional", "AutoPlay ist für Wechseldatenträger nicht deaktiviert.",
  );
  addLooseCheck(
    "windows:8", "Startmenü-Empfehlungen",
    ["startRecommendations"],
    values => values[0] === 0,
    "optional", "Das Startmenü kann weiterhin Empfehlungen anzeigen.",
  );
  addLooseCheck(
    "windows:9", "Such-Highlights",
    ["searchHighlights"],
    values => values[0] === 0,
    "optional", "Die Windows-Suche kann weiterhin Such-Highlights anzeigen.",
  );
  addLooseCheck(
    "gaming:3", "Game Bar-Starttipps",
    ["gameBarTips"],
    values => values[0] === 0,
    "optional", "Die Xbox Game Bar kann weiterhin Starttipps anzeigen.",
  );
  addLooseCheck(
    "performance:0", "Fensteranimationen",
    ["animateMinimize"],
    values => values[0] === 0,
    "optional", "Fenster werden weiterhin mit Minimieren- und Maximieren-Animation dargestellt.",
  );
  addLooseCheck(
    "performance:1", "Transparenzeffekte",
    ["enableTransparency"],
    values => values[0] === 0,
    "optional", "Transparenzeffekte sind nicht deaktiviert.",
  );
  addLooseCheck(
    "performance:2", "Startverzögerung von Autostart-Apps",
    ["startupDelay", "waitForIdle"],
    values => values.every(value => value === 0),
    "optional", "Windows verzögert den Start von Autostart-Programmen weiterhin.",
  );
  addLooseCheck(
    "performance:3", "Hintergrund-Apps",
    ["backgroundAppsDisabled"],
    values => values[0] === 1,
    "optional", "Hintergrund-Apps sind nicht global deaktiviert.",
  );
  addLooseCheck(
    "performance:4", "Taskleisten-Animationen",
    ["taskbarAnimations"],
    values => values[0] === 0,
    "optional", "Taskleisten-Animationen sind nicht deaktiviert.",
  );
  addLooseCheck(
    "input:3", "Mausgeschwindigkeit",
    ["mouseSensitivity"],
    values => values[0] === 10,
    "optional", "Die Mausgeschwindigkeit steht nicht auf dem Standardwert 10 von 20.",
  );
  addLooseCheck(
    "input:4", "Mausrad-Scrollweite",
    ["wheelScrollLines"],
    values => values[0] === 5,
    "optional", "Das Mausrad scrollt nicht auf 5 Zeilen pro Raste.",
  );
  addLooseCheck(
    "privacy:0", "Werbe-ID",
    ["advertisingIdEnabled"],
    values => values[0] === 0,
    "recommended", "Die Windows-Werbe-ID ist nicht deaktiviert. Du kannst sie unter Einstellungen → Datenschutz & Sicherheit ausschalten.",
  );
  addTextCheck(
    "privacy:1", "Standortzugriff für Apps",
    ["locationAccess"], "deny",
    "Der Standortzugriff für Apps ist auf „Verweigern“ gesetzt.",
    "Der Standortzugriff für Apps ist nicht auf „Verweigern“ gesetzt.",
  );
  addLooseCheck(
    "privacy:2", "Windows-Feedbackanfragen",
    ["feedbackCount"],
    values => values[0] === 0,
    "optional", "Windows kann weiterhin regelmäßig nach Feedback fragen.",
  );
  addLooseCheck(
    "privacy:3", "Maßgeschneiderte Erlebnisse",
    ["tailoredExperiences", "tailoredPolicy"],
    values => values[0] === 0 && values[1] === 1,
    "optional", "Windows kann Diagnosedaten weiterhin für personalisierte Tipps und Empfehlungen nutzen.",
  );
  addLooseCheck(
    "privacy:4", "App-Startverfolgung",
    ["startTrackProgs"],
    values => values[0] === 0,
    "optional", "Windows verfolgt weiterhin gestartete Apps für Startmenü und Suche.",
  );
  addLooseCheck(
    "privacy:5", "Zwischenablage-Verlauf",
    ["clipboardHistory"],
    values => values[0] === 0,
    "optional", "Der Zwischenablage-Verlauf ist nicht deaktiviert.",
  );
  addLooseCheck(
    "privacy:6", "Windows-Fehlerberichte",
    ["errorReportingDisabled"],
    values => values[0] === 1,
    "optional", "Windows-Fehlerberichte sind nicht deaktiviert.",
  );
  addLooseCheck(
    "privacy:7", "Online-Spracherkennung",
    ["onlineSpeechAccepted"],
    values => values[0] === 0,
    "optional", "Die Online-Spracherkennung ist nicht deaktiviert.",
  );
  addLooseCheck(
    "privacy:8", "Eingabe- und Handschrift-Sammlung",
    ["inputTextRestricted", "inputInkRestricted", "inputHarvestContacts", "inputInkingValue", "personalizationAccepted"],
    values => values[0] === 1 && values[1] === 1 && values[2] === 0 && values[3] === 0 && values[4] === 0,
    "optional", "Windows kann weiterhin Tipp-, Handschrift- und Kontaktdaten für die Personalisierung sammeln.",
  );
  addTextCheck(
    "privacy:9", "Kamera-Zugriff für Apps",
    ["webcamAccess", "webcamNonPackaged"], "deny",
    "Der Kamera-Zugriff ist für Apps und Desktop-Programme verweigert.",
    "Der Kamera-Zugriff ist nicht für alle Apps verweigert.",
  );
  addTextCheck(
    "privacy:10", "Mikrofon-Zugriff für Apps",
    ["microphoneAccess", "microphoneNonPackaged"], "deny",
    "Der Mikrofon-Zugriff ist für Apps und Desktop-Programme verweigert.",
    "Der Mikrofon-Zugriff ist nicht für alle Apps verweigert.",
  );
  addLooseCheck(
    "power:0", "Bildschirmschoner",
    ["screenSaveActive"],
    values => values[0] === 0,
    "optional", "Der Bildschirmschoner ist für dieses Benutzerkonto aktiviert.",
  );
  addLooseCheck(
    "power:1", "Bildschirmschoner-Sperre",
    ["screenSaveIsSecure"],
    values => values[0] === 0,
    "optional", "Nach dem Bildschirmschoner ist die Windows-Anmeldung weiterhin als Sperre aktiviert.",
  );
  addLooseCheck(
    "power:2", "Bildschirmschoner-Wartezeit",
    ["screenSaveTimeOut"],
    values => values[0] === 600,
    "optional", "Der Bildschirmschoner wartet nicht auf 10 Minuten.",
  );
  addLooseCheck(
    "power:3", "Bildschirm-Abschaltzeit",
    ["displayOff"],
    values => values[0]?.ac === 600 && values[0]?.dc === 600,
    "optional", "Der Bildschirm wird nicht nach 10 Minuten für Netz- und Batteriebetrieb abgeschaltet.",
  );
  addLooseCheck(
    "power:4", "Ruhezustand",
    ["sleepAfter"],
    values => values[0]?.ac === 1800 && values[0]?.dc === 1800,
    "optional", "Der PC wird nicht nach 30 Minuten Inaktivität in den Energiesparmodus versetzt.",
  );
  addLooseCheck(
    "power:5", "Festplatten-Ruhezeit",
    ["diskOff"],
    values => values[0]?.ac === 1800 && values[0]?.dc === 1800,
    "optional", "Interne Festplatten nutzen nicht die eingestellte Ruhezeit von 30 Minuten.",
  );
  addLooseCheck(
    "power:6", "USB-Energiesparen",
    ["usbSuspend"],
    values => values[0]?.ac === 0 && values[0]?.dc === 0,
    "optional", "Windows darf angeschlossene USB-Geräte weiterhin ausschalten.",
  );
  addLooseCheck("power:7", "Bildschirm-Abschaltzeit kurz", ["displayOffShort"], values => values[0]?.ac === 300 && values[0]?.dc === 300, "optional", "Der Bildschirm wird nicht nach 5 Minuten abgeschaltet.");
  addLooseCheck("power:8", "Bildschirm nie abschalten", ["displayOffNever"], values => values[0]?.ac === 0 && values[0]?.dc === 0, "optional", "Der Bildschirm wird weiterhin automatisch abgeschaltet.");
  addLooseCheck("power:9", "Ruhezustand kurz", ["sleepAfterShort"], values => values[0]?.ac === 900 && values[0]?.dc === 900, "optional", "Der Ruhezustand startet nicht nach 15 Minuten.");
  addLooseCheck("power:10", "Ruhezustand nie", ["sleepNever"], values => values[0]?.ac === 0 && values[0]?.dc === 0, "optional", "Der Ruhezustand kann weiterhin automatisch starten.");
  addLooseCheck("power:11", "Festplatten-Ruhezeit kurz", ["diskOffShort"], values => values[0]?.ac === 600 && values[0]?.dc === 600, "optional", "Festplatten werden nicht nach 10 Minuten in die Ruhephase versetzt.");
  addLooseCheck("power:12", "Festplatten nie ausschalten", ["diskNever"], values => values[0]?.ac === 0 && values[0]?.dc === 0, "optional", "Festplatten können weiterhin automatisch ruhen.");
  addLooseCheck("power:13", "Weckzeitgeber", ["wakeTimers"], values => values[0]?.ac === 0 && values[0]?.dc === 0, "optional", "Geplante Aufgaben können den PC weiterhin aufwecken.");
  addLooseCheck("power:14", "PCIe-ASPMPower-saving", ["pcieAspm"], values => values[0]?.ac === 0 && values[0]?.dc === 0, "optional", "PCIe-Energiesparen bleibt aktiviert.");
  addLooseCheck("power:15", "Ruhemodus", ["hibernateEnabled"], values => values[0] === 0, "optional", "Der Windows-Ruhemodus und Schnellstart sind weiterhin aktiviert.");
  addLooseCheck(
    "registry:0", "Menüverzögerung",
    ["menuShowDelay"],
    values => values[0] === 0,
    "optional", "Die Windows-Menüverzögerung ist nicht auf 0 ms gesetzt; das ist eine reine Komforteinstellung.",
  );
  addLooseCheck(
    "registry:1", "Dateinamenerweiterungen",
    ["explorerHideFileExt"],
    values => values[0] === 0,
    "optional", "Dateinamenerweiterungen werden im Explorer ausgeblendet.",
  );
  addLooseCheck(
    "registry:2", "Versteckte Dateien",
    ["explorerHiddenFiles"],
    values => values[0] === 1,
    "optional", "Versteckte Dateien werden im Explorer ausgeblendet.",
  );
  addLooseCheck(
    "registry:3", "Vollständiger Explorer-Pfad",
    ["explorerFullPath"],
    values => values[0] === 1,
    "optional", "Der vollständige Ordnerpfad wird nicht in der Explorer-Titelleiste angezeigt.",
  );
  addLooseCheck(
    "registry:4", "Zuletzt verwendete Dateien im Schnellzugriff",
    ["explorerShowRecent", "explorerShowFrequent"],
    values => values.every(value => value === 0),
    "optional", "Zuletzt oder häufig verwendete Dateien werden im Explorer-Schnellzugriff angezeigt.",
  );
  addLooseCheck(
    "registry:5", "Suchfeld in der Taskleiste",
    ["searchboxTaskbarMode"],
    values => values[0] === 0,
    "optional", "Das Suchfeld ist in der Taskleiste sichtbar.",
  );
  addLooseCheck(
    "registry:6", "Taskleiste linksbündig",
    ["taskbarAl"],
    values => values[0] === 0,
    "optional", "Die Taskleiste ist nicht linksbündig ausgerichtet.",
  );
  addLooseCheck(
    "registry:7", "Widgets-Schaltfläche",
    ["taskbarDa"],
    values => values[0] === 0,
    "optional", "Die Widgets-Schaltfläche ist nicht ausgeblendet.",
  );
  addLooseCheck(
    "registry:8", "Aufgabenansicht-Schaltfläche",
    ["showTaskViewButton"],
    values => values[0] === 0,
    "optional", "Die Aufgabenansicht-Schaltfläche ist nicht ausgeblendet.",
  );
  addLooseCheck(
    "registry:9", "Sekunden in der Taskleisten-Uhr",
    ["showSecondsInSystemClock"],
    values => values[0] === 1,
    "optional", "Die Taskleisten-Uhr zeigt keine Sekunden an.",
  );
  addLooseCheck(
    "registry:10", "Kompakte Explorer-Ansicht",
    ["useCompactMode"],
    values => values[0] === 1,
    "optional", "Die kompakte Ordneransicht ist nicht aktiviert.",
  );
  addLooseCheck(
    "registry:11", "Desktop-Symbole",
    ["hideIcons"],
    values => values[0] === 1,
    "optional", "Desktop-Symbole sind nicht ausgeblendet.",
  );
  addLooseCheck(
    "registry:12", "Synchronisierungs-Hinweise",
    ["syncProviderNotifications"],
    values => values[0] === 0,
    "optional", "Synchronisierungs-Hinweise im Explorer sind nicht ausgeblendet.",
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

function tweakServiceForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Tweak-Aufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  if (!tweakService) throw new Error("Der Tweak-Dienst ist noch nicht bereit.");
  return tweakService;
}

function maintenanceServiceForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Bereinigungsaufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  if (!maintenanceService) throw new Error("Der Bereinigungsdienst ist noch nicht bereit.");
  return maintenanceService;
}

function networkServiceForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Netzwerkaufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  if (!networkService) throw new Error("Der Netzwerkdienst ist noch nicht bereit.");
  return networkService;
}

function driverServiceForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Treiberaufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  if (!driverService) throw new Error("Der Treiberdienst ist noch nicht bereit.");
  return driverService;
}

function windowsManagementServiceForEvent(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error("Windows-Verwaltungsaufruf von einem nicht autorisierten Fenster abgelehnt.");
  }
  if (!windowsManagementService) throw new Error("Der Windows-Verwaltungsdienst ist noch nicht bereit.");
  return windowsManagementService;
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

function readSecureValues(filePath, dataLabel = "Supabase-Sitzung") {
  let encrypted;
  try {
    encrypted = fs.readFileSync(filePath);
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }

  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(`Windows kann die ${dataLabel} nicht sicher entschlüsseln.`);
  }

  let values;
  try {
    values = JSON.parse(safeStorage.decryptString(encrypted));
  } catch (error) {
    throw new Error(`Die gespeicherte ${dataLabel} ist ungültig: ${error.message}`);
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new Error(`Die gespeicherte ${dataLabel} hat ein ungültiges Format.`);
  }
  return values;
}

function createSecureStorage(fileName = "supabase-session.bin", dataLabel = "Supabase-Sitzung") {
  const filePath = path.join(app.getPath("userData"), fileName);
  const writeValues = (values) => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error(`Windows kann die ${dataLabel} nicht sicher verschlüsseln.`);
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, safeStorage.encryptString(JSON.stringify(values)));
  };

  return {
    getItem(key) {
      const values = readSecureValues(filePath, dataLabel);
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null;
    },
    setItem(key, value) {
      const values = readSecureValues(filePath, dataLabel);
      values[key] = value;
      writeValues(values);
    },
    removeItem(key) {
      const values = readSecureValues(filePath, dataLabel);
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
function showMainWindow(){
  if(!mainWindow||mainWindow.isDestroyed()) return;
  if(mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();mainWindow.focus();
}
function createTray(){
  if(tray) return tray;
  try{
    let image=nativeImage.createFromPath(APP_ICON_PATH);
    if(image.isEmpty()) image=nativeImage.createFromPath(path.join(__dirname,"app","assets","ghost-core-icon.png"));
    if(image.isEmpty()) throw new Error("Das Ghost-Core-Symbol konnte nicht geladen werden.");
    tray=new Tray(image);
    tray.setToolTip("Ghost Core");
    tray.setContextMenu(Menu.buildFromTemplate([
      {label:"Ghost Core öffnen",click:showMainWindow},
      {type:"separator"},
      {label:"Ghost Core beenden",click:()=>app.quit()},
    ]));
    tray.on("double-click",showMainWindow);
    tray.on("click",showMainWindow);
  }catch(error){console.error("Ghost Core: Infobereich nicht verfügbar:",error.message);tray=null;}
  return tray;
}
const activeDesktopNotifications=new Set();
ipcMain.on("notifications:show",(_event,item)=>{
  if(!Notification.isSupported()||!item||typeof item.title!=="string"||typeof item.body!=="string") return;
  const notification=new Notification({
    title:item.title.slice(0,100),body:item.body.slice(0,240),icon:APP_ICON_PATH,
  });
  activeDesktopNotifications.add(notification);
  const release=()=>activeDesktopNotifications.delete(notification);
  notification.on("close",release);
  notification.on("failed",release);
  notification.on("click",()=>{
    release();
    if(!mainWindow||mainWindow.isDestroyed()) return;
    if(mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
    mainWindow.webContents.send("notifications:open",item.target||null);
  });
  notification.show();
});

function createWindow() {
  const win = mainWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 860, minHeight: 600,
    frame: false, backgroundColor: "#07060b", title: "Ghost Core", icon: APP_ICON_PATH, show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, "app", "index.html"));
  createTray();
  win.once("ready-to-show", () => win.show());
  win.on("close",event=>{
    if(quitting||updateInstallInProgress) return;
    event.preventDefault();
    if(!tray){win.minimize();return;}
    win.hide();
    if(!trayHintShown&&Notification.isSupported()){
      trayHintShown=true;
      const hint=new Notification({title:"Ghost Core läuft im Hintergrund",body:"Über das Symbol im Infobereich kannst du Ghost Core wieder öffnen oder beenden.",icon:APP_ICON_PATH});
      activeDesktopNotifications.add(hint);
      hint.on("close",()=>activeDesktopNotifications.delete(hint));
      hint.on("failed",()=>activeDesktopNotifications.delete(hint));
      hint.on("click",()=>{activeDesktopNotifications.delete(hint);showMainWindow();});
      hint.show();
    }
  });
  win.webContents.once("destroyed", () => cancelAuthorization(win.webContents.id));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("closed", () => { if (mainWindow === win) mainWindow = null; });
  return win;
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

function prepareForQuit() {
  if (!shutdownPromise) {
    shutdownPromise = (async () => {
      playtimeTracker?.stop();
      gameDnaService?.stop();
      for (const [label, stop] of [
        ["sozialer Dienst", () => socialService?.stop()],
        ["Game Mode", () => gameModeService?.shutdown()],
        ["Netzwerkdienst", () => networkService?.shutdown()],
      ]) {
        try {
          if (label === "sozialer Dienst") {
            // Closing the chat connection may wait on the network. Do not hold
            // the update window open indefinitely while it disconnects.
            let timer;
            try {
              await Promise.race([
                Promise.resolve().then(stop),
                new Promise(resolve => { timer = setTimeout(resolve, 3000); }),
              ]);
            } finally { clearTimeout(timer); }
          } else {
            await stop();
          }
        } catch (error) {
          console.error(`Ghost Core: ${label} konnte nicht sauber beendet werden:`, error.message);
        }
      }
      shutdownComplete = true;
    })();
  }
  return shutdownPromise;
}

const updateInstaller = createUpdateInstaller({
  publishInstalling: () => {
    updateInstallInProgress = true;
    updaterState.status = "installing";
    updaterState.progress = 100;
    sendUpdaterState();
  },
  pause: () => new Promise(resolve => setTimeout(resolve, 400)),
  prepareForQuit,
  setCloseAllowed: allowed => { allowUpdateWindowClose = allowed; },
  closeWindow: () => {
    if (updateWindow && !updateWindow.isDestroyed()) updateWindow.close();
  },
  install: () => autoUpdater.quitAndInstall(true, true),
  onError: error => {
    updateInstallInProgress = false;
    if (!updateWindow || updateWindow.isDestroyed()) createUpdateWindow();
    showUpdaterError(error);
  },
});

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
    const win = createWindow();
    win.once("ready-to-show", () => {
      allowUpdateWindowClose = true;
      if (updateWindow && !updateWindow.isDestroyed()) updateWindow.close();
    });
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
    void updateInstaller.start();
  });
  autoUpdater.on("error", error => {
    if (updateInstallInProgress) updateInstaller.fail(error);
    else showUpdaterError(error);
  });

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
    return await syncProfile(client, sessionData.user, discordId, sessionData.session?.provider_token);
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

async function fetchDiscordProfile(providerToken) {
  if (typeof providerToken !== "string" || !providerToken) return null;
  try {
    const response = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${providerToken}` },
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) return null;
    const profile = await response.json();
    return profile && typeof profile.id === "string" ? profile : null;
  } catch {
    return null;
  }
}

function fallbackGhostCoreUsername(discordId) {
  return `gc_${BigInt(discordId).toString(36)}`;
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

async function syncProfile(client, user, discordId, providerToken = null) {
  const identity = getDiscordIdentity(user);
  const info = {
    ...(user.user_metadata && typeof user.user_metadata === "object" ? user.user_metadata : {}),
    ...(identity?.identity_data && typeof identity.identity_data === "object" ? identity.identity_data : {}),
  };
  const discordProfile = await fetchDiscordProfile(providerToken);
  const usernameValue = info.user_name || info.username || info.preferred_username || discordProfile?.username;
  const username = usernameValue
    ? normalizeDiscordUsername(usernameValue)
    : fallbackGhostCoreUsername(discordId);
  let savedDisplayName = null;
  if (!providerToken && !info.global_name) {
    const { data: saved } = await client.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
    savedDisplayName = saved?.display_name || null;
  }
  const displayNameValue = discordProfile?.global_name || info.global_name || savedDisplayName || info.full_name || info.name || discordProfile?.username || username;
  const displayName = (typeof displayNameValue === "string" ? displayNameValue : username).trim().slice(0, 48) || username;
  const avatarUrl = info.avatar_url || info.picture || (discordProfile?.avatar
    ? `https://cdn.discordapp.com/avatars/${discordId}/${discordProfile.avatar}.png?size=128`
    : null);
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
  ipcMain.handle("gpu:hardware", event => { gameLibraryForEvent(event); return gpuService.hardware(); });
  ipcMain.handle("gpu:profile", (event, id) => { gameLibraryForEvent(event); return gpuService.profile(id); });
  ipcMain.handle("gpu:apply", (event, id, preference) => { gameLibraryForEvent(event); return gpuService.apply(id, preference); });
  ipcMain.handle("gpu:restore", (event, id) => { gameLibraryForEvent(event); return gpuService.restore(id); });
ipcMain.handle("games:recent", event => gameLibraryForEvent(event).recent());
ipcMain.handle("games:icon", (event, gameId) => gameLibraryForEvent(event).getIcon(gameId));
ipcMain.handle("games:artwork", (event, gameId) => gameLibraryForEvent(event).getArtwork(gameId));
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
ipcMain.handle("gamemode:set-game-auto", (event, gameId, enabled) => gameModeForEvent(event).setSelectedGameAutoDetect(gameId, enabled));
ipcMain.handle("gamemode:release-ram", event => gameModeForEvent(event).releaseRam());
ipcMain.handle("gamemode:confirm-game", (event, exePath, name) => gameModeForEvent(event).confirmGame(exePath, name));
ipcMain.handle("gamemode:pick-game-exe", event => gameModeForEvent(event).pickGameExe());
ipcMain.handle("gamemode:ignore-process", (event, exePath, name) => gameModeForEvent(event).ignoreProcess(exePath, name));
ipcMain.handle("gamemode:clear-ignored", event => gameModeForEvent(event).clearIgnored());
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
ipcMain.handle("social:update-presence-status", (event, status) =>
  socialServiceForEvent(event).updatePresenceStatus(status));
ipcMain.handle("social:search-users", (event, query) =>
  socialServiceForEvent(event).searchUsers(query));
ipcMain.handle("social:list-connections", event => socialServiceForEvent(event).listConnections());
ipcMain.handle("social:send-friend-request", (event, username) =>
  socialServiceForEvent(event).sendFriendRequest(username));
ipcMain.handle("social:respond-friend-request", (event, requestId, accept) =>
  socialServiceForEvent(event).respondFriendRequest(requestId, accept));
ipcMain.handle("social:cancel-friend-request", (event, requestId) =>
  socialServiceForEvent(event).cancelFriendRequest(requestId));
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
ipcMain.handle("social:list-messages", (event, conversationId, markRead) =>
  socialServiceForEvent(event).listMessages(conversationId, markRead === true));
ipcMain.handle("social:send-message", (event, conversationId, body) =>
  socialServiceForEvent(event).sendMessage(conversationId, body));
ipcMain.handle("social:send-image", async (event, conversationId) => {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const selection = await dialog.showOpenDialog(parent, {
    title: "Bild für den Chat auswählen",
    properties: ["openFile"],
    filters: [{ name: "Bilder", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }],
  });
  if (selection.canceled) return null;
  return socialServiceForEvent(event).sendImage(conversationId, selection.filePaths[0]);
});
ipcMain.handle("social:send-image-data", (event, conversationId, bytes, name) =>
  socialServiceForEvent(event).sendImageData(conversationId, bytes, name));
ipcMain.handle("social:save-image", async (event, bytes, name) => {
  socialServiceForEvent(event);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > 50 * 1024 * 1024) {
    throw new Error("Das Bild darf höchstens 50 MB groß sein.");
  }
  const fileName = path.win32.basename(path.basename(String(name || "chat-bild.png"))).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
  const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
    title: "Chat-Bild speichern", defaultPath: fileName || "chat-bild.png",
  });
  if (result.canceled || !result.filePath) return false;
  await fs.promises.writeFile(result.filePath, Buffer.from(bytes));
  return true;
});
ipcMain.handle("social:current-game", event => socialServiceForEvent(event).getCurrentGame());
ipcMain.handle("social:invite-game", (event, username) =>
  socialServiceForEvent(event).inviteToGame(username));
ipcMain.handle("social:toggle-reaction", (event, messageId, conversationId, emoji) =>
  socialServiceForEvent(event).toggleReaction(messageId, conversationId, emoji));
ipcMain.handle("social:list-presence", event => socialServiceForEvent(event).listFriendPresence());
ipcMain.handle("tweaks:list", event => tweakServiceForEvent(event).list());
ipcMain.handle("tweaks:apply", (event, ids) => tweakServiceForEvent(event).apply(ids));
ipcMain.handle("tweaks:restore", (event, ids) => tweakServiceForEvent(event).restore(ids));
ipcMain.handle("tweaks:snapshots:list", event => tweakServiceForEvent(event).listSnapshots());
ipcMain.handle("tweaks:snapshots:create", event => tweakServiceForEvent(event).createSnapshot());
ipcMain.handle("tweaks:snapshots:restore", (event, id) => tweakServiceForEvent(event).restoreSnapshot(id));
ipcMain.handle("tweaks:snapshots:delete", (event, id) => tweakServiceForEvent(event).deleteSnapshot(id));
ipcMain.handle("windows-management:services-scan", event => windowsManagementServiceForEvent(event).scanServices());
ipcMain.handle("windows-management:service-mode", (event, id, mode) =>
  windowsManagementServiceForEvent(event).setServiceMode(id, mode));
ipcMain.handle("windows-management:service-state", (event, id, action) =>
  windowsManagementServiceForEvent(event).setServiceState(id, action));
ipcMain.handle("windows-management:service-restore", (event, id) =>
  windowsManagementServiceForEvent(event).restoreService(id));
ipcMain.handle("windows-management:startup-scan", event => windowsManagementServiceForEvent(event).scanStartup());
ipcMain.handle("windows-management:startup-enabled", (event, id, enabled) =>
  windowsManagementServiceForEvent(event).setStartupEnabled(id, enabled));
ipcMain.handle("windows-management:debloat-scan", event => windowsManagementServiceForEvent(event).scanDebloat());
ipcMain.handle("windows-management:debloat-remove", (event, id, scope) =>
  windowsManagementServiceForEvent(event).removeDebloatApp(id, scope));
ipcMain.handle("drivers:scan", event => driverServiceForEvent(event).scan());
ipcMain.handle("drivers:download", (event, scanId, updateIds) =>
  driverServiceForEvent(event).download(scanId, updateIds));
ipcMain.handle("cleanup:scan", event => maintenanceServiceForEvent(event).scanCleanup());
ipcMain.handle("cleanup:delete", (event, scanId, categoryIds) =>
  maintenanceServiceForEvent(event).deleteCleanupFiles(scanId, categoryIds));
ipcMain.handle("network:scan", event => networkServiceForEvent(event).scan());
ipcMain.handle("network:tests", event => networkServiceForEvent(event).runTests());
ipcMain.handle("network:probe", event => networkServiceForEvent(event).probe());
ipcMain.handle("network:flush-dns-cache", event => networkServiceForEvent(event).flushDnsCache());
ipcMain.handle("network:history", event => networkServiceForEvent(event).getHistory());
ipcMain.handle("network:dns-presets", event => networkServiceForEvent(event).getDnsPresets());
ipcMain.handle("network:change-state", event => networkServiceForEvent(event).getChangeState());
ipcMain.handle("network:apply-change", (event, input) => networkServiceForEvent(event).applyChange(input));
ipcMain.handle("network:confirm-change", (event, changeId) => networkServiceForEvent(event).confirmChange(changeId));
ipcMain.handle("network:restore-change", (event, changeId) => networkServiceForEvent(event).restoreChange(changeId));
ipcMain.handle("updater:get-state", () => updaterState);
ipcMain.on("updater:retry", () => {
  updaterState = { status: "checking", version: "", releaseNotes: "Release Notes werden geprüft.", progress: 0, error: "" };
  sendUpdaterState();
  checkForGhostCoreUpdate();
});
ipcMain.on("updater:install", () => {
  if (updaterState.status !== "downloaded") return;
  void updateInstaller.start();
});
ipcMain.on("updater:quit", () => {
  if (updateInstallInProgress) return;
  allowUpdateWindowClose = true;
  app.quit();
});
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
ipcMain.handle("playtime:snapshot",()=>playtimeTracker?.snapshot()||{games:[],totalMs:0,todayMs:0,activeName:null});
async function getGameDna(gameId) {
  if (!gameLibrary || !gameDnaService) throw new Error("Game DNA ist noch nicht bereit.");
  const { game, settings } = await gameLibrary.openSettings(gameId);
  const playtime = playtimeTracker?.snapshot().games.find(item =>
    item.name.trim().toLocaleLowerCase("de-DE") === game.name.trim().toLocaleLowerCase("de-DE")) || null;
  const { summarizeSettings } = require("./game-dna-service");
  return { game: { id: game.id, name: game.name, launcher: game.launcher },
    settings: summarizeSettings(settings), playtime, ...gameDnaService.getProfile(game.id) };
}
ipcMain.handle("dna:get", (_event, gameId) => getGameDna(gameId));
ipcMain.handle("dna:notes", async (_event, gameId, notes) => {
  await getGameDna(gameId);
  gameDnaService.saveNotes(gameId, notes);
  return getGameDna(gameId);
});

const primaryInstance=app.requestSingleInstanceLock();
if(!primaryInstance) app.quit();
app.on("second-instance",()=>{
  if(mainWindow) showMainWindow();
  else if(updateWindow&&!updateWindow.isDestroyed()){updateWindow.show();updateWindow.focus();}
});

app.whenReady().then(() => {
  if(!primaryInstance) return;
  app.setAppUserModelId("com.ghostcore.app");
  playtimeTracker=createPlaytimeTracker({filePath:path.join(app.getPath("userData"),"playtime.json")});
  gameDnaService=createGameDnaService({filePath:path.join(app.getPath("userData"),"game-dna.json")});
  const playtimeCheckpoint=setInterval(()=>{playtimeTracker?.checkpoint();gameDnaService?.checkpoint();},15000);
  playtimeCheckpoint.unref();
  powerMonitor.on("suspend",()=>{playtimeTracker?.suspend();gameDnaService?.suspend();});
  powerMonitor.on("resume",()=>{playtimeTracker?.resume();gameDnaService?.resume();});
  gameLibrary = createGameLibrary({ app, dialog, shell, nativeImage });
  gpuService = createGpuService({
    filePath: path.join(app.getPath("userData"), "gpu-preferences.json"),
    getGame: async id => (await gameLibrary.openSettings(id)).game,
  });
  tweakService = createTweakService({ app });
  maintenanceService = createMaintenanceService({ app });
  networkService = createNetworkService({ app });
  windowsManagementService = createWindowsManagementService({
    app,
    storage: createSecureStorage("windows-management.bin", "Windows-Verwaltungssicherung"),
  });
  driverService = createDriverService();
  gameModeService = createGameModeService({
    app,
    dialog,
    getWindow: () => mainWindow,
    getGameLibrary: requireGameLibrary,
    onDetectedGameChanged: (game, identity) => {
      playtimeTracker?.setGame(game?.name);
      const sessionId=gameDnaService?.setGame(identity);
      if (identity && sessionId) void gameLibrary.openSettings(identity.id).then(({settings}) =>
        gameDnaService?.attachSettings(identity.id,sessionId,settings)).catch(() => {});
      socialService?.notifyGameChanged();
    },
  });
  gameModeService.init().catch(error =>
    console.error("Ghost Core: Game Mode konnte nicht initialisiert werden:", error.message));
  socialService = createSocialService({
    getClient: getSupabase,
    getWindow: () => mainWindow,
    getGameLibrary: requireGameLibrary,
    getDetectedGame: () => gameModeService?.getDetectedGame(),
  });
  configureAutoUpdates();
});
app.on("before-quit", event => {
  quitting=true;
  allowUpdateWindowClose = true;
  if (shutdownComplete) return;
  event.preventDefault();
  void prepareForQuit().finally(() => app.quit());
});
app.on("window-all-closed", () => {
  if (!updateInstallInProgress) app.quit();
});
