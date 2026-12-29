const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const CONVERSATION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USERNAME_PATTERN = /^[a-z0-9_][a-z0-9_.]{0,30}[a-z0-9_]$/;
const PRESENCE_STATUSES = new Set(["online", "offline", "dnd"]);
const CHAT_IMAGE_BUCKET = "ghostcore-chat-images";
const CHAT_IMAGE_LIMIT = 50 * 1024 * 1024;
const { reactions: SOCIAL_REACTIONS } = require("./app/social-emojis");
const REACTION_EMOJIS = new Set(SOCIAL_REACTIONS);

function createSocialService({ getClient, getWindow, getGameLibrary, getDetectedGame = null }) {
  let started = false;
  let heartbeatTimer = null;
  let heartbeatInFlight = null;
  let heartbeatRequested = false;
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
      if (error.code === "PGRST202") {
        throw new Error(
          `Die Supabase-Funktion ${name}() fehlt im Schema-Cache. ` +
          "Führe im Projektordner „npx supabase db push“ aus und " +
          "lade anschließend in Supabase „NOTIFY pgrst, 'reload schema';“.",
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

  function sendHeartbeat() {
    if (!started) return Promise.resolve();
    heartbeatRequested = true;
    if (heartbeatInFlight) return heartbeatInFlight;
    heartbeatInFlight = (async () => {
      do {
        heartbeatRequested = false;
        const profile = await getProfile();
        if (!started) return;
        if (!profile) throw new Error("Dein Ghost-Core-Profil konnte nicht geladen werden.");
        if (profile.presence_hidden === true || profile.presence_status === "offline") {
          await rpc("social_stop_presence");
          continue;
        }
        let gameName = null;
        if (profile.share_game_activity === true) {
          try {
            const game = await getCurrentGame();
            if (game && typeof game.name === "string") gameName = game.name;
          } catch (error) {
            console.error("Ghost Core: Spielaktivität konnte nicht lokal erkannt werden:", error.message);
          }
        }
        if (started) await rpc("social_heartbeat", { p_game_name: gameName });
      } while (started && heartbeatRequested);
    })().finally(() => {
      heartbeatInFlight = null;
    });
    return heartbeatInFlight;
  }

  function notifyGameChanged() {
    if (!started) return Promise.resolve();
    emit("game-activity", {});
    return sendHeartbeat().catch(error =>
      console.error("Ghost Core: Spielstatus konnte nicht synchronisiert werden:", error.message));
  }

  function startRealtime(client) {
    if (globalChannel) return;
    globalChannel = client.channel("ghostcore-social")
      .on("postgres_changes", { event: "*", schema: "public", table: "ghostcore_friendships" },
        () => emit("connections", {}))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "ghostcore_messages" },
        payload => {
          emit("conversations", {});
          const message=payload.new;
          if(!message?.id||!message.conversation_id||!message.sender_id) return;
          void client.auth.getSession().then(({data})=>{
            if(data.session?.user?.id&&message.sender_id!==data.session.user.id){
              emit("message-received",{messageId:message.id,conversationId:message.conversation_id,createdAt:message.created_at});
            }
          }).catch(()=>{});
        })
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
      }, 25000);
    }
    await sendHeartbeat();
    return { started: true };
  }

  async function stop() {
    const wasStarted = started;
    started = false;
    heartbeatRequested = false;
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    if (heartbeatInFlight) {
      try { await heartbeatInFlight; } catch {}
    }
    if (wasStarted) {
      try { await rpc("social_stop_presence"); }
      catch (error) {
        console.error("Ghost Core: Präsenz konnte beim Beenden nicht sofort gelöscht werden:", error.message);
      }
    }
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
    if (typeof query !== "string" || query.trim().length < 2 || query.trim().length > 48) return [];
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

  async function cancelFriendRequest(requestId) {
    if (typeof requestId !== "string" || !CONVERSATION_ID_PATTERN.test(requestId)) {
      throw new Error("Ungültige Freundschaftsanfrage.");
    }
    await requireSession();
    return rpc("social_cancel_friend_request", { p_request_id: requestId });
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

  async function listMessages(conversationId, markRead = false) {
    await requireSession();
    const messages = await rpc("social_list_messages", {
      p_conversation_id: requireConversationId(conversationId),
    });
    if (markRead === true) await rpc("social_mark_conversation_read", { p_conversation_id: conversationId });
    if (!Array.isArray(messages)) return [];
    const client = getClient();
    const orderedMessages = messages.reverse();
    const attachments = orderedMessages.filter(message => message.attachment_path);
    if (attachments.length) {
      try {
        const { data, error } = await client.storage.from(CHAT_IMAGE_BUCKET)
          .createSignedUrls(attachments.map(message => message.attachment_path), 3600);
        if (error) throw error;
        const links = new Map((data || []).filter(Boolean).map(item =>
          [item.path, item.signedUrl || item.signedURL || null]));
        attachments.forEach(message => {
          message.attachment_url = links.get(message.attachment_path) || null;
          message.attachment_unavailable = !message.attachment_url;
        });
      } catch {
        attachments.forEach(message => { message.attachment_unavailable = true; });
      }
    }
    return orderedMessages;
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

  async function sendImage(conversationId, filePath) {
    requireConversationId(conversationId);
    if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
      throw new Error("Ungültige Bilddatei.");
    }
    const stats = await fs.promises.stat(filePath);
    if (!stats.isFile() || stats.size < 1 || stats.size > CHAT_IMAGE_LIMIT) {
      throw new Error("Bilder müssen größer als 0 Byte und höchstens 50 MB groß sein.");
    }
    const buffer = await fs.promises.readFile(filePath);
    return sendImageData(conversationId, buffer, path.basename(filePath));
  }

  async function sendImageData(conversationId, bytes, originalName) {
    const id = requireConversationId(conversationId);
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > CHAT_IMAGE_LIMIT) {
      throw new Error("Bilder müssen größer als 0 Byte und höchstens 50 MB groß sein.");
    }
    const buffer = Buffer.from(bytes);
    const imageTypes = [
      {
        mime: "image/png",
        extension: "png",
        matches: data => data.length >= 8 &&
          data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      },
      { mime: "image/jpeg", extension: "jpg", matches: data => data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff },
      { mime: "image/gif", extension: "gif", matches: data => data.length >= 6 && ["GIF87a", "GIF89a"].includes(data.subarray(0, 6).toString("ascii")) },
      { mime: "image/webp", extension: "webp", matches: data => data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP" },
    ];
    const imageType = imageTypes.find(type => type.matches(buffer));
    if (!imageType) throw new Error("Nur gültige PNG-, JPEG-, GIF- oder WebP-Bilder können angehängt werden.");

    const client = await requireSession();
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    const userId = sessionData.session?.user?.id;
    if (typeof userId !== "string") throw new Error("Bitte verbinde zuerst dein Discord-Konto.");

    const rawName = path.win32.basename(path.basename(String(originalName || ""))).replace(/[\u0000-\u001f\u007f]/g, "").trim();
    const fileName = Array.from(rawName || `bild.${imageType.extension}`).slice(0, 128).join("");
    const objectPath = `${id}/${userId}/${crypto.randomUUID()}.${imageType.extension}`;
    const { error: uploadError } = await client.storage.from(CHAT_IMAGE_BUCKET).upload(objectPath, buffer, {
      contentType: imageType.mime,
      cacheControl: "3600",
      upsert: false,
    });
    if (uploadError) {
      if (/bucket.*not found|not found.*bucket/i.test(uploadError.message || "")) {
        throw new Error("Der Supabase-Bildspeicher fehlt. Prüfe, ob die Migration 202612270005_presence_images.sql im verwendeten Projekt angewendet wurde.");
      }
      throw new Error(uploadError.message || "Bild konnte nicht hochgeladen werden.");
    }

    try {
      await rpc("social_send_image_message", {
        p_conversation_id: id,
        p_attachment_path: objectPath,
        p_attachment_name: fileName,
        p_attachment_mime: imageType.mime,
      });
    } catch (error) {
      const { error: removeError } = await client.storage.from(CHAT_IMAGE_BUCKET).remove([objectPath]);
      if (removeError) {
        console.error("Ghost Core: nicht verwendeter Chat-Bildanhang konnte nicht entfernt werden:", removeError.message);
      }
      throw error;
    }
    return { sent: true, fileName };
  }

  async function getCurrentGame() {
    const detected = getDetectedGame?.();
    const game = detected === undefined ? await getGameLibrary().getRunningGame() : detected;
    return game && typeof game.name === "string" ? { name: game.name } : null;
  }

  async function inviteToGame(username) {
    const safeUsername = requireUsername(username);
    await requireSession();
    const game = await getCurrentGame();
    if (!game) throw new Error("Es wurde gerade kein Spiel erkannt, zu dem du einladen kannst.");
    const created = await createConversation(safeUsername);
    const row = normalizeRow(created);
    const conversationId = typeof created === "string" ? created : row?.conversation_id || row?.id;
    requireConversationId(conversationId);
    await sendMessage(conversationId, `🎮 Spieleinladung: Ich spiele gerade ${game.name}. Möchtest du mitspielen?`);
    return { conversationId, gameName: game.name };
  }

  async function toggleReaction(messageId, conversationId, emoji) {
    if (typeof messageId !== "string" || !CONVERSATION_ID_PATTERN.test(messageId) ||
        !CONVERSATION_ID_PATTERN.test(conversationId) ||
        !REACTION_EMOJIS.has(emoji)) {
      throw new Error("Ungültige Emoji-Reaktion.");
    }
    await requireSession();
    try {
      return await rpc("social_toggle_reaction", { p_message_id: messageId, p_emoji: emoji });
    } catch (error) {
      if (/Emoji-Reaktion wird nicht unterstützt/i.test(error.message || "")) {
        throw new Error("Diese Reaktion benötigt die Supabase-Migration 202612270009_chat_media_reactions.sql.");
      }
      throw error;
    }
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
    if (started) {
      await sendHeartbeat();
      emit("presence-local", {});
    }
    return getPrivacy();
  }

  async function updatePresenceStatus(status) {
    if (!PRESENCE_STATUSES.has(status)) throw new Error("Ungültiger Präsenzstatus.");
    const updatedStatus = await rpc("social_update_presence_status", { p_status: status });
    if (updatedStatus !== status) throw new Error("Supabase hat den angeforderten Präsenzstatus nicht bestätigt.");
    let warning = "";
    if (started) {
      try {
        await sendHeartbeat();
      } catch (error) {
        warning = `Status gespeichert, aber die Online-Präsenz konnte nicht sofort aktualisiert werden: ${error.message}`;
        emit("error", { message: warning });
      }
    }
    emit("presence-local", {});
    return { presence_status: status, warning };
  }

  return {
    start,
    notifyGameChanged,
    stop,
    watchConversation,
    getProfile,
    getPrivacy,
    updateProfile,
    updatePrivacy,
    updatePresenceStatus,
    searchUsers,
    listConnections,
    sendFriendRequest,
    respondFriendRequest,
    cancelFriendRequest,
    removeFriend,
    blockUser,
    unblockUser,
    listBlocks,
    reportUser,
    createConversation,
    listConversations,
    listMessages,
    sendMessage,
    sendImage,
    sendImageData,
    getCurrentGame,
    inviteToGame,
    toggleReaction,
    listFriendPresence,
  };
}

module.exports = { createSocialService };
