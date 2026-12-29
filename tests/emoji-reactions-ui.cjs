const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "ghost-emoji-test-")));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1400, height: 850, show: false });
  const run = script => win.webContents.executeJavaScript(script);
  try {
    await win.loadFile(path.join(__dirname, "..", "app", "index.html"));
    await run(`(() => {
      document.body.classList.remove("booting"); document.querySelector("#splash").style.display="none";
      document.querySelector("#login").style.display="none"; document.querySelector("#app").classList.add("active");
      const id="11111111-1111-4111-8111-111111111111";
      const message={message_id:"22222222-2222-4222-8222-222222222222",sender_name:"Friend",body:"Hallo",created_at:new Date().toISOString(),reactions:[]};
      window.testReactions=[];
      window.ghostSocial={toggleReaction:async(...args)=>window.testReactions.push(args),
        listMessages:async()=>[message],listConversations:async()=>socialState.conversations};
      socialState.status="ready";socialState.profile={username:"testuser"};
      socialState.activeConversation=id;socialState.view="chats";socialState.demoMode=false;
      socialState.conversations=[{conversation_id:id,username:"friend",display_name:"Friend"}];
      socialState.messages=[message];state.discordUsernameSynced=true;state.page="messages";
      document.querySelector("#content").innerHTML=messagesPage();bind("messages");
      openSocialEmojiPicker(document.querySelector("[data-open-reactions]"),"reaction",message.message_id);
    })()`);
    await run(`(() => {
      const picker=document.querySelector(".emoji-picker"), tone=picker.querySelector(".emoji-tone-select");
      tone.value="🏿";tone.dispatchEvent(new Event("change",{bubbles:true}));
    })()`);
    assert.ok(await run(`document.querySelectorAll(".emoji-option").length`) > 0);
    await run(`(() => {
      const input=document.querySelector(".emoji-search");
      input.value="👩🏽‍💻";input.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    assert.equal(await run(`Array.from(document.querySelectorAll(".emoji-option")).some(b=>b.dataset.emoji==="👩🏽‍💻")`), true);
    await run(`Array.from(document.querySelectorAll(".emoji-option")).find(b=>b.dataset.emoji==="👩🏽‍💻").click()`);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await run(`window.testReactions[0][2]`), "👩🏽‍💻");
    const font = await run(`document.fonts.load('20px "Ghost Emoji"', '👩🏽‍💻').then(fonts=>fonts.length)`);
    assert.ok(font > 0);
    console.log("Emoji-Suche, Hauttöne, Schrift und Reaktionsversand mit Testdaten geprüft.");
    win.destroy(); app.exit(0);
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
