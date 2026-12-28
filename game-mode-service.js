const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { execFile, spawn } = require("child_process");
const { createHash } = require("crypto");

const HIGH_PERF_SCHEME_GUID = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
const MONITOR_INTERVAL_MS = 2000;
const LIBRARY_REFRESH_MS = 60000;
const LIBRARY_TARGET_LIMIT = 60;
const METRICS_CACHE_TTL_MS = 2500;
const MAX_LOG_ENTRIES = 40;
const MAX_SELECTED_GAMES = 100;
const MAX_CONFIRMED_GAMES = 100;
const MAX_IGNORED_PROCESSES = 300;
const MAX_UNKNOWN_CANDIDATES = 6;
const AUTO_RETRY_COOLDOWN_MS = 30000;

function getAutoActivationTargets(games) {
  return games
    .filter(game => game && game.autoDetect !== false && Number.isInteger(game.pid) &&
      game.pid > 0 && typeof game.exePath === "string" && game.exePath)
    .sort((a, b) => Date.parse(a.startedAt || 0) - Date.parse(b.startedAt || 0));
}

const BLOCKED_PROCESS_NAMES = new Set([
  "system", "idle", "registry", "smss", "csrss", "wininit", "services", "lsass", "winlogon",
  "svchost", "fontdrvhost", "dwm", "sihost", "taskhostw", "explorer", "searchhost",
  "securityhealthservice", "msmpeng", "nissrv", "smartscreen", "securityhealthsystray",
  "msseces", "mssense", "discord", "riotclientservices", "riotclientux", "riotclientuxrender",
  "riotclientcrashhandler", "riotclientwindowsservices",
  "vgc", "vgtray", "easyanticheat", "easyanticheat_eos", "eac_launcher", "start_protected_game",
  "battleye", "beservice", "faceit", "faceitservice", "steam", "steamwebhelper", "steamservice",
  "epicgameslauncher", "epicwebhelper", "eadesktop", "eabackgroundservice", "eawebhelper",
  "ubisoftconnect", "ubisoftgamelauncher", "upc", "battle.net", "blizzardbrowser", "agent",
  "robloxplayerlauncher", "robloxcrashhandler", "robloxstudiobeta",
  "conhost", "runtimebroker", "searchui", "textinputhost", "applicationframehost",
  "startmenuexperiencehost", "shellexperiencehost", "lockapp", "dllhost", "taskmgr", "ctfmon",
  "msedgewebview2", "widgets", "phoneexperiencehost", "crossdeviceresume", "gamebar",
  "gamebarftserver", "xboxgamebarwidgets", "gamingservices", "gamingservicesnet", "audiodg",
  "spoolsv", "lsaiso", "wudfhost", "werfault", "crashpad_handler",
]);

const NON_GAME_APP_NAMES = new Set([
  "ghost core", "ghost-core", "electron", "powershell", "pwsh", "cmd", "windowsterminal", "wt",
  "code", "notepad", "explorer", "chrome", "msedge", "firefox", "brave", "opera", "vivaldi",
  "discord", "slack", "teams", "ms-teams", "telegram", "whatsapp", "spotify", "zoom",
  "vlc", "obs64", "obs32", "streamlabs", "calculatorapp", "systemsettings", "tiktok",
  "winword", "excel", "powerpnt", "outlook", "acrord32", "devenv", "sublime_text",
  "everything", "sharex", "msiafterburner", "rtss", "hwinfo64", "cpu-z", "gpuz",
]);

const HELPER_NAME_PATTERN = /^(unins|uninstall|setup|install|crashreporter|crashhandler|unitycrashhandler|easyanticheat|beservice|vcredist|dxsetup|dotnet|redist|updater|update|eac_|start_protected_game|crashpad|werfault|cef)/i;
const LAUNCHER_ROOT_PATTERN = /(?:[\\/]steam|[\\/]steamapps|[\\/]common|[\\/]steamapps[\\/]common|[\\/]epic games|[\\/]riot games|[\\/]electronic arts|[\\/]ea|[\\/]ubisoft|[\\/]ubisoft game launcher|[\\/]battle\.net|[\\/]gog galaxy|[\\/]program files(?: \(x86\))?)$/i;

const OPTION_DEFS = [
  {
    id: "windowsGameMode",
    title: "Windows-Spielmodus",
    description: "Aktiviert den integrierten Windows-Spielmodus für dein Benutzerkonto. Windows entscheidet weiterhin selbst, wie Spiele priorisiert werden.",
    risk: "low",
    requiresAdmin: false,
    sideEffect: "Sicherung: Die vorherigen Benutzerkonto-Werte werden gespeichert und beim Beenden wiederhergestellt.",
    appliesTo: "system",
  },
  {
    id: "processPriority",
    title: "Prozesspriorität „Über Normal“",
    description: "Setzt nur den erkannten Spielprozess auf „Über Normal“; Echtzeitpriorität wird nie verwendet.",
    risk: "moderate",
    requiresAdmin: false,
    sideEffect: "Kann bei erhöht gestarteten oder Anti-Cheat-geschützten Spielen abgelehnt werden. Die ursprüngliche Priorität wird gesichert.",
    appliesTo: "game",
  },
  {
    id: "gameDvrOff",
    title: "Game DVR / Hintergrundaufnahmen",
    description: "Setzt GameDVR_Enabled und AppCaptureEnabled temporär auf 0.",
    risk: "moderate",
    requiresAdmin: false,
    sideEffect: "Xbox-Hintergrundaufnahmen stehen währenddessen nicht zur Verfügung. Vorherige Werte werden gesichert.",
    appliesTo: "system",
  },
  {
    id: "powerPlanHigh",
    title: "Energieplan „Höchstleistung“",
    description: "Wechselt temporär auf den vorhandenen Windows-Energieplan „Höchstleistung“.",
    risk: "advanced",
    requiresAdmin: false,
    sideEffect: "Erhöht Stromverbrauch, Wärme und Lüfterlast – besonders auf Laptops. Der bisherige Energieplan wird gespeichert.",
    appliesTo: "system",
  },
  {
    id: "fullscreenOptOff",
    title: "Vollbildoptimierungen deaktivieren",
    description: "Setzt DISABLEDXMAXIMIZEDWINDOWEDMODE im benutzerspezifischen AppCompat-Eintrag der Spiel-EXE.",
    risk: "advanced",
    requiresAdmin: false,
    sideEffect: "Kann Darstellung, Eingabe oder Alt-Tab-Verhalten verschlechtern. Gilt pro EXE ab dem nächsten Start und wird zurückgesetzt.",
    appliesTo: "game",
  },
  {
    id: "visualEffectsReduced",
    title: "Fensteranimationen reduzieren",
    description: "Setzt HKCU MinAnimate temporär auf 0, um Minimier-/Maximieren-Animationen abzuschalten.",
    risk: "low",
    requiresAdmin: false,
    sideEffect: "Fensteranimationen sind während des Game Mode ausgeschaltet. Der vorherige Benutzerkonto-Wert wird gesichert.",
    appliesTo: "system",
  },
  {
    id: "highPerformanceGpu",
    title: "Windows-Grafikpräferenz: Hohe Leistung",
    description: "Setzt für die erkannte Spiel-EXE die Windows-Grafikpräferenz „Hohe Leistung“ im Benutzerkonto.",
    risk: "moderate",
    requiresAdmin: false,
    sideEffect: "Wirkt nur bei Systemen mit mehreren GPUs und nach einem Neustart des Spiels. Windows/Treiber können die Auswahl ignorieren; der vorherige EXE-Wert wird gesichert.",
    appliesTo: "game",
  },
];

const OPTION_IDS = OPTION_DEFS.map(item => item.id);

const PROFILE_PRESETS = {
  balanced: {
    id: "balanced",
    label: "Ausgewogen",
    description: "Geprüfte, risikoarme Standardoptionen: Windows-Spielmodus und Prozesspriorität. Ohne Energieplan- oder Aufnahmeänderungen.",
    options: {
      windowsGameMode: true,
      processPriority: true,
      gameDvrOff: false,
      powerPlanHigh: false,
      fullscreenOptOff: false,
      visualEffectsReduced: false,
      highPerformanceGpu: false,
    },
  },
  max: {
    id: "max",
    label: "Maximale Leistung",
    description: "Alle implementierten, reversiblen Optionen. Hinweise zu Nebenwirkungen beachten.",
    options: {
      windowsGameMode: true,
      processPriority: true,
      gameDvrOff: true,
      powerPlanHigh: true,
      fullscreenOptOff: true,
      visualEffectsReduced: true,
      highPerformanceGpu: true,
    },
  },
};

const COMING_SOON_ITEMS = [
  {
    id: "cpuAffinity",
    title: "Automatische CPU-Core-Zuweisung (Affinity)",
    reason: "Noch nicht verfügbar. Erfordert P-/E-Core-Topologie-Erkennung und Anti-Cheat-kompatible Absicherung.",
  },
  {
    id: "timerResolution",
    title: "System-Timer-Auflösung (0,5 ms)",
    reason: "Noch nicht verfügbar. Globale Timer-Änderungen werden erst mit verlässlicher Rücksetz-Garantie ergänzt.",
  },
  {
    id: "backgroundCleanup",
    title: "Automatische Hintergrund-Bereinigung",
    reason: "Noch nicht verfügbar. Pauschales Beenden von Prozessen ist zum Schutz von System, Treibern und Sicherheitssoftware deaktiviert. Einzelne Programme können pro Spiel in der Spielebibliothek gewählt werden.",
  },
  {
    id: "servicePause",
    title: "Windows-Dienste pausieren",
    reason: "Noch nicht verfügbar. Sichere Abhängigkeitsprüfung und garantierte Dienst-Wiederherstellung sind noch nicht implementiert.",
  },
  {
    id: "networkDscp",
    title: "Netzwerk-Priorisierung / DSCP & QoS",
    reason: "Noch nicht verfügbar. Erfordert Administratorrechte (NetQosPolicy/HKLM) und saubere Richtlinien-Rücksetzung.",
  },
  {
    id: "windowsUpdatePause",
    title: "Windows-Update pausieren",
    reason: "Noch nicht verfügbar. Erfordert Administratorrechte und eine sichere Zustands-Wiederherstellung.",
  },
  {
    id: "gpuPerApp",
    title: "GPU-Zuweisung pro Spiel",
    reason: "Noch nicht verfügbar. Automatisierte, sauber reversible Per-App-GPU-Steuerung ist noch nicht implementiert.",
  },
  {
    id: "fpsBoost",
    title: "Automatische FPS-Steigerung",
    reason: "Noch nicht verfügbar. Ghost Core verspricht keine FPS-Werte ohne belastbare Messung.",
  },
];

const POWERSHELL_ELEVATION_CHECK = String.raw`
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
[ordered]@{ isAdmin = [bool]$isAdmin } | ConvertTo-Json -Compress
`;

const POWERSHELL_REGISTRY_BATCH = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json

function Read-RegEntry([string]$regPath, [string]$name) {
  $item = Get-Item -LiteralPath $regPath -ErrorAction SilentlyContinue
  if (-not $item) { return @{ hadValue = $false; value = $null; kind = $null } }
  $propName = $item.GetValueNames() | Where-Object { $_ -ieq $name } | Select-Object -First 1
  if ($null -eq $propName) { return @{ hadValue = $false; value = $null; kind = $null } }
  return @{
    hadValue = $true
    value = $item.GetValue($propName, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    kind = [string]$item.GetValueKind($propName)
  }
}

$results = @()
foreach ($op in @($data.ops)) {
  if ($data.mode -eq 'snapshot') {
    $entry = Read-RegEntry ([string]$op.path) ([string]$op.name)
    $results += [ordered]@{ key = [string]$op.key; path = [string]$op.path; name = [string]$op.name; original = $entry }
  } elseif ($data.mode -eq 'apply') {
    $regPath = [string]$op.path
    $name = [string]$op.name
    $type = if ($op.type) { [string]$op.type } else { 'DWord' }
    if (-not (Test-Path -LiteralPath $regPath)) {
      New-Item -Path $regPath -Force | Out-Null
    }
    $val = if ($type -eq 'DWord') { [int]$op.value } else { [string]$op.value }
    New-ItemProperty -LiteralPath $regPath -Name $name -Value $val -PropertyType $type -Force | Out-Null
    $results += [ordered]@{ key = [string]$op.key; applied = $true }
  } elseif ($data.mode -eq 'restore') {
    $regPath = [string]$op.path
    $name = [string]$op.name
    $orig = $op.original
    if ($orig.hadValue) {
      if (-not (Test-Path -LiteralPath $regPath)) {
        New-Item -Path $regPath -Force | Out-Null
      }
      $kind = if ($orig.kind -in @('DWord','QWord','String','ExpandString')) { [string]$orig.kind } else { 'String' }
      $val = if ($kind -eq 'DWord') { [int]$orig.value } elseif ($kind -eq 'QWord') { [int64]$orig.value } else { [string]$orig.value }
      New-ItemProperty -LiteralPath $regPath -Name $name -Value $val -PropertyType $kind -Force | Out-Null
    } else {
      $item = Get-Item -LiteralPath $regPath -ErrorAction SilentlyContinue
      if ($item) {
        $propName = $item.GetValueNames() | Where-Object { $_ -ieq $name } | Select-Object -First 1
        if ($null -ne $propName) {
          Remove-ItemProperty -LiteralPath $regPath -Name $propName -ErrorAction Stop
        }
      }
    }
    $results += [ordered]@{ key = [string]$op.key; restored = $true }
  }
}
[ordered]@{ results = $results } | ConvertTo-Json -Compress -Depth 6
`;

const POWERSHELL_POWER_PLAN = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$highGuid = '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'

function Get-ActiveGuid {
  $out = & powercfg /getactivescheme 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw $out.Trim() }
  $m = [regex]::Match($out, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})')
  if (-not $m.Success) { throw 'Aktiver Energieplan konnte nicht erkannt werden.' }
  return $m.Groups[1].Value.ToLowerInvariant()
}

function Get-AvailablePlans {
  $out = & powercfg /list 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw $out.Trim() }
  $plans = @()
  foreach ($line in ($out -split "\r?\n")) {
    $m = [regex]::Match($line, '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s+\(([^)]+)\)')
    if ($m.Success) {
      $g = $m.Groups[1].Value.ToLowerInvariant()
      $n = $m.Groups[2].Value.Trim()
      if ($g -eq $highGuid -and $n -match 'H.chstleistung') { $n = 'Höchstleistung' }
      $plans += [ordered]@{ guid = $g; name = $n }
    }
  }
  return $plans
}

if ($data.mode -eq 'inspect') {
  $active = Get-ActiveGuid
  $plans = @(Get-AvailablePlans)
  $high = $plans | Where-Object { $_.guid -eq $highGuid -or $_.name -match '^(High performance|H.chstleistung)$' } | Select-Object -First 1
  [ordered]@{ activeGuid = $active; highPlan = $high } | ConvertTo-Json -Compress -Depth 4
} elseif ($data.mode -eq 'set') {
  $target = [string]$data.guid
  if ($target -notmatch '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') {
    throw 'Ungültige Energieplan-GUID.'
  }
  $out = & powercfg /setactive $target 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw $out.Trim() }
  [ordered]@{ activeGuid = (Get-ActiveGuid) } | ConvertTo-Json -Compress
} else {
  throw 'Ungültige Energieplan-Aktion.'
}
`;

const POWERSHELL_PROCESS_PRIORITY = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$pidValue = [int]$data.pid
$procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $pidValue"
if (-not $procInfo -or -not $procInfo.ExecutablePath) { throw 'Spielprozess ist nicht mehr aktiv.' }
$actual = [IO.Path]::GetFullPath([string]$procInfo.ExecutablePath)
$expected = [IO.Path]::GetFullPath([string]$data.exePath)
if ($actual -ine $expected) { throw 'Prozesspfad stimmt nicht mehr mit dem erkannten Spiel überein.' }
$procName = [IO.Path]::GetFileNameWithoutExtension($actual).ToLowerInvariant()
$blocked = @('system','registry','smss','csrss','wininit','services','lsass','winlogon','svchost','fontdrvhost','dwm','sihost','taskhostw','explorer','searchhost','securityhealthservice','msmpeng','nissrv','discord','riotclientservices','vgc','vgtray','easyanticheat','easyanticheat_eos','battleye','beservice','faceit','faceitservice','steam','steamwebhelper','epicgameslauncher','eadesktop','ubisoftconnect','ubisoftgamelauncher','battle.net','agent')
if ($blocked -contains $procName) { throw 'Geschützter Prozess darf nicht verändert werden.' }

$p = Get-Process -Id $pidValue -ErrorAction Stop
if ($data.mode -eq 'snapshot') {
  [ordered]@{ priority = [string]$p.PriorityClass; pid = $pidValue; exePath = $actual; name = $procName } | ConvertTo-Json -Compress
} elseif ($data.mode -eq 'set') {
  $allowed = @('Idle','BelowNormal','Normal','AboveNormal')
  $target = [string]$data.priority
  if ($allowed -notcontains $target) { throw 'Nicht zulässige Prozesspriorität.' }
  $prev = [string]$p.PriorityClass
  $p.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::$target
  [ordered]@{ previous = $prev; applied = [string]$p.PriorityClass } | ConvertTo-Json -Compress
} else {
  throw 'Ungültige Prioritätsaktion.'
}
`;

const POWERSHELL_FULLSCREEN = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$target = [IO.Path]::GetFullPath([string]$data.path)
if ([IO.Path]::GetExtension($target) -ne '.exe' -or $target -match '(?i)\\WindowsApps\\|\\Windows\\') {
  throw 'Ungültiger oder geschützter Spielpfad.'
}
$key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers'
$item = Get-Item -LiteralPath $key -ErrorAction SilentlyContinue
$hadValue = $false
$oldValue = $null
if ($item) {
  $prop = $item.GetValueNames() | Where-Object { $_ -ieq $target } | Select-Object -First 1
  if ($null -ne $prop) { $hadValue = $true; $oldValue = [string]$item.GetValue($prop) }
}
if ($data.mode -eq 'snapshot') {
  [ordered]@{ hadValue = $hadValue; value = $oldValue } | ConvertTo-Json -Compress
} elseif ($data.mode -eq 'apply') {
  $current = if ($oldValue) { $oldValue } else { '~' }
  if ($current -notmatch '(?i)(^|\s)DISABLEDXMAXIMIZEDWINDOWEDMODE(\s|$)') {
    $current = ($current.Trim() + ' DISABLEDXMAXIMIZEDWINDOWEDMODE').Trim()
  }
  if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
  New-ItemProperty -LiteralPath $key -Name $target -Value $current -PropertyType String -Force | Out-Null
  [ordered]@{ applied = $true } | ConvertTo-Json -Compress
} elseif ($data.mode -eq 'restore') {
  if ($data.original.hadValue) {
    if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
    New-ItemProperty -LiteralPath $key -Name $target -Value ([string]$data.original.value) -PropertyType String -Force | Out-Null
  } elseif ($item -and $hadValue) {
    Remove-ItemProperty -LiteralPath $key -Name $target -ErrorAction Stop
  }
  [ordered]@{ restored = $true } | ConvertTo-Json -Compress
} else {
  throw 'Ungültige AppCompat-Aktion.'
}
`;

const POWERSHELL_GAME_GPU_PREFERENCE = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$target = [IO.Path]::GetFullPath([string]$data.path)
if ([IO.Path]::GetExtension($target) -ne '.exe' -or $target -match '(?i)\\WindowsApps\\|\\Windows\\') {
  throw 'Ungültiger oder geschützter Spielpfad.'
}
$key = 'HKCU:\Software\Microsoft\DirectX\UserGpuPreferences'
$item = Get-Item -LiteralPath $key -ErrorAction SilentlyContinue
$hadValue = $false
$oldValue = $null
if ($item) {
  $prop = $item.GetValueNames() | Where-Object { $_ -ieq $target } | Select-Object -First 1
  if ($null -ne $prop) { $hadValue = $true; $oldValue = [string]$item.GetValue($prop) }
}
if ($data.mode -eq 'snapshot') {
  [ordered]@{ hadValue = $hadValue; value = $oldValue } | ConvertTo-Json -Compress
} elseif ($data.mode -eq 'apply') {
  $current = [string]$oldValue
  if ($current -match '(?i)(?:^|;)GpuPreference=\d+;?') {
    $current = [regex]::Replace($current, '(?i)(?:^|;)GpuPreference=\d+;?', 'GpuPreference=2;')
  } else {
    $current = ($current.TrimEnd(';') + ';GpuPreference=2;').TrimStart(';')
  }
  if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
  New-ItemProperty -LiteralPath $key -Name $target -Value $current -PropertyType String -Force | Out-Null
  [ordered]@{ applied = $true } | ConvertTo-Json -Compress
} elseif ($data.mode -eq 'restore') {
  if ($data.original.hadValue) {
    if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
    New-ItemProperty -LiteralPath $key -Name $target -Value ([string]$data.original.value) -PropertyType String -Force | Out-Null
  } elseif ($item -and $hadValue) {
    Remove-ItemProperty -LiteralPath $key -Name $target -ErrorAction Stop
  }
  [ordered]@{ restored = $true } | ConvertTo-Json -Compress
} else {
  throw 'Ungültige Grafikpräferenz-Aktion.'
}
`;

const POWERSHELL_METRICS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
$gpu = $null
try {
  $samples = @(Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage' -ErrorAction Stop).CounterSamples
  if ($samples.Count -gt 0) {
    $sum = ($samples | Measure-Object -Property CookedValue -Sum).Sum
    if ($null -ne $sum) { $gpu = [Math]::Min(100, [Math]::Round([double]$sum, 1)) }
  }
} catch { $gpu = $null }

$rxBytes = $null
$txBytes = $null
$adapterName = $null
try {
  $net = Get-NetAdapter -ErrorAction Stop | Where-Object { $_.Status -eq 'Up' -and -not $_.Virtual } | Select-Object -First 1
  if ($net) {
    $stat = Get-NetAdapterStatistics -Name $net.Name -ErrorAction Stop
    if ($stat) {
      $adapterName = [string]$net.Name
      $rxBytes = [double]$stat.ReceivedBytes
      $txBytes = [double]$stat.SentBytes
    }
  }
} catch {}

[ordered]@{
  gpuPercent = $gpu
  network = [ordered]@{ adapter = $adapterName; rxBytes = $rxBytes; txBytes = $txBytes }
} | ConvertTo-Json -Compress -Depth 4
`;

// Long-running, low-overhead process monitor. Starts once and writes one JSON line
// every MONITOR_INTERVAL_MS instead of spawning PowerShell for every poll.
const POWERSHELL_PROCESS_MONITOR = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
while ($true) {
  $list = New-Object System.Collections.ArrayList
  foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
    try {
      if ($p.Id -le 4) { continue }
      $name = $p.ProcessName.ToLowerInvariant()
      $exe = $null
      try { $exe = $p.MainModule.FileName } catch { $exe = $null }
      if (-not $exe) { try { $exe = $p.Path } catch { $exe = $null } }
      $windowed = 0
      try { if ($p.MainWindowHandle -ne [IntPtr]::Zero) { $windowed = 1 } } catch {}
      $started = $null
      try {
        $started = [int64](($p.StartTime.ToUniversalTime() - [datetime]'1970-01-01T00:00:00Z').TotalSeconds)
      } catch { $started = $null }
      [void]$list.Add([ordered]@{ p = $p.Id; n = $name; x = $exe; w = $windowed; s = $started })
    } catch {}
  }
  try {
    $json = [ordered]@{ t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); procs = @($list) } | ConvertTo-Json -Compress -Depth 3
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
  } catch {}
  Start-Sleep -Milliseconds ${MONITOR_INTERVAL_MS}
}
`;

// Safe RAM release: trims working sets of normal user processes with EmptyWorkingSet.
// No process is closed. System, security, anti-cheat, launcher and running game processes are skipped.
const POWERSHELL_RELEASE_RAM = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class GhostMem {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
  public class MEMORYSTATUSEX {
    public uint dwLength; public uint dwMemoryLoad; public ulong ullTotalPhys; public ulong ullAvailPhys;
    public ulong ullTotalPageFile; public ulong ullAvailPageFile; public ulong ullTotalVirtual;
    public ulong ullAvailVirtual; public ulong ullAvailExtendedVirtual;
    public MEMORYSTATUSEX() { dwLength = (uint)Marshal.SizeOf(typeof(MEMORYSTATUSEX)); }
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern bool GlobalMemoryStatusEx([In, Out] MEMORYSTATUSEX lpBuffer);
  [DllImport("psapi.dll", SetLastError = true)]
  public static extern bool EmptyWorkingSet(IntPtr hProcess);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr h);
}
"@

function Get-AvailableBytes {
  $status = New-Object GhostMem+MEMORYSTATUSEX
  if (-not [GhostMem]::GlobalMemoryStatusEx($status)) { throw 'Der verfügbare Arbeitsspeicher konnte nicht gelesen werden.' }
  return [int64]$status.ullAvailPhys
}

$skipNames = @(
  'system','idle','registry','smss','csrss','wininit','services','lsass','winlogon','svchost',
  'fontdrvhost','dwm','sihost','taskhostw','explorer','searchhost','securityhealthservice',
  'msmpeng','nissrv','smartscreen','securityhealthsystray','msseces','mssense','lsaiso',
  'easyanticheat','easyanticheat_eos','eac_launcher','start_protected_game','battleye','beservice',
  'faceit','faceitservice','vgc','vgtray','riotclientservices','riotclientux','riotclientuxrender',
  'steam','steamwebhelper','steamservice','epicgameslauncher','epicwebhelper','eadesktop',
  'eabackgroundservice','ubisoftconnect','ubisoftgamelauncher','upc','battle.net','agent',
  'ghost core','ghost-core','electron'
)
$skipPids = @($data.skipPids | Where-Object { $_ -ne $null } | ForEach-Object { [int]$_ })
$selfPid = [System.Diagnostics.Process]::GetCurrentProcess().Id
$before = Get-AvailableBytes
$trimmed = 0
$skipped = 0
$failed = 0

foreach ($p in [System.Diagnostics.Process]::GetProcesses()) {
  try {
    if ($p.Id -le 4 -or $p.Id -eq $selfPid -or $skipPids -contains $p.Id) { $skipped++; continue }
    $name = $p.ProcessName.ToLowerInvariant()
    if ($skipNames -contains $name) { $skipped++; continue }
    if ($name -match '(?i)anticheat|vanguard|battleye|easyanti|faceit|defender|antivirus|mpeng|nissrv|security|crash|werfault') { $skipped++; continue }
    $path = $null
    try { $path = $p.Path } catch { $path = $null }
    if ($path -and $path -match '(?i)\\Windows\\|\\WindowsApps\\|\\Windows Defender\\') { $skipped++; continue }
    if (-not $path) { $skipped++; continue }
    $handle = [GhostMem]::OpenProcess(0x0100 -bor 0x0400, $false, $p.Id)
    if ($handle -eq [IntPtr]::Zero) { $failed++; continue }
    try {
      if ([GhostMem]::EmptyWorkingSet($handle)) { $trimmed++ } else { $failed++ }
    } finally {
      [void][GhostMem]::CloseHandle($handle)
    }
  } catch { $failed++ }
}

Start-Sleep -Milliseconds 900
$after = Get-AvailableBytes
$released = $after - $before
if ($released -lt 0) { $released = 0 }
[ordered]@{
  beforeBytes = $before
  afterBytes = $after
  releasedBytes = [int64]$released
  trimmed = $trimmed
  skipped = $skipped
  failed = $failed
} | ConvertTo-Json -Compress
`;

function normalizePath(value) {
  return path.resolve(String(value || "")).replace(/[\\/]+$/, "").toLowerCase();
}

function isSafeExecutable(filePath) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return false;
  if (path.extname(filePath).toLowerCase() !== ".exe") return false;
  if (/(?:^|[\\/])WindowsApps(?:[\\/]|$)/i.test(filePath)) return false;
  const winDir = process.env.WINDIR || "C:\\Windows";
  const norm = normalizePath(filePath);
  const normWin = normalizePath(winDir);
  if (norm === normWin || norm.startsWith(`${normWin}${path.sep}`)) return false;
  return true;
}

function isSafeDirectory(dirPath) {
  if (typeof dirPath !== "string" || !path.isAbsolute(dirPath)) return false;
  if (/(?:^|[\\/])WindowsApps(?:[\\/]|$)/i.test(dirPath)) return false;
  const winDir = process.env.WINDIR || "C:\\Windows";
  const norm = normalizePath(dirPath);
  const normWin = normalizePath(winDir);
  return !(norm === normWin || norm.startsWith(`${normWin}${path.sep}`));
}

function isPermissionError(error) {
  const msg = String(error?.message || "").toLowerCase();
  return /access is denied|zugriff verweigert|unauthorizedaccess|requested registry access is not allowed|elevation|administrator|requires elevation|erfordert erhöhte/i.test(msg);
}

function formatMiB(bytes) {
  const value = Number(bytes) / (1024 * 1024);
  if (!Number.isFinite(value) || value <= 0) return "0 MB";
  return `${value.toFixed(value >= 100 ? 0 : 1).replace(".", ",")} MB`;
}

function normalizeName(value) {
  return String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function runPowerShellJson(script, data = {}, timeout = 12000) {
  const payload = Buffer.from(JSON.stringify(data), "utf8").toString("base64");
  const encodedScript = Buffer.from(`$payload = '${payload}'\n${script}`, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
      windowsHide: true,
      timeout,
      maxBuffer: 512 * 1024,
      encoding: "utf8",
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error((stderr || "").trim() || error.message));
        return;
      }
      const trimmed = (stdout || "").trim();
      if (!trimmed) {
        reject(new Error("Windows lieferte keine Antwort."));
        return;
      }
      try {
        resolve(JSON.parse(trimmed));
      } catch (parseError) {
        reject(new Error(`Windows lieferte ungültige JSON-Daten: ${parseError.message}`));
      }
    });
  });
}

function defaultOptions() {
  return { ...PROFILE_PRESETS.balanced.options };
}

function sanitizeOptions(input) {
  const result = {};
  for (const id of OPTION_IDS) {
    result[id] = Boolean(input && input[id] === true);
  }
  return result;
}

function detectProfileFromOptions(options) {
  if (OPTION_IDS.every(id => Boolean(options[id]) === PROFILE_PRESETS.balanced.options[id])) return "balanced";
  if (OPTION_IDS.every(id => Boolean(options[id]) === PROFILE_PRESETS.max.options[id])) return "max";
  return "custom";
}

function cpuTotals() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

function createGameModeService({ app, getWindow, getGameLibrary, dialog = null, onDetectedGameChanged = () => {} }) {
  const storePath = path.join(app.getPath("userData"), "game-mode.json");
  let store = {
    version: 2,
    autoActivate: true,
    profile: "balanced",
    options: defaultOptions(),
    selectedGames: [], // [{ id, name, launcher, profile, autoDetect, exePath }]
    confirmedGames: [], // [{ id, name, launcher, exePath, addedAt }]
    ignoredExePaths: [],
    activeSnapshot: null,
  };

  let state = {
    active: false,
    autoActivated: false,
    transitioning: false,
    activatedAt: null,
    activeProfile: "balanced",
    activeGame: null, // { id, name, launcher, pid, pids, exePath, startedAt }
    detectedGames: [], // all currently running games matched to library/confirmed exes
    unknownProcesses: [], // windowed non-game candidates for confirm/ignore
    monitorStatus: "starting", // starting | running | error | unsupported
    lastDetectionAt: null,
    conflictWarning: "",
    isAdmin: null,
    capabilities: {},
    optionStatuses: {},
    lastError: "",
    lastRestoreWarning: "",
    logs: [],
  };

  let monitorChild = null;
  let monitorRestartTimer = null;
  let lastProcs = null;
  let libraryCache = { at: 0, games: [], targets: new Map(), loading: null };
  let libraryErrorLogged = "";
  let ramReleaseInFlight = false;
  let lastAutoAttempt = { gameId: "", at: 0 };
  let lastEmitSignature = "";
  let lastSocialGameKey = "";

  function getDetectedGameEntry() {
    if (state.monitorStatus === "error" || state.monitorStatus === "unsupported") return undefined;
    return [...state.detectedGames].sort((a, b) =>
      (a.startedTs ?? Infinity) - (b.startedTs ?? Infinity) || a.id.localeCompare(b.id))[0] || null;
  }
  function getDetectedGame() {
    const game = getDetectedGameEntry();
    if (game === undefined) return undefined;
    return game ? { name: game.name } : null;
  }
  let transitionQueue = Promise.resolve();
  let prevCpuTotals = cpuTotals();
  let prevNetSample = null;
  let cachedMetrics = { timestamp: 0, data: null };
  let initialized = false;
  let quitting = false;

  function addLog(level, message) {
    const entry = {
      time: new Date().toISOString(),
      level,
      message: String(message).slice(0, 240),
    };
    state.logs = [entry, ...state.logs].slice(0, MAX_LOG_ENTRIES);
    if (level === "error") console.error(`[GameMode] ${entry.message}`);
    else console.info(`[GameMode] ${entry.message}`);
  }

  function loadStore() {
    try {
      const raw = fs.readFileSync(storePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || (parsed.version !== 1 && parsed.version !== 2)) return;
      const options = sanitizeOptions(parsed.options || defaultOptions());
      const profile = ["balanced", "max", "custom"].includes(parsed.profile)
        ? parsed.profile
        : detectProfileFromOptions(options);
      const selectedGames = Array.isArray(parsed.selectedGames)
        ? parsed.selectedGames
          .filter(g => g && typeof g.id === "string" && /^[a-z]+:[A-Za-z0-9._:-]{1,180}$/.test(g.id))
          .slice(0, MAX_SELECTED_GAMES)
          .map(g => ({
            id: g.id,
            name: String(g.name || "Unbekanntes Spiel").slice(0, 120),
            launcher: String(g.launcher || "Manuell").slice(0, 40),
            profile: ["default", "balanced", "max", "custom"].includes(g.profile) ? g.profile : "default",
            autoDetect: g.autoDetect !== false,
            exePath: typeof g.exePath === "string" && isSafeExecutable(g.exePath) && fs.existsSync(g.exePath)
              ? path.resolve(g.exePath)
              : "",
          }))
        : [];
      const confirmedGames = Array.isArray(parsed.confirmedGames)
        ? parsed.confirmedGames
          .filter(g => g && typeof g.id === "string" && /^exe:[a-f0-9]{1,40}$/.test(g.id) &&
            typeof g.exePath === "string" && isSafeExecutable(g.exePath) && fs.existsSync(g.exePath))
          .slice(-MAX_CONFIRMED_GAMES)
          .map(g => ({
            id: g.id,
            name: String(g.name || path.basename(g.exePath, ".exe")).slice(0, 120),
            launcher: String(g.launcher || "Manuell").slice(0, 40),
            exePath: path.resolve(g.exePath),
            addedAt: typeof g.addedAt === "string" ? g.addedAt : new Date().toISOString(),
          }))
        : [];
      const ignoredExePaths = Array.isArray(parsed.ignoredExePaths)
        ? [...new Set(parsed.ignoredExePaths
          .filter(p => typeof p === "string" && p.length <= 400 && path.isAbsolute(p))
          .map(p => normalizePath(p)))]
          .slice(-MAX_IGNORED_PROCESSES)
        : [];
      store = {
        version: 2,
        autoActivate: parsed.autoActivate !== false,
        profile,
        options,
        selectedGames,
        confirmedGames,
        ignoredExePaths,
        activeSnapshot: parsed.activeSnapshot && typeof parsed.activeSnapshot === "object" ? parsed.activeSnapshot : null,
      };
    } catch (error) {
      if (error.code !== "ENOENT") {
        addLog("error", `Einstellungen konnten nicht geladen werden: ${error.message}`);
      }
    }
  }

  function saveStore() {
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const tmp = `${storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmp, storePath);
  }

  function effectiveOptionsForProfile(profileId) {
    if (profileId === "balanced") return { ...PROFILE_PRESETS.balanced.options };
    if (profileId === "max") return { ...PROFILE_PRESETS.max.options };
    return { ...store.options };
  }

  function emitState(force = false) {
    const win = getWindow?.();
    if (!win || win.isDestroyed()) return;
    const payload = getPublicState();
    const signature = JSON.stringify({
      active: payload.active,
      autoActivated: payload.autoActivated,
      transitioning: payload.transitioning,
      activatedAt: payload.activatedAt,
      activeProfile: payload.activeProfile,
      profile: payload.profile,
      autoActivate: payload.autoActivate,
      options: payload.options,
      activeGame: payload.activeGame,
      detectedGames: payload.detectedGames,
      unknownProcesses: payload.unknownProcesses,
      monitorStatus: payload.monitorStatus,
      ignoredCount: payload.ignoredCount,
      selectedGames: payload.selectedGames,
      selectedGamesCount: payload.selectedGamesCount,
      optionStatuses: payload.optionStatuses,
      conflictWarning: payload.conflictWarning,
      isAdmin: payload.isAdmin,
      lastError: payload.lastError,
      lastRestoreWarning: payload.lastRestoreWarning,
      hasPendingSnapshot: payload.hasPendingSnapshot,
      logs: payload.logs,
      ramReleaseInFlight,
    });
    // Avoid re-rendering the window every monitor tick when nothing changed.
    if (!force && signature === lastEmitSignature) return;
    lastEmitSignature = signature;
    win.webContents.send("gamemode:state", payload);
  }

  function buildDefaultOptionStatuses() {
    const statuses = {};
    for (const def of OPTION_DEFS) {
      const cap = state.capabilities[def.id];
      if (cap && cap.available === false) {
        statuses[def.id] = { status: "unavailable", detail: cap.reason || "Auf diesem System nicht verfügbar." };
      } else {
        statuses[def.id] = { status: "idle", detail: "Inaktiv" };
      }
    }
    return statuses;
  }

  function sanitizeGame(game) {
    if (!game) return null;
    return {
      id: game.id,
      name: game.name,
      launcher: game.launcher,
      pid: game.pid || null,
      pids: Array.isArray(game.pids) ? [...game.pids] : (game.pid ? [game.pid] : []),
      exePath: game.exePath || "",
      startedAt: game.startedAt || null,
      profile: game.profile || "default",
      selected: Boolean(game.selected),
      autoDetect: game.autoDetect !== false,
      running: game.running === true,
    };
  }

  function getPublicState() {
    const selectedGamesCount = store.selectedGames.length;
    return {
      supported: process.platform === "win32",
      active: state.active,
      autoActivated: state.autoActivated,
      transitioning: state.transitioning,
      activatedAt: state.activatedAt,
      activeProfile: state.activeProfile,
      profile: store.profile,
      autoActivate: store.autoActivate,
      options: { ...store.options },
      optionDefs: OPTION_DEFS,
      profiles: Object.values(PROFILE_PRESETS),
      comingSoon: COMING_SOON_ITEMS,
      selectedGames: store.selectedGames.map(({ exePath, ...item }) => ({
        ...item,
        detectionReady: Boolean(exePath && isSafeExecutable(exePath) && fs.existsSync(exePath)),
      })),
      selectedGamesCount,
      activeGame: sanitizeGame(state.activeGame),
      detectedGames: state.detectedGames.map(sanitizeGame),
      unknownProcesses: state.unknownProcesses.map(item => ({ ...item })),
      ignoredCount: store.ignoredExePaths.length,
      monitorStatus: state.monitorStatus,
      lastDetectionAt: state.lastDetectionAt,
      conflictWarning: state.conflictWarning,
      isAdmin: state.isAdmin,
      capabilities: { ...state.capabilities },
      optionStatuses: { ...state.optionStatuses },
      lastError: state.lastError,
      lastRestoreWarning: state.lastRestoreWarning,
      hasPendingSnapshot: Boolean(store.activeSnapshot),
      ramReleaseInFlight,
      logs: state.logs.slice(0, MAX_LOG_ENTRIES),
    };
  }

  function enqueue(fn) {
    const next = transitionQueue.then(fn, fn);
    transitionQueue = next.catch(() => {});
    return next;
  }

  async function inspectCapabilities() {
    if (process.platform !== "win32") {
      state.isAdmin = false;
      for (const def of OPTION_DEFS) {
        state.capabilities[def.id] = { available: false, reason: "Nur unter Windows verfügbar." };
      }
      state.optionStatuses = buildDefaultOptionStatuses();
      return;
    }

    try {
      const elev = await runPowerShellJson(POWERSHELL_ELEVATION_CHECK, {}, 8000);
      state.isAdmin = elev.isAdmin === true;
    } catch {
      state.isAdmin = null;
    }

    let powerCap = { available: false, reason: "Energieplan „Höchstleistung“ wurde nicht gefunden." };
    try {
      const pInfo = await runPowerShellJson(POWERSHELL_POWER_PLAN, { mode: "inspect" }, 8000);
      if (pInfo?.highPlan?.guid) {
        powerCap = { available: true, highGuid: String(pInfo.highPlan.guid), highName: String(pInfo.highPlan.name || "Höchstleistung") };
      }
    } catch (error) {
      powerCap = {
        available: false,
        reason: isPermissionError(error)
          ? "Keine Berechtigung zum Lesen der Windows-Energiepläne."
          : `Energiepläne konnten nicht geprüft werden: ${error.message}`,
      };
    }

    state.capabilities = {
      windowsGameMode: { available: true },
      processPriority: { available: true },
      gameDvrOff: { available: true },
      powerPlanHigh: powerCap,
      fullscreenOptOff: { available: true },
      visualEffectsReduced: { available: true },
      highPerformanceGpu: { available: true },
    };

    if (!state.active) {
      state.optionStatuses = buildDefaultOptionStatuses();
    }
  }

  /* ---------- Game detection ---------- */

  function ensureLibraryCache(force = false) {
    const now = Date.now();
    if (!force && libraryCache.at && now - libraryCache.at < LIBRARY_REFRESH_MS) return Promise.resolve();
    if (libraryCache.loading) return libraryCache.loading;
    libraryCache.loading = (async () => {
      try {
        const library = getGameLibrary?.();
        if (!library) return;
        const list = await library.list();
        const games = (Array.isArray(list) ? list : [])
          .filter(game => game && typeof game.id === "string" && game.status !== "missing")
          .slice(0, 400)
          .map(game => ({
            id: game.id,
            name: String(game.name || "Unbekanntes Spiel").slice(0, 120),
            launcher: String(game.launcher || "Manuell").slice(0, 40),
            exePath: game.exePath && isSafeExecutable(game.exePath) && fs.existsSync(game.exePath)
              ? path.resolve(game.exePath)
              : "",
            installPath: game.installPath && isSafeDirectory(game.installPath) && fs.existsSync(game.installPath)
              ? path.resolve(game.installPath)
              : "",
          }));
        const unresolved = games
          .filter(game => !game.exePath && game.installPath)
          .slice(0, LIBRARY_TARGET_LIMIT)
          .map(game => game.id);
        let targets = new Map();
        if (unresolved.length && typeof library.getGameModeTargets === "function") {
          try {
            const resolved = await library.getGameModeTargets(unresolved);
            for (const item of resolved || []) {
              if (item && typeof item.id === "string" && item.exePath &&
                  isSafeExecutable(item.exePath) && fs.existsSync(item.exePath)) {
                targets.set(item.id, path.resolve(item.exePath));
              }
            }
          } catch (error) {
            console.warn(`[GameMode] Startdateien konnten nicht aufgelöst werden: ${error.message}`);
          }
        }
        if (quitting) return;
        libraryCache = { at: Date.now(), games, targets, loading: null };
        libraryErrorLogged = "";
        // Persist resolved start files for selected games so future starts are matched immediately.
        let changed = false;
        for (const game of store.selectedGames) {
          if (game.exePath && fs.existsSync(game.exePath)) continue;
          const resolved = targets.get(game.id);
          if (resolved) {
            game.exePath = resolved;
            changed = true;
          }
        }
        if (changed) saveStore();
      } catch (error) {
        libraryCache = { ...libraryCache, at: Date.now(), loading: null };
        if (libraryErrorLogged !== error.message) {
          libraryErrorLogged = error.message;
          addLog("error", `Spielebibliothek konnte nicht aktualisiert werden: ${error.message}`);
        }
      } finally {
        libraryCache.loading = null;
      }
      if (!quitting) evaluateDetection();
    })();
    return libraryCache.loading;
  }

  function buildGameIndex() {
    const entries = new Map();
    function upsert(base) {
      const existing = entries.get(base.id);
      if (existing) {
        if (base.name) existing.name = base.name;
        if (base.launcher) existing.launcher = base.launcher;
        if (base.exePath) existing.exePath = base.exePath;
        if (base.installPath && !existing.installPath) existing.installPath = base.installPath;
        if (typeof base.selected === "boolean") existing.selected = base.selected;
        if (typeof base.autoDetect === "boolean") existing.autoDetect = base.autoDetect;
        if (base.profile) existing.profile = base.profile;
        return;
      }
      entries.set(base.id, {
        id: base.id,
        name: base.name || "Unbekanntes Spiel",
        launcher: base.launcher || "Manuell",
        exePath: base.exePath || "",
        installPath: base.installPath || "",
        selected: Boolean(base.selected),
        autoDetect: base.autoDetect !== false,
        profile: base.profile || "default",
      });
    }

    for (const game of libraryCache.games) {
      upsert({
        id: game.id,
        name: game.name,
        launcher: game.launcher,
        exePath: game.exePath || libraryCache.targets.get(game.id) || "",
        installPath: game.installPath,
        selected: false,
        autoDetect: true,
      });
    }
    for (const game of store.confirmedGames) {
      upsert({
        id: game.id,
        name: game.name,
        launcher: game.launcher || "Manuell",
        exePath: game.exePath,
        selected: false,
        autoDetect: true,
      });
    }
    for (const game of store.selectedGames) {
      upsert({
        id: game.id,
        name: game.name,
        launcher: game.launcher,
        exePath: game.exePath,
        selected: true,
        autoDetect: game.autoDetect !== false,
        profile: game.profile || "default",
      });
    }

    const byExe = new Map();
    const installRoots = [];
    for (const entry of entries.values()) {
      if (entry.exePath && isSafeExecutable(entry.exePath)) {
        byExe.set(normalizePath(entry.exePath), entry);
      }
      if (entry.installPath && isSafeDirectory(entry.installPath) &&
          !LAUNCHER_ROOT_PATTERN.test(entry.installPath.replace(/[\\/]+$/, ""))) {
        installRoots.push({ root: normalizePath(entry.installPath), entry });
      }
    }
    installRoots.sort((a, b) => b.root.length - a.root.length);
    return { byExe, installRoots };
  }

  function isIgnoredProcess(proc, ignored) {
    return ignored.exePaths.has(normalizePath(proc.x || "")) || ignored.names.has(String(proc.n || "").toLowerCase());
  }

  function matchProcess(proc, index, ignored) {
    if (!proc || typeof proc.x !== "string" || !proc.x) return null;
    if (!isSafeExecutable(proc.x)) return null;
    const procName = String(proc.n || path.basename(proc.x, path.extname(proc.x))).toLowerCase();
    if (BLOCKED_PROCESS_NAMES.has(procName)) return null;
    if (isIgnoredProcess(proc, ignored)) return null;
    const norm = normalizePath(proc.x);
    const exact = index.byExe.get(norm);
    if (exact) return exact;
    if (HELPER_NAME_PATTERN.test(procName)) return null;
    if (!proc.w) return null;
    for (const item of index.installRoots) {
      if (norm === item.root || norm.startsWith(`${item.root}${path.sep}`)) {
        const sameRoot = index.installRoots.filter(other => other.root === item.root);
        if (sameRoot.length > 1) {
          const procNormalized = normalizeName(procName);
          const nameMatch = sameRoot.find(other =>
            normalizeName(other.entry.name) === procNormalized ||
            (other.entry.exePath && normalizeName(path.basename(other.entry.exePath, path.extname(other.entry.exePath))) === procNormalized));
          return nameMatch ? nameMatch.entry : null;
        }
        return item.entry;
      }
    }
    return null;
  }

  function isUnknownCandidate(proc, ignored, ownPath) {
    if (!proc || !proc.w || typeof proc.x !== "string" || !proc.x) return false;
    if (!isSafeExecutable(proc.x)) return false;
    const procName = String(proc.n || "").toLowerCase();
    if (BLOCKED_PROCESS_NAMES.has(procName) || NON_GAME_APP_NAMES.has(procName)) return false;
    if (HELPER_NAME_PATTERN.test(procName)) return false;
    if (procName.includes("ghost")) return false;
    if (isIgnoredProcess(proc, ignored)) return false;
    if (ownPath && normalizePath(proc.x) === ownPath) return false;
    return true;
  }

  function evaluateDetection() {
    if (quitting || process.platform !== "win32" || !lastProcs) return;
    if (libraryCache.at && Date.now() - libraryCache.at >= LIBRARY_REFRESH_MS && !libraryCache.loading) {
      void ensureLibraryCache(true);
    }
    const index = buildGameIndex();
    const ignored = {
      exePaths: new Set(store.ignoredExePaths),
      names: new Set(),
    };
    let ownPath = "";
    try { ownPath = normalizePath(app.getPath("exe")); } catch {}
    const previousById = new Map(state.detectedGames.map(game => [game.id, game]));
    const grouped = new Map();
    const candidates = [];
    const seenCandidateExes = new Set();

    for (const proc of lastProcs) {
      if (!proc || typeof proc.p !== "number" || proc.p <= 4) continue;
      const entry = matchProcess(proc, index, ignored);
      if (entry) {
        let game = grouped.get(entry.id);
        if (!game) {
          const previous = previousById.get(entry.id);
          const startedTs = typeof proc.s === "number" && proc.s > 0 ? proc.s : null;
          game = {
            id: entry.id,
            name: entry.name,
            launcher: entry.launcher,
            selected: entry.selected,
            autoDetect: entry.autoDetect,
            profile: entry.profile,
            pid: proc.w ? proc.p : null,
            pids: [],
            exePath: entry.exePath || path.resolve(proc.x),
            startedAt: startedTs ? new Date(startedTs * 1000).toISOString() : (previous?.startedAt || new Date().toISOString()),
            startedTs,
            running: true,
          };
          grouped.set(entry.id, game);
        } else if (!game.pid && proc.w) {
          game.pid = proc.p;
        }
        if (!game.pids.includes(proc.p)) game.pids.push(proc.p);
        if (typeof proc.s === "number" && proc.s > 0 && (game.startedTs === null || proc.s < game.startedTs)) {
          game.startedTs = proc.s;
          game.startedAt = new Date(proc.s * 1000).toISOString();
        }
        continue;
      }
      if (isUnknownCandidate(proc, ignored, ownPath)) {
        const key = normalizePath(proc.x);
        if (seenCandidateExes.has(key)) continue;
        seenCandidateExes.add(key);
        let startedAt = null;
        if (typeof proc.s === "number" && proc.s > 0) startedAt = new Date(proc.s * 1000).toISOString();
        candidates.push({
          pid: proc.p,
          name: path.basename(proc.x, path.extname(proc.x)),
          processName: String(proc.n || ""),
          exePath: path.resolve(proc.x),
          startedAt,
        });
      }
    }

    const detected = [...grouped.values()].map(game => ({
      ...game,
      pid: game.pid || game.pids[0] || null,
      pids: [...game.pids],
    }));
    candidates.sort((a, b) => Date.parse(b.startedAt || 0) - Date.parse(a.startedAt || 0));
    state.detectedGames = detected;
    const socialGame = getDetectedGame();
    const detectedEntry = getDetectedGameEntry();
    const socialGameKey = detectedEntry?.id || "";
    if (socialGameKey !== lastSocialGameKey) {
      lastSocialGameKey = socialGameKey;
      onDetectedGameChanged(socialGame, detectedEntry ? { id: detectedEntry.id, name: detectedEntry.name } : null);
    }
    state.unknownProcesses = candidates.slice(0, MAX_UNKNOWN_CANDIDATES);
    state.lastDetectionAt = new Date().toISOString();

    const autoRunning = getAutoActivationTargets(detected);
    if (autoRunning.length > 1) {
      const names = autoRunning.map(item => item.name).join(", ");
      state.conflictWarning = `Mehrere erkannte Spiele laufen gleichzeitig (${names}). Game Mode verwendet das zuerst gestartete Spiel.`;
    } else {
      state.conflictWarning = "";
    }

    if (state.active && state.activeGame) {
      const activeMatch = detected.find(game => game.id === state.activeGame.id);
      if (activeMatch) {
        state.activeGame = {
          ...state.activeGame,
          pid: activeMatch.pid,
          pids: activeMatch.pids,
          running: true,
        };
      } else if (state.autoActivated && !state.transitioning) {
        void enqueue(() => deactivateGameMode("Spiel beendet")).catch(() => {});
      } else {
        state.activeGame = null;
      }
    }

    if (!state.active && !state.transitioning && store.autoActivate && autoRunning.length) {
      const target = autoRunning[0];
      if (target && !(lastAutoAttempt.gameId === target.id &&
          Date.now() - lastAutoAttempt.at < AUTO_RETRY_COOLDOWN_MS)) {
        lastAutoAttempt = { gameId: target.id, at: Date.now() };
        void enqueue(() => applyGameMode({
          targetGame: target,
          autoActivated: true,
          overrideProfile: target.profile,
        })).catch(() => {});
      }
    }
    if (autoRunning.length) {
      const stillRunning = autoRunning.some(game => game.id === lastAutoAttempt.gameId);
      if (!stillRunning) lastAutoAttempt = { gameId: "", at: 0 };
    } else if (lastAutoAttempt.gameId) {
      lastAutoAttempt = { gameId: "", at: 0 };
    }

    emitState();
  }

  function startMonitor() {
    if (process.platform !== "win32" || quitting || monitorChild) return;
    const encoded = Buffer.from(POWERSHELL_PROCESS_MONITOR, "utf16le").toString("base64");
    let child;
    try {
      child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      state.monitorStatus = "error";
      addLog("error", `Prozessüberwachung konnte nicht gestartet werden: ${error.message}`);
      return;
    }
    monitorChild = child;
    state.monitorStatus = "running";
    const rl = readline.createInterface({ input: child.stdout });
    rl.on("line", line => {
      const trimmed = String(line || "").trim();
      if (!trimmed || trimmed[0] !== "{") return;
      try {
        const message = JSON.parse(trimmed);
        if (message && Array.isArray(message.procs)) {
          lastProcs = message.procs;
          evaluateDetection();
        }
      } catch {
        // Ignore partial or invalid lines; the next tick follows shortly.
      }
    });
    let stderrTail = "";
    child.stderr.on("data", chunk => {
      stderrTail = `${stderrTail}${chunk.toString("utf8")}`.slice(-300);
    });
    let handled = false;
    const handleExit = reason => {
      if (handled) return;
      handled = true;
      try { rl.close(); } catch {}
      if (monitorChild === child) monitorChild = null;
      if (quitting) return;
      state.monitorStatus = "error";
      const detail = (stderrTail.trim() || reason || "Prozess beendet").slice(0, 200);
      addLog("error", `Prozessüberwachung unterbrochen (${detail}). Neustart in 3 Sekunden.`);
      emitState(true);
      if (monitorRestartTimer) clearTimeout(monitorRestartTimer);
      monitorRestartTimer = setTimeout(() => {
        monitorRestartTimer = null;
        startMonitor();
      }, 3000);
    };
    child.on("exit", code => handleExit(`Exit-Code ${code}`));
    child.on("error", error => handleExit(error.message));
  }

  /* ---------- Snapshots & activation ---------- */

  async function restoreSnapshot(snapshot, reason = "Deaktiviert") {
    if (!snapshot || typeof snapshot !== "object") return { ok: true, errors: [] };
    const errors = [];

    if (snapshot.fullscreen && snapshot.fullscreen.path && snapshot.fullscreen.original) {
      try {
        await runPowerShellJson(POWERSHELL_FULLSCREEN, {
          mode: "restore",
          path: snapshot.fullscreen.path,
          original: snapshot.fullscreen.original,
        }, 10000);
        addLog("info", "Vollbildoptimierungs-Eintrag wiederhergestellt.");
      } catch (error) {
        errors.push(`Vollbildoptimierungen: ${error.message}`);
        addLog("error", `Vollbildoptimierungen konnten nicht zurückgesetzt werden: ${error.message}`);
      }
    }

    if (snapshot.gpuPreference && snapshot.gpuPreference.path && snapshot.gpuPreference.original) {
      try {
        await runPowerShellJson(POWERSHELL_GAME_GPU_PREFERENCE, {
          mode: "restore",
          path: snapshot.gpuPreference.path,
          original: snapshot.gpuPreference.original,
        }, 10000);
        addLog("info", "Windows-Grafikpräferenz wiederhergestellt.");
      } catch (error) {
        errors.push(`Windows-Grafikpräferenz: ${error.message}`);
        addLog("error", `Windows-Grafikpräferenz konnte nicht zurückgesetzt werden: ${error.message}`);
      }
    }

    if (snapshot.processPriority && snapshot.processPriority.pid && snapshot.processPriority.exePath) {
      try {
        await runPowerShellJson(POWERSHELL_PROCESS_PRIORITY, {
          mode: "set",
          pid: snapshot.processPriority.pid,
          exePath: snapshot.processPriority.exePath,
          priority: snapshot.processPriority.originalPriority || "Normal",
        }, 8000);
        addLog("info", `Prozesspriorität zurückgesetzt (${snapshot.processPriority.originalPriority || "Normal"}).`);
      } catch (error) {
        const msg = String(error.message || "").toLowerCase();
        if (!/nicht mehr aktiv|cannot find a process|not found/.test(msg)) {
          errors.push(`Prozesspriorität: ${error.message}`);
          addLog("error", `Prozesspriorität konnte nicht zurückgesetzt werden: ${error.message}`);
        }
      }
    }

    if (snapshot.powerPlan && snapshot.powerPlan.originalGuid) {
      try {
        await runPowerShellJson(POWERSHELL_POWER_PLAN, {
          mode: "set",
          guid: snapshot.powerPlan.originalGuid,
        }, 8000);
        addLog("info", "Energieplan auf vorherigen Wert zurückgesetzt.");
      } catch (error) {
        errors.push(`Energieplan: ${error.message}`);
        addLog("error", `Energieplan konnte nicht zurückgesetzt werden: ${error.message}`);
      }
    }

    if (Array.isArray(snapshot.registry) && snapshot.registry.length > 0) {
      try {
        await runPowerShellJson(POWERSHELL_REGISTRY_BATCH, {
          mode: "restore",
          ops: snapshot.registry,
        }, 10000);
        addLog("info", `${snapshot.registry.length} Registry-Werte wiederhergestellt.`);
      } catch (error) {
        errors.push(`Registry-Werte: ${error.message}`);
        addLog("error", `Registry-Werte konnten nicht vollständig zurückgesetzt werden: ${error.message}`);
      }
    }

    if (errors.length === 0) {
      store.activeSnapshot = null;
      saveStore();
      state.lastRestoreWarning = "";
      addLog("info", `Game Mode sauber zurückgesetzt (${reason}).`);
    } else {
      state.lastRestoreWarning = `Einige Werte konnten nicht automatisch zurückgesetzt werden: ${errors.join(" · ")}`;
    }
    return { ok: errors.length === 0, errors };
  }

  async function applyGameMode({ targetGame = null, autoActivated = false, overrideProfile = null } = {}) {
    if (process.platform !== "win32") {
      throw new Error("Game Mode ist nur unter Windows verfügbar.");
    }
    if (state.active) {
      return getPublicState();
    }

    state.transitioning = true;
    state.lastError = "";
    emitState(true);

    const effectiveProfile = overrideProfile && overrideProfile !== "default" ? overrideProfile : store.profile;
    const requestedOptions = effectiveOptionsForProfile(effectiveProfile);
    const snapshot = {
      createdAt: new Date().toISOString(),
      registry: [],
      powerPlan: null,
      processPriority: null,
      fullscreen: null,
      gpuPreference: null,
    };
    const statuses = buildDefaultOptionStatuses();

    const registryOps = [];
    if (requestedOptions.windowsGameMode) {
      registryOps.push(
        { key: "windowsGameMode", path: "HKCU:\\Software\\Microsoft\\GameBar", name: "AllowAutoGameMode", value: 1, type: "DWord" },
        { key: "windowsGameMode", path: "HKCU:\\Software\\Microsoft\\GameBar", name: "AutoGameModeEnabled", value: 1, type: "DWord" },
      );
    }
    if (requestedOptions.gameDvrOff) {
      registryOps.push(
        { key: "gameDvrOff", path: "HKCU:\\System\\GameConfigStore", name: "GameDVR_Enabled", value: 0, type: "DWord" },
        { key: "gameDvrOff", path: "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR", name: "AppCaptureEnabled", value: 0, type: "DWord" },
      );
    }
    if (requestedOptions.visualEffectsReduced) {
      registryOps.push(
        { key: "visualEffectsReduced", path: "HKCU:\\Control Panel\\Desktop\\WindowMetrics", name: "MinAnimate", value: "0", type: "String" },
      );
    }

    let failure = null;

    try {
      // 1. Snapshot & apply HKCU registry tweaks
      if (registryOps.length > 0) {
        const snapRes = await runPowerShellJson(POWERSHELL_REGISTRY_BATCH, { mode: "snapshot", ops: registryOps }, 10000);
        snapshot.registry = Array.isArray(snapRes.results) ? snapRes.results : [];
        store.activeSnapshot = snapshot;
        saveStore();

        await runPowerShellJson(POWERSHELL_REGISTRY_BATCH, { mode: "apply", ops: registryOps }, 10000);
        for (const id of ["windowsGameMode", "gameDvrOff", "visualEffectsReduced"]) {
          if (requestedOptions[id]) {
            statuses[id] = { status: "active", detail: "Aktiv (vorheriger Wert gesichert)" };
          }
        }
      }

      // 2. Power plan High Performance
      if (requestedOptions.powerPlanHigh) {
        const cap = state.capabilities.powerPlanHigh;
        if (!cap?.available || !cap?.highGuid) {
          throw { optionId: "powerPlanHigh", permission: false, message: cap?.reason || "Energieplan „Höchstleistung“ nicht verfügbar." };
        }
        const inspect = await runPowerShellJson(POWERSHELL_POWER_PLAN, { mode: "inspect" }, 8000);
        snapshot.powerPlan = { originalGuid: String(inspect.activeGuid) };
        store.activeSnapshot = snapshot;
        saveStore();

        await runPowerShellJson(POWERSHELL_POWER_PLAN, { mode: "set", guid: cap.highGuid }, 8000);
        statuses.powerPlanHigh = { status: "active", detail: `Aktiv (${cap.highName || "Höchstleistung"})` };
      }

      // 3. Process priority (only for the detected game process)
      if (requestedOptions.processPriority) {
        if (targetGame?.pid && targetGame?.exePath && isSafeExecutable(targetGame.exePath)) {
          const snapP = await runPowerShellJson(POWERSHELL_PROCESS_PRIORITY, {
            mode: "snapshot",
            pid: targetGame.pid,
            exePath: targetGame.exePath,
          }, 8000);
          snapshot.processPriority = {
            pid: targetGame.pid,
            exePath: targetGame.exePath,
            originalPriority: snapP.priority || "Normal",
          };
          store.activeSnapshot = snapshot;
          saveStore();

          await runPowerShellJson(POWERSHELL_PROCESS_PRIORITY, {
            mode: "set",
            pid: targetGame.pid,
            exePath: targetGame.exePath,
            priority: "AboveNormal",
          }, 8000);
          statuses.processPriority = { status: "active", detail: `Aktiv (Über Normal · ${targetGame.name})` };
        } else {
          statuses.processPriority = { status: "unavailable", detail: "Wartet auf ein erkanntes laufendes Spiel." };
        }
      }

      // 4. Fullscreen optimization disabled (only for a safe game EXE)
      if (requestedOptions.fullscreenOptOff) {
        if (targetGame?.exePath && isSafeExecutable(targetGame.exePath)) {
          const origFs = await runPowerShellJson(POWERSHELL_FULLSCREEN, {
            mode: "snapshot",
            path: targetGame.exePath,
          }, 8000);
          snapshot.fullscreen = { path: targetGame.exePath, original: origFs };
          store.activeSnapshot = snapshot;
          saveStore();

          await runPowerShellJson(POWERSHELL_FULLSCREEN, {
            mode: "apply",
            path: targetGame.exePath,
          }, 8000);
          statuses.fullscreenOptOff = { status: "active", detail: "Aktiv (wirkt vollständig ab nächstem Spielstart)" };
        } else {
          statuses.fullscreenOptOff = { status: "unavailable", detail: "Wartet auf eine sichere Spiel-EXE aus der Bibliothek." };
        }
      }

      if (requestedOptions.highPerformanceGpu) {
        if (targetGame?.exePath && isSafeExecutable(targetGame.exePath)) {
          const original = await runPowerShellJson(POWERSHELL_GAME_GPU_PREFERENCE, {
            mode: "snapshot",
            path: targetGame.exePath,
          }, 8000);
          snapshot.gpuPreference = { path: targetGame.exePath, original };
          store.activeSnapshot = snapshot;
          saveStore();

          await runPowerShellJson(POWERSHELL_GAME_GPU_PREFERENCE, {
            mode: "apply",
            path: targetGame.exePath,
          }, 8000);
          statuses.highPerformanceGpu = { status: "active", detail: `Für ${targetGame.name} vorgemerkt (ab nächstem Spielstart)` };
        } else {
          statuses.highPerformanceGpu = { status: "unavailable", detail: "Wartet auf eine sichere Spiel-EXE aus der Bibliothek." };
        }
      }

      state.active = true;
      state.autoActivated = autoActivated;
      state.activatedAt = new Date().toISOString();
      state.activeProfile = effectiveProfile;
      state.activeGame = targetGame
        ? {
          ...targetGame,
          running: true,
          startedAt: targetGame.startedAt || new Date().toISOString(),
        }
        : null;
      state.optionStatuses = statuses;
      state.lastError = "";
      addLog("info", `Game Mode aktiviert (Profil: ${PROFILE_PRESETS[effectiveProfile]?.label || "Benutzerdefiniert"}${targetGame ? `, Spiel: ${targetGame.name}` : ""}).`);
    } catch (error) {
      const optionId = error?.optionId || null;
      const errMsg = error?.message || String(error);
      const perm = error?.permission === true || isPermissionError(error);
      failure = { optionId, perm, errMsg };

      addLog("error", `Aktivierung fehlgeschlagen – Rollback wird gestartet: ${errMsg}`);
      await restoreSnapshot(snapshot, "Rollback nach Fehler");
      state.active = false;
      state.autoActivated = false;
      state.activatedAt = null;
      state.activeGame = null;
      state.optionStatuses = buildDefaultOptionStatuses();
      if (optionId && state.optionStatuses[optionId]) {
        state.optionStatuses[optionId] = {
          status: perm ? "permission_required" : "error",
          detail: errMsg,
        };
      }
      state.lastError = perm
        ? `Fehlende Berechtigung: ${errMsg} Bereits geänderte Werte wurden zurückgesetzt.`
        : `Aktivierung abgebrochen: ${errMsg} Bereits geänderte Werte wurden zurückgesetzt.`;
    } finally {
      state.transitioning = false;
      emitState(true);
    }

    if (failure) {
      throw new Error(state.lastError);
    }
    return getPublicState();
  }

  async function deactivateGameMode(reason = "Manuell deaktiviert") {
    if (!state.active && !store.activeSnapshot) {
      state.optionStatuses = buildDefaultOptionStatuses();
      emitState(true);
      return getPublicState();
    }
    state.transitioning = true;
    emitState(true);
    try {
      const restore = await restoreSnapshot(store.activeSnapshot, reason);
      state.active = false;
      state.autoActivated = false;
      state.activatedAt = null;
      state.activeGame = null;
      state.optionStatuses = buildDefaultOptionStatuses();
      state.lastError = restore.ok ? "" : state.lastRestoreWarning;
    } finally {
      state.transitioning = false;
      emitState(true);
    }
    return getPublicState();
  }

  /* ---------- RAM release ---------- */

  async function releaseRam() {
    if (ramReleaseInFlight) {
      throw new Error("Die RAM-Freigabe läuft bereits.");
    }
    if (process.platform !== "win32") {
      return {
        ok: false,
        supported: false,
        message: "Die sichere RAM-Freigabe über Windows-Arbeitsspeicherseiten ist nur unter Windows verfügbar. Es wurde nichts geändert.",
      };
    }
    ramReleaseInFlight = true;
    emitState(true);
    try {
      const skipPids = new Set();
      for (const game of state.detectedGames) {
        for (const pid of game.pids || []) skipPids.add(pid);
        if (game.pid) skipPids.add(game.pid);
      }
      if (state.activeGame) {
        if (state.activeGame.pid) skipPids.add(state.activeGame.pid);
        for (const pid of state.activeGame.pids || []) skipPids.add(pid);
      }
      let result;
      try {
        result = await runPowerShellJson(POWERSHELL_RELEASE_RAM, { skipPids: [...skipPids].slice(0, 60) }, 20000);
      } catch (error) {
        const message = `RAM-Freigabe fehlgeschlagen: ${error.message} Es wurden keine Prozesse beendet oder Einstellungen geändert.`;
        addLog("error", message);
        emitState(true);
        throw new Error(message);
      }
      const beforeBytes = Number(result?.beforeBytes);
      const afterBytes = Number(result?.afterBytes);
      if (!Number.isFinite(beforeBytes) || !Number.isFinite(afterBytes)) {
        const message = "Windows lieferte keine verwertbaren Speicherwerte. Es wurde nichts geändert.";
        addLog("error", message);
        emitState(true);
        throw new Error(message);
      }
      const releasedRaw = Number(result?.releasedBytes);
      const releasedBytes = Number.isFinite(releasedRaw) && releasedRaw > 0 ? Math.round(releasedRaw) : 0;
      const trimmed = Number(result?.trimmed) || 0;
      const skipped = Number(result?.skipped) || 0;
      const failed = Number(result?.failed) || 0;
      const message = releasedBytes > 0
        ? `${formatMiB(releasedBytes)} Arbeitsspeicher freigegeben (${trimmed} Programme bearbeitet, ${skipped} übersprungen).`
        : `Keine messbare Freigabe: Der verfügbare Arbeitsspeicher hat sich nicht erhöht (${trimmed} Programme bearbeitet, ${skipped} übersprungen). Es wurden keine Prozesse beendet und keine Einstellungen geändert.`;
      addLog(releasedBytes > 0 ? "info" : "warn", `RAM-Freigabe: ${message}`);
      emitState(true);
      return {
        ok: true,
        supported: true,
        releasedBytes,
        beforeBytes,
        afterBytes,
        trimmed,
        skipped,
        failed,
        message,
      };
    } finally {
      ramReleaseInFlight = false;
      emitState(true);
    }
  }

  /* ---------- Game selection management ---------- */

  async function enable() {
    return enqueue(async () => {
      const detected = state.detectedGames;
      const selected = detected.filter(game => game.selected);
      const target = selected[0] || detected[0] || null;
      return applyGameMode({ targetGame: target, autoActivated: false });
    });
  }

  async function disable() {
    return enqueue(() => deactivateGameMode("Manuell deaktiviert"));
  }

  async function setProfile(profileId) {
    if (!["balanced", "max", "custom"].includes(profileId)) {
      throw new Error("Ungültiges Game-Mode-Profil.");
    }
    store.profile = profileId;
    if (profileId === "balanced") store.options = { ...PROFILE_PRESETS.balanced.options };
    else if (profileId === "max") store.options = { ...PROFILE_PRESETS.max.options };
    saveStore();
    addLog("info", `Profil gewechselt auf: ${PROFILE_PRESETS[profileId]?.label || "Benutzerdefiniert"}.`);
    emitState(true);
    return getPublicState();
  }

  async function setOption(optionId, enabled) {
    if (!OPTION_IDS.includes(optionId) || typeof enabled !== "boolean") {
      throw new Error("Ungültige Game-Mode-Option.");
    }
    store.options = { ...store.options, [optionId]: enabled };
    store.profile = "custom";
    saveStore();
    emitState(true);
    return getPublicState();
  }

  async function setAutoActivate(enabled) {
    if (typeof enabled !== "boolean") throw new Error("Ungültiger Wert für automatische Aktivierung.");
    store.autoActivate = enabled;
    lastAutoAttempt = { gameId: "", at: 0 };
    saveStore();
    addLog("info", `Automatische Aktivierung ${enabled ? "eingeschaltet" : "ausgeschaltet"}.`);
    emitState(true);
    evaluateDetection();
    return getPublicState();
  }

  async function addSelectedGame(gameId, profile = "default") {
    if (typeof gameId !== "string" || !/^[a-z]+:[A-Za-z0-9._:-]{1,180}$/.test(gameId)) {
      throw new Error("Ungültige Spiel-ID.");
    }
    if (!["default", "balanced", "max", "custom"].includes(profile)) {
      throw new Error("Ungültiges Spielprofil.");
    }
    const library = getGameLibrary?.();
    if (!library) throw new Error("Spielebibliothek nicht bereit.");
    const games = await library.list();
    const game = games.find(item => item.id === gameId);
    if (!game) throw new Error("Das ausgewählte Spiel wurde in der Bibliothek nicht gefunden.");

    if (store.selectedGames.some(item => item.id === gameId)) {
      return setSelectedGameProfile(gameId, profile);
    }
    if (store.selectedGames.length >= MAX_SELECTED_GAMES) {
      throw new Error(`Es können maximal ${MAX_SELECTED_GAMES} Spiele für Game Mode ausgewählt werden.`);
    }
    const resolvedExe = game.exePath && isSafeExecutable(game.exePath) && fs.existsSync(game.exePath)
      ? path.resolve(game.exePath)
      : (libraryCache.targets.get(game.id) || "");
    store.selectedGames = [
      ...store.selectedGames,
      {
        id: game.id,
        name: game.name,
        launcher: game.launcher,
        profile,
        autoDetect: true,
        exePath: resolvedExe,
      },
    ];
    saveStore();
    addLog("info", `Spiel für Game Mode hinzugefügt: ${game.name}.`);
    emitState(true);
    void ensureLibraryCache(false);
    evaluateDetection();
    return getPublicState();
  }

  async function removeSelectedGame(gameId) {
    if (typeof gameId !== "string") throw new Error("Ungültige Spiel-ID.");
    const existing = store.selectedGames.find(item => item.id === gameId);
    store.selectedGames = store.selectedGames.filter(item => item.id !== gameId);
    saveStore();
    if (existing) addLog("info", `Spiel aus Game Mode entfernt: ${existing.name}.`);
    emitState(true);
    evaluateDetection();
    return getPublicState();
  }

  async function setSelectedGameProfile(gameId, profile) {
    if (!["default", "balanced", "max", "custom"].includes(profile)) {
      throw new Error("Ungültiges Spielprofil.");
    }
    const item = store.selectedGames.find(entry => entry.id === gameId);
    if (!item) throw new Error("Spiel ist nicht in der Game-Mode-Auswahl.");
    item.profile = profile;
    saveStore();
    emitState(true);
    return getPublicState();
  }

  async function setSelectedGameAutoDetect(gameId, enabled) {
    if (typeof enabled !== "boolean") throw new Error("Ungültiger Wert für die automatische Erkennung.");
    const item = store.selectedGames.find(entry => entry.id === gameId);
    if (!item) throw new Error("Spiel ist nicht in der Game-Mode-Auswahl.");
    item.autoDetect = enabled;
    lastAutoAttempt = { gameId: "", at: 0 };
    saveStore();
    addLog("info", `Automatische Erkennung für ${item.name} ${enabled ? "eingeschaltet" : "ausgeschaltet"}.`);
    emitState(true);
    evaluateDetection();
    return getPublicState();
  }

  async function confirmGame(exePath, name) {
    if (typeof exePath !== "string" || !path.isAbsolute(exePath)) {
      throw new Error("Ungültiger Pfad für die Spiel-EXE.");
    }
    let resolved;
    try {
      resolved = fs.realpathSync(exePath);
    } catch {
      throw new Error("Die ausgewählte Spiel-EXE wurde nicht gefunden.");
    }
    if (!isSafeExecutable(resolved) || !fs.statSync(resolved).isFile()) {
      throw new Error("Systemordner und WindowsApps können nicht als Spiel-EXE bestätigt werden.");
    }
    if (store.selectedGames.length >= MAX_SELECTED_GAMES &&
        !store.selectedGames.some(item => normalizePath(item.exePath || "") === normalizePath(resolved))) {
      throw new Error(`Es können maximal ${MAX_SELECTED_GAMES} Spiele für Game Mode ausgewählt werden.`);
    }
    const id = `exe:${createHash("sha1").update(normalizePath(resolved)).digest("hex").slice(0, 20)}`;
    const displayName = typeof name === "string" && name.trim()
      ? name.trim().slice(0, 80)
      : path.basename(resolved, ".exe");
    if (!store.confirmedGames.some(game => game.id === id)) {
      store.confirmedGames = [
        ...store.confirmedGames,
        { id, name: displayName, launcher: "Manuell", exePath: resolved, addedAt: new Date().toISOString() },
      ].slice(-MAX_CONFIRMED_GAMES);
    }
    const existing = store.selectedGames.find(item => item.id === id);
    if (existing) {
      existing.exePath = resolved;
      existing.autoDetect = true;
      if (name && String(name).trim()) existing.name = displayName;
    } else {
      store.selectedGames = [
        ...store.selectedGames,
        { id, name: displayName, launcher: "Manuell", profile: "default", autoDetect: true, exePath: resolved },
      ];
    }
    store.ignoredExePaths = store.ignoredExePaths.filter(entry => entry !== normalizePath(resolved));
    saveStore();
    addLog("info", `Spiel bestätigt: ${displayName}.`);
    emitState(true);
    evaluateDetection();
    return getPublicState();
  }

  async function pickGameExe() {
    if (!dialog) throw new Error("Die Dateiauswahl ist nicht verfügbar.");
    const win = getWindow?.();
    const result = await dialog.showOpenDialog(
      win && !win.isDestroyed() ? win : undefined,
      {
        title: "Spiel-EXE für Game Mode auswählen",
        properties: ["openFile"],
        filters: [{ name: "Programme", extensions: ["exe"] }],
      },
    );
    if (result.canceled || !result.filePaths || result.filePaths.length !== 1) {
      return { canceled: true };
    }
    const exePath = result.filePaths[0];
    const stateAfter = await confirmGame(exePath, path.basename(exePath, ".exe"));
    return { canceled: false, name: path.basename(exePath, ".exe"), state: stateAfter };
  }

  async function ignoreProcess(exePath, name) {
    if (typeof exePath !== "string" || !path.isAbsolute(exePath)) {
      throw new Error("Ungültiger Pfad für das Ignorieren.");
    }
    const normalized = normalizePath(exePath);
    const removedSelected = store.selectedGames.filter(item => item.exePath && normalizePath(item.exePath) === normalized);
    const removedConfirmed = store.confirmedGames.filter(item => normalizePath(item.exePath) === normalized);
    store.ignoredExePaths = [...new Set([...store.ignoredExePaths, normalized])].slice(-MAX_IGNORED_PROCESSES);
    store.selectedGames = store.selectedGames.filter(item => !(item.exePath && normalizePath(item.exePath) === normalized));
    store.confirmedGames = store.confirmedGames.filter(item => normalizePath(item.exePath) !== normalized);
    // Remember the process file name for clearer logs only; matching uses the full path.
    saveStore();
    const label = removedSelected[0]?.name || removedConfirmed[0]?.name ||
      (typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : path.basename(exePath, path.extname(exePath)));
    addLog("info", `Prozess ignoriert: ${label} (${path.basename(exePath)}).`);
    emitState(true);
    evaluateDetection();
    return getPublicState();
  }

  async function clearIgnored() {
    const count = store.ignoredExePaths.length;
    store.ignoredExePaths = [];
    saveStore();
    addLog("info", `${count} ignorierte Prozesse zugelassen.`);
    emitState(true);
    evaluateDetection();
    return getPublicState();
  }

  async function requestElevation() {
    if (process.platform !== "win32") throw new Error("Nur unter Windows verfügbar.");
    if (state.isAdmin === true) return { alreadyElevated: true };
    const execPath = process.execPath;
    const args = app.isPackaged ? [] : [app.getAppPath()];
    const script = String.raw`
$ErrorActionPreference = 'Stop'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
if ($data.args -and $data.args.Count -gt 0) {
  Start-Process -FilePath ([string]$data.exe) -ArgumentList $data.args -Verb RunAs
} else {
  Start-Process -FilePath ([string]$data.exe) -Verb RunAs
}
'{"launched":true}'
`;
    const result = await runPowerShellJson(script, { exe: execPath, args }, 15000);
    if (result?.launched) {
      addLog("info", "Erhöhte Instanz über Windows-UAC angefordert.");
      setTimeout(() => app.quit(), 400);
    }
    return { alreadyElevated: false, launched: Boolean(result?.launched) };
  }

  async function init() {
    if (initialized) return getPublicState();
    initialized = true;
    loadStore();
    await inspectCapabilities();

    if (store.activeSnapshot) {
      addLog("info", "Nicht zurückgesetzter Game-Mode-Zustand gefunden – Wiederherstellung gestartet.");
      await restoreSnapshot(store.activeSnapshot, "Wiederherstellung nach App-Neustart");
    }

    if (process.platform === "win32") {
      void ensureLibraryCache(true);
      startMonitor();
    } else {
      state.monitorStatus = "unsupported";
    }
    emitState(true);
    return getPublicState();
  }

  async function getMetrics() {
    const now = Date.now();
    if (cachedMetrics.data && now - cachedMetrics.timestamp < METRICS_CACHE_TTL_MS) {
      return cachedMetrics.data;
    }

    const currentCpu = cpuTotals();
    const idleDiff = currentCpu.idle - prevCpuTotals.idle;
    const totalDiff = currentCpu.total - prevCpuTotals.total;
    prevCpuTotals = currentCpu;
    const cpuPercent = totalDiff > 0
      ? Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)))
      : null;

    const totalRam = os.totalmem();
    const freeRam = os.freemem();
    const usedRam = Math.max(0, totalRam - freeRam);
    const ramPercent = totalRam > 0 ? Math.round((usedRam / totalRam) * 100) : null;

    let gpuPercent = null;
    let network = null;

    if (process.platform === "win32") {
      try {
        const winMetrics = await runPowerShellJson(POWERSHELL_METRICS, {}, 6000);
        if (typeof winMetrics?.gpuPercent === "number" && Number.isFinite(winMetrics.gpuPercent)) {
          gpuPercent = winMetrics.gpuPercent;
        }
        const net = winMetrics?.network;
        if (net && typeof net.rxBytes === "number" && typeof net.txBytes === "number") {
          const sample = { time: now, rxBytes: net.rxBytes, txBytes: net.txBytes, adapter: net.adapter || "" };
          let rxKBps = null;
          let txKBps = null;
          if (prevNetSample && prevNetSample.adapter === sample.adapter && sample.time > prevNetSample.time) {
            const dt = (sample.time - prevNetSample.time) / 1000;
            if (dt > 0.2) {
              rxKBps = Math.max(0, Math.round(((sample.rxBytes - prevNetSample.rxBytes) / 1024 / dt) * 10) / 10);
              txKBps = Math.max(0, Math.round(((sample.txBytes - prevNetSample.txBytes) / 1024 / dt) * 10) / 10);
            }
          }
          prevNetSample = sample;
          network = { adapter: sample.adapter, rxKBps, txKBps };
        }
      } catch {
        // Leave gpuPercent/network null honestly when unavailable
      }
    }

    const result = {
      timestamp: new Date().toISOString(),
      cpuPercent,
      ramPercent,
      ramUsedBytes: usedRam,
      ramTotalBytes: totalRam,
      gpuPercent,
      network,
    };
    cachedMetrics = { timestamp: now, data: result };
    return result;
  }

  async function shutdown() {
    quitting = true;
    if (monitorRestartTimer) {
      clearTimeout(monitorRestartTimer);
      monitorRestartTimer = null;
    }
    if (monitorChild) {
      try { monitorChild.kill(); } catch {}
      monitorChild = null;
    }
    if (state.active || store.activeSnapshot) {
      await restoreSnapshot(store.activeSnapshot, "App wird geschlossen");
      state.active = false;
      state.activeGame = null;
    }
  }

  return {
    init,
    getDetectedGame,
    getState: getPublicState,
    getMetrics,
    enable,
    disable,
    setProfile,
    setOption,
    setAutoActivate,
    addSelectedGame,
    removeSelectedGame,
    setSelectedGameProfile,
    setSelectedGameAutoDetect,
    confirmGame,
    pickGameExe,
    ignoreProcess,
    clearIgnored,
    releaseRam,
    requestElevation,
    shutdown,
  };
}

module.exports = { createGameModeService, getAutoActivationTargets };
