const {app,BrowserWindow}=require("electron");
const path=require("node:path");
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false});
  try{
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    console.log(await win.webContents.executeJavaScript(`(async()=>{
      const check=(v,m)=>{if(!v)throw Error(m)};
      const wait=()=>new Promise(r=>setTimeout(r,150));
      const id="11111111-1111-4111-8111-111111111111";
      const sent=[];
      const messages=[{message_id:"22222222-2222-4222-8222-222222222222",sender_name:"Friend",body:"Hallo",created_at:new Date().toISOString(),reactions:[],
        attachment_url:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXioAAAAASUVORK5CYII=",attachment_name:"bild.png"}];
      window.ghostSocial={
        sendMessage:async(...a)=>sent.push(["text",...a]),
        sendImageData:async(...a)=>sent.push(["image",...a]),
        toggleReaction:async(...a)=>sent.push(["reaction",...a]),saveImage:async(...a)=>{sent.push(["save",...a]);return true;},
        listMessages:async()=>messages,listConversations:async()=>socialState.conversations
      };
      socialState.status="ready";socialState.profile={username:"testuser"};
      socialState.view="chats";socialState.activeConversation=id;
      socialState.conversations=[{conversation_id:id,username:"friend",display_name:"Friend",unread_count:3}];
      socialState.messages=messages;
      state.page="messages";document.querySelector("#app").classList.add("active");
      document.querySelector("#content").innerHTML=messagesPage();bind("messages");
      check(unreadForFriend("friend")===3&&unreadBadge(3).includes("3"),"Ungelesen-Zähler fehlt");
      document.querySelector("[data-view-chat-image]").click();await wait();
      check(document.querySelector(".chat-media-viewer"),"Bildansicht fehlt");
      document.querySelector("[data-in]").click();
      document.querySelector("[data-save]").click();await wait();
      check(sent.some(c=>c[0]==="save"),"Speichern fehlt");
      document.querySelector("[data-close]").click();
      document.querySelector(".chat-quick-reactions button").click();await wait();
      check(sent.some(c=>c[0]==="reaction"),"Reaktion wurde nicht gesendet");
      const data=new DataTransfer();
      data.items.add(new File([new Uint8Array([137,80,78,71,13,10,26,10,1])],"shot.png",{type:"image/png"}));
      document.querySelector("#chat-message-input").dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true}));
      await wait();
      check(document.querySelector(".chat-draft-image"),"Screenshot-Vorschau fehlt");
      const input=document.querySelector("#chat-message-input");input.value="Hallo\\nWelt";
      document.querySelector("#chat-compose").requestSubmit();await wait();
      check(sent.some(c=>c[0]==="text")&&sent.some(c=>c[0]==="image"),"Text oder Bild wurde nicht gesendet");
      check(!GhostChatAttachments.list(id).length,"Bildentwurf wurde nicht entfernt");
      return "Chat-Paste und Versand mit Testdaten geprüft.";
    })()`));
    win.destroy();app.exit(0);
  }catch(e){console.error(e);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
