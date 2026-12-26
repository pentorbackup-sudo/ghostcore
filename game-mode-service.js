const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const HIGH_PERF_SCHEME_GUID = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
const POLL_INTERVAL_MS = 1000;
const TARGET_RESOLUTION_INTERVAL_MS = 30000;
const METRICS_CACHE_TTL_MS = 2500;
const MAX_LOG_ENTRIES = 30;
const MAX_SELECTED_GAMES = 100;

const BLOCKED_PROCESS_NAMES = new Set([
  "system", "registry", "smss", "csrss", "wininit", "services", "lsass", "winlogon",
  "svchost", "fontdrvhost", "dwm", "sihost", "taskhostw", "explorer", "searchhost",
  "securityhealthservice", "msmpeng", "nissrv", "discord", "riotclientservices",
  "vgc", "vgtray", "easyanticheat", "easyanticheat_eos", "battleye", "beservice",
  "faceit", "faceitservice", "steam", "steamwebhelper", "epicgameslauncher",
  "eadesktop", "ubisoftconnect", "ubisoftgamelauncher", "battle.net", "agent",
]);

const OPTION_DEFS = [
  {
    id: "windowsGameMode",
    title: "Windows-Spielmodus",
    description: "Aktiviert den integrierten Windows-Spielmodus (HKCU AllowAutoGameMode & AutoGameModeEnabled).",
    risk: "low",
    requiresAdmin: false,
    sideEffect: "Keine bekannten Nachteile; priorisiert Spiele im Windows-Scheduler.",
    appliesTo: "system",
  },
  {
    id: "processPriority",
    title: "Prozesspriorität „Über Normal“",
    description: "Hebt ausschließlich die Priorität des erkannten Spielprozesses auf „Über Normal“ an (nie Echtzeit).",
    risk: "low",
    requiresAdmin: false,
    sideEffect: "Benötigt ggf. Administratorrechte, falls das Spiel selbst erhöht läuft oder durch Anti-Cheat geschützt ist.",
    appliesTo: "game",
  },
  {
    id: "gameDvrOff",
    title: "Game DVR / Hintergrundaufnahmen pausieren",
    description: "Setzt GameDVR_Enabled und AppCaptureEnabled temporär auf 0.",
    risk: "low",
    requiresAdmin: false,
    sideEffect: "Pausiert Xbox Game Bar Hintergrundaufnahmen bis zum Zurücksetzen.",
    appliesTo: "system",
  },
  {
    id: "powerPlanHigh",
    title: "Energieplan „Höchstleistung“",
    description: "Wechselt temporär auf den vorhandenen Windows-Energieplan „Höchstleistung“.",
    risk: "medium",
    requiresAdmin: false,
    sideEffect: "Höherer Stromverbrauch, mehr Wärme und ggf. lautere Lüfter (besonders auf Laptops).",
    appliesTo: "system",
  },
  {
    id: "fullscreenOptOff",
    title: "Vollbildoptimierungen deaktivieren",
    description: "Setzt DISABLEDXMAXIMIZEDWINDOWEDMODE im benutzerspezifischen AppCompat-Eintrag der Spiel-EXE.",
    risk: "medium",
    requiresAdmin: false,
    sideEffect: "Wirkt vollständig erst ab dem nächsten Spielstart. Wird beim Beenden automatisch entfernt bzw. zurückgesetzt.",
    appliesTo: "game",
  },
  {
    id: "visualEffectsReduced",
    title: "Fensteranimationen reduzieren",
    description: "Setzt HKCU MinAnimate temporär auf 0, um Minimier-/Maximier-Animationen abzuschalten.",
    risk: "low",
    requiresAdmin: false,
    sideEffect: "Fensteranimationen sind bis zum Zurücksetzen deaktiviert.",
    appliesTo: "system",
  },
];

const OPTION_IDS = OPTION_DEFS.map(item => item.id);

const PROFILE_PRESETS = {
  balanced: {
    id: "balanced",
    label: "Mittel",
    description: "Nur geprüfte, risikoarme Optionen ohne Stromverbrauchs- oder Aufnahmeanpassungen.",
    options: {
      windowsGameMode: true,
      processPriority: true,
      gameDvrOff: false,
      powerPlanHigh: false,
      fullscreenOptOff: false,
      visualEffectsReduced: false,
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

const POWERSHELL_DETECT_GAMES = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$byPath = @{}
foreach ($game in @($data.games)) {
  if ($game.exePath) {
    $byPath[[IO.Path]::GetFullPath([string]$game.exePath).ToLowerInvariant()] = $game
  }
}
$found = @()
foreach ($proc in @(Get-CimInstance -ClassName Win32_Process | Where-Object { $_.ExecutablePath })) {
  $actual = [IO.Path]::GetFullPath([string]$proc.ExecutablePath)
  $key = $actual.ToLowerInvariant()
  if ($byPath.ContainsKey($key)) {
    $g = $byPath[$key]
    $found += [ordered]@{
      id = [string]$g.id
      pid = [int]$proc.ProcessId
      exePath = $actual
      name = [IO.Path]::GetFileNameWithoutExtension($actual)
    }
  }
}
[ordered]@{ matches = $found } | ConvertTo-Json -Compress -Depth 4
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

function isPermissionError(error) {
  const msg = String(error?.message || "").toLowerCase();
  return /access is denied|zugriff verweigert|unauthorizedaccess|requested registry access is not allowed|elevation|administrator|requires elevation|erfordert erhöhte/i.test(msg);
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

function createGameModeService({ app, getWindow, getGameLibrary }) {
  const storePath = path.join(app.getPath("userData"), "game-mode.json");
  let store = {
    version: 1,
    autoActivate: true,
    profile: "balanced",
    options: defaultOptions(),
    selectedGames: [], // [{ id, name, launcher, profile, exePath }]
    activeSnapshot: null,
  };

  let state = {
    active: false,
    autoActivated: false,
    transitioning: false,
    activatedAt: null,
    activeProfile: "balanced",
    activeGame: null, // { id, name, launcher, pid, exePath, startedAt }
    detectedGames: [], // all currently running games matching selectedGames
    conflictWarning: "",
    isAdmin: null,
    capabilities: {},
    optionStatuses: {}, // { [id]: { status: "idle"|"active"|"unavailable"|"permission_required"|"error", detail: string } }
    lastError: "",
    lastRestoreWarning: "",
    logs: [],
  };

  let pollTimer = null;
  let pollInFlight = false;
  let lastTargetResolutionAt = 0;
  let lastPollError = "";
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
      if (!parsed || parsed.version !== 1) return;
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
            exePath: typeof g.exePath === "string" && isSafeExecutable(g.exePath) && fs.existsSync(g.exePath)
              ? path.resolve(g.exePath)
              : "",
          }))
        : [];
      store = {
        version: 1,
        autoActivate: parsed.autoActivate !== false,
        profile,
        options,
        selectedGames,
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

  function emitState() {
    const win = getWindow?.();
    if (win && !win.isDestroyed()) {
      win.webContents.send("gamemode:state", getPublicState());
    }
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

  function getPublicState() {
    const libraryGamesCount = store.selectedGames.length;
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
      selectedGamesCount: libraryGamesCount,
      activeGame: state.activeGame
        ? (({ exePath, ...game }) => game)(state.activeGame)
        : null,
      detectedGames: state.detectedGames.map(({ exePath, ...game }) => game),
      conflictWarning: state.conflictWarning,
      isAdmin: state.isAdmin,
      capabilities: { ...state.capabilities },
      optionStatuses: { ...state.optionStatuses },
      lastError: state.lastError,
      lastRestoreWarning: state.lastRestoreWarning,
      hasPendingSnapshot: Boolean(store.activeSnapshot),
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
    };

    if (!state.active) {
      state.optionStatuses = buildDefaultOptionStatuses();
    }
  }

  async function detectRunningSelectedGames() {
    if (process.platform !== "win32" || !store.selectedGames.length) return [];
    let library;
    try {
      library = getGameLibrary?.();
    } catch {
      return [];
    }
    if (!library) return [];
    const unresolved = store.selectedGames.filter(game =>
      !game.exePath || !isSafeExecutable(game.exePath) || !fs.existsSync(game.exePath));
    if (unresolved.length && Date.now() - lastTargetResolutionAt >= TARGET_RESOLUTION_INTERVAL_MS &&
        typeof library.getGameModeTargets === "function") {
      lastTargetResolutionAt = Date.now();
      const targets = await library.getGameModeTargets(unresolved.map(game => game.id));
      const targetById = new Map(targets.map(target => [target.id, target]));
      let changed = false;
      for (const game of unresolved) {
        const target = targetById.get(game.id);
        if (!target || !isSafeExecutable(target.exePath) || !fs.existsSync(target.exePath)) continue;
        game.exePath = path.resolve(target.exePath);
        changed = true;
      }
      if (changed) saveStore();
    }
    const candidates = store.selectedGames
      .filter(game => game.exePath && isSafeExecutable(game.exePath) && fs.existsSync(game.exePath))
      .map(game => ({ id: game.id, exePath: path.resolve(game.exePath) }))
      .slice(0, 200);
    if (!candidates.length) return [];

    const selectedById = new Map(store.selectedGames.map(item => [item.id, item]));
    const result = await runPowerShellJson(POWERSHELL_DETECT_GAMES, { games: candidates }, 12000);
    const matches = Array.isArray(result?.matches) ? result.matches : [];
    const seenIds = new Set();
    const detected = [];
    for (const m of matches) {
      if (!m || typeof m.id !== "string" || seenIds.has(m.id)) continue;
      const g = selectedById.get(m.id);
      if (!g) continue;
      const procName = path.basename(String(m.exePath || ""), ".exe").toLowerCase();
      if (BLOCKED_PROCESS_NAMES.has(procName)) continue;
      if (!isSafeExecutable(String(m.exePath || "")) ||
          normalizePath(m.exePath) !== normalizePath(g.exePath)) continue;
      seenIds.add(m.id);
      detected.push({
        id: g.id,
        name: g.name,
        launcher: g.launcher,
        pid: Number(m.pid),
        exePath: path.resolve(String(m.exePath)),
        profile: g.profile || "default",
      });
    }
    return detected;
  }

  async function restoreSnapshot(snapshot, reason = "Deaktiviert") {
    if (!snapshot || typeof snapshot !== "object") return { ok: true, errors: [] };
    const errors = [];

    // Restore in reverse order: fullscreen, priority, power plan, registry keys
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
        // Process already exited — not an error during restoration!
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
    emitState();

    const effectiveProfile = overrideProfile && overrideProfile !== "default" ? overrideProfile : store.profile;
    const requestedOptions = effectiveOptionsForProfile(effectiveProfile);
    const snapshot = {
      createdAt: new Date().toISOString(),
      registry: [],
      powerPlan: null,
      processPriority: null,
      fullscreen: null,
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

      // 3. Process priority (only if a game process is detected right now)
      if (requestedOptions.processPriority) {
        if (targetGame?.pid && targetGame?.exePath) {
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

      // 4. Fullscreen optimization disabled (only if a game EXE is detected)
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

      state.active = true;
      state.autoActivated = autoActivated;
      state.activatedAt = new Date().toISOString();
      state.activeProfile = effectiveProfile;
      state.activeGame = targetGame ? { ...targetGame, startedAt: new Date().toISOString() } : null;
      state.optionStatuses = statuses;
      state.lastError = "";
      addLog("info", `Game Mode aktiviert (Profil: ${PROFILE_PRESETS[effectiveProfile]?.label || "Benutzerdefiniert"}${targetGame ? `, Spiel: ${targetGame.name}` : ""}).`);
    } catch (error) {
      const optionId = error?.optionId || null;
      const errMsg = error?.message || String(error);
      const perm = error?.permission === true || isPermissionError(error);
      failure = { optionId, perm, errMsg };

      // Roll back ALL already-changed values immediately on partial failure!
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
      emitState();
    }

    if (failure) {
      throw new Error(state.lastError);
    }
    return getPublicState();
  }

  async function deactivateGameMode(reason = "Manuell deaktiviert") {
    if (!state.active && !store.activeSnapshot) {
      state.optionStatuses = buildDefaultOptionStatuses();
      emitState();
      return getPublicState();
    }
    state.transitioning = true;
    emitState();
    try {
      const restore = await restoreSnapshot(store.activeSnapshot, reason);
      state.active = false;
      state.autoActivated = false;
      state.activatedAt = null;
      state.activeGame = null;
      state.optionStatuses = buildDefaultOptionStatuses();
      if (!restore.ok) {
        state.lastError = state.lastRestoreWarning;
      } else {
        state.lastError = "";
      }
    } finally {
      state.transitioning = false;
      emitState();
    }
    return getPublicState();
  }

  async function pollTick() {
    if (quitting || pollInFlight || state.transitioning || process.platform !== "win32") return;
    pollInFlight = true;
    try {
      const detected = await detectRunningSelectedGames();
      lastPollError = "";
      state.detectedGames = detected;

      if (detected.length > 1) {
        const names = detected.map(item => item.name).join(", ");
        state.conflictWarning = `Mehrere ausgewählte Spiele erkannt (${names}). Game Mode verwendet das zuerst erkannte Spiel.`;
      } else {
        state.conflictWarning = "";
      }

      const stillActive = state.activeGame
        ? detected.find(item => item.id === state.activeGame.id)
        : null;

      if (detected.length > 0) {
        const target = stillActive || detected[0];
        if (!state.active && store.autoActivate) {
          await enqueue(() => applyGameMode({
            targetGame: target,
            autoActivated: true,
            overrideProfile: target.profile,
          })).catch(() => {});
        } else if (state.active && !stillActive && !state.autoActivated) {
          // Manual activation was on; update detected game info only without thrashing
          state.activeGame = { ...target, startedAt: new Date().toISOString() };
        }
      } else if (state.active && state.autoActivated) {
        // Selected game exited -> automatically restore previous values!
        await enqueue(() => deactivateGameMode("Spiel beendet")).catch(() => {});
      } else if (state.active && state.activeGame && !stillActive) {
        state.activeGame = null;
      }
      emitState();
    } catch (error) {
      const message = String(error?.message || error);
      if (message !== lastPollError) {
        lastPollError = message;
        addLog("error", `Automatische Spielerkennung fehlgeschlagen: ${message}`);
        emitState();
      }
    } finally {
      pollInFlight = false;
    }
  }

  async function init() {
    if (initialized) return getPublicState();
    initialized = true;
    loadStore();
    await inspectCapabilities();

    // Crash recovery: restore any leftover snapshot from a previous unexpected exit
    if (store.activeSnapshot) {
      addLog("info", "Nicht zurückgesetzter Game-Mode-Zustand gefunden – Wiederherstellung gestartet.");
      await restoreSnapshot(store.activeSnapshot, "Wiederherstellung nach App-Neustart");
    }

    if (process.platform === "win32") {
      pollTimer = setInterval(pollTick, POLL_INTERVAL_MS);
      void pollTick();
    }
    return getPublicState();
  }

  async function getMetrics() {
    const now = Date.now();
    if (cachedMetrics.data && now - cachedMetrics.timestamp < METRICS_CACHE_TTL_MS) {
      return cachedMetrics.data;
    }

    // Real CPU delta from Node os.cpus()
    const currentCpu = cpuTotals();
    const idleDiff = currentCpu.idle - prevCpuTotals.idle;
    const totalDiff = currentCpu.total - prevCpuTotals.total;
    prevCpuTotals = currentCpu;
    const cpuPercent = totalDiff > 0
      ? Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)))
      : null;

    // Real RAM from Node os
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

  async function enable() {
    return enqueue(async () => {
      const detected = await detectRunningSelectedGames().catch(() => []);
      state.detectedGames = detected;
      const target = detected[0] || null;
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
    emitState();
    return getPublicState();
  }

  async function setOption(optionId, enabled) {
    if (!OPTION_IDS.includes(optionId) || typeof enabled !== "boolean") {
      throw new Error("Ungültige Game-Mode-Option.");
    }
    store.options = { ...store.options, [optionId]: enabled };
    store.profile = "custom"; // Manual change always switches profile to Benutzerdefiniert
    saveStore();
    emitState();
    return getPublicState();
  }

  async function setAutoActivate(enabled) {
    if (typeof enabled !== "boolean") throw new Error("Ungültiger Wert für automatische Aktivierung.");
    store.autoActivate = enabled;
    saveStore();
    addLog("info", `Automatische Aktivierung ${enabled ? "eingeschaltet" : "ausgeschaltet"}.`);
    emitState();
    if (enabled) void pollTick();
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
    store.selectedGames = [
      ...store.selectedGames,
      {
        id: game.id,
        name: game.name,
        launcher: game.launcher,
        profile,
        exePath: isSafeExecutable(game.exePath) ? path.resolve(game.exePath) : "",
      },
    ];
    lastTargetResolutionAt = 0;
    saveStore();
    addLog("info", `Spiel für Game Mode hinzugefügt: ${game.name}.`);
    emitState();
    void pollTick();
    return getPublicState();
  }

  async function removeSelectedGame(gameId) {
    if (typeof gameId !== "string") throw new Error("Ungültige Spiel-ID.");
    const existing = store.selectedGames.find(item => item.id === gameId);
    store.selectedGames = store.selectedGames.filter(item => item.id !== gameId);
    lastTargetResolutionAt = 0;
    saveStore();
    if (existing) addLog("info", `Spiel aus Game Mode entfernt: ${existing.name}.`);
    emitState();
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
    emitState();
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

  async function shutdown() {
    quitting = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (state.active || store.activeSnapshot) {
      await restoreSnapshot(store.activeSnapshot, "App wird geschlossen");
      state.active = false;
    }
  }

  return {
    init,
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
    requestElevation,
    shutdown,
  };
}

module.exports = { createGameModeService };
