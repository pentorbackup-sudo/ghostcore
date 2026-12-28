const fs = require("fs");
const path = require("path");
const https = require("https");
const { execFile, spawn } = require("child_process");
const { createHash, randomUUID } = require("crypto");

const TRUSTED_ARTWORK_HOSTS = new Set([
  "cmsassets.rgpub.io",
  "images.rbxcdn.com",
  "cdn.cloudflare.steamstatic.com",
  "shared.akamai.steamstatic.com",
]);
const BLOCKED_PROCESS_NAMES = new Set([
  "system", "registry", "smss", "csrss", "wininit", "services", "lsass", "winlogon",
  "svchost", "fontdrvhost", "dwm", "sihost", "taskhostw", "explorer", "searchhost",
  "securityhealthservice", "msmpeng", "nissrv", "discord", "riotclientservices",
  "vgc", "vgtray", "easyanticheat", "easyanticheat_eos", "battleye", "beservice",
  "faceit", "faceitservice", "steam", "steamwebhelper", "epicgameslauncher",
  "eadesktop", "ubisoftconnect", "ubisoftgame launcher", "battle.net", "agent",
]);
const BLOCKED_PATH_PARTS = [
  "\\windows\\", "\\program files\\windowsapps\\", "\\riot games\\", "\\easyanticheat\\",
  "\\battleye\\", "\\faceit\\", "\\eaanticheat\\", "\\discord\\", "\\steam\\", "\\epic games\\",
  "\\electronic arts\\ea desktop\\", "\\ubisoft\\", "\\windows defender\\", "\\crowdstrike\\",
  "\\sophos\\", "\\malwarebytes\\", "\\norton\\", "\\mcafee\\", "\\kaspersky\\", "\\eset\\",
  "\\avast\\", "\\avg\\", "\\bitdefender\\", "\\trend micro\\", "\\symantec\\",
  "\\palo alto networks\\", "\\carbon black\\", "\\cylance\\", "\\trellix\\",
];
const SHORTCUT_ADAPTERS = [
  { launcher: "Riot", matches: value => /valorant|riot games|riot client/i.test(value) },
  { launcher: "Roblox", matches: value => /roblox/i.test(value) },
  { launcher: "EA", matches: value => /ea app|ea desktop|electronic arts/i.test(value) },
  { launcher: "Ubisoft", matches: value => /ubisoft|uplay/i.test(value) },
  { launcher: "Battle.net", matches: value => /battle\.net|battlenet/i.test(value) },
  {
    launcher: "Xbox",
    matches: (value, appUserModelId, targetPath) =>
      /xbox|gamingservices/i.test(value) ||
      Boolean(appUserModelId && /microsoft\.(?:xbox|gamingapp|forza|halo|seaofthieves|minecraft)/i.test(appUserModelId)),
  },
];

const POWERSHELL_SET_FULLSCREEN = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$inputData = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$target = [IO.Path]::GetFullPath([string]$inputData.path)
if ([IO.Path]::GetExtension($target) -ne '.exe' -or $target -match '(?i)\\WindowsApps\\') { throw 'Ungültiger oder geschützter Spielpfad.' }
if ($inputData.mode -eq 'apply' -and -not (Test-Path -LiteralPath $target -PathType Leaf)) { throw 'Die Spiel-EXE wurde nicht gefunden.' }
$key = 'HKCU:\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Layers'
$name = $target
$item = Get-Item -LiteralPath $key -ErrorAction SilentlyContinue
$hadValue = $false
$oldValue = $null
if ($item) {
  $property = $item.GetValueNames() | Where-Object { $_ -ieq $name } | Select-Object -First 1
  if ($null -ne $property) { $hadValue = $true; $oldValue = [string]$item.GetValue($property) }
}
if ($inputData.mode -eq 'snapshot') {
  [ordered]@{ original = @{ hadValue = $hadValue; value = $oldValue } } | ConvertTo-Json -Compress -Depth 4
} elseif ($inputData.mode -eq 'apply') {
  if (-not $inputData.original) { throw 'Der ursprüngliche AppCompat-Wert wurde nicht gespeichert.' }
  $original = $inputData.original
  $current = $oldValue
  if (-not $current -and $original.hadValue) { $current = [string]$original.value }
  if (-not $current) { $current = '~' }
  if ($current -notmatch '(?i)(^|\s)DISABLEDXMAXIMIZEDWINDOWEDMODE(\s|$)') {
    $current = ($current.Trim() + ' DISABLEDXMAXIMIZEDWINDOWEDMODE').Trim()
  }
  New-Item -Path $key -Force | Out-Null
  New-ItemProperty -LiteralPath $key -Name $name -Value $current -PropertyType String -Force | Out-Null
  [ordered]@{ original = $original } | ConvertTo-Json -Compress -Depth 4
} elseif ($inputData.mode -eq 'restore') {
  if ($inputData.original.hadValue) {
    New-Item -Path $key -Force | Out-Null
    New-ItemProperty -LiteralPath $key -Name $name -Value ([string]$inputData.original.value) -PropertyType String -Force | Out-Null
  } elseif ($item -and $hadValue) {
    Remove-ItemProperty -LiteralPath $key -Name $name -ErrorAction Stop
  }
  '{"restored":true}'
} else {
  throw 'Ungültige Aktion.'
}
`;

const POWERSHELL_PROCESS_ACTION = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$pidValue = [int]$data.pid
$process = Get-CimInstance Win32_Process -Filter "ProcessId = $pidValue"
if (-not $process -or -not $process.ExecutablePath) { throw 'Der ausgewählte Prozess ist nicht mehr verfügbar.' }
$actual = [IO.Path]::GetFullPath([string]$process.ExecutablePath)
if ($actual -ine [IO.Path]::GetFullPath([string]$data.path)) { throw 'Der Prozess wurde zwischenzeitlich ersetzt.' }
$name = [IO.Path]::GetFileNameWithoutExtension($actual).ToLowerInvariant()
if ($data.name -and $name -ne ([string]$data.name).ToLowerInvariant()) { throw 'Der Prozessname stimmt nicht mehr mit der Auswahl überein.' }
if ($data.action -eq 'priority') {
  $processObject = Get-Process -Id $pidValue -ErrorAction Stop
  if ($data.priority -eq 'AboveNormal') {
    $processObject.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::AboveNormal
  } elseif ($data.priority -eq 'Normal') {
    $processObject.PriorityClass = [System.Diagnostics.ProcessPriorityClass]::Normal
  } else { throw 'Ungültige Prozesspriorität.' }
  '{"ok":true}'
} elseif ($data.action -eq 'close') {
  $blocked = @('system','registry','smss','csrss','wininit','services','lsass','winlogon','svchost','fontdrvhost','dwm','sihost','taskhostw','explorer','securityhealthservice','msmpeng','nissrv','discord','riotclientservices','vgc','vgtray','easyanticheat','easyanticheat_eos','battleye','beservice','faceit','steam','steamwebhelper','epicgameslauncher','eadesktop','ubisoftconnect','battle.net','agent')
  $servicePids = @(Get-CimInstance Win32_Service | Where-Object { $_.ProcessId -gt 0 } | ForEach-Object { $_.ProcessId })
  $securityRoots = @()
  $securityInventoryAvailable = $true
  try {
    foreach ($product in @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction Stop)) {
      $signedPath = [string]$product.pathToSignedProductExe
      $match = [regex]::Match($signedPath, '^"([^"]+)"|^(.+?\.exe)(?:\s|$)', 'IgnoreCase')
      $productExe = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
      if ($productExe -and (Test-Path -LiteralPath $productExe -PathType Leaf)) {
        $securityRoots += [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($productExe))
      }
    }
  } catch {
    $securityInventoryAvailable = $false
  }
  if (-not $securityInventoryAvailable) { throw 'Installierte Sicherheitssoftware konnte nicht zuverlässig geprüft werden. Hintergrundprogramme werden vorsichtshalber nicht geschlossen.' }
  $insideSecurityProduct = $false
  foreach ($root in $securityRoots) {
    if ($actual.StartsWith($root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
      $insideSecurityProduct = $true
      break
    }
  }
  if ($blocked -contains $name -or $servicePids -contains $pidValue -or
      $insideSecurityProduct -or
      $actual -match '(?i)\\Windows\\|\\WindowsApps\\|\\Riot Games\\|\\EasyAntiCheat\\|\\BattlEye\\|\\FACEIT\\|\\EAAntiCheat\\|\\Discord\\|\\Steam\\|\\Epic Games\\|\\Ubisoft\\|\\Windows Defender\\|\\Antivirus\\|\\Security\\|\\CrowdStrike\\|\\Sophos\\|\\Malwarebytes\\|\\Norton\\|\\McAfee\\|\\Kaspersky\\|\\ESET\\|\\Avast\\|\\AVG\\|\\Bitdefender\\|\\Trend Micro\\|\\Symantec\\|\\Palo Alto\\|\\Carbon Black\\|\\Cylance\\|\\Trellix\\') {
    throw 'Geschützte Prozesse und Launcher dürfen nicht geschlossen werden.'
  }
  $processObject = Get-Process -Id $pidValue -ErrorAction Stop
  $requested = $processObject.CloseMainWindow()
  $exited = $processObject.WaitForExit(5000)
  [ordered]@{ requested = [bool]$requested; exited = [bool]$exited } | ConvertTo-Json -Compress
} else {
  throw 'Ungültige Prozessaktion.'
}
`;

function normalizePath(value) {
  return path.resolve(value).replace(/[\\/]+$/, "").toLowerCase();
}

function isUnderPath(candidate, parent) {
  const normalizedCandidate = normalizePath(candidate);
  const normalizedParent = normalizePath(parent);
  return normalizedCandidate === normalizedParent || normalizedCandidate.startsWith(`${normalizedParent}${path.sep}`);
}

function isWindowsAppsPath(filePath) {
  return /(?:^|[\\/])WindowsApps(?:[\\/]|$)/i.test(filePath);
}

function isSafeExecutable(filePath) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath) || path.extname(filePath).toLowerCase() !== ".exe") return false;
  if (isWindowsAppsPath(filePath)) return false;
  const windows = process.env.WINDIR || "C:\\Windows";
  return !isUnderPath(filePath, windows);
}

function isSafeArtwork(filePath) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath) ||
      ![".png", ".jpg", ".jpeg", ".webp"].includes(path.extname(filePath).toLowerCase()) ||
      isWindowsAppsPath(filePath)) return false;
  try {
    const realPath = fs.realpathSync(filePath);
    const windows = process.env.WINDIR || "C:\\Windows";
    if (isWindowsAppsPath(realPath) || isUnderPath(realPath, windows)) return false;
    const stat = fs.statSync(realPath);
    return stat.isFile() && stat.size > 0 && stat.size < 5 * 1024 * 1024;
  } catch {
    return false;
  }
}

function isLauncherExecutable(filePath) {
  return new Set([
    "steam.exe", "steamwebhelper.exe", "epicgameslauncher.exe", "riotclientservices.exe",
    "eadesktop.exe", "ealauncher.exe", "ubisoftconnect.exe", "upc.exe", "battle.net.exe",
  ]).has(path.basename(filePath || "").toLowerCase());
}

function parseVdfValue(contents, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = contents.match(new RegExp(`"${escaped}"\\s+"([^"]*)"`, "i"));
  return match?.[1]?.replace(/\\\\/g, "\\") || "";
}

function getPowerShellJson(script, data, timeout = 10000) {
  const payload = Buffer.from(JSON.stringify(data), "utf8").toString("base64");
  const encodedScript = Buffer.from(`$payload = '${payload}'\n${script}`, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
      windowsHide: true, timeout, maxBuffer: 256 * 1024, encoding: "utf8",
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch (parseError) {
        reject(new Error(`Windows lieferte eine ungültige Antwort: ${parseError.message}`));
      }
    });
  });
}

function safeReadText(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "EACCES") return null;
    throw error;
  }
}

function launcherForShortcut(shortcutName, targetPath, shortcutPath, appUserModelId) {
  const value = `${shortcutName} ${targetPath} ${shortcutPath} ${appUserModelId || ""}`.toLowerCase();
  return SHORTCUT_ADAPTERS.find(adapter => adapter.matches(value, appUserModelId, targetPath))?.launcher || null;
}

function normalizeGameProcessName(value) {
  return String(value || "").normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function bundledGameArtwork(game) {
  const name = String(game?.name || "").trim();
  const isRobRun = (game?.launch?.type === "steam" && String(game.launch.appId) === "4262460") ||
    normalizeGameProcessName(name) === "robrun";
  if (isRobRun) return "rob-run-wide.jpg";
  if (/\broblox\b/i.test(name)) return "roblox-wide.jpg";
  if (/\brocket\s*league\b/i.test(name)) return "rocket-league-hero.jpg";
  return null;
}

function createGameLibrary({ app, dialog, shell, nativeImage }) {
  const filePath = path.join(app.getPath("userData"), "game-library.json");
  const activeGames = new Map();
  const approvedGamePaths = new Set();
  const approvedArtworkPaths = new Set();
  const runningGameExecutableCache = new Map();
  let store = { version: 1, manualGames: [], settingsById: {}, registrySnapshots: {}, recentlyPlayed: [], detailsById: {}, hiddenGameIds: [] };

  function loadStore() {
    const contents = safeReadText(filePath);
    if (contents === null) return;
    let parsed;
    try {
      parsed = JSON.parse(contents);
    } catch (error) {
      throw new Error(`Die lokale Spielbibliothek ist beschädigt: ${error.message}`);
    }
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.manualGames)) {
      throw new Error("Die lokale Spielbibliothek hat ein ungültiges Format.");
    }
    const manualGames = parsed.manualGames.map(game => {
      if (!game || typeof game !== "object" || typeof game.id !== "string" ||
          !/^manual:[0-9a-f-]{36}$/i.test(game.id) ||
          typeof game.name !== "string" || !game.name.trim() || game.name.length > 120 ||
          !game.launch || !["exe", "shortcut"].includes(game.launch.type)) {
        throw new Error("Die lokale Bibliothek enthält einen ungültigen manuellen Spieleintrag.");
      }
      if (game.launch.type === "exe") {
        const executable = path.resolve(String(game.launch.path || ""));
        if (!isSafeExecutable(executable) ||
            game.exePath && normalizePath(executable) !== normalizePath(game.exePath)) {
          throw new Error(`Der gespeicherte Spielpfad für „${game.name}“ ist ungültig.`);
        }
        return {
          id: game.id, name: game.name, launcher: "Manuell",
          installPath: path.dirname(executable), exePath: executable,
          status: fs.existsSync(executable) ? "installed" : "missing",
          launch: { type: "exe", path: executable },
          artwork: isSafeArtwork(game.artwork) ? path.resolve(game.artwork) : "",
        };
      }
      const shortcutPath = path.resolve(String(game.launch.path || ""));
      if (path.extname(shortcutPath).toLowerCase() !== ".lnk") {
        throw new Error(`Die gespeicherte Verknüpfung für „${game.name}“ ist ungültig.`);
      }
      const exePath = game.exePath && isSafeExecutable(game.exePath)
        ? path.resolve(game.exePath) : null;
      return {
        id: game.id, name: game.name, launcher: typeof game.launcher === "string" ? game.launcher : "Manuell",
        status: fs.existsSync(shortcutPath) ? "installed" : "missing", installPath: exePath ? path.dirname(exePath) : "", exePath,
        launch: { type: "shortcut", path: shortcutPath },
        artwork: isSafeArtwork(game.artwork) ? path.resolve(game.artwork) : "",
      };
    });
    const detailsById = {};
    if (parsed.detailsById && typeof parsed.detailsById === "object" && !Array.isArray(parsed.detailsById)) {
      for (const [id, details] of Object.entries(parsed.detailsById)) {
        if (!/^[a-z]+:[A-Za-z0-9._:-]{1,180}$/.test(id) || !details || typeof details !== "object") continue;
        const name = typeof details.name === "string" && details.name.trim().length <= 120
          ? details.name.trim() : "";
        const artwork = isSafeArtwork(details.artwork) ? path.resolve(details.artwork) : "";
        if (name || artwork) detailsById[id] = { name, artwork };
      }
    }
    store = {
      version: 1,
      manualGames: manualGames.slice(0, 500),
      settingsById: parsed.settingsById && typeof parsed.settingsById === "object" ? parsed.settingsById : {},
      registrySnapshots: parsed.registrySnapshots && typeof parsed.registrySnapshots === "object" ? parsed.registrySnapshots : {},
      detailsById,
      hiddenGameIds: Array.isArray(parsed.hiddenGameIds)
        ? [...new Set(parsed.hiddenGameIds.filter(id => typeof id === "string" && /^[a-z]+:[A-Za-z0-9._:-]{1,180}$/.test(id)))].slice(0, 2000)
        : [],
      recentlyPlayed: Array.isArray(parsed.recentlyPlayed)
        ? parsed.recentlyPlayed.filter(entry =>
          entry && typeof entry.id === "string" && typeof entry.name === "string" &&
          typeof entry.launcher === "string" && typeof entry.lastPlayedAt === "string")
          .slice(0, 50)
        : [],
    };
  }

  function saveStore() {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(store, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(temporaryPath, filePath);
  }

  function getSettings(gameId, game) {
    const saved = store.settingsById[gameId];
    if (saved) {
      const validated = validateSettings(saved, game);
      const confirmations = saved.confirmations && typeof saved.confirmations === "object" ? saved.confirmations : {};
      validated.confirmations = {
        priority: confirmations.priority === true,
        fullscreen: confirmations.fullscreen === true,
        background: confirmations.background === true,
      };
      validated.fullscreenApplied = Boolean(store.registrySnapshots[gameId] && saved.fullscreenApplied === true);
      return validated;
    }
    return {
      priorityEnabled: false,
      priority: "Normal",
      fullscreenOptimization: false,
      backgroundPrograms: [],
      restoreBackgroundPrograms: false,
      confirmations: {},
      fullscreenApplied: false,
    };
  }

  function validateGameId(gameId) {
    if (typeof gameId !== "string" || !/^[a-z]+:[A-Za-z0-9._:-]{1,180}$/.test(gameId)) {
      throw new Error("Ungültige Spiel-ID.");
    }
  }

  function recordRecentlyPlayed(game) {
    let launch = null;
    if (game.launch?.type === "steam" && /^\d{1,12}$/.test(String(game.launch.appId))) {
      launch = { type: "steam", appId: String(game.launch.appId) };
    } else if (game.launch?.type === "epic" && /^[A-Za-z0-9_-]{1,128}$/.test(game.launch.appName)) {
      launch = { type: "epic", appName: game.launch.appName };
    } else if (game.launch?.type === "shortcut" &&
        typeof game.launch.path === "string" && path.isAbsolute(game.launch.path) &&
        path.extname(game.launch.path).toLowerCase() === ".lnk") {
      launch = { type: "shortcut", path: game.launch.path };
    } else if (game.launch?.type === "exe" && isSafeExecutable(game.launch.path)) {
      launch = { type: "exe", path: game.launch.path };
    }
    const recent = {
      id: game.id,
      name: game.name,
      launcher: game.launcher,
      lastPlayedAt: new Date().toISOString(),
      ...(launch ? { launch } : {}),
    };
    store.recentlyPlayed = [
      recent,
      ...store.recentlyPlayed.filter(entry => entry.id !== game.id),
    ].slice(0, 50);
    saveStore();
  }

  function gameArtworkUrls(game) {
    const name = String(game?.name || "").trim().toLowerCase();
    if (/\bvalorant\b/.test(name)) {
      return [
        "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news/cbf4460132cdfeb2a97fad5f9dd25ba0bc058f76-128x128.png?accountingTag=VAL",
      ];
    }
    if ((game?.launch?.type === "steam" && String(game.launch.appId) === "4262460") ||
        normalizeGameProcessName(name) === "robrun") {
      return [
        "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/4262460/0cef00dbfabf5f15adbf8b18e84cc8ef53dce963/capsule_231x87.jpg?t=1795595062",
      ];
    }
    if (/\broblox\b/.test(name)) {
      return ["https://images.rbxcdn.com/fc3f3e3158fc20ebb5ccc972064ebfe6.png"];
    }
    if (/\brocket\s*league\b/.test(name)) {
      return [
        "https://cdn.cloudflare.steamstatic.com/steam/apps/252950/logo.png",
        "https://cdn.cloudflare.steamstatic.com/steam/apps/252950/header.jpg",
      ];
    }
    if (game?.launch?.type === "steam" && /^\d{1,12}$/.test(String(game.launch.appId))) {
      const appId = String(game.launch.appId);
      return [
        `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/logo.png`,
        `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`,
      ];
    }
    return [];
  }

  async function cacheOfficialArtwork(url) {
    const parsedUrl = new URL(url);
    if (parsedUrl.protocol !== "https:" || !TRUSTED_ARTWORK_HOSTS.has(parsedUrl.hostname)) {
      throw new Error("Nicht erlaubte Quelle für Spielgrafiken.");
    }

    const cacheDirectory = path.join(app.getPath("userData"), "artwork-cache");
    const cacheKey = createHash("sha256").update(url).digest("hex");
    const extension = path.extname(parsedUrl.pathname).toLowerCase();
    const cachePath = path.join(cacheDirectory, `${cacheKey}${extension}`);
    try {
      const stat = fs.statSync(cachePath);
      if (stat.isFile() && stat.size > 0 && stat.size <= 3 * 1024 * 1024) return cachePath;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }

    return new Promise((resolve, reject) => {
      const request = https.get(parsedUrl, response => {
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`Bildquelle antwortete mit HTTP ${response.statusCode || "unbekannt"}.`));
          return;
        }
        const contentType = String(response.headers["content-type"] || "").split(";")[0].toLowerCase();
        const supportedTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
        if (!supportedTypes.has(contentType)) {
          response.resume();
          reject(new Error("Bildquelle lieferte kein unterstütztes Bildformat."));
          return;
        }
        const chunks = [];
        let totalBytes = 0;
        response.on("data", chunk => {
          totalBytes += chunk.length;
          if (totalBytes > 3 * 1024 * 1024) {
            request.destroy(new Error("Spielgrafik überschreitet die erlaubte Größe."));
            return;
          }
          chunks.push(chunk);
        });
        response.once("error", reject);
        response.once("end", () => {
          if (!totalBytes) {
            reject(new Error("Bildquelle lieferte eine leere Datei."));
            return;
          }
          try {
            fs.mkdirSync(cacheDirectory, { recursive: true });
            const temporaryPath = `${cachePath}.tmp`;
            fs.writeFileSync(temporaryPath, Buffer.concat(chunks), { mode: 0o600 });
            fs.renameSync(temporaryPath, cachePath);
            resolve(cachePath);
          } catch (error) {
            reject(error);
          }
        });
      });
      request.setTimeout(8000, () => request.destroy(new Error("Zeitüberschreitung beim Laden der Spielgrafik.")));
      request.once("error", reject);
    });
  }

  function imageToPngData(image) {
    if (!image || image.isEmpty()) return "";
    const { width, height } = image.getSize();
    const scale = Math.min(1, 320 / Math.max(1, width), 240 / Math.max(1, height));
    const thumbnail = scale < 1
      ? image.resize({
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
        quality: "good",
      })
      : image;
    const data = thumbnail.toPNG();
    return data.length <= 200 * 1024 ? `data:image/png;base64,${data.toString("base64")}` : "";
  }

  async function makeIcon(executablePath, existingArtwork, game) {
    if (existingArtwork) {
      try {
        const ext = path.extname(existingArtwork).toLowerCase();
        if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
          const stat = fs.statSync(existingArtwork);
          if (stat.isFile() && stat.size < 5 * 1024 * 1024) {
            const image = nativeImage?.createFromPath(existingArtwork);
            if (image && !image.isEmpty()) {
              if (game?.artworkKind === "icon") {
                const data = imageToPngData(image);
                if (data) return data;
              }
              const { width, height } = image.getSize();
              const scale = Math.min(1, 480 / Math.max(1, width), 640 / Math.max(1, height));
              const thumbnail = scale < 1
                ? image.resize({
                  width: Math.max(1, Math.round(width * scale)),
                  height: Math.max(1, Math.round(height * scale)),
                  quality: "good",
                })
                : image;
              const data = thumbnail.toJPEG(76);
              if (data.length <= 200 * 1024) return `data:image/jpeg;base64,${data.toString("base64")}`;
            }
          }
        }
      } catch (error) {
        console.warn(`Spielgrafik konnte nicht verarbeitet werden: ${error.message}`);
      }
    }
    if (executablePath && fs.existsSync(executablePath)) {
      try {
        const image = await app.getFileIcon(executablePath, { size: "large" });
        if (!image.isEmpty()) {
          const data = image.resize({ width: 96, height: 96, quality: "good" }).toPNG();
          if (data.length <= 128 * 1024) return `data:image/png;base64,${data.toString("base64")}`;
        }
      } catch (error) {
        console.warn(`Spielsymbol konnte nicht gelesen werden: ${error.message}`);
      }
    }
    for (const url of gameArtworkUrls(game)) {
      try {
        const cachedPath = await cacheOfficialArtwork(url);
        const data = imageToPngData(nativeImage?.createFromPath(cachedPath));
        if (data) return data;
      } catch (error) {
        console.warn("Online-Spielgrafik nicht verfügbar:", error.message);
      }
    }
    return "";
  }

  function getSteamRoots(additional = []) {
    const roots = new Set();
    for (const root of [
      ...additional,
      process.env["ProgramFiles(x86)"] && path.join(process.env["ProgramFiles(x86)"], "Steam"),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, "Steam"),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Steam"),
    ]) {
      if (root && fs.existsSync(path.join(root, "steamapps"))) roots.add(path.resolve(root));
    }
    return Array.from(roots);
  }

  function steamArtwork(root, appId) {
    const cache = path.join(root, "appcache", "librarycache");
    const flat = [
      `${appId}_library_600x900.jpg`, `${appId}_library.jpg`,
      `${appId}_hero.jpg`, `${appId}_header.jpg`, `${appId}_logo.png`,
    ].map(name => path.join(cache, name)).find(candidate => fs.existsSync(candidate));
    if (flat) return flat;
    const folder = path.join(cache, appId);
    try {
      const candidates = fs.readdirSync(folder, { withFileTypes: true })
        .filter(entry => entry.isFile() && /\.(?:png|jpe?g|webp)$/i.test(entry.name))
        .slice(0, 16);
      let best = "", bestScore = -1;
      for (const entry of candidates) {
        const file = path.join(folder, entry.name);
        const image = nativeImage?.createFromPath(file);
        if (!image || image.isEmpty()) continue;
        const { width, height } = image.getSize();
        if (width < 24 || height < 24) continue;
        const portrait = height > width * 1.15;
        const score = (portrait && height >= 250 ? 10000000 : 0) + Math.min(width * height, 4000000);
        if (score > bestScore) { best = file; bestScore = score; }
      }
      return best;
    } catch { return ""; }
  }

  function discoverSteam(additionalRoots = []) {
    const games = [];
    const roots = getSteamRoots(additionalRoots);
    const allRoots = new Set(roots);
    for (const root of roots) {
      const vdf = safeReadText(path.join(root, "steamapps", "libraryfolders.vdf"));
      if (!vdf) continue;
      for (const [, value] of vdf.matchAll(/"path"\s+"([^"]+)"/gi)) {
        const libraryRoot = value.replace(/\\\\/g, "\\");
        if (fs.existsSync(path.join(libraryRoot, "steamapps"))) allRoots.add(path.resolve(libraryRoot));
      }
    }
    for (const root of allRoots) {
      const steamapps = path.join(root, "steamapps");
      let manifests = [];
      try {
        manifests = fs.readdirSync(steamapps).filter(name => /^appmanifest_\d+\.acf$/i.test(name));
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "EACCES") throw error;
      }
      for (const manifestName of manifests) {
        const manifest = safeReadText(path.join(steamapps, manifestName));
        if (!manifest) continue;
        const appId = parseVdfValue(manifest, "appid");
        const name = parseVdfValue(manifest, "name");
        const installDir = parseVdfValue(manifest, "installdir");
        if (!/^\d{1,12}$/.test(appId) || !name || !installDir || installDir.includes("..")) continue;
        if (/^(?:steamworks common redistributables|steam linux runtime(?: .*)?|proton(?: [\d. -]+)?|steamvr)$/i.test(name.trim())) continue;
        const installPath = path.resolve(steamapps, "common", installDir);
        if (!isUnderPath(installPath, path.join(steamapps, "common")) || !fs.existsSync(installPath)) continue;
        const artwork = steamArtwork(root, appId);
        const artworkSize = artwork ? nativeImage?.createFromPath(artwork).getSize() : null;
        const artworkKind = artworkSize && Math.min(artworkSize.width, artworkSize.height) < 160 ? "icon" : "cover";
        games.push({
          id: `steam:${appId}`, name, launcher: "Steam", status: "installed", installPath,
          launch: { type: "steam", appId }, exePath: null, artwork, artworkKind,
        });
      }
    }
    return games;
  }

  function discoverEpic() {
    const games = [];
    const manifestsPath = process.env.ProgramData
      ? path.join(process.env.ProgramData, "Epic", "EpicGamesLauncher", "Data", "Manifests")
      : "";
    if (!manifestsPath || !fs.existsSync(manifestsPath)) return games;
    let manifests;
    try {
      manifests = fs.readdirSync(manifestsPath).filter(name => name.endsWith(".item"));
    } catch (error) {
      if (error.code !== "EACCES" && error.code !== "ENOENT") throw error;
      return games;
    }
    for (const manifestName of manifests) {
      const text = safeReadText(path.join(manifestsPath, manifestName));
      if (!text) continue;
      let manifest;
      try { manifest = JSON.parse(text); } catch { continue; }
      const installLocation = manifest.InstallLocation;
      const launchExecutable = manifest.LaunchExecutable;
      const executable = installLocation && launchExecutable
        ? path.resolve(installLocation, launchExecutable)
        : "";
      if (!manifest.DisplayName || !manifest.AppName || !isUnderPath(executable, installLocation || path.parse(executable).root)) continue;
      if (!isSafeExecutable(executable) || !fs.existsSync(executable)) continue;
      const appName = String(manifest.AppName);
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(appName)) continue;
      games.push({
        id: `epic:${appName}`, name: manifest.DisplayName, launcher: "Epic Games", status: "installed",
        installPath: installLocation, exePath: executable, launch: { type: "epic", appName }, artwork: "",
      });
    }
    return games;
  }

  function findShortcutFiles(root, maxDepth = 5, maxFiles = 2500) {
    const found = [];
    const visit = (directory, depth) => {
      if (depth > maxDepth || found.length >= maxFiles) return;
      let entries;
      try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
      catch (error) {
        if (error.code === "ENOENT" || error.code === "EACCES") return;
        throw error;
      }
      for (const entry of entries) {
        if (found.length >= maxFiles) break;
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) visit(fullPath, depth + 1);
        else if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".lnk") found.push(fullPath);
      }
    };
    visit(root, 0);
    return found;
  }

  async function readShortcutsBatch(shortcutPaths) {
    if (process.platform !== "win32" || !shortcutPaths.length) return new Map();
    const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$wscript = New-Object -ComObject WScript.Shell
$shellApp = New-Object -ComObject Shell.Application
$out = @()
foreach ($p in @($data.paths)) {
  try {
    $sc = $wscript.CreateShortcut([string]$p)
    $aumid = ''
    try {
      $dir = [IO.Path]::GetDirectoryName([string]$p)
      $leaf = [IO.Path]::GetFileName([string]$p)
      $folder = $shellApp.Namespace($dir)
      if ($folder) {
        $item = $folder.ParseName($leaf)
        if ($item) {
          $val = $item.ExtendedProperty('System.AppUserModel.ID')
          if ($null -ne $val) { $aumid = [string]$val }
        }
      }
    } catch {}
    $out += [ordered]@{
      path = [string]$p
      target = if ($sc.TargetPath) { [string]$sc.TargetPath } else { '' }
      appUserModelId = $aumid
    }
  } catch {}
}
[ordered]@{ items = $out } | ConvertTo-Json -Compress -Depth 4
`;
    const map = new Map();
    const chunks = [];
    for (let i = 0; i < shortcutPaths.length;) {
      const slice = [];
      while (i < shortcutPaths.length && slice.length < 40) {
        const next = [...slice, shortcutPaths[i]];
        if (slice.length && Buffer.byteLength(JSON.stringify({ paths: next }), "utf8") > 4500) break;
        slice.push(shortcutPaths[i++]);
      }
      chunks.push(slice);
    }
    const worker = async () => {
    while (chunks.length) {
      const slice = chunks.shift();
      try {
        const res = await getPowerShellJson(script, { paths: slice }, 15000);
        const items = Array.isArray(res?.items) ? res.items : [];
        for (const item of items) {
          if (item && typeof item.path === "string") {
            map.set(item.path, {
              target: typeof item.target === "string" ? item.target : "",
              appUserModelId: typeof item.appUserModelId === "string" ? item.appUserModelId : "",
            });
          }
        }
      } catch (error) {
        console.error("Ghost Core: Verknüpfungen konnten teilweise nicht gelesen werden:", error.message);
      }
    }
    };
    await Promise.all(Array.from({ length: Math.min(4, chunks.length) }, worker));
    return map;
  }

  async function readShortcutSafe(shortcutPath) {
    const map = await readShortcutsBatch([shortcutPath]);
    return map.get(shortcutPath) || null;
  }

  async function discoverRegisteredGames() {
    if (process.platform !== "win32") return { steamRoots: [], games: [] };
    const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$steamRoots = @()
foreach ($key in @('HKCU:\Software\Valve\Steam','HKLM:\SOFTWARE\Valve\Steam','HKLM:\SOFTWARE\WOW6432Node\Valve\Steam')) {
  $entry = Get-Item -LiteralPath $key
  if ($entry) {
    foreach ($value in @('SteamPath','InstallPath')) {
      $root = [string]$entry.GetValue($value)
      if ($root) { $steamRoots += $root }
    }
  }
}
$games = @()
foreach ($key in @('HKLM:\SOFTWARE\GOG.com\Games','HKLM:\SOFTWARE\WOW6432Node\GOG.com\Games','HKCU:\Software\GOG.com\Games')) {
  foreach ($entry in @(Get-ChildItem -LiteralPath $key)) {
    $games += [ordered]@{
      id = [string]$entry.PSChildName
      name = [string]$entry.GetValue('gameName')
      install = [string]$entry.GetValue('path')
      exe = [string]$entry.GetValue('exe')
    }
  }
}
[ordered]@{ steamRoots = @($steamRoots); games = @($games) } | ConvertTo-Json -Compress -Depth 4
`;
    try {
      return await getPowerShellJson(script, {}, 12000);
    } catch (error) {
      console.warn("Ghost Core: Installationsinformationen konnten nicht gelesen werden:", error.message);
      return { steamRoots: [], games: [] };
    }
  }

  function registeredGogGames(entries) {
    const games = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!/^\d{1,20}$/.test(entry.id || "") || !entry.name?.trim() || !entry.install || !entry.exe) continue;
      const installPath = path.resolve(entry.install);
      const exePath = path.isAbsolute(entry.exe) ? path.resolve(entry.exe) : path.resolve(installPath, entry.exe);
      if (!isUnderPath(exePath, installPath) || !isSafeExecutable(exePath) || !fs.existsSync(exePath)) continue;
      games.push({
        id: "gog:" + entry.id, name: entry.name.trim(), launcher: "GOG", status: "installed",
        installPath, exePath, launch: { type: "exe", path: exePath }, artwork: "",
      });
    }
    return games;
  }

  async function discoverLauncherShortcuts() {
    const roots = [
      process.env.ProgramData && path.join(process.env.ProgramData, "Microsoft", "Windows", "Start Menu", "Programs"),
      process.env.APPDATA && path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs"),
    ].filter(Boolean);
    const games = [];
    const allShortcuts = [];
    for (const root of roots) {
      const shortcuts = findShortcutFiles(root);
      for (const shortcutPath of shortcuts) {
        if (allShortcuts.length >= 2500) break;
        allShortcuts.push(shortcutPath);
      }
    }
    const desktopRoots = [app.getPath("desktop"), process.env.PUBLIC && path.join(process.env.PUBLIC, "Desktop")].filter(Boolean);
    for (const root of new Set(desktopRoots)) {
      for (const shortcutPath of findShortcutFiles(root, 1, 500)) {
        if (allShortcuts.length < 3000 && !allShortcuts.includes(shortcutPath)) allShortcuts.push(shortcutPath);
      }
    }
    const shortcutMap = await readShortcutsBatch(allShortcuts);
    for (const shortcutPath of allShortcuts) {
      const shortcut = shortcutMap.get(shortcutPath);
      if (!shortcut) continue;
      const targetPath = typeof shortcut.target === "string" && shortcut.target ? path.resolve(shortcut.target) : "";
      const knownLauncher = launcherForShortcut(
        path.basename(shortcutPath, ".lnk"),
        targetPath,
        shortcutPath,
        shortcut.appUserModelId,
      );
      const gameFolder = /(?:^|[\\/])(?:games|spiele|gaming)(?:[\\/]|$)/i.test(shortcutPath + " " + targetPath);
      const launcher = knownLauncher || (gameFolder ? "Verknüpfung" : null);
      if (!launcher) continue;
      const isPackagedXboxShortcut = launcher === "Xbox" &&
        path.basename(targetPath).toLowerCase() === "explorer.exe" && Boolean(shortcut.appUserModelId);
      if (!isSafeExecutable(targetPath) && !isPackagedXboxShortcut) continue;
      const name = path.basename(shortcutPath, ".lnk").replace(/\s+-\s*(riot client|ea app|ubisoft connect|battle\.net)$/i, "").trim();
      if (/^(riot client|ea app|ubisoft connect|battle\.net|steam|epic games launcher)$/i.test(name)) continue;
      if (!name) continue;
      const canTuneExe = isSafeExecutable(targetPath) && fs.existsSync(targetPath) && !isLauncherExecutable(targetPath);
      games.push({
        id: `shortcut:${Buffer.from(normalizePath(shortcutPath)).toString("hex").slice(0, 120)}`,
        name, launcher, status: "installed", installPath: canTuneExe ? path.dirname(targetPath) : "",
        exePath: canTuneExe ? targetPath : null,
        iconSource: shortcutPath,
        launch: { type: "shortcut", path: shortcutPath },
        artwork: "",
      });
    }
    return games;
  }

  async function discoverGames() {
    const [registered, shortcuts] = await Promise.all([discoverRegisteredGames(), discoverLauncherShortcuts()]);
    const primary = [...discoverSteam(registered.steamRoots || []), ...discoverEpic(), ...registeredGogGames(registered.games)];
    const names = new Set(primary.map(game => game.name.trim().toLocaleLowerCase("de-DE")));
    const games = [...primary];
    for (const game of shortcuts) {
      const name = game.name.trim().toLocaleLowerCase("de-DE");
      if (names.has(name)) continue;
      names.add(name);
      games.push(game);
    }
    const deduplicated = new Map();
    for (const game of games) if (!deduplicated.has(game.id)) deduplicated.set(game.id, game);
    return Array.from(deduplicated.values());
  }

  async function listGames() {
    loadStore();
    const detected = await discoverGames();
    const games = [...detected, ...store.manualGames];
    const output = [];
    const hidden = new Set(store.hiddenGameIds);
    for (const game of games) {
      validateGameId(game.id);
      if (hidden.has(game.id)) continue;
      const details = store.detailsById[game.id] || {};
      const merged = {
        ...game,
        name: details.name || game.name,
        artwork: details.artwork || game.artwork || "",
      };
      const settings = getSettings(game.id, merged);
      output.push({
        ...merged,
        status: merged.status || "installed",
        installPath: merged.installPath || "",
        exePath: merged.exePath || null,
        settings,
      });
    }
    return output;
  }

  async function getGameIcon(gameId) {
    validateGameId(gameId);
    const game = findInstalledGame(gameId);
    return makeIcon(game.iconSource || game.exePath, game.artwork, game);
  }

  async function getGameArtwork(gameId) {
    const game = findInstalledGame(gameId);
    // Prefer a selected local image, then the bundled official banners.
    const bundled = bundledGameArtwork(game);
    const renderBanner = image => {
      if (!image || image.isEmpty()) return null;
      const { width, height } = image.getSize();
      if (Math.min(width, height) < 160) return null;
      const scale = Math.min(1, 1280 / width, 800 / height);
      const resized = scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: "good" }) : image;
      for (const quality of [82, 72, 60]) {
        const bytes = resized.toJPEG(quality);
        if (bytes.length <= 400 * 1024) return { data: "data:image/jpeg;base64," + bytes.toString("base64"), kind: "banner" };
      }
      return null;
    };
    if (bundled) {
      try { const result = renderBanner(nativeImage?.createFromPath(path.join(__dirname, "app", "assets", "game-art", bundled))); if (result) return result; } catch {}
    }
    if (game.artwork && game.artworkKind !== "icon") {
      try { const result = renderBanner(nativeImage?.createFromPath(game.artwork)); if (result) return result; } catch {}
    }
    if (game.launch?.type === "steam" && /^\d{1,12}$/.test(String(game.launch.appId))) {
      for (const filename of ["library_hero.jpg", "header.jpg"]) {
        try {
          const file = await cacheOfficialArtwork(`https://cdn.cloudflare.steamstatic.com/steam/apps/${game.launch.appId}/${filename}`);
          const result = renderBanner(nativeImage?.createFromPath(file)); if (result) return result;
        } catch { /* Try the next official banner. */ }
      }
    }
    const urls = (game.launch?.type === "steam" && /^\d{1,12}$/.test(String(game.launch.appId))
      ? ["https://cdn.cloudflare.steamstatic.com/steam/apps/" + game.launch.appId + "/library_600x900.jpg", ...gameArtworkUrls(game)]
      : gameArtworkUrls(game)).filter(url => !/\/logo\.png(?:\?|$)/i.test(url));
    for (const url of [...new Set(urls)]) {
      try {
        const image = nativeImage?.createFromPath(await cacheOfficialArtwork(url));
        if (!image || image.isEmpty()) continue;
        const { width, height } = image.getSize();
        if (Math.min(width, height) < 64) continue;
        if (Math.min(width, height) < 160) {
          const data = imageToPngData(image);
          if (data) return { data, kind: "icon" };
          continue;
        }
        const scale = Math.min(1, 480 / width, 640 / height);
        const resized = scale < 1 ? image.resize({
          width: Math.max(1, Math.round(width * scale)),
          height: Math.max(1, Math.round(height * scale)), quality: "good",
        }) : image;
        const bytes = resized.toJPEG(78);
        if (bytes.length <= 200 * 1024) return {
          data: "data:image/jpeg;base64," + bytes.toString("base64"),
          kind: height > width * 1.12 ? "portrait" : "cover",
        };
      } catch { /* Try the next official image. */ }
    }
    return null;
  }

  async function addGame(parentWindow) {
    const result = await dialog.showOpenDialog(parentWindow, {
      title: "Spiel zur Bibliothek hinzufügen",
      properties: ["openFile"],
      filters: [{ name: "Spiele und Verknüpfungen", extensions: ["exe", "lnk"] }],
    });
    if (result.canceled || result.filePaths.length !== 1) return null;
    loadStore();
    const selectedPath = path.resolve(result.filePaths[0]);
    const ext = path.extname(selectedPath).toLowerCase();
    let game;
    if (ext === ".exe") {
      const realPath = fs.realpathSync(selectedPath);
      if (!isSafeExecutable(realPath) || !fs.statSync(realPath).isFile()) {
        throw new Error("Systemordner und WindowsApps können nicht als Spielpfad hinzugefügt werden.");
      }
      game = {
        id: `manual:${randomUUID()}`, name: path.basename(realPath, ".exe"), launcher: "Manuell",
        status: "installed", installPath: path.dirname(realPath), exePath: realPath,
        launch: { type: "exe", path: realPath }, artwork: "",
      };
    } else if (ext === ".lnk") {
      const shortcut = await readShortcutSafe(selectedPath);
      if (!shortcut) throw new Error("Die ausgewählte Verknüpfung konnte nicht sicher gelesen werden.");
      const targetPath = typeof shortcut.target === "string" && shortcut.target ? path.resolve(shortcut.target) : "";
      const safeTarget = isSafeExecutable(targetPath) && !isLauncherExecutable(targetPath) && fs.existsSync(targetPath) ? fs.realpathSync(targetPath) : null;
      const detectedLauncher = launcherForShortcut(path.basename(selectedPath, ".lnk"), targetPath, selectedPath, shortcut.appUserModelId);
      game = {
        id: `manual:${randomUUID()}`, name: path.basename(selectedPath, ".lnk"),
        launcher: detectedLauncher || "Manuell", status: "installed",
        installPath: safeTarget ? path.dirname(safeTarget) : "",
        exePath: safeTarget,
        launch: { type: "shortcut", path: selectedPath },
        artwork: "",
      };
    } else {
      throw new Error("Bitte eine EXE-Datei oder Windows-Verknüpfung auswählen.");
    }
    if (store.manualGames.some(entry => normalizePath(entry.launch.path) === normalizePath(game.launch.path))) {
      throw new Error("Dieses Spiel ist bereits in deiner Bibliothek.");
    }
    store.manualGames.push(game);
    saveStore();
    return game.id;
  }

  async function removeGame(gameId) {
    validateGameId(gameId);
    loadStore();
    const game = store.manualGames.find(entry => entry.id === gameId);
    const detectedGame = activeGames.get(gameId);
    if (!game && !detectedGame) throw new Error("Das Spiel ist nicht in der geladenen Bibliothek.");
    await restoreFullscreen(gameId, game?.exePath || detectedGame?.exePath);
    if (game) {
      store.manualGames = store.manualGames.filter(entry => entry.id !== gameId);
    } else if (!store.hiddenGameIds.includes(gameId)) {
      store.hiddenGameIds.push(gameId);
    }
    delete store.settingsById[gameId];
    delete store.registrySnapshots[gameId];
    delete store.detailsById[gameId];
    store.recentlyPlayed = store.recentlyPlayed.filter(entry => entry.id !== gameId);
    saveStore();
    return true;
  }

  async function selectGamePath(parentWindow) {
    const result = await dialog.showOpenDialog(parentWindow, {
      title: "Startdatei für dieses Spiel auswählen",
      properties: ["openFile"],
      filters: [{ name: "Spiele und Verknüpfungen", extensions: ["exe", "lnk"] }],
    });
    if (result.canceled || result.filePaths.length !== 1) return null;
    const selectedPath = path.resolve(result.filePaths[0]);
    const extension = path.extname(selectedPath).toLowerCase();
    if (extension === ".exe") {
      const realPath = fs.realpathSync(selectedPath);
      if (!isSafeExecutable(realPath) || !fs.statSync(realPath).isFile()) {
        throw new Error("Systemordner und WindowsApps können nicht als Spielpfad verwendet werden.");
      }
      approvedGamePaths.add(normalizePath(realPath));
      return realPath;
    }
    if (extension !== ".lnk" || !fs.statSync(selectedPath).isFile()) {
      throw new Error("Bitte eine EXE-Datei oder Windows-Verknüpfung auswählen.");
    }
    approvedGamePaths.add(normalizePath(selectedPath));
    return selectedPath;
  }

  async function selectArtwork(parentWindow) {
    const result = await dialog.showOpenDialog(parentWindow, {
      title: "Lokales Spielbild auswählen",
      properties: ["openFile"],
      filters: [{ name: "Bilder", extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (result.canceled || result.filePaths.length !== 1) return null;
    const selectedPath = path.resolve(result.filePaths[0]);
    if (!isSafeArtwork(selectedPath)) {
      throw new Error("Das Bild muss eine lokale PNG-, JPEG- oder WebP-Datei unter 5 MB sein und darf nicht aus einem Windows-Systemordner stammen.");
    }
    approvedArtworkPaths.add(normalizePath(selectedPath));
    return selectedPath;
  }

  async function saveDetails(gameId, input) {
    validateGameId(gameId);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("Ungültige Spielangaben.");
    }
    loadStore();
    let game = activeGames.get(gameId);
    if (!game) {
      await list();
      game = activeGames.get(gameId);
    }
    if (!game) throw new Error("Das Spiel ist nicht mehr in der Bibliothek.");

    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (name.length < 1 || name.length > 120) throw new Error("Der Spielname muss 1 bis 120 Zeichen lang sein.");
    const isManual = gameId.startsWith("manual:");
    if (input.launchPath !== undefined) {
      if (!isManual || typeof input.launchPath !== "string" ||
          !approvedGamePaths.delete(normalizePath(path.resolve(input.launchPath)))) {
        throw new Error("Der Startpfad muss über den Dateiauswahldialog gewählt werden und kann nur bei manuell hinzugefügten Spielen geändert werden.");
      }
      const selectedPath = path.resolve(input.launchPath);
      const extension = path.extname(selectedPath).toLowerCase();
      const manual = store.manualGames.find(entry => entry.id === gameId);
      if (!manual) throw new Error("Der manuelle Spieleintrag wurde nicht gefunden.");
      if (store.manualGames.some(entry => entry.id !== gameId &&
          normalizePath(entry.launch.path) === normalizePath(selectedPath))) {
        throw new Error("Diese Startdatei ist bereits einem anderen Spiel zugeordnet.");
      }
      await restoreFullscreen(gameId, manual.exePath);
      if (extension === ".exe") {
        const realPath = fs.realpathSync(selectedPath);
        if (!isSafeExecutable(realPath) || !fs.statSync(realPath).isFile()) {
          throw new Error("Systemordner und WindowsApps können nicht als Spielpfad verwendet werden.");
        }
        manual.launch = { type: "exe", path: realPath };
        manual.launcher = "Manuell";
        manual.exePath = realPath;
        manual.installPath = path.dirname(realPath);
        manual.status = "installed";
      } else if (extension === ".lnk") {
        if (!fs.statSync(selectedPath).isFile()) throw new Error("Die ausgewählte Verknüpfung ist nicht verfügbar.");
        const shortcut = await readShortcutSafe(selectedPath);
        if (!shortcut) throw new Error("Die ausgewählte Verknüpfung konnte nicht sicher gelesen werden.");
        const targetPath = typeof shortcut.target === "string" && shortcut.target ? path.resolve(shortcut.target) : "";
        const safeTarget = isSafeExecutable(targetPath) && !isLauncherExecutable(targetPath) && fs.existsSync(targetPath)
          ? fs.realpathSync(targetPath) : null;
        manual.launch = { type: "shortcut", path: selectedPath };
        manual.launcher = launcherForShortcut(path.basename(selectedPath, ".lnk"), targetPath, selectedPath, shortcut.appUserModelId) || "Manuell";
        manual.exePath = safeTarget;
        manual.installPath = safeTarget ? path.dirname(safeTarget) : "";
        manual.status = "installed";
      } else {
        throw new Error("Bitte eine EXE-Datei oder Windows-Verknüpfung auswählen.");
      }
      game = { ...game, ...manual, id: gameId };
    }

    if (input.artworkPath !== undefined) {
      if (typeof input.artworkPath !== "string" ||
          !approvedArtworkPaths.delete(normalizePath(path.resolve(input.artworkPath)))) {
        throw new Error("Das Spielbild muss über den Dateiauswahldialog gewählt werden.");
      }
      const artworkPath = path.resolve(input.artworkPath);
      if (!isSafeArtwork(artworkPath)) throw new Error("Das ausgewählte Spielbild ist nicht mehr verfügbar oder nicht zulässig.");
      game.artwork = artworkPath;
    } else if (input.clearArtwork === true) {
      game.artwork = "";
    }

    if (isManual) {
      const manual = store.manualGames.find(entry => entry.id === gameId);
      manual.name = name;
      manual.artwork = game.artwork || "";
    } else {
      const previous = store.detailsById[gameId] || {};
      store.detailsById[gameId] = {
        name,
        artwork: input.clearArtwork === true ? "" : game.artwork || previous.artwork || "",
      };
    }
    saveStore();
    await list();
    return openSettings(gameId);
  }

  function hiddenGameCount() {
    loadStore();
    return store.hiddenGameIds.length;
  }

  async function restoreHiddenGames() {
    loadStore();
    store.hiddenGameIds = [];
    saveStore();
    return list();
  }

  function findInstalledGame(gameId) {
    validateGameId(gameId);
    const cached = activeGames.get(gameId);
    if (cached) return cached;
    throw new Error("Das Spiel ist nicht geladen. Bitte die Bibliothek aktualisieren.");
  }

  async function runFullscreenAction(exePath, mode, original) {
    if (!isSafeExecutable(exePath)) throw new Error("Vollbildoptimierungen sind nur für eine ausgewählte Spiele-EXE außerhalb von WindowsApps verfügbar.");
    return getPowerShellJson(POWERSHELL_SET_FULLSCREEN, { path: exePath, mode, original: original || null });
  }

  async function restoreFullscreen(gameId, exePath) {
    const snapshot = store.registrySnapshots[gameId];
    if (!snapshot) return false;
    const targetPath = typeof snapshot.exePath === "string" ? snapshot.exePath : exePath;
    if (!isSafeExecutable(targetPath) || !snapshot.original ||
        typeof snapshot.original.hadValue !== "boolean" ||
        (snapshot.original.hadValue && typeof snapshot.original.value !== "string")) {
      throw new Error("Der gespeicherte Windows-Wert für dieses Spiel ist ungültig und kann nicht sicher zurückgesetzt werden.");
    }
    await runFullscreenAction(targetPath, "restore", snapshot.original);
    delete store.registrySnapshots[gameId];
    if (store.settingsById[gameId]) store.settingsById[gameId].fullscreenApplied = false;
    saveStore();
    return true;
  }

  async function applyFullscreenForGame(gameId, game, settings) {
    let snapshot = store.registrySnapshots[gameId];
    if (snapshot && snapshot.exePath &&
        normalizePath(snapshot.exePath) !== normalizePath(game.exePath)) {
      await restoreFullscreen(gameId, snapshot.exePath);
      snapshot = null;
    }
    if (!snapshot) {
      const saved = await runFullscreenAction(game.exePath, "snapshot", null);
      snapshot = { exePath: game.exePath, original: saved.original };
      store.registrySnapshots[gameId] = snapshot;
      saveStore();
    }
    await runFullscreenAction(game.exePath, "apply", snapshot.original);
    settings.fullscreenApplied = true;
    store.settingsById[gameId] = settings;
    saveStore();
  }

  function validateSettings(settings, game) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("Ungültige Spieleinstellungen.");
    if (typeof settings.priorityEnabled !== "boolean" ||
        !["Normal", "AboveNormal"].includes(settings.priority) ||
        typeof settings.fullscreenOptimization !== "boolean" ||
        !Array.isArray(settings.backgroundPrograms) ||
        settings.backgroundPrograms.length > 10 ||
        typeof settings.restoreBackgroundPrograms !== "boolean") {
      throw new Error("Die übermittelten Spieleinstellungen sind ungültig.");
    }
    if (settings.fullscreenOptimization && !game.exePath) {
      throw new Error("Für diese Launcher-Verknüpfung konnte keine sichere Spiele-EXE ermittelt werden. Vollbildoptimierungen sind hier nicht verfügbar.");
    }
    const backgroundPrograms = settings.backgroundPrograms.map(program => {
      if (!program || typeof program !== "object" || !Number.isSafeInteger(program.pid) || program.pid <= 4 ||
          typeof program.name !== "string" ||
          !/^[A-Za-z0-9_. -]{1,100}$/.test(program.name) ||
          !isSafeExecutable(program.path) || BLOCKED_PROCESS_NAMES.has(program.name.toLowerCase()) ||
          BLOCKED_PATH_PARTS.some(part => program.path.toLowerCase().includes(part))) {
        throw new Error("Eine ausgewählte Hintergrundanwendung ist geschützt oder ungültig.");
      }
      return { pid: program.pid, name: program.name, path: path.resolve(program.path) };
    });
    return {
      priorityEnabled: settings.priorityEnabled,
      priority: settings.priority,
      fullscreenOptimization: settings.fullscreenOptimization,
      backgroundPrograms,
      restoreBackgroundPrograms: settings.restoreBackgroundPrograms,
      confirmations: {},
      fullscreenApplied: store.settingsById[game.id]?.fullscreenApplied === true,
    };
  }

  async function saveSettings(gameId, input, parentWindow) {
    loadStore();
    const game = findInstalledGame(gameId);
    const settings = validateSettings(input, game);
    if (settings.backgroundPrograms.length) {
      const availablePrograms = await listBackgroundProcesses();
      for (const selected of settings.backgroundPrograms) {
        if (!availablePrograms.some(candidate =>
          candidate.pid === selected.pid &&
          candidate.name.toLowerCase() === selected.name.toLowerCase() &&
          normalizePath(candidate.path) === normalizePath(selected.path))) {
          throw new Error(`Die ausgewählte Hintergrundanwendung „${selected.name}“ ist nicht mehr verfügbar. Bitte die Liste aktualisieren.`);
        }
      }
    }
    const previous = getSettings(gameId, game);
    const requestedNewOptions = [
      settings.priorityEnabled && !previous.confirmations?.priority,
      settings.fullscreenOptimization && !previous.confirmations?.fullscreen,
      settings.backgroundPrograms.length > 0 && !previous.confirmations?.background,
    ].some(Boolean);
    if (requestedNewOptions) {
      const confirmation = await dialog.showMessageBox(parentWindow, {
        type: "warning",
        title: "Optimierungen bestätigen",
        message: `Einstellungen für „${game.name}“ aktivieren?`,
        detail: "Es werden ausschließlich die ausgewählten Optionen für dieses Spiel verwendet. Hintergrundprogramme werden nur auf deinen Wunsch normal geschlossen; Prozesspriorität wird nie auf Echtzeit gesetzt. Du kannst die Einstellungen jederzeit zurücksetzen.",
        buttons: ["Einstellungen aktivieren", "Abbrechen"],
        defaultId: 1, cancelId: 1, noLink: true,
      });
      if (confirmation.response !== 0) return { canceled: true };
      settings.confirmations = {
        priority: previous.confirmations?.priority || settings.priorityEnabled,
        fullscreen: previous.confirmations?.fullscreen || settings.fullscreenOptimization,
        background: previous.confirmations?.background || settings.backgroundPrograms.length > 0,
      };
    } else {
      settings.confirmations = previous.confirmations || {};
    }
    if (!settings.fullscreenOptimization && store.registrySnapshots[gameId]) {
      await restoreFullscreen(gameId, game.exePath);
    }
    store.settingsById[gameId] = settings;
    saveStore();
    return { canceled: false, settings };
  }

  async function resetSettings(gameId) {
    loadStore();
    const game = findInstalledGame(gameId);
    await restoreFullscreen(gameId, game.exePath);
    delete store.settingsById[gameId];
    delete store.registrySnapshots[gameId];
    saveStore();
    return getSettings(gameId, game);
  }

  function listBackgroundProcesses() {
    if (process.platform !== "win32") return Promise.resolve([]);
    const script = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$blocked = @('system','registry','smss','csrss','wininit','services','lsass','winlogon','svchost','fontdrvhost','dwm','sihost','taskhostw','explorer','searchhost','securityhealthservice','msmpeng','nissrv','discord','riotclientservices','vgc','vgtray','easyanticheat','easyanticheat_eos','battleye','beservice','faceit','steam','steamwebhelper','epicgameslauncher','eadesktop','ubisoftconnect','battle.net','agent')
$servicePids = @(Get-CimInstance Win32_Service | Where-Object { $_.ProcessId -gt 0 } | ForEach-Object { $_.ProcessId })
$securityRoots = @()
$securityInventoryAvailable = $true
try {
  foreach ($product in @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction Stop)) {
    $signedPath = [string]$product.pathToSignedProductExe
    $match = [regex]::Match($signedPath, '^"([^"]+)"|^(.+?\.exe)(?:\s|$)', 'IgnoreCase')
    $productExe = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
    if ($productExe -and (Test-Path -LiteralPath $productExe -PathType Leaf)) {
      $securityRoots += [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($productExe))
    }
  }
} catch {
  $securityInventoryAvailable = $false
}
if (-not $securityInventoryAvailable) { throw 'Installierte Sicherheitssoftware konnte nicht zuverlässig geprüft werden. Hintergrundprogramme werden vorsichtshalber nicht geschlossen.' }
Get-CimInstance Win32_Process | Where-Object {
  $insideSecurityProduct = $false
  foreach ($root in $securityRoots) {
    if ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($root.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
      $insideSecurityProduct = $true
      break
    }
  }
  $_.ProcessId -gt 4 -and $servicePids -notcontains $_.ProcessId -and
    -not $insideSecurityProduct -and $_.ExecutablePath -and $_.Name -and
    $blocked -notcontains ([IO.Path]::GetFileNameWithoutExtension($_.Name).ToLowerInvariant()) -and
    $_.ExecutablePath -notmatch '(?i)\\Windows\\|\\WindowsApps\\|\\Riot Games\\|\\EasyAntiCheat\\|\\BattlEye\\|\\FACEIT\\|\\EAAntiCheat\\|\\Discord\\|\\Steam\\|\\Epic Games\\|\\Ubisoft\\|\\Windows Defender\\|\\Antivirus\\|\\Security\\|\\CrowdStrike\\|\\Sophos\\|\\Malwarebytes\\|\\Norton\\|\\McAfee\\|\\Kaspersky\\|\\ESET\\|\\Avast\\|\\AVG\\|\\Bitdefender\\|\\Trend Micro\\|\\Symantec\\|\\Palo Alto\\|\\Carbon Black\\|\\Cylance\\|\\Trellix\\'
} | Select-Object -First 100 @{n='pid';e={$_.ProcessId}},@{n='name';e={[IO.Path]::GetFileNameWithoutExtension($_.Name)}},@{n='path';e={$_.ExecutablePath}} | ConvertTo-Json -Compress -Depth 3
`;
    return getPowerShellJson(script, {}).then(result => {
      const rows = Array.isArray(result) ? result : result ? [result] : [];
      return rows.filter(row => Number.isSafeInteger(Number(row.pid)) && isSafeExecutable(row.path))
        .map(row => ({ pid: Number(row.pid), name: String(row.name), path: path.resolve(row.path) }))
        .slice(0, 100);
    });
  }

  async function requestNormalClose(program) {
    const result = await getPowerShellJson(POWERSHELL_PROCESS_ACTION, {
      action: "close", pid: program.pid, path: program.path, name: program.name,
    }, 9000);
    return result.exited === true;
  }

  async function restoreBackgroundPrograms(programs) {
    for (const program of programs) {
      if (!program.restore || !program.path || !isSafeExecutable(program.path) || !fs.existsSync(program.path)) continue;
      const child = spawn(program.path, [], {
        cwd: path.dirname(program.path), detached: true, stdio: "ignore", shell: false, windowsHide: true,
      });
      child.once("error", error => console.error("Ghost Core: Hintergrundprogramm konnte nicht wiederhergestellt werden:", error.message));
      child.unref();
    }
  }

  async function launchGame(gameId, parentWindow) {
    loadStore();
    const game = findInstalledGame(gameId);
    const settings = getSettings(gameId, game);
    const pendingRestore = [];
    let backgroundsRestored = false;
    const restoreOnce = async () => {
      if (backgroundsRestored) return;
      backgroundsRestored = true;
      await restoreBackgroundPrograms(pendingRestore);
    };
    try {
      if (settings.backgroundPrograms.length) {
        const choice = await dialog.showMessageBox(parentWindow, {
          type: "question",
          title: "Ausgewählte Programme schließen?",
          message: `Vor dem Start von „${game.name}“ ausgewählte Programme schließen?`,
          detail: settings.backgroundPrograms.map(program => program.name).join(", ") +
            "\nGhost Core sendet nur eine normale Schließen-Anfrage und erzwingt kein Prozessende.",
          buttons: ["Normal schließen und starten", "Überspringen", "Abbrechen"],
          defaultId: 0, cancelId: 2, noLink: true,
        });
        if (choice.response === 2) return { canceled: true };
        if (choice.response === 0) {
          const availablePrograms = await listBackgroundProcesses();
          const failedClose = [];
          for (const program of settings.backgroundPrograms) {
            const matches = availablePrograms.filter(candidate =>
              candidate.name.toLowerCase() === program.name.toLowerCase() &&
              normalizePath(candidate.path) === normalizePath(program.path));
            for (const candidate of matches) {
              const exited = await requestNormalClose(candidate);
              if (exited) pendingRestore.push({
                name: candidate.name, path: candidate.path,
                restore: settings.restoreBackgroundPrograms === true,
              });
              else failedClose.push(candidate.name);
            }
          }
          if (failedClose.length) {
            const choiceOnStillRunning = await dialog.showMessageBox(parentWindow, {
              type: "warning",
              title: "Programm noch geöffnet",
              message: `Folgende Programme ließen sich nicht normal schließen: ${failedClose.join(", ")}`,
              detail: "Ghost Core beendet keine Prozesse zwangsweise. Du kannst trotzdem fortfahren oder den Spielstart abbrechen.",
              buttons: ["Trotzdem spielen", "Abbrechen"], defaultId: 1, cancelId: 1, noLink: true,
            });
            if (choiceOnStillRunning.response !== 0) {
              await restoreOnce();
              return { canceled: true };
            }
          }
        }
      }
      if (settings.fullscreenOptimization) await applyFullscreenForGame(gameId, game, settings);
      if (game.launch.type === "steam") {
        if (!/^\d{1,12}$/.test(String(game.launch.appId))) throw new Error("Ungültige Steam-Spiel-ID.");
        await shell.openExternal(`steam://rungameid/${game.launch.appId}`);
        recordRecentlyPlayed(game);
        return { canceled: false, started: true, mode: "launcher", priorityApplied: false, restoreOnExit: false };
      }
      if (game.launch.type === "epic") {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(game.launch.appName)) throw new Error("Ungültige Epic-Spiel-ID.");
        await shell.openExternal(`com.epicgames.launcher://apps/${encodeURIComponent(game.launch.appName)}?action=launch&silent=true`);
        recordRecentlyPlayed(game);
        return { canceled: false, started: true, mode: "launcher", priorityApplied: false, restoreOnExit: false };
      }
      if (game.launch.type === "shortcut") {
        if (!fs.existsSync(game.launch.path) || path.extname(game.launch.path).toLowerCase() !== ".lnk") {
          throw new Error("Die ausgewählte Verknüpfung wurde nicht gefunden.");
        }
        const openError = await shell.openPath(game.launch.path);
        if (openError) throw new Error(openError);
        recordRecentlyPlayed(game);
        return { canceled: false, started: true, mode: "shortcut", priorityApplied: false, restoreOnExit: false };
      }
      if (game.launch.type !== "exe" || !isSafeExecutable(game.exePath) || !fs.existsSync(game.exePath)) {
        throw new Error("Die installierte Spiel-EXE ist ungültig oder wurde nicht gefunden.");
      }
      const executable = fs.realpathSync(game.exePath);
      const child = spawn(executable, [], {
        cwd: path.dirname(executable), detached: false, stdio: "ignore", shell: false, windowsHide: false,
      });
      child.once("error", error => {
        console.error("Ghost Core game launch:", error.message);
        restoreOnce();
      });
      child.once("exit", restoreOnce);
      const started = await new Promise((resolve, reject) => {
        child.once("spawn", () => resolve(true));
        child.once("error", reject);
      });
      if (!started) {
        await restoreOnce();
        throw new Error("Windows hat den Spielprozess nicht gestartet.");
      }
      recordRecentlyPlayed(game);
      let priorityApplied = false;
      if (started && settings.priorityEnabled) {
        try {
          await getPowerShellJson(POWERSHELL_PROCESS_ACTION, {
            action: "priority", pid: child.pid, path: executable,
            priority: settings.priority === "AboveNormal" ? "AboveNormal" : "Normal",
            lastPlayedAt: store.recentlyPlayed.find(entry => entry.id === game.id)?.lastPlayedAt || null,
          });
          priorityApplied = true;
        } catch (error) {
          console.error("Ghost Core game priority:", error.message);
        }
      }
      return { canceled: false, started: true, mode: "direct", priorityApplied, restoreOnExit: pendingRestore.some(program => program.restore) };
    } catch (error) {
      await restoreOnce();
      throw new Error(`„${game.name}“ konnte nicht gestartet werden: ${error.message}`);
    }
  }

  async function getBackgroundOptions() {
    return listBackgroundProcesses();
  }

  async function openSettings(gameId) {
    loadStore();
    const game = findInstalledGame(gameId);
    return {
      game: {
        id: game.id,
        name: game.name,
        launcher: game.launcher,
        exePath: game.exePath,
        launchPath: game.launch?.path || "",
        isManual: game.id.startsWith("manual:"),
        hasArtwork: Boolean(game.artwork),
      },
      settings: getSettings(gameId, game),
    };
  }

  let listInFlight = null;
  function list() {
    if (listInFlight) return listInFlight;
    listInFlight = (async () => {
      const games = await listGames();
      activeGames.clear();
      for (const game of games) activeGames.set(game.id, game);
      return games.map(({ artwork, ...game }) => ({ ...game, hasArtwork: Boolean(artwork) }));
    })().finally(() => { listInFlight = null; });
    return listInFlight;
  }

  async function recent(limit = 6) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 12) {
      throw new Error("Ungültige Anzahl zuletzt gespielter Spiele.");
    }
    loadStore();
    const hidden = new Set(store.hiddenGameIds);
    for (const game of store.manualGames) activeGames.set(game.id, game);
    const recentGames = [];
    for (const entry of store.recentlyPlayed) {
      if (hidden.has(entry.id)) continue;
      let game = activeGames.get(entry.id) || null;
      if (!game) {
        let launch = entry.launch;
        if (!launch && /^steam:\d{1,12}$/.test(entry.id)) {
          launch = { type: "steam", appId: entry.id.slice("steam:".length) };
        } else if (!launch && /^epic:[A-Za-z0-9_-]{1,128}$/.test(entry.id)) {
          launch = { type: "epic", appName: entry.id.slice("epic:".length) };
        } else if (!launch && /^shortcut:[a-f0-9]{2,240}$/i.test(entry.id)) {
          const shortcutPath = Buffer.from(entry.id.slice("shortcut:".length), "hex").toString("utf8");
          if (path.isAbsolute(shortcutPath) && path.extname(shortcutPath).toLowerCase() === ".lnk") {
            launch = { type: "shortcut", path: shortcutPath };
          }
        }
        if (launch?.type === "exe" && isSafeExecutable(launch.path) && fs.existsSync(launch.path)) {
          game = {
            id: entry.id, name: entry.name, launcher: entry.launcher, status: "installed",
            installPath: path.dirname(launch.path), exePath: launch.path, launch, artwork: "",
          };
        } else if (launch?.type === "shortcut" && typeof launch.path === "string" &&
            path.isAbsolute(launch.path) && path.extname(launch.path).toLowerCase() === ".lnk" &&
            fs.existsSync(launch.path)) {
          game = {
            id: entry.id, name: entry.name, launcher: entry.launcher, status: "installed",
            installPath: "", exePath: null, launch, artwork: "",
          };
        } else if (launch?.type === "steam" && /^\d{1,12}$/.test(String(launch.appId))) {
          game = {
            id: entry.id, name: entry.name, launcher: entry.launcher, status: "installed",
            installPath: "", exePath: null, launch: { type: "steam", appId: String(launch.appId) }, artwork: "",
          };
        } else if (launch?.type === "epic" && /^[A-Za-z0-9_-]{1,128}$/.test(launch.appName)) {
          game = {
            id: entry.id, name: entry.name, launcher: entry.launcher, status: "installed",
            installPath: "", exePath: null, launch: { type: "epic", appName: launch.appName }, artwork: "",
          };
        }
      }
      if (!game || game.status !== "installed") continue;
      const details = store.detailsById[game.id] || {};
      game = {
        ...game,
        name: details.name || game.name,
        artwork: details.artwork || game.artwork || "",
        settings: getSettings(game.id, game),
      };
      activeGames.set(game.id, game);
      const { artwork, ...publicGame } = game;
      recentGames.push({ ...publicGame, hasArtwork: Boolean(artwork) });
      if (recentGames.length >= limit) break;
    }
    return recentGames;
  }

  async function findGameExecutableInInstall(game) {
    const installPath = game?.installPath;
    const expectedName = normalizeGameProcessName(game?.name);
    if (typeof installPath !== "string" || !path.isAbsolute(installPath) ||
        !expectedName || expectedName.length < 4 || isWindowsAppsPath(installPath) ||
        isUnderPath(installPath, process.env.WINDIR || "C:\\Windows")) return null;
    try {
      if (!fs.statSync(installPath).isDirectory()) return null;
    } catch (error) {
      if (["ENOENT", "EACCES", "EPERM"].includes(error.code)) return null;
      throw error;
    }

    const ignoredDirectories = new Set([
      "battleye", "crash", "crashes", "crashreporter", "easyanticheat", "redist",
      "redistributables", "support", "uninstall", "tools",
    ]);
    const skippedExecutable = /^(?:unins|uninstall|setup|install|crashreporter|crashhandler|unitycrashhandler|easyanticheat|beservice)/i;
    const directories = [{ path: installPath, depth: 0 }];
    const candidates = [];
    let visitedEntries = 0;
    for (let index = 0; index < directories.length && visitedEntries < 5000; index += 1) {
      const current = directories[index];
      let entries;
      try {
        entries = await fs.promises.readdir(current.path, { withFileTypes: true });
      } catch (error) {
        if (["ENOENT", "EACCES", "EPERM"].includes(error.code)) continue;
        throw error;
      }
      for (const entry of entries) {
        visitedEntries += 1;
        if (visitedEntries > 5000) break;
        const entryPath = path.join(current.path, entry.name);
        if (entry.isDirectory()) {
          if (current.depth < 4 && !ignoredDirectories.has(entry.name.toLowerCase())) {
            directories.push({ path: entryPath, depth: current.depth + 1 });
          }
          continue;
        }
        if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== ".exe" ||
            skippedExecutable.test(path.basename(entry.name, path.extname(entry.name)))) continue;
        const executableName = normalizeGameProcessName(path.basename(entry.name, path.extname(entry.name)));
        let score = 0;
        if (executableName === expectedName) score = 100;
        else if (executableName.startsWith(expectedName) && executableName.length - expectedName.length <= 32) score = 90;
        else if (executableName.includes(expectedName)) score = 80;
        if (score && isSafeExecutable(entryPath)) candidates.push({ path: entryPath, score });
      }
    }
    if (!candidates.length) return null;
    candidates.sort((left, right) => right.score - left.score);
    return candidates.length > 1 && candidates[0].score === candidates[1].score
      ? null
      : path.resolve(candidates[0].path);
  }

  async function findRunningExecutablesInInstall(games) {
    if (process.platform !== "win32") return new Map();
    const candidates = games.filter(game =>
      typeof game?.installPath === "string" &&
      path.isAbsolute(game.installPath) &&
      !isWindowsAppsPath(game.installPath) &&
      !isUnderPath(game.installPath, process.env.WINDIR || "C:\\Windows")
    );
    if (!candidates.length) return new Map();

    const result = await getPowerShellJson(String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$byRoot = @{}
foreach ($game in @($data.games)) {
  $root = [IO.Path]::GetFullPath([string]$game.installPath).TrimEnd('\')
  $key = $root.ToLowerInvariant()
  if (-not $byRoot.ContainsKey($key)) {
    $byRoot[$key] = @{ path = $root; games = @($game) }
  } else {
    $byRoot[$key].games += $game
  }
}
$windowPids = @{}
foreach ($window in @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 })) {
  $windowPids[[int]$window.Id] = $true
}
$found = @{}
foreach ($process in @(Get-CimInstance -ClassName Win32_Process)) {
  if ($process.ProcessId -le 4 -or -not $windowPids.ContainsKey([int]$process.ProcessId) -or
      -not $process.ExecutablePath) { continue }
  $actual = [IO.Path]::GetFullPath([string]$process.ExecutablePath)
  $rootMatch = $null
  foreach ($entry in @($byRoot.Values | Sort-Object { $_.path.Length } -Descending)) {
    if ($actual.StartsWith($entry.path.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
      $rootMatch = $entry
      break
    }
  }
  if (-not $rootMatch) { continue }
  $name = [IO.Path]::GetFileNameWithoutExtension($actual)
  if ($name -match '(?i)^(unins|uninstall|setup|install|crashreporter|crashhandler|unitycrashhandler|easyanticheat|beservice)') { continue }
  $normalized = $name.ToLowerInvariant() -replace '[^a-z0-9]', ''
  $gameMatch = $null
  if ($rootMatch.games.Count -eq 1) {
    $gameMatch = $rootMatch.games[0]
  } else {
    $rank = 0
    foreach ($game in $rootMatch.games) {
      $expected = ([string]$game.name).ToLowerInvariant() -replace '[^a-z0-9]', ''
      $candidateRank = if ($normalized -eq $expected) { 2 } elseif ($normalized.StartsWith($expected)) { 1 } else { 0 }
      if ($candidateRank -gt $rank) {
        $rank = $candidateRank
        $gameMatch = $game
      } elseif ($candidateRank -eq $rank) {
        $gameMatch = $null
      }
    }
    if ($rank -eq 0) { $gameMatch = $null }
  }
  if ($gameMatch -and -not $found.ContainsKey([string]$gameMatch.id)) {
    $found[[string]$gameMatch.id] = [ordered]@{ id = [string]$gameMatch.id; exePath = $actual }
  }
}
@{ matches = @($found.Values) } | ConvertTo-Json -Compress -Depth 4
`, { games: candidates.map(({ id, name, installPath }) => ({ id, name, installPath })) }, 15000);

    const matches = Array.isArray(result?.matches) ? result.matches : result?.matches ? [result.matches] : [];
    return new Map(matches
      .filter(match => typeof match.id === "string" && typeof match.exePath === "string")
      .map(match => [match.id, path.resolve(match.exePath)])
      .filter(([, exePath]) => isSafeExecutable(exePath) &&
        !isLauncherExecutable(exePath) && fs.existsSync(exePath)));
  }

  async function getGameModeTargets(gameIds) {
    if (!Array.isArray(gameIds) || gameIds.length > 100 ||
        gameIds.some(gameId => typeof gameId !== "string")) {
      throw new Error("Ungültige Spielauswahl für Game Mode.");
    }
    const ids = [...new Set(gameIds)];
    ids.forEach(validateGameId);
    loadStore();

    const gamesById = new Map(activeGames);
    for (const game of store.manualGames) gamesById.set(game.id, game);
    const unresolvedIds = ids.filter(id => !gamesById.has(id));
    if (unresolvedIds.some(id => id.startsWith("steam:"))) {
      for (const game of discoverSteam()) {
        if (unresolvedIds.includes(game.id)) gamesById.set(game.id, game);
      }
    }
    if (unresolvedIds.some(id => id.startsWith("epic:"))) {
      for (const game of discoverEpic()) {
        if (unresolvedIds.includes(game.id)) gamesById.set(game.id, game);
      }
    }
    for (const id of unresolvedIds) {
      if (!id.startsWith("shortcut:") || !/^shortcut:(?:[a-f0-9]{2}){1,120}$/i.test(id)) continue;
      const shortcutPath = Buffer.from(id.slice("shortcut:".length), "hex").toString("utf8");
      if (!path.isAbsolute(shortcutPath) || path.extname(shortcutPath).toLowerCase() !== ".lnk" ||
          !fs.existsSync(shortcutPath)) continue;
      try {
        const shortcut = await readShortcutSafe(shortcutPath);
        const targetPath = shortcut?.target ? path.resolve(shortcut.target) : "";
        if (isSafeExecutable(targetPath) && fs.existsSync(targetPath)) {
          gamesById.set(id, {
            id,
            name: store.detailsById[id]?.name || path.basename(shortcutPath, ".lnk"),
            launcher: "Manuell",
            installPath: path.dirname(targetPath),
            exePath: targetPath,
          });
        }
      } catch (error) {
        console.warn(`Game-Mode-Startdatei konnte nicht gelesen werden: ${error.message}`);
      }
    }

    const runningExecutables = await findRunningExecutablesInInstall(ids
      .map(id => gamesById.get(id))
      .filter(game => game && !game.exePath));
    const targets = [];
    for (const id of ids) {
      const game = gamesById.get(id);
      if (!game) continue;
      let executablePath = game.exePath && isSafeExecutable(game.exePath) && fs.existsSync(game.exePath)
        ? path.resolve(game.exePath)
        : null;
      if (!executablePath && game.installPath) {
        executablePath = runningExecutables.get(id) || await findGameExecutableInInstall(game);
      }
      if (!executablePath) continue;
      const realPath = fs.realpathSync(executablePath);
      if (isSafeExecutable(realPath)) targets.push({ id, exePath: realPath });
    }
    return targets;
  }

  async function getRunningGame() {
    if (process.platform !== "win32") return null;
    const games = await list();
    const installedGames = games.filter(game => game.status === "installed");
    const candidates = [];
    for (const game of installedGames) {
      let exePath = game.exePath && isSafeExecutable(game.exePath) ? path.resolve(game.exePath) : "";
      if (!exePath && game.installPath) {
        const cached = runningGameExecutableCache.get(game.id);
        if (cached?.installPath === game.installPath && cached.exePath && fs.existsSync(cached.exePath)) {
          exePath = cached.exePath;
        } else {
          exePath = await findGameExecutableInInstall(game) || "";
          if (exePath) runningGameExecutableCache.set(game.id, { installPath: game.installPath, exePath });
        }
      }
      const installPath = game.installPath && path.isAbsolute(game.installPath) &&
        !isWindowsAppsPath(game.installPath) &&
        !isUnderPath(game.installPath, process.env.WINDIR || "C:\\Windows")
        ? path.resolve(game.installPath)
        : "";
      if (exePath || installPath) candidates.push({ id: game.id, name: game.name, exePath, installPath });
      if (candidates.length >= 300) break;
    }
    if (!candidates.length) return null;

    const script = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$byPath = @{}
$byName = @{}
$byInstallPath = @{}
$windowPids = @{}
$ignoredProcessNames = @('unins','uninstall','setup','install','crashreporter','crashhandler','unitycrashhandler','easyanticheat','beservice')
foreach ($window in @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 })) {
  $windowPids[[int]$window.Id] = $true
}
foreach ($game in @($data.games)) {
  if ($game.exePath) {
    $byPath[[IO.Path]::GetFullPath([string]$game.exePath).ToLowerInvariant()] = $game
    $byName[[IO.Path]::GetFileName([string]$game.exePath).ToLowerInvariant()] = $game
  }
  if ($game.installPath) {
    $root = [IO.Path]::GetFullPath([string]$game.installPath).TrimEnd('\')
    if (-not $byInstallPath.ContainsKey($root.ToLowerInvariant())) {
      $byInstallPath[$root.ToLowerInvariant()] = $game
    }
  }
}
$match = $null
foreach ($process in @(Get-CimInstance -ClassName Win32_Process)) {
  if ($process.ExecutablePath) {
    $actual = [IO.Path]::GetFullPath([string]$process.ExecutablePath)
    $match = $byPath[$actual.ToLowerInvariant()]
    if (-not $match) {
      $processName = [IO.Path]::GetFileNameWithoutExtension([string]$process.Name).ToLowerInvariant()
      $ignored = $false
      foreach ($prefix in $ignoredProcessNames) {
        if ($processName.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
          $ignored = $true
          break
        }
      }
      if (-not $ignored -and $windowPids.ContainsKey([int]$process.ProcessId)) {
        foreach ($root in @($byInstallPath.Keys | Sort-Object Length -Descending)) {
          if ($actual.StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) {
            $match = $byInstallPath[$root]
            break
          }
        }
      }
    }
  } elseif ($process.Name) {
    $match = $byName[[string]$process.Name.ToLowerInvariant()]
  }
  if ($match) { break }
}
if ($match) {
  [ordered]@{ id = [string]$match.id } | ConvertTo-Json -Compress
} else {
  'null'
}
`;
    const match = await getPowerShellJson(script, { games: candidates }, 15000);
    return typeof match?.id === "string"
      ? games.find(game => game.id === match.id) || null
      : null;
  }

  return {
    list,
    recent,
    getGameModeTargets,
    getRunningGame,
    getIcon: getGameIcon,
    getArtwork: getGameArtwork,
    add: addGame,
    remove: removeGame,
    openSettings,
    selectGamePath,
    selectArtwork,
    saveDetails,
    hiddenGameCount,
    restoreHiddenGames,
    saveSettings,
    resetSettings,
    getBackgroundOptions,
    launch: launchGame,
  };
}

module.exports = { createGameLibrary, bundledGameArtwork };
