const test = require("node:test");
const assert = require("node:assert/strict");
const { getAutoActivationTargets } = require("./game-mode-service");

test("automatic activation includes recognized library games without manual selection", () => {
  const game = {
    id: "steam:123",
    selected: false,
    autoDetect: true,
    pid: 1234,
    exePath: "C:\\Games\\Example\\game.exe",
    startedAt: "2026-01-01T00:00:00.000Z",
  };

  assert.deepEqual(getAutoActivationTargets([game]), [game]);
});

test("automatic activation excludes opt-outs and targets without a process or executable", () => {
  const games = [
    { autoDetect: false, pid: 1, exePath: "C:\\Games\\Disabled.exe" },
    { autoDetect: true, pid: null, exePath: "C:\\Games\\NoPid.exe" },
    { autoDetect: true, pid: 2, exePath: "" },
  ];

  assert.deepEqual(getAutoActivationTargets(games), []);
});

test("when several games are running, the earliest started game is chosen first", () => {
  const later = { autoDetect: true, pid: 2, exePath: "C:\\Games\\Later.exe", startedAt: "2026-01-02T00:00:00.000Z" };
  const earlier = { autoDetect: true, pid: 1, exePath: "C:\\Games\\Earlier.exe", startedAt: "2026-01-01T00:00:00.000Z" };

  assert.deepEqual(getAutoActivationTargets([later, earlier]), [earlier, later]);
});
