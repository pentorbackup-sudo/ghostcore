const fs = require("fs");
const path = require("path");
const { execFile, spawn } = require("child_process");
const { randomUUID } = require("crypto");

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

function createGameLibrary({ app, dialog, shell }) {
  const filePath = path.join(app.getPath("userData"), "game-library.json");
  const activeGames = new Map();
  let store = { version: 1, manualGames: [], settingsById: {}, registrySnapshots: {} };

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
          launch: { type: "exe", path: executable }, artwork: "",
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
        launch: { type: "shortcut", path: shortcutPath }, artwork: "",
      };
    });
    store = {
      version: 1,
      manualGames: manualGames.slice(0, 500),
      settingsById: parsed.settingsById && typeof parsed.settingsById === "object" ? parsed.settingsById : {},
      registrySnapshots: parsed.registrySnapshots && typeof parsed.registrySnapshots === "object" ? parsed.registrySnapshots : {},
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

  async function makeIcon(executablePath, existingArtwork) {
    if (existingArtwork) {
      try {
        const ext = path.extname(existingArtwork).toLowerCase();
        if ([".png", ".jpg", ".jpeg", ".webp"].includes(ext)) {
          const stat = fs.statSync(existingArtwork);
          if (stat.isFile() && stat.size < 5 * 1024 * 1024) {
            return `data:${ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg"};base64,${fs.readFileSync(existingArtwork).toString("base64")}`;
          }
        }
      } catch {}
    }
    if (executablePath && fs.existsSync(executablePath)) {
      try {
        const image = await app.getFileIcon(executablePath, { size: "small" });
        if (!image.isEmpty()) return image.toDataURL();
      } catch {}
    }
    return "";
  }

  function getSteamRoots() {
    const roots = new Set();
    for (const root of [
      process.env["ProgramFiles(x86)"] && path.join(process.env["ProgramFiles(x86)"], "Steam"),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, "Steam"),
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Steam"),
    ]) {
      if (root && fs.existsSync(path.join(root, "steamapps"))) roots.add(path.resolve(root));
    }
    return Array.from(roots);
  }

  function discoverSteam() {
    const games = [];
    const roots = getSteamRoots();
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
        const installPath = path.resolve(steamapps, "common", installDir);
        if (!isUnderPath(installPath, path.join(steamapps, "common")) || !fs.existsSync(installPath)) continue;
        const artworkDir = path.join(root, "appcache", "librarycache");
        const artwork = [
          `${appId}_library_600x900.jpg`, `${appId}_library.jpg`,
          `${appId}_hero.jpg`, `${appId}_header.jpg`, `${appId}_logo.png`,
        ].map(name => path.join(artworkDir, name)).find(candidate => fs.existsSync(candidate)) || "";
        games.push({
          id: `steam:${appId}`, name, launcher: "Steam", status: "installed", installPath,
          launch: { type: "steam", appId }, exePath: null, artwork,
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

  async function discoverLauncherShortcuts() {
    const roots = [
      process.env.ProgramData && path.join(process.env.ProgramData, "Microsoft", "Windows", "Start Menu", "Programs"),
      process.env.APPDATA && path.join(process.env.APPDATA, "Microsoft", "Windows", "Start Menu", "Programs"),
    ].filter(Boolean);
    const games = [];
    let count = 0;
    for (const root of roots) {
      for (const shortcutPath of findShortcutFiles(root)) {
        if (++count > 2500) break;
        let shortcut;
        try { shortcut = shell.readShortcutLink(shortcutPath); }
        catch { continue; }
        const targetPath = typeof shortcut.target === "string" ? path.resolve(shortcut.target) : "";
        const launcher = launcherForShortcut(
          path.basename(shortcutPath, ".lnk"),
          targetPath,
          shortcutPath,
          shortcut.appUserModelId,
        );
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
          launch: { type: "shortcut", path: shortcutPath },
          artwork: "",
        });
      }
    }
    return games;
  }

  async function discoverGames() {
    const games = [...discoverSteam(), ...discoverEpic(), ...await discoverLauncherShortcuts()];
    const deduplicated = new Map();
    for (const game of games) if (!deduplicated.has(game.id)) deduplicated.set(game.id, game);
    return Array.from(deduplicated.values());
  }

  async function listGames() {
    loadStore();
    const detected = await discoverGames();
    const games = [...detected, ...store.manualGames];
    const output = [];
    for (const game of games) {
      validateGameId(game.id);
      const settings = getSettings(game.id, game);
      output.push({
        id: game.id,
        name: game.name,
        launcher: game.launcher,
        status: game.status || "installed",
        installPath: game.installPath || "",
        exePath: game.exePath || null,
        launch: game.launch,
        iconData: await makeIcon(game.exePath, game.artwork),
        settings,
      });
    }
    return output;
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
      const shortcut = shell.readShortcutLink(selectedPath);
      const targetPath = typeof shortcut.target === "string" ? path.resolve(shortcut.target) : "";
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
    store.manualGames = store.manualGames.filter(entry => normalizePath(entry.launch.path) !== normalizePath(game.launch.path));
    store.manualGames.push(game);
    saveStore();
    const games = await listGames();
    return games.find(entry => entry.id === game.id) || null;
  }

  async function removeGame(gameId) {
    validateGameId(gameId);
    loadStore();
    const game = store.manualGames.find(entry => entry.id === gameId);
    if (!game) throw new Error("Nur manuell hinzugefügte Spiele können aus der Bibliothek entfernt werden.");
    await restoreFullscreen(gameId, game.exePath);
    store.manualGames = store.manualGames.filter(entry => entry.id !== gameId);
    delete store.settingsById[gameId];
    delete store.registrySnapshots[gameId];
    saveStore();
    return true;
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
        return { canceled: false, started: true, mode: "launcher", priorityApplied: false, restoreOnExit: false };
      }
      if (game.launch.type === "epic") {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(game.launch.appName)) throw new Error("Ungültige Epic-Spiel-ID.");
        await shell.openExternal(`com.epicgames.launcher://apps/${encodeURIComponent(game.launch.appName)}?action=launch&silent=true`);
        return { canceled: false, started: true, mode: "launcher", priorityApplied: false, restoreOnExit: false };
      }
      if (game.launch.type === "shortcut") {
        if (!fs.existsSync(game.launch.path) || path.extname(game.launch.path).toLowerCase() !== ".lnk") {
          throw new Error("Die ausgewählte Verknüpfung wurde nicht gefunden.");
        }
        const openError = await shell.openPath(game.launch.path);
        if (openError) throw new Error(openError);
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
      let priorityApplied = false;
      if (started && settings.priorityEnabled) {
        try {
          await getPowerShellJson(POWERSHELL_PROCESS_ACTION, {
            action: "priority", pid: child.pid, path: executable,
            priority: settings.priority === "AboveNormal" ? "AboveNormal" : "Normal",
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
    return { game: { id: game.id, name: game.name, launcher: game.launcher, exePath: game.exePath }, settings: getSettings(gameId, game) };
  }

  async function list() {
    const games = await listGames();
    activeGames.clear();
    for (const game of games) activeGames.set(game.id, game);
    return games;
  }

  return {
    list,
    add: addGame,
    remove: removeGame,
    openSettings,
    saveSettings,
    resetSettings,
    getBackgroundOptions,
    launch: launchGame,
  };
}

module.exports = { createGameLibrary };
