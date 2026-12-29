const {app,BrowserWindow}=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
app.whenReady().then(async()=>{
  const win=new BrowserWindow({width:1600,height:900,show:false,backgroundColor:"#101017"});
  const out=path.join(os.tmpdir(),"ghost-core-design-review");
  fs.mkdirSync(out,{recursive:true});
  try{
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    await win.webContents.executeJavaScript(`(()=>{
      document.documentElement.classList.add("desktop");
      document.querySelector("#login").style.display="none";
      document.querySelector("#app").classList.add("active");
      dashboardStartupScanRequested=true;
      state.user="Test User";
      gameLibrary.status="ready";
      networkState.scanStatus="ready";networkState.historyStatus="ready";networkState.liveActive=true;
      socialState.status="ready";socialState.profile={username:"testuser",display_name:"Test User"};
      go("dashboard");
    })()`);
    await win.webContents.executeJavaScript(`document.fonts.ready`);
    const font=await win.webContents.executeJavaScript(`({loaded:document.fonts.check('14px Inter'),family:getComputedStyle(document.body).fontFamily})`);
    if(!font.loaded||!font.family.includes("Inter"))throw Error("Inter wurde nicht geladen");
    await new Promise(r=>setTimeout(r,350));
    fs.writeFileSync(path.join(out,"dashboard.png"),(await win.webContents.capturePage()).toPNG());
    for(const page of ["performance","network","library","messages","settings"]){
      await win.webContents.executeJavaScript(`go(${JSON.stringify(page)})`);
      const location=await win.webContents.executeJavaScript(`document.querySelector("#workspace-page").textContent`);
      if(!location)throw Error(`Fehlender Seitentitel für ${page}`);
      await new Promise(r=>setTimeout(r,200));
      fs.writeFileSync(path.join(out,`${page}.png`),(await win.webContents.capturePage()).toPNG());
    }
    console.log(out);win.destroy();app.exit(0);
  }catch(e){console.error(e);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
