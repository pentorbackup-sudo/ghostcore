const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "ghost-timeline-test-")));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1400, height: 900, show: false });
  try {
    await win.loadFile(path.join(__dirname, "..", "app", "index.html"));
    const result = await win.webContents.executeJavaScript(`(async () => {
      const check=(condition, message)=>{if(!condition)throw Error(message);};
      const wait=()=>new Promise(resolve=>setTimeout(resolve,150));
      const src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=";
      const id="timeline-test", now=Date.now();
      socialState.status="ready"; socialState.profile={username:"testuser"};
      socialState.view="chats"; socialState.activeConversation=id; socialState.demoMode=false;
      socialState.conversations=[{conversation_id:id,username:"friend",display_name:"Friend"}];
      socialState.messages=Array.from({length:35},(_,i)=>({
        message_id:"m"+i,sender_name:"Friend",body:"Nachricht "+i,
        created_at:new Date(now+i*1000).toISOString(),reactions:[],
        ...(i===0?{attachment_url:src+"#v1",attachment_name:"bild.png"}:{})
      }));
      state.page="messages";
      document.body.classList.remove("booting");
      document.querySelector("#splash").style.display="none";
      document.querySelector("#login").style.display="none";
      document.querySelector("#app").classList.add("active");
      const content=document.querySelector("#content"), markup=messagesPage();
      content.innerHTML=markup;content._socialMarkup=markup;content._socialConversation=id;bind("messages");
      const image=document.querySelector(".chat-attachment"), button=image.closest("button");
      const chat=document.querySelector("#chat-messages"), input=document.querySelector("#chat-message-input");
      await wait();
      check(image.complete&&image.naturalWidth>0,"Bild lädt nicht");
      let loads=0;image.addEventListener("load",()=>loads++);
      chat.scrollTop=100; const scroll=chat.scrollTop;
      input.value="Entwurf";input.dispatchEvent(new Event("input",{bubbles:true}));
      socialState.messages[0].attachment_url=src+"#v2";
      socialState.messages[0].reactions=[{emoji:"👍",count:2,mine:true}];
      renderSocialPage();await wait();
      check(document.querySelector(".chat-attachment")===image,"Bildknoten wurde ersetzt");
      check(image.getAttribute("src")===src+"#v1"&&loads===0,"Bild wurde neu geladen");
      check(button.dataset.imageUrl===src+"#v2","Aktuelle Bild-URL fehlt");
      check(document.querySelector(".reaction-chip[data-react]")?.textContent.includes("2"),"Reaktion fehlt");
      check(Math.abs(chat.scrollTop-scroll)<=1,"Scrollposition bei Reaktion verändert");
      check(input.value==="Entwurf","Entwurf verloren");
      socialState.messages.push({message_id:"new",sender_name:"Friend",body:"Neu",created_at:new Date(now+40000).toISOString(),reactions:[]});
      renderSocialPage();await wait();
      check(document.querySelector(".chat-attachment")===image&&loads===0,"Bild bei neuer Nachricht ersetzt");
      check(Math.abs(chat.scrollTop-scroll)<=1,"Scrollposition beim Lesen verändert");
      chat.scrollTop=chat.scrollHeight;
      socialState.messages.push({message_id:"new2",sender_name:"Friend",body:"Noch eine",created_at:new Date(now+41000).toISOString(),reactions:[]});
      renderSocialPage();await wait();
      check(chat.scrollHeight-chat.clientHeight-chat.scrollTop<35,"Neue Nachricht folgt am Ende nicht");
      button.click();
      check(document.querySelector(".chat-media-viewer img").getAttribute("src")===src+"#v2","Bildansicht nutzt keine aktuelle URL");
      document.querySelector("[data-close]").click();
      return "Bildknoten, Reaktionen, Scrollposition, Entwurf und Bildansicht geprüft.";
    })()`);
    console.log(result);
    assert.ok(result);
    win.destroy(); app.exit(0);
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
