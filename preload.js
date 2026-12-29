const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("ghostPlaytime",{
  getSnapshot:()=>ipcRenderer.invoke("playtime:snapshot"),
});
contextBridge.exposeInMainWorld("ghostGameDna", {
  get: gameId => ipcRenderer.invoke("dna:get", gameId),
  saveNotes: (gameId, notes) => ipcRenderer.invoke("dna:notes", gameId, notes),
});

contextBridge.exposeInMainWorld("ghostNotificationsNative", {
  show: notification => ipcRenderer.send("notifications:show",notification),
  onOpen: callback => {
    const listener=(_event,target)=>callback(target);
    ipcRenderer.on("notifications:open",listener);
    return ()=>ipcRenderer.removeListener("notifications:open",listener);
  },
});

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
  getDashboardState: () => ipcRenderer.invoke("system:dashboard-state"),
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
  recent: () => ipcRenderer.invoke("games:recent"),
  getIcon: gameId => ipcRenderer.invoke("games:icon", gameId),
  getArtwork: gameId => ipcRenderer.invoke("games:artwork", gameId),
  add: () => ipcRenderer.invoke("games:add"),
  remove: gameId => ipcRenderer.invoke("games:remove", gameId),
  getSettings: gameId => ipcRenderer.invoke("games:settings", gameId),
  selectGamePath: () => ipcRenderer.invoke("games:select-game-path"),
  selectArtwork: () => ipcRenderer.invoke("games:select-artwork"),
  saveDetails: (gameId, details) => ipcRenderer.invoke("games:save-details", gameId, details),
  getHiddenCount: () => ipcRenderer.invoke("games:hidden-count"),
  restoreHidden: () => ipcRenderer.invoke("games:restore-hidden"),
  saveSettings: (gameId, settings) => ipcRenderer.invoke("games:save-settings", gameId, settings),
  resetSettings: gameId => ipcRenderer.invoke("games:reset-settings", gameId),
  getBackgroundOptions: () => ipcRenderer.invoke("games:background-options"),
  launch: gameId => ipcRenderer.invoke("games:launch", gameId),
});

contextBridge.exposeInMainWorld("ghostGameMode", {
  getState: () => ipcRenderer.invoke("gamemode:state"),
  getMetrics: () => ipcRenderer.invoke("gamemode:metrics"),
  enable: () => ipcRenderer.invoke("gamemode:enable"),
  disable: () => ipcRenderer.invoke("gamemode:disable"),
  setProfile: profileId => ipcRenderer.invoke("gamemode:set-profile", profileId),
  setOption: (optionId, enabled) => ipcRenderer.invoke("gamemode:set-option", optionId, enabled),
  setAutoActivate: enabled => ipcRenderer.invoke("gamemode:set-auto", enabled),
  addGame: (gameId, profile) => ipcRenderer.invoke("gamemode:add-game", gameId, profile),
  removeGame: gameId => ipcRenderer.invoke("gamemode:remove-game", gameId),
  setGameProfile: (gameId, profile) => ipcRenderer.invoke("gamemode:set-game-profile", gameId, profile),
  setGameAutoDetect: (gameId, enabled) => ipcRenderer.invoke("gamemode:set-game-auto", gameId, enabled),
  releaseRam: () => ipcRenderer.invoke("gamemode:release-ram"),
  confirmGame: (exePath, name) => ipcRenderer.invoke("gamemode:confirm-game", exePath, name),
  pickGameExe: () => ipcRenderer.invoke("gamemode:pick-game-exe"),
  ignoreProcess: (exePath, name) => ipcRenderer.invoke("gamemode:ignore-process", exePath, name),
  clearIgnored: () => ipcRenderer.invoke("gamemode:clear-ignored"),
  requestElevation: () => ipcRenderer.invoke("gamemode:request-elevation"),
  onState: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("gamemode:state", listener);
    return () => ipcRenderer.removeListener("gamemode:state", listener);
  },
});

contextBridge.exposeInMainWorld("ghostSocial", {
  start: () => ipcRenderer.invoke("social:start"),
  stop: () => ipcRenderer.invoke("social:stop"),
  getProfile: () => ipcRenderer.invoke("social:profile"),
  getPrivacy: () => ipcRenderer.invoke("social:privacy"),
  updateProfile: (username, displayName) => ipcRenderer.invoke("social:update-profile", username, displayName),
  updatePrivacy: settings => ipcRenderer.invoke("social:update-privacy", settings),
  updatePresenceStatus: status => ipcRenderer.invoke("social:update-presence-status", status),
  searchUsers: query => ipcRenderer.invoke("social:search-users", query),
  listConnections: () => ipcRenderer.invoke("social:list-connections"),
  sendFriendRequest: username => ipcRenderer.invoke("social:send-friend-request", username),
  respondFriendRequest: (requestId, accept) => ipcRenderer.invoke("social:respond-friend-request", requestId, accept),
  cancelFriendRequest: requestId => ipcRenderer.invoke("social:cancel-friend-request", requestId),
  removeFriend: username => ipcRenderer.invoke("social:remove-friend", username),
  blockUser: username => ipcRenderer.invoke("social:block-user", username),
  unblockUser: username => ipcRenderer.invoke("social:unblock-user", username),
  listBlocks: () => ipcRenderer.invoke("social:list-blocks"),
  reportUser: (username, category, details) => ipcRenderer.invoke("social:report-user", username, category, details),
  createConversation: username => ipcRenderer.invoke("social:create-conversation", username),
  listConversations: () => ipcRenderer.invoke("social:list-conversations"),
  watchConversation: conversationId => ipcRenderer.invoke("social:watch-conversation", conversationId),
  listMessages: (conversationId, markRead = false) => ipcRenderer.invoke("social:list-messages", conversationId, markRead),
  sendMessage: (conversationId, body) => ipcRenderer.invoke("social:send-message", conversationId, body),
  sendImage: conversationId => ipcRenderer.invoke("social:send-image", conversationId),
  sendImageData: (conversationId, bytes, name) =>
    ipcRenderer.invoke("social:send-image-data", conversationId, bytes, name),
  saveImage: (bytes, name) => ipcRenderer.invoke("social:save-image", bytes, name),
  getCurrentGame: () => ipcRenderer.invoke("social:current-game"),
  inviteToGame: username => ipcRenderer.invoke("social:invite-game", username),
  toggleReaction: (messageId, conversationId, emoji) =>
    ipcRenderer.invoke("social:toggle-reaction", messageId, conversationId, emoji),
  listPresence: () => ipcRenderer.invoke("social:list-presence"),
  onEvent: callback => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("social:event", listener);
    return () => ipcRenderer.removeListener("social:event", listener);
  },
});

contextBridge.exposeInMainWorld("ghostTweaks", {
  list: () => ipcRenderer.invoke("tweaks:list"),
  apply: ids => ipcRenderer.invoke("tweaks:apply", ids),
  restore: ids => ipcRenderer.invoke("tweaks:restore", ids),
  listSnapshots: () => ipcRenderer.invoke("tweaks:snapshots:list"),
  createSnapshot: () => ipcRenderer.invoke("tweaks:snapshots:create"),
  restoreSnapshot: id => ipcRenderer.invoke("tweaks:snapshots:restore", id),
  deleteSnapshot: id => ipcRenderer.invoke("tweaks:snapshots:delete", id),
});

contextBridge.exposeInMainWorld("ghostGpu", {
  hardware: () => ipcRenderer.invoke("gpu:hardware"),
  profile: id => ipcRenderer.invoke("gpu:profile", id),
  apply: (id, preference) => ipcRenderer.invoke("gpu:apply", id, preference),
  restore: id => ipcRenderer.invoke("gpu:restore", id),
});

contextBridge.exposeInMainWorld("ghostWindowsManagement", {
  scanServices: () => ipcRenderer.invoke("windows-management:services-scan"),
  setServiceMode: (id, mode) => ipcRenderer.invoke("windows-management:service-mode", id, mode),
  setServiceState: (id, action) => ipcRenderer.invoke("windows-management:service-state", id, action),
  restoreService: id => ipcRenderer.invoke("windows-management:service-restore", id),
  scanStartup: () => ipcRenderer.invoke("windows-management:startup-scan"),
  setStartupEnabled: (id, enabled) => ipcRenderer.invoke("windows-management:startup-enabled", id, enabled),
  scanDebloat: () => ipcRenderer.invoke("windows-management:debloat-scan"),
  removeDebloatApp: (id, scope) => ipcRenderer.invoke("windows-management:debloat-remove", id, scope),
});

contextBridge.exposeInMainWorld("ghostDrivers", {
  scan: () => ipcRenderer.invoke("drivers:scan"),
  download: (scanId, updateIds) => ipcRenderer.invoke("drivers:download", scanId, updateIds),
});

contextBridge.exposeInMainWorld("ghostCleanup", {
  scan: () => ipcRenderer.invoke("cleanup:scan"),
  deleteSelected: (scanId, categoryIds) =>
    ipcRenderer.invoke("cleanup:delete", scanId, categoryIds),
});

contextBridge.exposeInMainWorld("ghostNetwork", {
  scan: () => ipcRenderer.invoke("network:scan"),
  runTests: () => ipcRenderer.invoke("network:tests"),
  probe: () => ipcRenderer.invoke("network:probe"),
  flushDnsCache: () => ipcRenderer.invoke("network:flush-dns-cache"),
  getHistory: () => ipcRenderer.invoke("network:history"),
  getDnsPresets: () => ipcRenderer.invoke("network:dns-presets"),
  getChangeState: () => ipcRenderer.invoke("network:change-state"),
  applyChange: input => ipcRenderer.invoke("network:apply-change", input),
  confirmChange: changeId => ipcRenderer.invoke("network:confirm-change", changeId),
  restoreChange: changeId => ipcRenderer.invoke("network:restore-change", changeId),
});
