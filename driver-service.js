const { execFile } = require("child_process");
const { randomUUID } = require("crypto");

const SCAN_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Read-OptionalProperty {
  param($Target, [string]$Name)
  try {
    $value = $Target.$Name
    if ($null -ne $value) { return [string]$value }
  } catch {}
  return ''
}

$installed = @(Get-CimInstance -ClassName Win32_PnPSignedDriver -ErrorAction Stop |
  Where-Object { $_.DeviceName -and $_.DeviceID } |
  ForEach-Object {
    $driver = $_
    $date = ''
    if ($driver.DriverDate) {
      try {
        $date = [System.Management.ManagementDateTimeConverter]::ToDateTime([string]$driver.DriverDate).ToString('yyyy-MM-dd')
      } catch {
        $date = [string]$driver.DriverDate
      }
    }
    [ordered]@{
      name = [string]$driver.DeviceName
      provider = [string]$driver.DriverProviderName
      manufacturer = [string]$driver.Manufacturer
      version = [string]$driver.DriverVersion
      date = $date
      deviceClass = [string]$driver.DeviceClass
      signed = [bool]$driver.IsSigned
      infName = [string]$driver.InfName
    }
  } | Sort-Object name)

$updates = @()
$updateError = ''
try {
  $session = New-Object -ComObject Microsoft.Update.Session
  $searcher = $session.CreateUpdateSearcher()
  $searchResult = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Driver'")
  $updates = @(
    for ($index = 0; $index -lt $searchResult.Updates.Count; $index++) {
      $update = $searchResult.Updates.Item($index)
      [ordered]@{
        updateId = [string]$update.Identity.UpdateID
        revision = [int]$update.Identity.RevisionNumber
        title = [string]$update.Title
        description = [string]$update.Description
        provider = Read-OptionalProperty $update 'DriverManufacturer'
        model = Read-OptionalProperty $update 'DriverModel'
        version = Read-OptionalProperty $update 'DriverVersion'
        date = Read-OptionalProperty $update 'DriverVerDate'
        downloaded = [bool]$update.IsDownloaded
      }
    }
  )
} catch {
  $updateError = $_.Exception.Message
}

[ordered]@{
  installed = $installed
  updates = $updates
  updateError = $updateError
} | ConvertTo-Json -Compress -Depth 6
`;

const DOWNLOAD_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
$session = New-Object -ComObject Microsoft.Update.Session
$searcher = $session.CreateUpdateSearcher()
$searchResult = $searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Driver'")
$collection = New-Object -ComObject Microsoft.Update.UpdateColl
$selected = @()
$results = @()

foreach ($requested in @($data.updates)) {
  $match = $null
  for ($index = 0; $index -lt $searchResult.Updates.Count; $index++) {
    $candidate = $searchResult.Updates.Item($index)
    if ([string]$candidate.Identity.UpdateID -eq [string]$requested.updateId -and
        [int]$candidate.Identity.RevisionNumber -eq [int]$requested.revision) {
      $match = $candidate
      break
    }
  }
  if ($null -eq $match) {
    $results += [ordered]@{
      updateId = [string]$requested.updateId
      revision = [int]$requested.revision
      status = 'unavailable'
      detail = 'Das Update wird von Windows Update nicht mehr angeboten. Bitte erneut suchen.'
    }
  } elseif ($match.IsDownloaded) {
    $results += [ordered]@{
      updateId = [string]$requested.updateId
      revision = [int]$requested.revision
      status = 'already_downloaded'
      detail = 'Windows meldet, dass dieses Paket bereits heruntergeladen wurde.'
    }
  } else {
    $collection.Add($match) | Out-Null
    $selected += $match
    $results += [ordered]@{
      updateId = [string]$requested.updateId
      revision = [int]$requested.revision
      status = 'pending'
      detail = ''
    }
  }
}

$downloadError = ''
if ($collection.Count -gt 0) {
  try {
    $downloader = $session.CreateUpdateDownloader()
    $downloader.Updates = $collection
    $null = $downloader.Download()
  } catch {
    $downloadError = $_.Exception.Message
  }
}

for ($index = 0; $index -lt $selected.Count; $index++) {
  $entry = $results | Where-Object {
    $_.updateId -eq [string]$selected[$index].Identity.UpdateID -and
    $_.revision -eq [int]$selected[$index].Identity.RevisionNumber
  } | Select-Object -First 1
  if ($selected[$index].IsDownloaded) {
    $entry.status = 'downloaded'
    $entry.detail = 'Windows bestätigt den Download des Treiberpakets.'
  } else {
    $entry.status = 'failed'
    $entry.detail = if ($downloadError) { $downloadError } else { 'Windows hat den Download nicht bestätigt.' }
  }
}

[ordered]@{
  results = $results
  downloadError = $downloadError
} | ConvertTo-Json -Compress -Depth 5
`;

function executePowerShell(script, payload, timeout) {
  const payloadLine = payload === undefined
    ? ""
    : `$payload = '${Buffer.from(JSON.stringify(payload), "utf8").toString("base64")}'\n`;
  const encodedScript = Buffer.from(`${payloadLine}${script}`, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
      windowsHide: true,
      timeout,
      maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8",
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error((stderr || "").trim() || error.message));
        return;
      }
      try {
        resolve(JSON.parse((stdout || "").trim()));
      } catch (parseError) {
        reject(new Error(`Windows lieferte ungültige Treiberdaten: ${parseError.message}`));
      }
    });
  });
}

function createDriverService() {
  const scans = new Map();
  let scanInFlight = false;
  let downloadInFlight = false;
  const updateIdPattern = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\})$/i;
  const text = (value, limit = 1000) => typeof value === "string" ? value.slice(0, limit) : "";

  function pruneScans() {
    const expiredBefore = Date.now() - 30 * 60 * 1000;
    for (const [id, scan] of scans) {
      if (scan.createdAt < expiredBefore) scans.delete(id);
    }
    while (scans.size > 3) scans.delete(scans.keys().next().value);
  }

  async function scan() {
    if (process.platform !== "win32") throw new Error("Die Treiberprüfung ist nur unter Windows verfügbar.");
    if (scanInFlight || downloadInFlight) throw new Error("Es läuft bereits eine Treiberprüfung oder ein Treiberdownload.");
    scanInFlight = true;
    try {
      const data = await executePowerShell(SCAN_SCRIPT, undefined, 120000);
      if (!data || !Array.isArray(data.installed) || !Array.isArray(data.updates)) {
        throw new Error("Windows lieferte keine gültige Treiberinventur.");
      }
      const installed = data.installed.map(driver => {
        if (!driver || typeof driver !== "object" || typeof driver.signed !== "boolean") {
          throw new Error("Windows lieferte einen ungültigen Eintrag in der Treiberinventur.");
        }
        return {
          name: text(driver.name, 500),
          provider: text(driver.provider, 300),
          manufacturer: text(driver.manufacturer, 300),
          version: text(driver.version, 100),
          date: text(driver.date, 100),
          deviceClass: text(driver.deviceClass, 100),
          signed: driver.signed,
        };
      });
      const updates = data.updates.map(update => {
        if (!update || typeof update !== "object" || !updateIdPattern.test(update.updateId || "") ||
            !Number.isInteger(update.revision) || update.revision < 1 ||
            typeof update.title !== "string" || typeof update.downloaded !== "boolean") {
          throw new Error("Windows lieferte ein ungültiges verfügbares Treiberupdate.");
        }
        return {
          updateId: update.updateId,
          revision: update.revision,
          title: text(update.title, 500),
          description: text(update.description, 20000),
          provider: text(update.provider, 300),
          model: text(update.model, 300),
          version: text(update.version, 100),
          date: text(update.date, 100),
          downloaded: update.downloaded,
        };
      });
      const scanId = randomUUID();
      scans.set(scanId, {
        createdAt: Date.now(),
        updates: new Map(updates.map(update => [`${update.updateId}:${update.revision}`, update])),
      });
      pruneScans();
      return {
        scanId,
        scannedAt: new Date().toISOString(),
        installed,
        updates,
        updateError: text(data.updateError, 2000),
      };
    } finally {
      scanInFlight = false;
    }
  }

  async function download(scanId, updateIds) {
    if (process.platform !== "win32") throw new Error("Treiberdownloads sind nur unter Windows verfügbar.");
    if (scanInFlight || downloadInFlight) throw new Error("Es läuft bereits eine Treiberprüfung oder ein Treiberdownload.");
    if (typeof scanId !== "string" || !Array.isArray(updateIds) || updateIds.length < 1 ||
        updateIds.length > 100 || updateIds.some(id => typeof id !== "string") ||
        new Set(updateIds).size !== updateIds.length) {
      throw new Error("Bitte wähle mindestens ein gültiges Treiberupdate aus.");
    }
    pruneScans();
    const scan = scans.get(scanId);
    if (!scan) throw new Error("Die Treibersuche ist abgelaufen. Bitte suche erneut.");
    const updates = updateIds.map(key => scan.updates.get(key));
    if (updates.some(update => !update)) throw new Error("Mindestens ein Update stammt nicht aus dieser Treibersuche.");
    downloadInFlight = true;
    try {
      const result = await executePowerShell(DOWNLOAD_SCRIPT, {
        updates: updates.map(update => ({
          updateId: update.updateId,
          revision: update.revision,
        })),
      }, 10 * 60 * 1000);
      if (!Array.isArray(result.results) || result.results.length !== updates.length) {
        throw new Error("Windows lieferte kein vollständiges Download-Ergebnis.");
      }
      return result;
    } finally {
      downloadInFlight = false;
    }
  }

  return { scan, download };
}

module.exports = { createDriverService };
