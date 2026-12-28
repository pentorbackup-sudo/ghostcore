const test = require("node:test");
const assert = require("node:assert/strict");
const { createSocialService } = require("./social-service");

function createPresenceFixture() {
  const profile = { presence_hidden: false, presence_status: "online", share_game_activity: true };
  const calls = [];
  const events = [];
  let game = null;
  let profileGate = null;
  const channel = { on() { return this; }, subscribe() { return this; } };
  const client = {
    auth: {
      async getSession() { return { data: { session: { access_token: "test" } } }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    },
    realtime: { async setAuth() {} },
    channel() { return channel; },
    async removeChannel() {},
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === "has_ghostcore_access") return { data: true };
      if (name === "social_get_profile") {
        const snapshot = { ...profile };
        if (profileGate) await profileGate;
        return { data: [snapshot] };
      }
      if (name === "social_update_presence_status") {
        profile.presence_status = args.p_status;
        if (args.p_status !== "offline") profile.presence_hidden = false;
        return { data: args.p_status };
      }
      return { data: true };
    },
  };
  const service = createSocialService({
    getClient: () => client,
    getWindow: () => ({ isDestroyed: () => false, webContents: {
      isDestroyed: () => false, send: (_channel, event) => events.push(event),
    } }),
    getDetectedGame: () => game,
    getGameLibrary: () => { throw Error("Unexpected full game scan"); },
  });
  return { service, profile, calls, events,
    setGame(value) { game = value; }, setGate(value) { profileGate = value; } };
}

test("game changes publish immediately and offline stops sharing", async () => {
  const fixture = createPresenceFixture();
  const { service, calls, events } = fixture;
  try {
    await service.start();
    fixture.setGame({ name: "Rocket League" });
    await service.notifyGameChanged();
    assert.equal(calls.filter(call => call.name === "social_heartbeat").at(-1).args.p_game_name, "Rocket League");
    assert.ok(events.some(event => event.type === "game-activity"));
    await service.updatePresenceStatus("dnd");
    assert.equal(calls.filter(call => call.name === "social_heartbeat").at(-1).args.p_game_name, "Rocket League");
    await service.updatePresenceStatus("offline");
    assert.equal(calls.at(-1).name, "social_stop_presence");
    await service.updatePresenceStatus("online");
    assert.equal(calls.filter(call => call.name === "social_heartbeat").at(-1).args.p_game_name, "Rocket League");
    fixture.setGame(null);
    await service.notifyGameChanged();
    assert.equal(calls.filter(call => call.name === "social_heartbeat").at(-1).args.p_game_name, null);
  } finally { await service.stop(); }
});

test("private activity stays private and queued status changes win", async () => {
  const fixture = createPresenceFixture();
  const { service, profile, calls } = fixture;
  let release;
  try {
    profile.share_game_activity = false;
    fixture.setGame({ name: "Rocket League" });
    await service.start();
    assert.equal(calls.filter(call => call.name === "social_heartbeat").at(-1).args.p_game_name, null);
    fixture.setGate(new Promise(resolve => { release = resolve; }));
    const heartbeat = service.notifyGameChanged();
    const change = service.updatePresenceStatus("offline");
    await Promise.resolve();
    fixture.setGate(null);
    release();
    await Promise.all([heartbeat, change]);
    assert.equal(calls.at(-1).name, "social_stop_presence");
  } finally { release?.(); await service.stop(); }
});
