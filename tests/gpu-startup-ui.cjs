const {app,BrowserWindow}=require("electron");
const path=require("node:path");
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false});
  try{
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    console.log(await win.webContents.executeJavaScript(`(async()=>{
      const check=(v,m)=>{if(!v)throw Error(m)};
      const wait=()=>new Promise(r=>setTimeout(r,100));
      let scans=0;
      window.ghostWindowsManagement={scanStartup:async()=>{scans++;return {items:[],isAdmin:false,backupWarning:"Sicherung nicht lesbar"}}};
      window.ghostGpu={hardware:async()=>[{name:"Test GPU",driver:"123"}],profile:async()=>({preference:"Windows-Standard",canRestore:false})};
      gameLibrary.status="ready";
      gameLibrary.games=[{id:"manual:test",name:"Testspiel",exePath:"C:\\\\Games\\\\test.exe"}];
      document.querySelector("#app").classList.add("active");
      go("startup");await wait();
      check(scans===1,"Autostart-Scan fehlt");
      check(document.querySelector("#content").textContent.includes("Sicherung nicht lesbar"),"Sicherungswarnung fehlt");
      go("gpu");await wait();
      check(document.querySelector("#content").textContent.includes("Test GPU"),"Grafikadapter fehlt");
      const select=document.querySelector("#gpu-game");
      select.value="manual:test";select.dispatchEvent(new Event("change"));await wait();
      check(!document.querySelector("#gpu-apply").disabled,"Grafikprofil nicht bereit");
      go("startup");await wait();
      check(scans===1,"Autostart wurde beim Wechsel unnötig erneut gescannt");
      return "Autostart und Grafikkarten-Oberfläche mit Testdaten geprüft.";
    })()`));
    win.destroy();app.exit(0);
  }catch(e){console.error(e);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
