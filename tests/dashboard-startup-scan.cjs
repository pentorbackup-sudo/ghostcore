const { app, BrowserWindow } = require("electron");
const path = require("node:path");

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  try {
    await win.loadFile(path.join(__dirname, "..", "app", "index.html"));
    const message = await win.webContents.executeJavaScript(`(async () => {
      const check=(condition,message)=>{if(!condition) throw Error(message)};
      const pause=()=>new Promise(resolve=>setTimeout(resolve,150));
      let calls=0, finish;
      const pending=new Promise(resolve=>{finish=resolve});
      window.ghostSystem={
        scanSystem:()=>{calls++;return pending},
        getDashboardState:async()=>({history:[]})
      };
      await pause();
      check(calls===0,"Scan startete vor dem Dashboard");
      document.querySelector("#login").style.display="none";
      document.querySelector("#app").classList.add("active");
      go("dashboard");
      check(document.querySelector(".dashboard-scan-emblem"),"Neutraler Startzustand fehlt");
      check(!document.querySelector(".score .val b.mono"),"Score vor dem Scan sichtbar");
      await pause();
      check(calls===1&&systemScan.status==="scanning","Startscan fehlt");
      const progress=document.querySelector(".dashboard-hero .scan-progress");
      systemScan.progress=45;systemScan.progressLabel="Beispielmessung";
      refreshCurrentScanPage();
      check(progress===document.querySelector(".dashboard-hero .scan-progress"),"Fortschritt baut das Dashboard neu auf");
      finish({scannedAt:new Date().toISOString(),score:{value:83,note:"Beispieldaten",factorsMeasured:1,factorsTotal:1},checks:[],issues:[],recommendations:[],system:{cpuName:"Beispiel CPU",memory:{totalBytes:1000,freeBytes:500}}});
      await pause();
      dashboard(); // Surface rendering errors directly if the scan result is incomplete.
      check(document.querySelector(".dashboard-scan-hero h3")?.textContent==="Systemprüfung abgeschlossen","Scan-Abschluss fehlt");
      check(document.querySelectorAll(".dashboard-scan-steps .is-done").length===3,"Scan-Schritte fehlen");
      check(!document.querySelector(".dashboard-scan-hero .score"),"Großer System-Score wird angezeigt");
      go("settings");go("dashboard");await pause();
      check(calls===1,"Scan wurde beim Seitenwechsel doppelt gestartet");
      return "Dashboard-Startscan mit Beispieldaten bestanden.";
    })()`);
    console.log(message);
    win.destroy(); app.exit(0);
  } catch (error) {
    console.error(error);
    if (!win.isDestroyed()) win.destroy();
    app.exit(1);
  }
});
