const { app, BrowserWindow }=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
app.setPath("userData",fs.mkdtempSync(path.join(os.tmpdir(),"ghost-notifications-")));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  try{
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    const result=await win.webContents.executeJavaScript(`(() => {
      const check=(ok,message)=>{if(!ok) throw Error(message)};
      const native=[];
      window.ghostNotificationsNative={show:item=>native.push(item)};
      const center=window.GhostNotifications;
      check(center,"Benachrichtigungscenter fehlt");
      center.activate("test-user","4.3.9");
      center.sync([],[]);
      const friend={request_id:"r1",relationship:"incoming",username:"alex",created_at:new Date().toISOString()};
      center.sync([friend],[]);
      check(native.length===1&&native[0].title.includes("alex"),"Anfrage fehlt");
      center.sync([friend],[]);
      check(native.length===1,"Anfrage doppelt");
      const at=new Date().toISOString(), chat={conversation_id:"c1",username:"alex",unread_count:1,last_message_at:at};
      center.receiveMessage({conversationId:"c1",createdAt:at},[chat],false);
      center.sync([friend],[chat]);
      check(native.length===2,"Nachricht fehlt oder doppelt");
      document.getElementById("notification-trigger").click();
      check(!document.getElementById("notification-center").hidden,"Glocke öffnet nicht");
      document.querySelector("[data-notify-read]").click();
      check(document.getElementById("notification-pip").hidden,"Lesestatus fehlt");
      const toggle=document.querySelector("[data-notify-desktop]");toggle.checked=false;toggle.dispatchEvent(new Event("change",{bubbles:true}));
      center.warning("Beispielwarnung");
      check(native.length===2,"Windows-Meldungen sind nicht deaktiviert");
      center.deactivate();
      check(document.getElementById("notification-center").hidden,"Center bleibt nach Abmeldung offen");
      return "Benachrichtigungscenter mit simulierten Ereignissen bestanden.";
    })()`);
    console.log(result);win.destroy();app.exit(0);
  }catch(error){console.error(error);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
