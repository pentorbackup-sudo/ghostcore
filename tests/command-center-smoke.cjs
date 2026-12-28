const {app,BrowserWindow}=require("electron");
const path=require("node:path");
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  try{
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    const result=await win.webContents.executeJavaScript(`(async()=>{
      const check=(ok,message)=>{if(!ok)throw Error(message)};
      window.ghostPlaytime={getSnapshot:async()=>({totalMs:7200000,todayMs:1800000,activeName:"Rocket League",games:[{name:"Rocket League",totalMs:7200000,active:true}]})};
      await CommandPlaytime.refresh();
      document.querySelector("#app").classList.add("active");
      dashboardStartupScanRequested=true;
      go("dashboard");
      check(document.querySelector(".command-hero"),"Command Center fehlt");
      gameLibrary.status="ready";gameLibrary.games=[{id:"test",name:"Rocket League",launcher:"Steam",status:"installed"}];
      document.querySelector('[data-command-go="library"]').click();
      check(state.page==="library","Game-Hub-Schnellzugriff fehlt");
      check(document.querySelector("[data-playtime-game]")?.textContent.includes("2 Std."),"Spielzeit fehlt");
      check(document.querySelector("[data-playtime-today]")?.textContent.includes("30 Min."),"Tageswert fehlt");
      return "Command Center und Game Hub mit Beispieldaten bestanden.";
    })()`);
    console.log(result);win.destroy();app.exit(0);
  }catch(error){console.error(error);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
