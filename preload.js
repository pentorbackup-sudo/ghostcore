const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ghostWindow", {
  minimize: () => ipcRenderer.send("win:minimize"),
  toggleMaximize: () => ipcRenderer.send("win:toggle-maximize"),
  close: () => ipcRenderer.send("win:close"),
});

contextBridge.exposeInMainWorld("ghostAuth", {
  connectDiscord: () => ipcRenderer.invoke("discord:connect"),
  getDiscordProfile: () => ipcRenderer.invoke("discord:get-profile"),
  disconnectDiscord: () => ipcRenderer.invoke("discord:disconnect"),
  cancelDiscord: () => ipcRenderer.send("discord:cancel"),
});

contextBridge.exposeInMainWorld("ghostSystem", {
  scanSystem: () => ipcRenderer.invoke("system:scan"),
  onScanProgress: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("system:scan-progress", listener);
    return () => ipcRenderer.removeListener("system:scan-progress", listener);
  },
});

contextBridge.exposeInMainWorld("ghostUpdater", {
  getState: () => ipcRenderer.invoke("updater:get-state"),
  retry: () => ipcRenderer.send("updater:retry"),
  install: () => ipcRenderer.send("updater:install"),
  quit: () => ipcRenderer.send("updater:quit"),
  onState: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("updater:state", listener);
    return () => ipcRenderer.removeListener("updater:state", listener);
  },
});

contextBridge.exposeInMainWorld("ghostGames", {
  list: () => ipcRenderer.invoke("games:list"),
  add: () => ipcRenderer.invoke("games:add"),
  remove: gameId => ipcRenderer.invoke("games:remove", gameId),
  getSettings: gameId => ipcRenderer.invoke("games:settings", gameId),
  saveSettings: (gameId, settings) => ipcRenderer.invoke("games:save-settings", gameId, settings),
  resetSettings: gameId => ipcRenderer.invoke("games:reset-settings", gameId),
  getBackgroundOptions: () => ipcRenderer.invoke("games:background-options"),
  launch: gameId => ipcRenderer.invoke("games:launch", gameId),
});
