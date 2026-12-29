const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "ghost-chat-test-")));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1500, height: 900, show: false });
  const run = script => win.webContents.executeJavaScript(script);
  try {
    await win.loadFile(path.join(__dirname, "..", "app", "index.html"));
    await run(`(() => {
      document.documentElement.classList.add("desktop");
      document.body.classList.remove("booting");
      document.querySelector("#splash").style.display="none";
      document.querySelector("#login").style.display="none";
      document.querySelector("#app").classList.add("active");
      state.user="Test User"; state.discordUsernameSynced=true;
      socialState.status="ready"; socialState.demoMode=true;
      go("messages");
      openDemoChat();
    })()`);
    await run(`document.querySelector("[data-chat-unread]").click()`);
    assert.equal(await run(`document.querySelectorAll("[data-open-conversation]:not([hidden])").length`), 0);
    await run(`document.querySelector("[data-chat-unread]").click();
      document.dispatchEvent(new KeyboardEvent("keydown",{key:"f",ctrlKey:true,bubbles:true,cancelable:true}));`);
    assert.equal(await run(`document.activeElement.id`), "chat-local-search");
    await run(`document.querySelector('[data-chat-panel-close]').click()`);
    await run(`document.querySelector('[data-chat-mode="search"]').click();
      const search=document.querySelector("#chat-local-search");
      search.value="Demo"; search.dispatchEvent(new Event("input",{bubbles:true}));`);
    assert.match(await run(`document.querySelector(".workspace-search-count").textContent`), /\d+ \/ \d+/);
    await run(`document.querySelector('[data-chat-panel-close]').click();
      document.querySelector('[data-message-action="save"]').click();
      document.querySelector('[data-chat-mode="saved"]').click();`);
    assert.equal(await run(`document.querySelectorAll("[data-chat-message]:not([hidden])").length`), 1);
    await run(`document.querySelector('[data-chat-panel-close]').click();
      document.querySelector('[data-message-action="quote"]').click();`);
    assert.equal(await run(`document.querySelector(".workspace-chat-panel").hidden`), true);
    assert.equal(await run(`getComputedStyle(document.querySelector(".workspace-chat-panel")).display`), "none");
    assert.match(await run(`document.querySelector("#chat-message-input").value`), /^> /);
    await run(`document.querySelector("#chat-message-input").value="Mein Entwurf";
      document.querySelector("#chat-message-input").dispatchEvent(new Event("input",{bubbles:true}));
      socialState.view="friends"; renderSocialPage();
      socialState.view="chats"; renderSocialPage();`);
    assert.equal(await run(`document.querySelector(".workspace-chat-panel").hidden`), true);
    assert.equal(await run(`document.querySelector("#chat-message-input").value`), "Mein Entwurf");
    await run(`document.querySelector("#chat-message-input").value="";
      document.querySelector("#chat-message-input").dispatchEvent(new Event("input",{bubbles:true}));`);
    await new Promise(resolve => setTimeout(resolve, 200));
    fs.writeFileSync(path.join(os.tmpdir(), "ghost-chat-workspace.png"), (await win.webContents.capturePage()).toPNG());
    await run(`socialState.connections=[
      {username:"one",display_name:"Online Friend",relationship:"friend"},
      {username:"two",display_name:"Playing Friend",relationship:"friend"}
    ]; socialState.presence=[
      {username:"one",online:true},{username:"two",online:true,game_name:"Rocket League"}
    ]; socialState.view="friends"; renderSocialPage();
    document.querySelector('[data-friend-filter="playing"]').click();`);
    assert.equal(await run(`document.querySelectorAll("[data-friend-row]:not([hidden])").length`), 1);
    await run(`document.querySelector('[data-friend-filter="all"]').click()`);
    await new Promise(resolve => setTimeout(resolve, 150));
    fs.writeFileSync(path.join(os.tmpdir(), "ghost-friends-workspace.png"), (await win.webContents.capturePage()).toPNG());
    console.log("Chat-Suche, lokale Merkliste, Zitat, Entwurf und Freundesfilter geprüft.");
    win.destroy(); app.exit(0);
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
