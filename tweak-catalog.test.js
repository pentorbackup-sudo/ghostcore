const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { TWEAKS } = require("./tweak-catalog");

test("tweak catalog contains unique ids and check keys", () => {
  const ids = TWEAKS.map(tweak => tweak.id);
  const keys = TWEAKS.map(tweak => tweak.checkKey);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(keys).size, keys.length);
});

test("every catalog tweak has a supported operation type", () => {
  for (const tweak of TWEAKS) {
    assert.ok(tweak.operations.length > 0, `${tweak.id} has no operations`);
    for (const operation of tweak.operations) {
      assert.ok(["String", "DWord", "PowerCfg", "Hibernate"].includes(operation.kind),
        `${tweak.id} uses unsupported kind ${operation.kind}`);
    }
  }
});

test("every catalog check key has a system scan check", () => {
  const mainSource = fs.readFileSync(require("node:path").join(__dirname, "main.js"), "utf8");
  const catalogKeys = TWEAKS.map(tweak => tweak.checkKey);
  const scanKeys = [...mainSource.matchAll(/(?:addLooseCheck|addCheck|addTextCheck|serviceCheck)\(\s*\n?\s*"([^"]+)"/g)]
    .map(match => match[1]);
  for (const key of catalogKeys) {
    assert.ok(scanKeys.includes(key), `Missing system scan check for ${key}`);
  }
});
