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
