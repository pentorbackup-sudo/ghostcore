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
      const target = () => secondAccount
        ? { username: "testkonto", display_name: "Testkonto" }
        : { username: "lunar", display_name: "Lunar" };
      window.ghostSocial = {
        searchUsers: async query => query.toLowerCase() === "lunar"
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
        listPresence: async () => [],
        listBlocks: async () => [],
        getCurrentGame: async () => null
      };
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
      go("messages");
      await wait(100);
      const input = document.querySelector("#social-user-search");
      check(input, "Freundesuche fehlt");
      input.value = "lunar";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await wait(500);
      const send = document.querySelector('[data-send-request="lunar"]');
      check(send, "Suchergebnis ohne Anfrage-Schaltfläche");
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
      return "Suche, Anfrage, Annahme und Freundesliste erfolgreich (simulierte Daten).";
    })()`);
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
