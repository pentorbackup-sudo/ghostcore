const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DEBLOAT_CATALOG,
  SERVICE_CATALOG,
  createWindowsManagementService,
  getStartupEntryId,
  validateDebloatScope,
  validateServiceMode,
  validateServiceState,
  validateStartupEntry,
} = require("./windows-management-service");

const STARTUP_SUBKEY = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";

function createManagementHarness(options = {}) {
  const storageValues = new Map();
  const storage = {
    getItem(key) {
      return storageValues.has(key) ? storageValues.get(key) : null;
    },
    setItem(key, value) {
      storageValues.set(key, value);
    },
  };
  const service = {
    id: "sysmain",
    name: "SysMain",
    title: "SysMain",
    available: true,
    state: "Running",
    startMode: "Automatic",
  };
  const startupEntry = {
    kind: "registry",
    root: "HKCU",
    view: "Registry64",
    subKey: STARTUP_SUBKEY,
    name: "Example",
    valueKind: "String",
    command: "example.exe",
    scope: "user",
  };
  let startupEnabled = true;
  const runPowerShell = async (mode, payload) => {
    if (mode === "services-scan") return { isAdmin: true, services: [{ ...service }] };
    if (mode === "service-get") return { ...service };
    if (mode === "service-mode") {
      assert.equal(storage.getItem("ghostcore.windows-management-backups") !== null, true);
      assert.equal(payload.expectedStartMode, service.startMode);
      service.startMode = payload.startMode;
      return { success: true };
    }
    if (mode === "service-state") {
      service.state = payload.action === "start" ? "Running" : "Stopped";
      return { success: true };
    }
    if (mode === "service-restore") {
      service.startMode = payload.originalStartMode;
      service.state = payload.originalState;
      return { success: true };
    }
    if (mode === "startup-scan") return { isAdmin: true, items: startupEnabled ? [{ ...startupEntry }] : [] };
    if (mode === "startup-disable") {
      assert.equal(storage.getItem("ghostcore.windows-management-backups") !== null, true);
      if (options.failStartupDisable) throw new Error("Keine Berechtigung.");
      startupEnabled = false;
      return { success: true };
    }
    if (mode === "startup-restore") {
      startupEnabled = true;
      return { success: true };
    }
    throw new Error(`Unexpected PowerShell mode: ${mode}`);
  };
  return {
    service,
    startupEntry,
    storage,
    createService: () => createWindowsManagementService({
      app: { getPath: () => "C:\\Users\\Test\\AppData\\GhostCore" },
      storage,
      runPowerShell,
    }),
  };
}

test("Windows service management only exposes individually allowlisted non-core services", () => {
  const ids = SERVICE_CATALOG.map(service => service.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length > 0);
  for (const service of SERVICE_CATALOG) {
    assert.match(service.name, /^[A-Za-z][A-Za-z0-9]*$/);
    assert.ok(["Automatic", "Manual", "Disabled"].includes(service.recommendedMode));
  }
  assert.ok(!SERVICE_CATALOG.some(service =>
    ["WinDefend", "wuauserv", "RpcSs", "BITS", "EventLog"].includes(service.name)));
});

test("debloat catalog is restricted to optional consumer apps", () => {
  const ids = DEBLOAT_CATALOG.map(app => app.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length > 0);
  assert.ok(!DEBLOAT_CATALOG.some(app =>
    ["Microsoft.WindowsStore", "Microsoft.Windows.StartMenuExperienceHost", "Microsoft.MicrosoftEdge"].includes(app.packageName)));
});

test("startup entry validation accepts only supported Run values and startup-folder files", () => {
  assert.doesNotThrow(() => validateStartupEntry({
    kind: "registry",
    root: "HKCU",
    view: "Registry64",
    subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    name: "Example",
    valueKind: "ExpandString",
    command: "%LOCALAPPDATA%\\Example\\app.exe",
  }));
  assert.doesNotThrow(() => validateStartupEntry({
    kind: "folder",
    scope: "user",
    path: "C:\\Users\\Test\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Example.lnk",
    name: "Example.lnk",
  }));
  assert.throws(() => validateStartupEntry({
    kind: "registry",
    root: "HKLM",
    view: "Registry64",
    subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\RunServices",
    name: "Example",
    valueKind: "String",
    command: "example.exe",
  }), /nicht unterstützt/);
  assert.throws(() => validateStartupEntry({
    kind: "folder",
    scope: "allUsers",
    path: "C:\\Windows\\System32\\critical.txt",
    name: "critical.txt",
  }), /nicht unterstützt/);
});

test("startup entry IDs are stable and distinguish registry views and hives", () => {
  const entry = {
    kind: "registry",
    root: "HKCU",
    view: "Registry64",
    subKey: "Software\\Microsoft\\Windows\\CurrentVersion\\Run",
    name: "Example",
    valueKind: "String",
    command: "example.exe",
  };
  const id = getStartupEntryId(entry);
  assert.equal(getStartupEntryId({ ...entry, command: "changed.exe" }), id);
  assert.notEqual(getStartupEntryId({ ...entry, view: "Registry32" }), id);
  assert.notEqual(getStartupEntryId({ ...entry, root: "HKLM" }), id);
});

test("management inputs reject unsupported service states and debloat scopes", () => {
  assert.equal(validateServiceMode("Manual"), "Manual");
  assert.equal(validateServiceState("Running"), "Running");
  assert.equal(validateDebloatScope("currentUser"), "currentUser");
  assert.throws(() => validateServiceMode("Boot"), /nicht unterstützt/);
  assert.throws(() => validateServiceState("Paused"), /nicht sicher gesichert/);
  assert.throws(() => validateDebloatScope("allUsersAndFutureUsers"), /nicht unterstützt/);
});

test("service backup keeps the first state until a restore is verified", async () => {
  const harness = createManagementHarness();
  const management = harness.createService();

  await management.setServiceMode("sysmain", "Manual");
  await management.setServiceState("sysmain", "stop");
  const backup = JSON.parse(harness.storage.getItem("ghostcore.windows-management-backups"));
  assert.deepEqual(backup.services.sysmain, { startMode: "Automatic", state: "Running" });

  const restored = await management.restoreService("sysmain");
  assert.equal(harness.service.startMode, "Automatic");
  assert.equal(harness.service.state, "Running");
  assert.equal(restored.services.find(item => item.id === "sysmain").hasBackup, false);
  assert.deepEqual(JSON.parse(harness.storage.getItem("ghostcore.windows-management-backups")).services, {});
});

test("startup disable stores a backup before changing the item and restore clears it", async () => {
  const harness = createManagementHarness();
  const management = harness.createService();
  const id = getStartupEntryId(harness.startupEntry);

  const disabled = await management.setStartupEnabled(id, false);
  assert.equal(disabled.items.find(item => item.id === id).enabled, false);
  const backup = JSON.parse(harness.storage.getItem("ghostcore.windows-management-backups"));
  assert.deepEqual(backup.startup[id].entry, harness.startupEntry);

  const restored = await management.setStartupEnabled(id, true);
  assert.equal(restored.items.find(item => item.id === id).enabled, true);
  assert.deepEqual(JSON.parse(harness.storage.getItem("ghostcore.windows-management-backups")).startup, {});
});

test("failed startup disable removes only a backup whose unchanged entry is still active", async () => {
  const harness = createManagementHarness({ failStartupDisable: true });
  const management = harness.createService();
  const id = getStartupEntryId(harness.startupEntry);

  await assert.rejects(management.setStartupEnabled(id, false), /Keine Berechtigung/);
  const backup = JSON.parse(harness.storage.getItem("ghostcore.windows-management-backups"));
  assert.deepEqual(backup.startup, {});
  assert.equal((await management.scanStartup()).items.find(item => item.id === id).enabled, true);
});
