const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { TWEAKS } = require("./tweak-catalog");
const { createTweakService } = require("./tweak-service");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ghostcore-backup-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tweak = TWEAKS.find(item => item.operations.every(op => op.kind === "PowerCfg"));
  assert.ok(tweak);
  const values = tweak.operations.map(op => ({
    subKey: op.subKey, name: op.name, keyExists: true, exists: true,
    kind: "PowerCfg", value: { ac: 0, dc: -1 },
  }));
  const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data));
  return { dir, tweak, values, write, service: createTweakService({ app: { getPath: () => dir } }) };
}

test("legacy signed power indices do not block the tweak list", t => {
  const { dir, tweak, values, write, service } = fixture(t);
  const original = { version: 1, entries: { [tweak.id]: values } };
  write("tweak-backups.json", original);
  assert.equal(service.list().find(item => item.id === tweak.id).hasBackup, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "tweak-backups.json"), "utf8")), original);
});

test("legacy power indices are accepted in snapshots too", t => {
  const { tweak, values, write, service } = fixture(t);
  write("tweak-snapshots.json", { version: 1, snapshots: [{
    id: "123e4567-e89b-42d3-a456-426614174000", createdAt: new Date().toISOString(),
    entries: [{ tweakId: tweak.id, values }],
  }] });
  assert.equal(service.listSnapshots().length, 1);
});

test("invalid values remain rejected", t => {
  const { tweak, values, write, service } = fixture(t);
  for (const invalid of [-2147483649, 4294967296, 1.5, "-1", null]) {
    values[0].value.dc = invalid;
    write("tweak-backups.json", { version: 1, entries: { [tweak.id]: values } });
    assert.throws(() => service.list(), /ungültiges Format/);
  }
});
