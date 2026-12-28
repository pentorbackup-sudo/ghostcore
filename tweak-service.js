const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { randomUUID } = require("crypto");

const { TWEAKS } = require("./tweak-catalog");

// Older versions saved powercfg's unsigned 32-bit indices as signed integers.
// Convert only valid signed values, preserving their original bit pattern.
function normalizePowerIndices(record) {
  if (!record || record.kind !== "PowerCfg" || !record.value || typeof record.value !== "object") return record;
  const normalize = value => Number.isInteger(value) && value >= -0x80000000 && value < 0
    ? value + 0x100000000 : value;
  return { ...record, value: { ...record.value, ac: normalize(record.value.ac), dc: normalize(record.value.dc) } };
}

const REGISTRY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$data = [IO.File]::ReadAllText($payloadFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
$hive = [Microsoft.Win32.Registry]::CurrentUser
$kindMap = @{
  String = [Microsoft.Win32.RegistryValueKind]::String
  DWord = [Microsoft.Win32.RegistryValueKind]::DWord
}
$results = @()
foreach ($op in @($data.ops)) {
  if ([string]$op.kind -eq 'Hibernate') {
    if ($data.mode -eq 'snapshot') {
      $hibernateKey = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\CurrentControlSet\Control\Power')
      $enabled = $true
      if ($null -ne $hibernateKey) {
        $hibernateEnabled = $hibernateKey.GetValue('HibernateEnabled', $null)
        if ($null -ne $hibernateEnabled) { $enabled = ([int]$hibernateEnabled -ne 0) }
        $hibernateKey.Dispose()
      }
      $results += [ordered]@{
        id = [string]$op.id
        subKey = 'SYSTEM'
        name = 'HIBERNATE'
        keyExists = $true
        exists = [bool]$enabled
        kind = 'Hibernate'
        value = [ordered]@{ enabled = [bool]$enabled }
      }
      continue
    }
    if ($data.mode -eq 'apply') {
      $hibernateMode = if ([int]$op.value -eq 1) { 'on' } else { 'off' }
      & powercfg /hibernate $hibernateMode
      if ($LASTEXITCODE -ne 0) { throw 'Ruhemodus konnte nicht geändert werden.' }
      continue
    }
    if ($data.mode -eq 'restore') {
      $hibernateMode = if ([bool]$op.value.enabled) { 'on' } else { 'off' }
      & powercfg /hibernate $hibernateMode
      if ($LASTEXITCODE -ne 0) { throw 'Ruhemodus konnte nicht wiederhergestellt werden.' }
      continue
    }
  }
  if ([string]$op.kind -eq 'PowerCfg') {
    $group = [string]$op.subKey
    $setting = [string]$op.name
    if ($data.mode -eq 'snapshot') {
      $out = (& powercfg /q SCHEME_CURRENT $group $setting 2>&1 | Out-String)
      if ($LASTEXITCODE -ne 0) { throw "Energieeinstellung konnte nicht gelesen werden: $out".Trim() }
      $ac = $null
      $dc = $null
      $acMatch = [regex]::Match($out, '(?is)(?:Current AC|Netzbetrieb|AC Power).*?0x([0-9a-fA-F]+)')
      $dcMatch = [regex]::Match($out, '(?is)(?:Current DC|Batteriebetrieb|DC Power|Battery).*?0x([0-9a-fA-F]+)')
      if ($acMatch.Success) { $ac = [Convert]::ToUInt32($acMatch.Groups[1].Value, 16) }
      if ($dcMatch.Success) { $dc = [Convert]::ToUInt32($dcMatch.Groups[1].Value, 16) }
      $lines = @($out -split "\r?\n")
      foreach ($line in $lines) {
        $hex = [regex]::Match([string]$line, '0x([0-9a-fA-F]+)')
        if (-not $hex.Success) { continue }
        if ($line -match '(?i)(AC.*(Index|Power)|Netzbetrieb|Current.*Power)') {
          $ac = [Convert]::ToUInt32($hex.Groups[1].Value, 16)
        } elseif ($line -match '(?i)(DC.*(Index|Power)|Batterie|Battery|On Battery)') {
          $dc = [Convert]::ToUInt32($hex.Groups[1].Value, 16)
        }
      }
      if ($null -eq $ac -or $null -eq $dc) {
        $matches = [regex]::Matches($out, '0x([0-9a-fA-F]+)')
        if ($matches.Count -ge 2) {
          if ($null -eq $ac) { $ac = [Convert]::ToUInt32($matches[0].Groups[1].Value, 16) }
          if ($null -eq $dc) { $dc = [Convert]::ToUInt32($matches[1].Groups[1].Value, 16) }
        }
      }
      if ($null -eq $ac -or $null -eq $dc) { throw 'Aktuelle AC-/DC-Energiewerte konnten nicht gelesen werden.' }
      $results += [ordered]@{
        id = [string]$op.id
        subKey = $group
        name = $setting
        keyExists = $true
        exists = $true
        kind = 'PowerCfg'
        value = [ordered]@{ ac = [uint32]$ac; dc = [uint32]$dc }
      }
      continue
    }
    if ($data.mode -eq 'apply') {
      $target = [int]$op.value
      & powercfg /setacvalueindex SCHEME_CURRENT $group $setting $target
      if ($LASTEXITCODE -ne 0) { throw 'AC-Energieeinstellung konnte nicht gesetzt werden.' }
      & powercfg /setdcvalueindex SCHEME_CURRENT $group $setting $target
      if ($LASTEXITCODE -ne 0) { throw 'DC-Energieeinstellung konnte nicht gesetzt werden.' }
      & powercfg /setactive SCHEME_CURRENT
      if ($LASTEXITCODE -ne 0) { throw 'Energieplan konnte nicht aktiviert werden.' }
      continue
    }
    if ($data.mode -eq 'restore') {
      $ac = ([uint32]$op.value.ac).ToString([Globalization.CultureInfo]::InvariantCulture)
      $dc = ([uint32]$op.value.dc).ToString([Globalization.CultureInfo]::InvariantCulture)
      & powercfg /setacvalueindex SCHEME_CURRENT $group $setting $ac
      if ($LASTEXITCODE -ne 0) { throw 'AC-Energieeinstellung konnte nicht wiederhergestellt werden.' }
      & powercfg /setdcvalueindex SCHEME_CURRENT $group $setting $dc
      if ($LASTEXITCODE -ne 0) { throw 'DC-Energieeinstellung konnte nicht wiederhergestellt werden.' }
      & powercfg /setactive SCHEME_CURRENT
      if ($LASTEXITCODE -ne 0) { throw 'Energieplan konnte nicht wieder aktiviert werden.' }
      continue
    }
    throw 'Ungültige Energieaktion.'
  }
  $key = $hive.OpenSubKey([string]$op.subKey, $data.mode -ne 'snapshot')
  if ($data.mode -eq 'snapshot') {
    $keyExists = $null -ne $key
    $exists = $false
    $value = $null
    $kind = $null
    if ($keyExists) {
      $exists = @($key.GetValueNames()) -contains [string]$op.name
      if ($exists) {
        $kind = [string]$key.GetValueKind([string]$op.name)
        $value = $key.GetValue([string]$op.name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
      }
      $key.Dispose()
    }
    $results += [ordered]@{
      id = [string]$op.id
      subKey = [string]$op.subKey
      name = [string]$op.name
      keyExists = $keyExists
      exists = $exists
      kind = $kind
      value = $value
    }
    continue
  }
  if ($data.mode -eq 'apply') {
    if ($null -eq $key) { $key = $hive.CreateSubKey([string]$op.subKey) }
    $targetKind = $kindMap[[string]$op.kind]
    if ($null -eq $targetKind) { throw 'Ungültiger Registry-Werttyp.' }
    $key.SetValue([string]$op.name, $op.value, $targetKind)
    $key.Dispose()
    continue
  }
  if ($data.mode -eq 'restore') {
    if ($null -eq $key -and $op.keyExists -and $op.exists) {
      $key = $hive.CreateSubKey([string]$op.subKey)
    }
    if ($null -ne $key) {
      if ($op.exists) {
        $restoreKind = $kindMap[[string]$op.kind]
        if ($null -eq $restoreKind) { throw 'Ungültiger Registry-Werttyp im Backup.' }
        $key.SetValue([string]$op.name, $op.value, $restoreKind)
      } else {
        $key.DeleteValue([string]$op.name, $false)
      }
      $empty = $key.ValueCount -eq 0 -and $key.SubKeyCount -eq 0
      $key.Dispose()
      if (-not $op.keyExists -and $empty) {
        $separator = [string]$op.subKey.LastIndexOf('\')
        if ([int]$separator -gt 0) {
          $parent = $hive.OpenSubKey(([string]$op.subKey).Substring(0, [int]$separator), $true)
          if ($null -ne $parent) {
            $leaf = ([string]$op.subKey).Substring([int]$separator + 1)
            if (@($parent.GetSubKeyNames()) -contains $leaf) { $parent.DeleteSubKey($leaf, $false) }
            $parent.Dispose()
          }
        }
      }
    }
    continue
  }
  throw 'Ungültige Registry-Aktion.'
}
if ($data.mode -eq 'snapshot') {
  [ordered]@{ results = $results } | ConvertTo-Json -Compress -Depth 6
} else {
  [ordered]@{ success = $true } | ConvertTo-Json -Compress
}
`;

function runRegistryBatch(mode, ops) {
  let directory;
  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "ghostcore-tweak-"));
    const payloadPath = path.join(directory, "payload.json");
    fs.writeFileSync(payloadPath, JSON.stringify({ mode, ops }), "utf8");
    const escapedPath = payloadPath.replace(/'/g, "''");
    const encodedScript = Buffer.from(`$payloadFile = '${escapedPath}'\n${REGISTRY_SCRIPT}`, "utf16le").toString("base64");
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        try { fs.rmSync(directory, { recursive: true, force: true }); } catch (cleanupError) {
          if (cleanupError.code !== "ENOENT") console.error("Temporäre Tweak-Datei konnte nicht entfernt werden:", cleanupError.message);
        }
      };
      execFile("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodedScript], {
        windowsHide: true,
        timeout: 15000,
        maxBuffer: 256 * 1024,
        encoding: "utf8",
      }, (error, stdout, stderr) => {
        cleanup();
        if (error) {
          reject(new Error((stderr || "").trim() || error.message));
          return;
        }
        try {
          const result = JSON.parse((stdout || "").trim());
          if (mode === "snapshot" && Array.isArray(result.results)) {
            result.results = result.results.map(normalizePowerIndices);
          }
          resolve(result);
        } catch (parseError) {
          reject(new Error(`Windows lieferte ungültige Registry-Daten: ${parseError.message}`));
        }
      });
    });
  } catch (error) {
    if (directory) { try { fs.rmSync(directory, { recursive: true, force: true }); } catch (cleanupError) {} }
    return Promise.reject(error);
  }
}

function createTweakService({ app }) {
  const backupPath = path.join(app.getPath("userData"), "tweak-backups.json");
  const snapshotPath = path.join(app.getPath("userData"), "tweak-snapshots.json");
  const snapshotIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  let operationQueue = Promise.resolve();

  function serializeOperation(operation) {
    const result = operationQueue.then(operation, operation);
    // Keep the queue usable after an error while returning it to the caller.
    operationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  function readBackups() {
    try {
      const parsed = JSON.parse(fs.readFileSync(backupPath, "utf8"));
      if (!parsed || parsed.version !== 1 || !parsed.entries || typeof parsed.entries !== "object" ||
          Array.isArray(parsed.entries)) {
        throw new Error("Ungültiges Backup-Format.");
      }
      for (const [id, values] of Object.entries(parsed.entries)) {
        const tweak = TWEAKS.find(item => item.id === id);
        if (!tweak) throw new Error("Das Registry-Backup enthält einen unbekannten Tweak.");
        const normalized = Array.isArray(values) ? values.map(normalizePowerIndices) : values;
        validateRegistryValues(tweak, normalized, true);
        parsed.entries[id] = normalized;
      }
      return parsed;
    } catch (error) {
      if (error.code === "ENOENT") return { version: 1, entries: {} };
      throw new Error(`Tweak-Backups konnten nicht gelesen werden: ${error.message}`);
    }
  }

  function writeBackups(backups) {
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    const temporaryPath = `${backupPath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(backups, null, 2), "utf8");
    fs.renameSync(temporaryPath, backupPath);
  }

  function validateRegistryValues(tweak, values, requireComplete) {
    if (!Array.isArray(values) || values.length < 1 || values.length > tweak.operations.length ||
        (requireComplete && values.length !== tweak.operations.length)) {
      throw new Error("Ein Registry-Backup enthält eine unvollständige Werteliste.");
    }
    values.forEach((value, index) => {
      const expected = tweak.operations[index];
      if (!value || value.subKey !== expected.subKey || value.name !== expected.name ||
          typeof value.keyExists !== "boolean" || typeof value.exists !== "boolean" ||
          (value.exists && !value.keyExists)) {
        throw new Error("Ein Registry-Backup enthält einen nicht unterstützten Registry-Wert.");
      }
      if (value.exists) {
        if (!["String", "DWord"].includes(value.kind)) {
          if (!["PowerCfg", "Hibernate"].includes(value.kind)) throw new Error(`Der Registry-Typ für ${value.subKey}\\${value.name} wird nicht unterstützt.`);
        }
        const validValue = value.kind === "Hibernate"
          ? value.value && typeof value.value.enabled === "boolean"
          : value.kind === "PowerCfg"
          ? value.value && Number.isInteger(value.value.ac) && value.value.ac >= 0 && value.value.ac <= 0xffffffff &&
            Number.isInteger(value.value.dc) && value.value.dc >= 0 && value.value.dc <= 0xffffffff
          : value.kind === "String"
          ? typeof value.value === "string"
          : Number.isInteger(value.value) && value.value >= 0 && value.value <= 0xffffffff;
        if (!validValue) throw new Error(`Der Registry-Wert für ${value.subKey}\\${value.name} hat ein ungültiges Format.`);
      } else if (value.kind !== null || value.value !== null) {
        throw new Error("Ein fehlender Registry-Wert ist im Backup ungültig gespeichert.");
      }
    });
  }

  async function restoreAndVerify(ops) {
    // Restore deeper keys first so newly created parent keys become empty and are removed too.
    const orderedOps = [...ops].sort((a, b) => b.subKey.split("\\").length - a.subKey.split("\\").length);
    await runRegistryBatch("restore", orderedOps);
    const verification = await runRegistryBatch("snapshot", orderedOps);
    if (!Array.isArray(verification.results) || verification.results.length !== orderedOps.length ||
        verification.results.some((actual, index) => {
          const expected = orderedOps[index];
          return !actual || actual.id !== expected.id || actual.subKey !== expected.subKey || actual.name !== expected.name ||
            actual.keyExists !== expected.keyExists || actual.exists !== expected.exists ||
            actual.kind !== expected.kind ||
            (expected.kind === "PowerCfg"
              ? !actual.value || actual.value.ac !== expected.value.ac || actual.value.dc !== expected.value.dc
              : expected.kind === "Hibernate"
                ? !actual.value || actual.value.enabled !== expected.value.enabled
                : actual.value !== expected.value);
        })) {
      throw new Error("Windows konnte nicht bestätigen, dass alle gesicherten Registry-Werte wiederhergestellt wurden.");
    }
  }

  function validateSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object" || !snapshotIdPattern.test(snapshot.id || "") ||
        typeof snapshot.createdAt !== "string" || !Number.isFinite(Date.parse(snapshot.createdAt)) ||
        !Array.isArray(snapshot.entries)) {
      throw new Error("Ein Registry-Snapshot hat ein ungültiges Format.");
    }
    const seen = new Set();
    for (const entry of snapshot.entries) {
      const tweak = TWEAKS.find(item => item.id === entry?.tweakId);
      if (!tweak || seen.has(entry.tweakId) || !Array.isArray(entry.values) ||
          entry.values.length < 1 || entry.values.length > tweak.operations.length) {
        throw new Error("Ein Registry-Snapshot enthält unbekannte oder unvollständige Tweaks.");
      }
      seen.add(entry.tweakId);
      entry.values = entry.values.map(normalizePowerIndices);
      validateRegistryValues(tweak, entry.values, false);
    }
    return snapshot;
  }

  function readSnapshots() {
    try {
      const parsed = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.snapshots)) {
        throw new Error("Ungültiges Snapshot-Format.");
      }
      const ids = new Set();
      parsed.snapshots.forEach(snapshot => {
        validateSnapshot(snapshot);
        if (ids.has(snapshot.id)) throw new Error("Doppelte Snapshot-ID.");
        ids.add(snapshot.id);
      });
      return parsed;
    } catch (error) {
      if (error.code === "ENOENT") return { version: 1, snapshots: [] };
      throw new Error(`Registry-Snapshots konnten nicht gelesen werden: ${error.message}`);
    }
  }

  function writeSnapshots(snapshots) {
    fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
    const temporaryPath = `${snapshotPath}.tmp`;
    fs.writeFileSync(temporaryPath, JSON.stringify(snapshots, null, 2), "utf8");
    fs.renameSync(temporaryPath, snapshotPath);
  }

  function snapshotSummary(snapshot) {
    const titleById = new Map(TWEAKS.map(tweak => [tweak.id, tweak.title]));
    return {
      id: snapshot.id,
      createdAt: snapshot.createdAt,
      itemCount: snapshot.entries.reduce((count, entry) => count + entry.values.length, 0),
      tweakTitles: snapshot.entries.map(entry => titleById.get(entry.tweakId)),
    };
  }

  async function createSnapshotNow() {
    if (process.platform !== "win32") throw new Error("Registry-Snapshots sind nur unter Windows verfügbar.");
    const ops = TWEAKS.flatMap(tweak => tweak.operations.map(op => ({ id: tweak.id, ...op })));
    const result = await runRegistryBatch("snapshot", ops);
    if (!Array.isArray(result.results) || result.results.length !== ops.length) {
      throw new Error("Windows konnte nicht alle unterstützten Registry-Werte sichern.");
    }
    const entries = TWEAKS.map(tweak => ({
      tweakId: tweak.id,
      values: result.results
        .filter(value => value.id === tweak.id)
        .map(({ id, ...value }) => value),
    }));
    if (entries.some((entry, index) => entry.values.length !== TWEAKS[index].operations.length)) {
      throw new Error("Windows lieferte nicht für jeden unterstützten Tweak einen vollständigen Snapshot.");
    }
    const snapshot = validateSnapshot({ id: randomUUID(), createdAt: new Date().toISOString(), entries });
    const store = readSnapshots();
    store.snapshots.unshift(snapshot);
    writeSnapshots(store);
    return snapshotSummary(snapshot);
  }

  async function restoreSnapshotNow(id) {
    if (process.platform !== "win32") throw new Error("Registry-Snapshots sind nur unter Windows verfügbar.");
    if (typeof id !== "string" || !snapshotIdPattern.test(id)) throw new Error("Ungültige Snapshot-ID.");
    const store = readSnapshots();
    const snapshot = store.snapshots.find(item => item.id === id);
    if (!snapshot) throw new Error("Der ausgewählte Snapshot wurde nicht gefunden.");
    const ops = snapshot.entries.flatMap(entry => {
      const tweak = TWEAKS.find(item => item.id === entry.tweakId);
      return entry.values.map(value => ({
        id: tweak.id,
        subKey: value.subKey,
        name: value.name,
        keyExists: value.keyExists,
        exists: value.exists,
        kind: value.kind,
        value: value.value,
      }));
    });
    await restoreAndVerify(ops);
    return { restored: snapshot.entries.map(entry => entry.tweakId), restoredValues: ops.length };
  }

  function deleteSnapshotNow(id) {
    if (typeof id !== "string" || !snapshotIdPattern.test(id)) throw new Error("Ungültige Snapshot-ID.");
    const store = readSnapshots();
    const nextSnapshots = store.snapshots.filter(snapshot => snapshot.id !== id);
    if (nextSnapshots.length === store.snapshots.length) throw new Error("Der ausgewählte Snapshot wurde nicht gefunden.");
    writeSnapshots({ ...store, snapshots: nextSnapshots });
    return { deleted: true };
  }

  function selectTweaks(ids) {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > TWEAKS.length ||
        ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length) {
      throw new Error("Bitte wähle mindestens einen gültigen Tweak aus.");
    }
    const selected = ids.map(id => TWEAKS.find(tweak => tweak.id === id));
    if (selected.some(tweak => !tweak)) throw new Error("Mindestens ein ausgewählter Tweak ist nicht verfügbar.");
    return selected;
  }

  async function applyNow(ids) {
    if (process.platform !== "win32") throw new Error("Windows-Tweaks sind nur unter Windows verfügbar.");
    const selected = selectTweaks(ids);
    const oldBackups = readBackups();
    const ops = selected.flatMap(tweak => tweak.operations.map(op => ({ id: tweak.id, ...op })));
    const snapshot = await runRegistryBatch("snapshot", ops);
    if (!Array.isArray(snapshot.results) || snapshot.results.length !== ops.length) {
      throw new Error("Windows konnte nicht alle Registry-Werte sichern. Es wurde nichts geändert.");
    }
    const nextBackups = { ...oldBackups, entries: { ...oldBackups.entries } };
    for (const tweak of selected) {
      if (!nextBackups.entries[tweak.id]) {
        nextBackups.entries[tweak.id] = snapshot.results
          .filter(result => result.id === tweak.id)
          .map(({ id, ...result }) => result);
      }
    }
    writeBackups(nextBackups);
    try {
      await runRegistryBatch("apply", ops);
    } catch (error) {
      try {
        await restoreAndVerify(snapshot.results);
        writeBackups(oldBackups);
      } catch (restoreError) {
        throw new Error(`Tweak-Anwendung fehlgeschlagen (${error.message}); die automatische Wiederherstellung schlug ebenfalls fehl (${restoreError.message}).`);
      }
      throw new Error(`Tweak-Anwendung fehlgeschlagen. Die vorherigen Werte wurden wiederhergestellt: ${error.message}`);
    }
    return { applied: selected.map(tweak => tweak.id) };
  }

  async function restoreNow(ids) {
    if (process.platform !== "win32") throw new Error("Windows-Tweaks sind nur unter Windows verfügbar.");
    const backups = readBackups();
    const selectedIds = ids === undefined
      ? Object.keys(backups.entries)
      : selectTweaks(ids).map(tweak => tweak.id);
    const existingIds = selectedIds.filter(id => backups.entries[id]);
    if (!existingIds.length) return { restored: [] };
    const ops = existingIds.flatMap(id => backups.entries[id].map(op => ({ id, ...op })));
    await restoreAndVerify(ops);
    const nextBackups = { ...backups, entries: { ...backups.entries } };
    existingIds.forEach(id => delete nextBackups.entries[id]);
    writeBackups(nextBackups);
    return { restored: existingIds };
  }

  return {
    list: () => {
      const backups = readBackups();
      return TWEAKS.map(({ id, checkKey, title, description, premium }) => ({
        id, checkKey, title, description, premium: Boolean(premium), hasBackup: Boolean(backups.entries[id]),
      }));
    },
    apply: ids => serializeOperation(() => applyNow(ids)),
    restore: ids => serializeOperation(() => restoreNow(ids)),
    createSnapshot: () => serializeOperation(createSnapshotNow),
    listSnapshots: () => readSnapshots().snapshots.map(snapshotSummary),
    restoreSnapshot: id => serializeOperation(() => restoreSnapshotNow(id)),
    deleteSnapshot: id => serializeOperation(() => deleteSnapshotNow(id)),
  };
}

module.exports = { createTweakService };
