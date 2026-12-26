const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require("electron");
const { createClient } = require("@supabase/supabase-js");
const WebSocket = require("ws");
const { autoUpdater } = require("electron-updater");
const fs = require("fs");
const http = require("http");
const path = require("path");

const OAUTH_PORT = 43821;
const REDIRECT_URI = `http://127.0.0.1:${OAUTH_PORT}/oauth/callback`;
const UNAUTHORIZED_MESSAGE = "Dein Discord-Konto wurde noch nicht freigeschaltet. Bitte wende dich an den Administrator.";
const DISCORD_USER_ID_PATTERN = /^\d{17,20}$/;
const pendingAuthorizations = new Map();
let supabase;
let mainWindow;

function readSupabaseConfig() {
  const file = path.join(__dirname, "supabase-config.json");
  let local = {};
  try { local = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return {
    url: process.env.GHOSTCORE_SUPABASE_URL || local.url || "",
    key: process.env.GHOSTCORE_SUPABASE_KEY || local.publishableKey || "",
  };
}

function readSecureValues(filePath) {
  let encrypted;
  try {
    encrypted = fs.readFileSync(filePath);
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw error;
  }

  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows kann die Supabase-Sitzung nicht sicher entschlüsseln.");
  }

  let values;
  try {
    values = JSON.parse(safeStorage.decryptString(encrypted));
  } catch (error) {
    throw new Error(`Die gespeicherte Supabase-Sitzung ist ungültig: ${error.message}`);
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw new Error("Die gespeicherte Supabase-Sitzung hat ein ungültiges Format.");
  }
  return values;
}

function createSecureStorage() {
  const filePath = path.join(app.getPath("userData"), "supabase-session.bin");
  const writeValues = (values) => {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Windows kann die Supabase-Sitzung nicht sicher verschlüsseln.");
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, safeStorage.encryptString(JSON.stringify(values)));
  };

  return {
    getItem(key) {
      const values = readSecureValues(filePath);
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null;
    },
    setItem(key, value) {
      const values = readSecureValues(filePath);
      values[key] = value;
      writeValues(values);
    },
    removeItem(key) {
      const values = readSecureValues(filePath);
      delete values[key];
      if (Object.keys(values).length > 0) {
        writeValues(values);
        return;
      }
      try {
        fs.unlinkSync(filePath);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    },
  };
}

function getSupabase() {
  if (supabase) return supabase;
  const config = readSupabaseConfig();
  if (!config.url || !config.key) {
    throw new Error("Supabase ist noch nicht konfiguriert. Trage Projekt-URL und Publishable Key in supabase-config.json ein.");
  }
  supabase = createClient(config.url, config.key, {
    auth: { storage: createSecureStorage(), persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "pkce" },
    realtime: { transport: WebSocket },
  });
  return supabase;
}

function createWindow() {
  const win = mainWindow = new BrowserWindow({
    width: 1280, height: 820, minWidth: 1100, minHeight: 700,
    frame: false, backgroundColor: "#07060b", title: "Ghost Core", show: false,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, "app", "index.html"));
  win.once("ready-to-show", () => win.show());
  win.webContents.once("destroyed", () => cancelAuthorization(win.webContents.id));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  win.on("closed", () => { if (mainWindow === win) mainWindow = null; });
}

function configureAutoUpdates() {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_DIR) return;
  const configPath = path.join(process.resourcesPath, "app-update.yml");
  if (!fs.existsSync(configPath)) return;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("error", error => console.error("Ghost Core updater:", error.message));
  autoUpdater.on("update-available", async info => {
    if (!mainWindow) return;
    const choice = await dialog.showMessageBox(mainWindow, {
      type: "info",
      title: "Ghost Core-Update verfügbar",
      message: `Version ${info.version} ist verfügbar. Jetzt herunterladen?`,
      buttons: ["Herunterladen", "Später"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (choice.response === 0) {
      try { await autoUpdater.downloadUpdate(); }
      catch (error) { console.error("Ghost Core update download:", error.message); }
    }
  });
  autoUpdater.on("update-downloaded", async info => {
    if (!mainWindow) return;
    const choice = await dialog.showMessageBox(mainWindow, {
      type: "info",
      title: "Update bereit",
      message: `Ghost Core ${info.version} wurde geladen. Jetzt neu starten und installieren?`,
      buttons: ["Jetzt neu starten", "Später"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (choice.response === 0) autoUpdater.quitAndInstall();
  });

  setTimeout(() => autoUpdater.checkForUpdates().catch(error => {
    console.error("Ghost Core update check:", error.message);
  }), 10000);
}

function respond(response, status, title, message) {
  response.writeHead(status, { "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", Connection: "close", "Content-Type": "text/html; charset=utf-8", "X-Content-Type-Options": "nosniff" });
  response.end(`<!doctype html><html lang="de"><meta charset="utf-8"><title>Ghost Core</title><body style="background:#101014;color:#eee;font:16px Segoe UI,sans-serif;text-align:center;padding:12vh 20px"><h2>${title}</h2><p>${message}</p></body></html>`);
}

function waitForCode(server, signal) {
  let onRequest;
  let cancel;
  const promise = new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, code) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      server.off("request", onRequest);
      signal.removeEventListener("abort", onAbort);
      error ? reject(error) : resolve(code);
    };
    onRequest = (request, response) => {
      const url = new URL(request.url, REDIRECT_URI);
      if (request.method !== "GET" || request.headers.host !== `127.0.0.1:${OAUTH_PORT}` || url.pathname !== "/oauth/callback") {
        respond(response, 404, "Nicht gefunden", "Kehre zu Ghost Core zurück.");
        return;
      }
      const error = url.searchParams.get("error_description") || url.searchParams.get("error");
      if (error) {
        respond(response, 400, "Anmeldung fehlgeschlagen", "Discord oder Supabase hat die Anmeldung abgelehnt.");
        finish(new Error(error));
        return;
      }
      const code = url.searchParams.get("code");
      if (!code) {
        respond(response, 400, "Anmeldung fehlgeschlagen", "Supabase hat keinen Anmeldecode zurückgegeben.");
        finish(new Error("Supabase hat keinen Anmeldecode zurückgegeben."));
        return;
      }
      respond(response, 200, "Ghost Core verbunden", "Du kannst zu Ghost Core zurückkehren.");
      finish(null, code);
    };
    const onAbort = () => finish(new Error("Anmeldung abgebrochen."));
    cancel = onAbort;
    const timeout = setTimeout(() => finish(new Error("Zeitüberschreitung bei der Anmeldung.")), 3 * 60 * 1000);
    server.on("request", onRequest);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return { promise, cancel: () => cancel?.() };
}

function cancelAuthorization(senderId) { pendingAuthorizations.get(senderId)?.abort(); }

async function connectDiscord(sender) {
  const client = getSupabase();
  if (pendingAuthorizations.has(sender.id)) throw new Error("Eine Anmeldung läuft bereits.");
  const controller = new AbortController();
  pendingAuthorizations.set(sender.id, controller);
  const server = http.createServer();
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(OAUTH_PORT, "127.0.0.1", () => { server.off("error", reject); resolve(); });
    });
    const callback = waitForCode(server, controller.signal);
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "discord",
      options: { redirectTo: REDIRECT_URI, scopes: "identify", skipBrowserRedirect: true },
    });
    if (error) throw error;
    await shell.openExternal(data.url);
    const code = await callback.promise;
    const { data: sessionData, error: exchangeError } = await client.auth.exchangeCodeForSession(code);
    if (exchangeError) throw exchangeError;
    if (!sessionData?.user) throw new Error("Supabase hat keine angemeldete Discord-Sitzung zurückgegeben.");
    const discordId = await requireGhostCoreAccess(client, sessionData.user);
    return await syncProfile(client, sessionData.user, discordId);
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
    pendingAuthorizations.delete(sender.id);
  }
}

function getDiscordIdentity(user) {
  return Array.isArray(user?.identities)
    ? user.identities.find(identity => identity.provider === "discord")
    : null;
}

async function rejectSession(client, message) {
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) {
    throw new Error(`${message} Die lokale Sitzung konnte nicht gelöscht werden: ${error.message}`);
  }
  throw new Error(message);
}

async function requireGhostCoreAccess(client, user) {
  const identity = getDiscordIdentity(user);
  const discordId = identity?.identity_data?.provider_id;
  if (typeof discordId !== "string" || !DISCORD_USER_ID_PATTERN.test(discordId)) {
    return rejectSession(client, UNAUTHORIZED_MESSAGE);
  }

  const { data, error } = await client.rpc("has_ghostcore_access");
  if (error) {
    return rejectSession(
      client,
      `Die Freischaltung konnte nicht geprüft werden. Bitte wende dich an den Administrator. (${error.message})`,
    );
  }
  if (data !== true) return rejectSession(client, UNAUTHORIZED_MESSAGE);
  return discordId;
}

async function syncProfile(client, user, discordId) {
  const identity = getDiscordIdentity(user);
  const info = identity?.identity_data || user.user_metadata || {};
  const username = info.user_name || info.username || user.email?.split("@")[0] || "Discord-Nutzer";
  const displayName = info.full_name || info.global_name || info.name || username;
  const avatarUrl = info.avatar_url || info.picture || null;
  const { error: profileError } = await client.from("profiles").upsert({
    id: user.id, username, display_name: displayName, avatar_url: avatarUrl,
    updated_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (profileError) throw profileError;
  const { data: linked, error: lookupError } = await client.from("linked_accounts")
    .select("id").eq("user_id", user.id).eq("provider", "discord").maybeSingle();
  if (lookupError) throw lookupError;
  if (!linked) {
    const { error: linkError } = await client.from("linked_accounts").insert({
      user_id: user.id, provider: "discord", provider_user_id: discordId, provider_username: username,
    });
    if (linkError) throw linkError;
  }
  return { id: discordId, username, displayName, avatarUrl };
}

async function currentProfile() {
  const client = getSupabase();
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  const user = data.session?.user;
  if (!user) return null;
  const discordId = await requireGhostCoreAccess(client, user);
  return syncProfile(client, user, discordId);
}

ipcMain.handle("discord:connect", event => connectDiscord(event.sender));
ipcMain.handle("discord:get-profile", () => currentProfile());
ipcMain.handle("discord:disconnect", async event => {
  cancelAuthorization(event.sender.id);
  const { error } = await getSupabase().auth.signOut();
  if (error) throw error;
});
ipcMain.on("discord:cancel", event => cancelAuthorization(event.sender.id));

ipcMain.on("win:minimize", event => BrowserWindow.fromWebContents(event.sender)?.minimize());
ipcMain.on("win:toggle-maximize", event => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  win.isMaximized() ? win.unmaximize() : win.maximize();
});
ipcMain.on("win:close", event => BrowserWindow.fromWebContents(event.sender)?.close());

app.whenReady().then(() => {
  createWindow();
  configureAutoUpdates();
});
app.on("window-all-closed", () => app.quit());
