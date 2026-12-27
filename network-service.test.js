const test = require("node:test");
const assert = require("node:assert/strict");
const { getDnsPreset, validateInterfaceTarget, validateMtu } = require("./network-service");

test("network adapter targets require a bounded index and valid GUID", () => {
  assert.deepEqual(
    validateInterfaceTarget(12, "AABBCCDD-1122-3344-5566-77889900AABB"),
    { interfaceIndex: 12, interfaceGuid: "{aabbccdd-1122-3344-5566-77889900aabb}" },
  );
  assert.throws(() => validateInterfaceTarget(0, "{aabbccdd-1122-3344-5566-77889900aabb}"), /Index/);
  assert.throws(() => validateInterfaceTarget(12, "not-a-guid"), /ID/);
  assert.throws(() => validateInterfaceTarget(12, "{aabbccdd-1122-3344-5566-77889900aabb"), /ID/);
});

test("MTU changes accept only integer values in the guarded range", () => {
  assert.equal(validateMtu("1280"), 1280);
  assert.equal(validateMtu(1500), 1500);
  assert.throws(() => validateMtu(1279), /1280 und 1500/);
  assert.throws(() => validateMtu(1501), /1280 und 1500/);
  assert.throws(() => validateMtu(1400.5), /1280 und 1500/);
  assert.throws(() => validateMtu("0x5a0"), /1280 und 1500/);
});

test("DNS providers are selected from the fixed supported list", () => {
  assert.deepEqual(getDnsPreset("cloudflare").ipv4, ["1.1.1.1", "1.0.0.1"]);
  assert.deepEqual(getDnsPreset("automatic").ipv4, []);
  assert.throws(() => getDnsPreset("user-controlled"), /Unbekannter DNS-Anbieter/);
});
