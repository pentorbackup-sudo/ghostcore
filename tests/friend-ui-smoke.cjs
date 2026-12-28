// Run with Electron against the source tree; an optional path selects another source root.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const testData = fs.mkdtempSync(path.join(os.tmpdir(), "ghostcore-friend-test-"));
app.setPath("userData", testData);
const appRoot = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(__dirname, "..");
function report(result) {
  if (process.env.FRIEND_UI_TEST_REPORT) {
    fs.writeFileSync(process.env.FRIEND_UI_TEST_REPORT, JSON.stringify(result, null, 2));
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1440, height: 900 });
  try {
    await win.loadFile(path.join(appRoot, "app", "index.html"));
    if (process.env.FRIEND_UI_TEST_SCREENSHOT) win.showInactive();
    const result = await win.webContents.executeJavaScript(`(async () => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const check = (condition, label) => { if (!condition) throw Error(label); };
      document.querySelector("#splash").style.display = "none";
      document.querySelector("#login").style.display = "none";
      document.querySelector("#app").classList.add("active");
      document.body.classList.remove("booting");
      state.user = "Testkonto";
      state.discordUsername = "testkonto";
      state.discordUsernameSynced = true;
      socialState.status = "ready";
      socialState.profile = { username: "testkonto", display_name: "Testkonto" };
      socialState.view = "friends";
      let relationship = "none";
      let secondAccount = false;
      let presence = [];
      const target = () => secondAccount
        ? { username: "testkonto", display_name: "Testkonto" }
        : { username: "lunar", display_name: "Lunar Nova" };
      window.ghostSocial = {
        searchUsers: async query => query.toLowerCase() === "lunar nova"
          ? [{ ...target(), relationship }] : [],
        sendFriendRequest: async username => {
          check(username === "lunar", "Falscher Benutzername gesendet");
          relationship = "outgoing";
        },
        respondFriendRequest: async (id, accept) => {
          check(id === "test-request" && accept, "Annahme fehlgeschlagen");
          relationship = "friend";
        },
        listConnections: async () => relationship === "none" ? [] : [{
          ...target(), relationship: secondAccount && relationship === "outgoing" ? "incoming" : relationship,
          request_id: "test-request"
        }],
        listConversations: async () => [],
        listPresence: async () => presence,
        listBlocks: async () => [],
        getProfile: async () => socialState.profile,
        getCurrentGame: async () => null
      };
      presence = [{ username: "lunar", online: true, status: "dnd", game_name: "Rocket League" }];
      await refreshFriendPresence();
      check(friendPresenceText(presenceFor("lunar")) === "Nicht stören · Spielt Rocket League", "Spiel- oder DND-Status fehlt");
      presence = [{ username: "lunar", online: false, status: "offline", game_name: null }];
      await refreshFriendPresence();
      check(friendPresenceText(presenceFor("lunar")) === "Offline", "Offline-Status wurde nicht aktualisiert");
      go("dashboard");
      await wait(50);
      const cards = Array.from(document.querySelectorAll(".dashboard-kpi"));
      check(cards.length === 4, "Dashboard-Kennzahlen fehlen");
      for (const card of cards) {
        const icon = card.querySelector(".dashboard-kpi-icon");
        const label = card.querySelector(".dashboard-kpi-top > span");
        check(icon && label, "Kennzahl-Icon oder Label fehlt");
        const cardRect = card.getBoundingClientRect();
        const iconRect = icon.getBoundingClientRect();
        const labelRect = label.getBoundingClientRect();
        check(iconRect.left >= cardRect.left + 12 && iconRect.right <= cardRect.right - 12,
          "Kennzahl-Icon hat nicht überall ausreichenden Kartenabstand");
        check(labelRect.right + 8 <= iconRect.left, "Kennzahl-Label überlappt das Icon");
      }
      go("settings");
      renderSettingsPage();
      const settingsNode = document.querySelector("#content > .page");
      renderSettingsPage();
      check(settingsNode === document.querySelector("#content > .page"), "Unveränderte Seite wurde neu aufgebaut");
      go("messages");
      await wait(100);
      const input = document.querySelector("#social-user-search");
      check(input, "Freundesuche fehlt");
      input.value = "Lunar Nova";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(500);
      const send = document.querySelector('[data-send-request="lunar"]');
      check(send, "Suchergebnis ohne Anfrage-Schaltfläche");
      check(document.querySelector("#hub-search-results").textContent.includes("Lunar Nova"), "Discord-Anzeigename fehlt");
      check(!document.querySelector("#hub-search-results").textContent.includes("@lunar"), "Benutzername wird unnötig angezeigt");
      send.click();
      await wait(200);
      check(relationship === "outgoing", "Anfrage wurde nicht übergeben");
      check(document.querySelector("#hub-search-results").textContent.includes("Anfrage gesendet"), "Anfragestatus fehlt");
      secondAccount = true;
      socialState.profile = { username: "lunar", display_name: "Lunar" };
      socialState.searchQuery = "";
      socialState.searchResults = [];
      await refreshSocialData();
      const accept = document.querySelector('[data-respond][data-accept="true"]');
      check(accept, "Eingehende Anfrage fehlt");
      accept.click();
      await wait(200);
      check(relationship === "friend", "Freundschaft wurde nicht angenommen");
      check(document.querySelector('[data-open-user="testkonto"]'), "Freund fehlt in der Liste");
      openDemoChat();
      const composer = document.querySelector("#chat-message-input");
      check(composer, "Chat-Eingabe fehlt");
      composer.value = "Hallo Welt";
      composer.setSelectionRange(5, 5);
      document.querySelector("#chat-emoji").click();
      const picker = document.querySelector(".emoji-picker");
      check(picker && !picker.hidden, "Emoji-Auswahl öffnet nicht");
      const emojiSearch = picker.querySelector("input");
      emojiSearch.value = "Feuer";
      emojiSearch.dispatchEvent(new Event("input", { bubbles: true }));
      const fire = picker.querySelector('[data-emoji="🔥"]');
      check(fire, "Emoji-Suche findet Feuer nicht");
      fire.click();
      check(composer.value === "Hallo🔥 Welt", "Emoji wurde nicht an der Cursorposition eingefügt");
      document.querySelector("[data-open-reactions]").click();
      check(!picker.hidden, "Reaktionsauswahl öffnet nicht");
      picker.querySelector('[data-emoji="🏆"]').click();
      check(document.querySelector('[data-react="🏆"]'), "Neue Demo-Reaktion fehlt");
      document.querySelector("#chat-emoji").click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      check(picker.hidden, "Escape schließt die Auswahl nicht");
      return "Freundesuche, Chat-Emoji-Auswahl und Reaktionen erfolgreich (simulierte Daten).";
    })()`);
    if (process.env.FRIEND_UI_TEST_SCREENSHOT) {
      await win.webContents.executeJavaScript(`(async () => {
        document.querySelectorAll(".toast").forEach(el => el.remove());
        closeSocialEmojiPicker();
        const now = Date.now();
        socialState.messages = [
          { message_id:"preview-1", sender_name:"Ghost Core Demo", is_mine:false, body:"Hey! Bist du heute Abend dabei? 🎮", created_at:new Date(now-180000).toISOString(), reactions:[] },
          { message_id:"preview-2", sender_name:"Du", is_mine:true, body:"Klar, bin in 10 Minuten online 😎", created_at:new Date(now-120000).toISOString(), reactions:[{emoji:"🔥",count:1,mine:false}] },
          { message_id:"preview-3", sender_name:"Ghost Core Demo", is_mine:false, body:"Perfekt, bis gleich! 👋", created_at:new Date(now-60000).toISOString(), reactions:[] }
        ];
        renderSocialPage();
        await new Promise(resolve => setTimeout(resolve, 300));
      })()`);
      const screenshot = await win.webContents.capturePage();
      fs.writeFileSync(process.env.FRIEND_UI_TEST_SCREENSHOT, screenshot.toPNG());
      await win.webContents.executeJavaScript(`(async () => {
        document.querySelector("#chat-emoji")?.click();
        await new Promise(resolve => setTimeout(resolve, 250));
      })()`);
      const pickerScreenshot = await win.webContents.capturePage();
      const preview = process.env.FRIEND_UI_TEST_SCREENSHOT;
      fs.writeFileSync(preview.replace(/\.png$/i, "-Emojis.png"), pickerScreenshot.toPNG());
    }
    console.log(result);
    report({ passed: true, result, appRoot });
    win.destroy();
    app.exit(0);
  } catch (error) {
    console.error(error);
    report({ passed: false, error: String(error), appRoot });
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
