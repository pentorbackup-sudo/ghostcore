const test = require("node:test");
const assert = require("node:assert/strict");
const { createUpdateInstaller } = require("./app/update-lifecycle");

test("update prepares shutdown before installing and starts only once", async () => {
  const calls = [];
  const updater = createUpdateInstaller({
    publishInstalling: () => calls.push("installing"),
    pause: async () => calls.push("pause"),
    prepareForQuit: async () => calls.push("shutdown"),
    setCloseAllowed: value => calls.push("close:" + value),
    closeWindow: () => calls.push("window closed"),
    install: () => calls.push("install"),
    onError: error => calls.push(error.message),
  });
  const first = updater.start();
  assert.equal(updater.start(), first);
  assert.equal(await first, true);
  assert.deepEqual(calls, ["installing", "pause", "shutdown", "close:true", "window closed", "install"]);
});

test("failed preparation leaves the updater open and permits retry", async () => {
  const calls = [];
  let fail = true;
  const updater = createUpdateInstaller({
    publishInstalling: () => calls.push("installing"),
    prepareForQuit: async () => { if (fail) throw Error("stop failed"); },
    setCloseAllowed: value => calls.push("close:" + value),
    install: () => calls.push("install"),
    onError: error => calls.push(error.message),
  });
  assert.equal(await updater.start(), false);
  assert.deepEqual(calls, ["installing", "close:false", "stop failed"]);
  fail = false;
  assert.equal(await updater.start(), true);
  assert.equal(calls.at(-1), "install");
});

test("an asynchronous installer error reopens the retry path", async () => {
  const errors = [];
  const updater = createUpdateInstaller({
    publishInstalling: () => {},
    prepareForQuit: async () => {},
    setCloseAllowed: () => {},
    install: () => {},
    onError: error => errors.push(error.message),
  });
  await updater.start();
  updater.fail(Error("install failed"));
  assert.deepEqual(errors, ["install failed"]);
  assert.equal(await updater.start(), true);
});
