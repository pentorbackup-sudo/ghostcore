const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const DAY_MS = 24 * 60 * 60 * 1000;
const SNAPSHOT_TTL_MS = 30 * 60 * 1000;
const MAX_ENTRIES_PER_CATEGORY = 50000;
const MAX_DEPTH = 12;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const CATEGORY_DEFINITIONS = [
  {
    id: "user-temp",
    title: "Alte Benutzer-Temporärdateien",
    description: "Nur einzelne Dateien im Windows-Temp-Ordner, die seit mindestens 14 Tagen unverändert sind. Ordner und neuere Dateien bleiben erhalten.",
    minimumAgeDays: 14,
    roots: ({ app }) => [app.getPath("temp")],
  },
  {
    id: "shader-cache",
    title: "Alte Grafik-Shader-Caches",
    description: "Nur Dateien aus bekannten DirectX-/GPU-Cache-Ordnern, die seit mindestens 30 Tagen unverändert sind. Spiele können Shader neu erstellen und zunächst ruckeln.",
    minimumAgeDays: 30,
    roots: ({ localAppData }) => localAppData ? [
      path.join(localAppData, "D3DSCache"),
      path.join(localAppData, "NVIDIA", "DXCache"),
      path.join(localAppData, "NVIDIA", "GLCache"),
      path.join(localAppData, "AMD", "DxCache"),
    ] : [],
  },
];

function isWithinRoot(root, filePath) {
  const relative = path.relative(root, filePath);
  return relative !== "" && relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function listOldFiles(root, cutoff, counters, depth) {
  if (depth > MAX_DEPTH) throw new Error("Die Ordnerstruktur ist zu tief; der Scan wurde sicherheitshalber abgebrochen.");
  let entries;
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  const files = [];
  for (const entry of entries) {
    counters.visited += 1;
    if (counters.visited > MAX_ENTRIES_PER_CATEGORY) {
      throw new Error("Der Ordner enthält zu viele Einträge für einen sicheren Scan.");
    }
    if (entry.isSymbolicLink()) continue;
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listOldFiles(entryPath, cutoff, counters, depth + 1));
      continue;
    }
    if (!entry.isFile()) continue;

    let stats;
    try {
      stats = await fs.promises.lstat(entryPath);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (!stats.isFile() || stats.isSymbolicLink() || stats.mtimeMs > cutoff) continue;
    files.push({ path: entryPath, size: stats.size, modifiedAt: stats.mtimeMs });
  }
  return files;
}

function createMaintenanceService({ app }) {
  const snapshots = new Map();
  let scanInFlight = null;

  function cleanupExpiredSnapshots(now = Date.now()) {
    for (const [id, snapshot] of snapshots) {
      if (now - snapshot.createdAt > SNAPSHOT_TTL_MS) snapshots.delete(id);
    }
    while (snapshots.size >= 5) snapshots.delete(snapshots.keys().next().value);
  }

  function scanCleanup() {
    if (scanInFlight) return scanInFlight;
    scanInFlight = performCleanupScan().finally(() => {
      scanInFlight = null;
    });
    return scanInFlight;
  }

  async function performCleanupScan() {
    if (process.platform !== "win32") throw new Error("Die Dateibereinigung ist nur unter Windows verfügbar.");
    const context = {
      app,
      localAppData: process.env.LOCALAPPDATA ? path.resolve(process.env.LOCALAPPDATA) : "",
    };
    const scannedAt = Date.now();
    const categoryData = await Promise.all(CATEGORY_DEFINITIONS.map(async definition => {
      const roots = definition.roots(context).map(root => path.resolve(root));
      const files = [];
      let existingRoots = 0;
      const cutoff = scannedAt - definition.minimumAgeDays * DAY_MS;
      for (const root of roots) {
        let rootStats;
        try {
          rootStats = await fs.promises.stat(root);
        } catch (error) {
          if (error.code === "ENOENT") continue;
          throw new Error(`${definition.title}: Ordner konnte nicht geprüft werden (${error.message}).`);
        }
        if (!rootStats.isDirectory()) {
          throw new Error(`${definition.title}: Ein erwarteter Cache-Ordner ist kein Verzeichnis.`);
        }
        existingRoots += 1;
        try {
          files.push(...await listOldFiles(root, cutoff, { visited: 0 }, 0));
        } catch (error) {
          throw new Error(`${definition.title}: ${error.message}`);
        }
      }
      return {
        definition,
        roots,
        files,
        available: existingRoots > 0,
        fileCount: files.length,
        sizeBytes: files.reduce((total, file) => total + file.size, 0),
      };
    }));

    const scanId = randomUUID();
    cleanupExpiredSnapshots(scannedAt);
    snapshots.set(scanId, {
      createdAt: scannedAt,
      categories: new Map(categoryData.map(category => [category.definition.id, category])),
    });
    return {
      scanId,
      scannedAt: new Date(scannedAt).toISOString(),
      categories: categoryData.map(({ definition, available, fileCount, sizeBytes }) => ({
        id: definition.id,
        title: definition.title,
        description: definition.description,
        minimumAgeDays: definition.minimumAgeDays,
        available,
        fileCount: available ? fileCount : null,
        sizeBytes: available ? sizeBytes : null,
      })),
    };
  }

  async function deleteCleanupFiles(scanId, categoryIds) {
    if (process.platform !== "win32") throw new Error("Die Dateibereinigung ist nur unter Windows verfügbar.");
    if (typeof scanId !== "string" || !UUID_PATTERN.test(scanId)) {
      throw new Error("Bitte zuerst eine gültige Bereinigungssuche ausführen.");
    }
    if (!Array.isArray(categoryIds) || categoryIds.length < 1 ||
        categoryIds.length > CATEGORY_DEFINITIONS.length ||
        categoryIds.some(id => typeof id !== "string") ||
        new Set(categoryIds).size !== categoryIds.length) {
      throw new Error("Bitte wähle mindestens eine gültige Bereinigungskategorie aus.");
    }
    const snapshot = snapshots.get(scanId);
    if (!snapshot || Date.now() - snapshot.createdAt > SNAPSHOT_TTL_MS) {
      snapshots.delete(scanId);
      throw new Error("Die Dateiliste ist abgelaufen. Suche erneut, bevor du Dateien löschst.");
    }

    const selected = categoryIds.map(id => snapshot.categories.get(id));
    if (selected.some(category => !category || !category.available)) {
      throw new Error("Mindestens eine ausgewählte Kategorie ist für diese Suche nicht verfügbar.");
    }

    const result = { deletedFiles: 0, deletedBytes: 0, skippedChanged: 0, failedFiles: 0, failures: [] };
    for (const category of selected) {
      for (const candidate of category.files) {
        const safeRoot = category.roots.find(root => isWithinRoot(root, candidate.path));
        if (!safeRoot) {
          result.failedFiles += 1;
          continue;
        }
        try {
          const stats = await fs.promises.lstat(candidate.path);
          const minimumAge = category.definition.minimumAgeDays * DAY_MS;
          if (!stats.isFile() || stats.isSymbolicLink() ||
              stats.size !== candidate.size || stats.mtimeMs !== candidate.modifiedAt ||
              Date.now() - stats.mtimeMs < minimumAge) {
            result.skippedChanged += 1;
            continue;
          }
          await fs.promises.unlink(candidate.path);
          result.deletedFiles += 1;
          result.deletedBytes += candidate.size;
        } catch (error) {
          if (error.code === "ENOENT") {
            result.skippedChanged += 1;
            continue;
          }
          result.failedFiles += 1;
          if (result.failures.length < 4) {
            result.failures.push({
              category: category.definition.title,
              message: error.code === "EPERM" || error.code === "EACCES" || error.code === "EBUSY"
                ? "Datei ist belegt oder der Zugriff wurde verweigert."
                : `Datei konnte nicht gelöscht werden (${error.message}).`,
            });
          }
        }
      }
    }
    snapshots.delete(scanId);
    return result;
  }

  return { scanCleanup, deleteCleanupFiles };
}

module.exports = { createMaintenanceService };
