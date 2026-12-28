const {app,BrowserWindow,nativeImage}=require("electron");
const path=require("node:path"), fs=require("node:fs"), os=require("node:os");
app.setPath("userData",fs.mkdtempSync(path.join(os.tmpdir(),"ghost-hub-banner-test-")));
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,width:1440,height:900});
  try{
    const root=path.join(__dirname,".."), art={};
    for(const [name,file] of [["Rocket League","rocket-league-hero.jpg"],["Roblox","roblox-hero.jpg"]]){
      const image=nativeImage.createFromPath(path.join(root,"app","assets","game-art",file));
      if(image.isEmpty()) throw Error(`Bild fehlt: ${file}`);
      art[name]="data:image/jpeg;base64,"+image.resize({width:800}).toJPEG(75).toString("base64");
    }
    await win.loadFile(path.join(root,"app","index.html"));
    const result=await win.webContents.executeJavaScript(`(async()=>{
      const check=(v,m)=>{if(!v)throw Error(m)};
      const art=${JSON.stringify(art)};
      window.ghostGames={getIcon:async()=>"",getArtwork:async id=>({kind:"banner",data:art[id==="a"?"Rocket League":"Roblox"]})};
      document.querySelector("#app").classList.add("active");dashboardStartupScanRequested=true;
      gameLibrary.status="ready";gameLibrary.games=[{id:"a",name:"Rocket League",launcher:"Steam",status:"installed"},{id:"b",name:"Roblox",launcher:"Roblox",status:"installed"}];
      go("library");await new Promise(r=>setTimeout(r,200));
      const images=[...document.querySelectorAll(".game-cover-image")];
      await Promise.all(images.map(i=>i.decode()));
      check(images.length===2&&images.every(i=>!i.hidden),"Banner fehlen");
      check(getComputedStyle(images[0]).objectFit==="cover","Breitbild füllt nicht die Karte");
      check([...document.querySelectorAll(".game-card-title h3")].every(h=>getComputedStyle(h).whiteSpace==="normal"),"Titel werden abgeschnitten");
      check([...document.querySelectorAll("[data-game-play]")].every(b=>b.textContent.includes("Spielen")&&b.getAttribute("aria-label")),"Spielstart fehlt");
      systemScan.status="scanning";systemScan.progress=8;systemScan.progressLabel="Daten lesen";go("dashboard");
      const steps=document.querySelector(".dashboard-scan-steps");
      check(steps.querySelector('[data-scan-step="0"]').classList.contains("is-current"),"Startphase fehlt");
      systemScan.progress=72;refreshCurrentScanPage();
      check(steps===document.querySelector(".dashboard-scan-steps")&&steps.querySelector('[data-scan-step="1"]').classList.contains("is-current"),"Phasenwechsel fehlt");
      return "Banner, Titel, Spielstart und Scan-Phasen bestanden.";
    })()`);
    console.log(result);win.destroy();app.exit(0);
  }catch(error){console.error(error);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
