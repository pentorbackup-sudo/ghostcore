const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USERNAME_PATTERN = /^[a-z0-9_][a-z0-9_.]{0,30}[a-z0-9_]$/;
const REACTION_PATTERN = /^(?:❤️|😂|🔥|👍|😮|😢|🎮)$/u;

function createSocialService({ getClient, getWindow, getGameLibrary }) {
  let started = false;
  let heartbeatTimer = null;
  let heartbeatInFlight = null;
  let globalChannel = null;
  let conversationChannel = null;
  let authSubscription = null;

  function emit(type, details = {}) {
    const win = getWindow();
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
    win.webContents.send("social:event", { type, ...details });
  }

  async function rpc(name, args = {}) {
    const client = getClient();
    const { data, error } = await client.rpc(name, args);
    if (error) {
      if (error.code === "PGRST202" && /social_get_profile/i.test(error.message || "")) {
        throw new Error(
          "Die Supabase-Funktion social_get_profile() fehlt im Schema-Cache. " +
          "Führe im Projektordner „npx supabase db push“ aus. Falls die Migration schon angewendet ist, " +
          "führe im Supabase SQL Editor „NOTIFY pgrst, 'reload schema';“ aus.",
        );
      }
      throw new Error(error.message || "Supabase-Anfrage fehlgeschlagen.");
    }
    return data;
  }

  function normalizeRow(data) {
    return Array.isArray(data) ? data[0] || null : data;
  }

  function requireUsername(value) {
    if (typeof value !== "string") throw new Error("Ungültiger Discord-Benutzername.");
    const username = value.trim().toLowerCase();
    if (!USERNAME_PATTERN.test(username) || username.includes("..")) {
      throw new Error("Ungültiger Discord-Benutzername.");
    }
    return username;
  }

  function requireConversationId(value) {
    if (typeof value !== "string" || !CONVERSATION_ID_PATTERN.test(value)) {
      throw new Error("Ungültige Chat-ID.");
    }
    return value;
  }

  async function requireSession() {
    const client = getClient();
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    if (!data.session) throw new Error("Bitte verbinde zuerst dein Discord-Konto.");
    const { data: allowed, error: accessError } = await client.rpc("has_ghostcore_access");
    if (accessError) throw accessError;
    if (allowed !== true) throw new Error("Dein Discord-Konto wurde noch nicht freigeschaltet.");
    if (data.session.access_token) await client.realtime.setAuth(data.session.access_token);
    return client;
  }

  async function getProfile() {
    return normalizeRow(await rpc("social_get_profile"));
  }

  async function getPrivacy() {
    const profile = await getProfile();
    return {
      presenceHidden: profile.presence_hidden === true,
      shareGameActivity: profile.share_game_activity === true,
      readReceiptsEnabled: profile.read_receipts_enabled !== false,
    };
  }

  async function sendHeartbeat() {
    if (!started || heartbeatInFlight) return heartbeatInFlight;
    heartbeatInFlight = (async () => {
      const privacy = await getPrivacy();
      if (privacy.presenceHidden) {
        await rpc("social_stop_presence");
        emit("presence-local", {});
        return;
      }
      let gameName = null;
      if (privacy.shareGameActivity) {
        try {
          const game = await getGameLibrary().getRunningGame();
          if (game && typeof game.name === "string") gameName = game.name;
        } catch (error) {
          console.error("Ghost Core: Spielaktivität konnte nicht lokal erkannt werden:", error.message);
          emit("error", { message: "Spielstatus konnte nicht geprüft werden; dein Online-Heartbeat läuft weiter." });
        }
      }
      await rpc("social_heartbeat", { p_game_name: gameName });
      emit("presence-local", {});
    })().finally(() => {
      heartbeatInFlight = null;
    });
    return heartbeatInFlight;
  }

  function startRealtime(client) {
    if (globalChannel) return;
    globalChannel = client.channel("ghostcore-social")
      .on("postgres_changes", { event: "*", schema: "public", table: "ghostcore_friendships" },
        () => emit("connections", {}))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "ghostcore_messages" },
        () => emit("conversations", {}))
      .on("postgres_changes", { event: "*", schema: "public", table: "ghostcore_presence" },
        () => emit("presence", {}))
      .subscribe((status, error) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error("Ghost Core: soziale Echtzeitverbindung fehlgeschlagen:", error?.message || status);
          emit("error", { message: "Echtzeitverbindung unterbrochen. Die Ansichten werden weiterhin aktualisiert." });
        }
      });
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.access_token) {
        client.realtime.setAuth(session.access_token).catch(error =>
          console.error("Ghost Core: Realtime-Token konnte nicht aktualisiert werden:", error.message));
      }
    });
    authSubscription = data.subscription;
  }

  async function start() {
    const client = await requireSession();
    await getProfile();
    if (!started) {
      started = true;
      startRealtime(client);
      heartbeatTimer = setInterval(() => {
        sendHeartbeat().catch(error => {
          console.error("Ghost Core: Präsenz-Heartbeat fehlgeschlagen:", error.message);
          emit("error", { message: "Dein Online-Status konnte gerade nicht aktualisiert werden." });
        });
      }, 30000);
    }
    await sendHeartbeat();
    return { started: true };
  }

  async function stop() {
    const wasStarted = started;
    started = false;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    if (wasStarted) {
      const client = getClient();
      if (conversationChannel) {
        try {
          await client.removeChannel(conversationChannel);
        } catch (error) {
          console.error("Ghost Core: Chat-Echtzeitkanal konnte nicht beendet werden:", error.message);
        }
      }
      if (globalChannel) {
        try {
          await client.removeChannel(globalChannel);
        } catch (error) {
          console.error("Ghost Core: Echtzeitkanal konnte nicht beendet werden:", error.message);
        }
      }
    }
    conversationChannel = null;
    globalChannel = null;
    authSubscription?.unsubscribe();
    authSubscription = null;
    if (!wasStarted) return { stopped: true };
    try {
      await rpc("social_stop_presence");
    } catch (error) {
      console.error("Ghost Core: Präsenz konnte beim Beenden nicht sofort gelöscht werden:", error.message);
    }
    return { stopped: true };
  }

  async function watchConversation(conversationId) {
    requireConversationId(conversationId);
    const client = await requireSession();
    if (conversationChannel) await client.removeChannel(conversationChannel);
    conversationChannel = client.channel(`ghostcore-chat-${conversationId}`)
      .on("postgres_changes", {
        event: "INSERT", schema: "public", table: "ghostcore_messages",
        filter: `conversation_id=eq.${conversationId}`,
      }, () => emit("messages", { conversationId }))
      .on("postgres_changes", {
        event: "*", schema: "public", table: "ghostcore_reactions",
        filter: `conversation_id=eq.${conversationId}`,
      }, () => emit("reactions", { conversationId }))
      .subscribe((status, error) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error("Ghost Core: Chat-Echtzeitverbindung fehlgeschlagen:", error?.message || status);
          emit("error", { message: "Chat-Echtzeitverbindung unterbrochen." });
        }
      });
    return { watching: conversationId };
  }

  async function searchUsers(query) {
    if (typeof query !== "string" || query.trim().length < 2 || query.trim().length > 32) return [];
    await requireSession();
    return rpc("social_search_users", { p_query: query.trim() });
  }

  async function listConnections() {
    await requireSession();
    return rpc("social_list_connections");
  }

  async function sendFriendRequest(username) {
    await requireSession();
    return rpc("social_send_friend_request", { p_username: requireUsername(username) });
  }

  async function respondFriendRequest(requestId, accept) {
    if (typeof requestId !== "string" || !CONVERSATION_ID_PATTERN.test(requestId) ||
        typeof accept !== "boolean") {
      throw new Error("Ungültige Antwort auf Freundschaftsanfrage.");
    }
    await requireSession();
    return rpc("social_respond_friend_request", { p_request_id: requestId, p_accept: accept });
  }

  async function removeFriend(username) {
    await requireSession();
    return rpc("social_remove_friend", { p_username: requireUsername(username) });
  }

  async function blockUser(username) {
    await requireSession();
    return rpc("social_block_user", { p_username: requireUsername(username) });
  }

  async function unblockUser(username) {
    await requireSession();
    return rpc("social_unblock_user", { p_username: requireUsername(username) });
  }

  async function listBlocks() {
    await requireSession();
    return rpc("social_list_blocks");
  }

  async function reportUser(username, category, details) {
    const allowedCategories = new Set(["spam", "harassment", "inappropriate", "other"]);
    if (!allowedCategories.has(category) || typeof details !== "string" || details.length > 1000) {
      throw new Error("Ungültige Meldung.");
    }
    await requireSession();
    return rpc("social_report_user", {
      p_username: requireUsername(username),
      p_category: category,
      p_details: details,
    });
  }

  async function createConversation(username) {
    await requireSession();
    return rpc("social_create_direct_conversation", { p_username: requireUsername(username) });
  }

  async function listConversations() {
    await requireSession();
    return rpc("social_list_conversations");
  }

  async function listMessages(conversationId) {
    await requireSession();
    const messages = await rpc("social_list_messages", {
      p_conversation_id: requireConversationId(conversationId),
    });
    await rpc("social_mark_conversation_read", { p_conversation_id: conversationId });
    return Array.isArray(messages) ? messages.reverse() : [];
  }

  async function sendMessage(conversationId, body) {
    if (typeof body !== "string" || body.trim().length < 1 || body.length > 2000) {
      throw new Error("Nachrichten müssen zwischen 1 und 2000 Zeichen lang sein.");
    }
    await requireSession();
    return rpc("social_send_message", {
      p_conversation_id: requireConversationId(conversationId),
      p_body: body,
    });
  }

  async function toggleReaction(messageId, conversationId, emoji) {
    if (typeof messageId !== "string" || !CONVERSATION_ID_PATTERN.test(messageId) ||
        !CONVERSATION_ID_PATTERN.test(conversationId) ||
        !REACTION_PATTERN.test(emoji)) {
      throw new Error("Ungültige Emoji-Reaktion.");
    }
    await requireSession();
    return rpc("social_toggle_reaction", { p_message_id: messageId, p_emoji: emoji });
  }

  async function listFriendPresence() {
    await requireSession();
    return rpc("social_list_friend_presence");
  }

  async function updateProfile(username, displayName) {
    if (typeof displayName !== "string" || displayName.trim().length < 1 || displayName.length > 48) {
      throw new Error("Der Anzeigename muss zwischen 1 und 48 Zeichen lang sein.");
    }
    await requireSession();
    return normalizeRow(await rpc("social_update_profile", {
      p_username: requireUsername(username),
      p_display_name: displayName.trim(),
    }));
  }

  async function updatePrivacy(settings) {
    if (!settings || typeof settings !== "object" ||
        typeof settings.presenceHidden !== "boolean" ||
        typeof settings.shareGameActivity !== "boolean" ||
        typeof settings.readReceiptsEnabled !== "boolean") {
      throw new Error("Ungültige Datenschutzeinstellungen.");
    }
    await requireSession();
    await rpc("social_update_privacy", {
      p_presence_hidden: settings.presenceHidden,
      p_share_game_activity: settings.shareGameActivity,
      p_read_receipts_enabled: settings.readReceiptsEnabled,
    });
    if (started) await sendHeartbeat();
    return getPrivacy();
  }

  return {
    start,
    stop,
    watchConversation,
    getProfile,
    getPrivacy,
    updateProfile,
    updatePrivacy,
    searchUsers,
    listConnections,
    sendFriendRequest,
    respondFriendRequest,
    removeFriend,
    blockUser,
    unblockUser,
    listBlocks,
    reportUser,
    createConversation,
    listConversations,
    listMessages,
    sendMessage,
    toggleReaction,
    listFriendPresence,
  };
}

module.exports = { createSocialService };
