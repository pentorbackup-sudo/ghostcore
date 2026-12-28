const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { randomUUID } = require("node:crypto");

const MAX_SESSIONS = 100;
const MAX_POINTS = 240;
const validId = id => typeof id === "string" && id.length > 0 && id.length <= 250;
function cpuTotals() {
  return os.cpus().reduce((sum, cpu) => {
    sum.idle += cpu.times.idle;
    sum.total += Object.values(cpu.times).reduce((a, b) => a + b, 0);
    return sum;
  }, { idle: 0, total: 0 });
}
function readSystemSample(previous) {
  const current = cpuTotals(), total = current.total - previous.total, idle = current.idle - previous.idle;
  const memory = os.totalmem();
  return { current, cpu: total > 0 && idle >= 0 ? Math.max(0, Math.min(100, (1 - idle / total) * 100)) : null,
    ram: memory > 0 ? Math.max(0, Math.min(100, (1 - os.freemem() / memory) * 100)) : null };
}
function createGameDnaService({ filePath, now = Date.now, sampleSystem = readSystemSample, initialCpu = cpuTotals,
  onError = console.error }) {
  const store = { version: 1, profiles: Object.create(null) };
  let active = null, previousCpu = initialCpu(), paused = false, storageBlocked = false;
  const hardware = { cpu: os.cpus()[0]?.model || null, logicalCores: os.cpus().length || null, ramBytes: os.totalmem() || null };
  try {
    const saved = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (saved.version !== 1 || !saved.profiles || typeof saved.profiles !== "object" || Array.isArray(saved.profiles)) {
      throw new Error("Unbekanntes Game-DNA-Dateiformat.");
    }
    for (const [id, profile] of Object.entries(saved.profiles)) {
      if (!validId(id) || !profile || typeof profile !== "object") continue;
      store.profiles[id] = { notes: typeof profile.notes === "string" ? profile.notes.slice(0, 2000) : "",
        sessions: Array.isArray(profile.sessions) ? profile.sessions.filter(s => s && Number.isFinite(s.startedAt) &&
          Number.isFinite(s.endedAt) && s.endedAt >= s.startedAt).slice(0, MAX_SESSIONS) : [] };
    }
  } catch (error) {
    if (error.code !== "ENOENT") { storageBlocked = true; onError("Game DNA konnte nicht geladen werden.", error); }
  }
  function save() {
    if (storageBlocked) return false;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store), "utf8");
      fs.renameSync(tmp, filePath);
      return true;
    } catch (error) { onError("Game DNA konnte nicht gespeichert werden.", error); return false; }
  }
  function profile(id) {
    if (!validId(id)) throw new Error("Ungültige Spiel-ID.");
    return store.profiles[id] ||= { notes: "", sessions: [] };
  }
  function checkpoint() {
    if (!active || paused) return;
    const time = now(); let result;
    try { result = sampleSystem(previousCpu); }
    catch (error) { onError("Game-DNA-Messung fehlgeschlagen.", error); return; }
    previousCpu = result.current;
    const session = active.session;
    session.endedAt = Math.max(session.startedAt, time);
    const point = { at: time, cpu: null, ram: null };
    for (const key of ["cpu", "ram"]) {
      const value = result[key];
      if (!Number.isFinite(value) || value < 0 || value > 100) continue;
      point[key] = Math.round(value * 10) / 10;
      const stat = session.stats[key];
      stat.sum += point[key]; stat.count++; stat.max = Math.max(stat.max, point[key]);
    }
    session.points.push(point);
    if (session.points.length > MAX_POINTS) session.points.shift();
    save();
  }
  function finish() {
    if (!active) return;
    if (!paused) checkpoint();
    active = null;
  }
  function begin(game) {
    if (active || paused || !game || !validId(game.id)) return;
    const p = profile(game.id), time = now();
    const session = { id: randomUUID(), startedAt: time, endedAt: time, hardware: { ...hardware },
      stats: { cpu: { sum: 0, count: 0, max: 0 }, ram: { sum: 0, count: 0, max: 0 } }, points: [] };
    p.sessions.unshift(session); p.sessions.length = Math.min(p.sessions.length, MAX_SESSIONS);
    active = { game: { id: game.id, name: game.name }, session };
    previousCpu = initialCpu();
    save();
  }
  function setGame(game) {
    if (active && active.game.id === game?.id) return active.session.id;
    finish();
    if (paused) { pending = game ? { game } : null; return null; }
    begin(game);
    return active?.session.id || null;
  }
  function attachSettings(gameId, sessionId, settings) {
    if (!active || active.game.id !== gameId || active.session.id !== sessionId || !settings) return;
    active.session.settings = summarizeSettings(settings); save();
  }
  let pending = null;
  function suspend() {
    if (paused) return;
    pending = active ? { game: active.game, settings: active.session.settings } : null;
    finish(); paused = true;
  }
  function resume() {
    if (!paused) return;
    paused = false; const saved = pending; pending = null;
    if (saved) { begin(saved.game); if (active && saved.settings) { active.session.settings = saved.settings; save(); } }
  }
  function getProfile(id) {
    if (storageBlocked) throw new Error("Die Game-DNA-Datei konnte nicht gelesen werden. Sie wurde zum Schutz vorhandener Daten nicht überschrieben.");
    const p = profile(id);
    return { notes: p.notes, hardware, sessions: p.sessions.map(s => ({ ...s, active: active?.session.id === s.id,
      durationMs: Math.max(0, s.endedAt - s.startedAt) })) };
  }
  function saveNotes(id, notes) {
    if (typeof notes !== "string" || notes.length > 2000) throw new Error("Notizen dürfen höchstens 2000 Zeichen enthalten.");
    const p = profile(id), previous = p.notes; p.notes = notes;
    if (!save()) { p.notes = previous; throw new Error("Notizen konnten nicht gespeichert werden."); }
    return getProfile(id);
  }
  return { setGame, attachSettings, checkpoint, suspend, resume, stop: finish, getProfile, saveNotes };
}
function summarizeSettings(settings) {
  return { priorityEnabled: settings.priorityEnabled === true, priority: settings.priority === "AboveNormal" ? "AboveNormal" : "Normal",
    fullscreenOptimization: settings.fullscreenOptimization === true,
    backgroundCount: Array.isArray(settings.backgroundPrograms) ? settings.backgroundPrograms.length : 0,
    restoreBackgroundPrograms: settings.restoreBackgroundPrograms === true };
}
module.exports = { createGameDnaService, readSystemSample, summarizeSettings };
