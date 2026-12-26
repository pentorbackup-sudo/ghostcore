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
