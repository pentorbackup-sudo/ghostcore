const {app,BrowserWindow}=require("electron");
const path=require("node:path");
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});
  try{
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    const result=await win.webContents.executeJavaScript(`(async()=>{
      const check=(ok,message)=>{if(!ok)throw Error(message)};
      const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
      let scans=0,iconsLoaded=0,artLoaded=0;
      window.ghostGames={
        list:async()=>{scans++;await new Promise(r=>setTimeout(r,30));return [{id:"steam:1",name:"Beispiel",launcher:"Steam",status:"installed",hasArtwork:false}]},
        getHiddenCount:async()=>0,
        getIcon:async()=>{iconsLoaded++;return png},
        getArtwork:async()=>{artLoaded++;return {data:png,kind:"icon"}}
      };
      document.querySelector("#app").classList.add("active");
      dashboardStartupScanRequested=true;go("dashboard");
      await Promise.all([loadGameLibrary(),loadGameLibrary()]);
      check(scans===1&&gameLibrary.status==="ready","Bibliothek wird mehrfach geladen");
      const gallery=document.createElement("div");gallery.innerHTML=gmLibraryGallery(new Set());
      check(gallery.querySelectorAll(".gm-gallery-card").length===1,"Game-Mode-Galerie fehlt");
      check(gallery.querySelector("[data-gm-icon]"),"Spielbild fehlt in der Galerie");
      go("library");await new Promise(r=>setTimeout(r,150));
      check(iconsLoaded===1&&artLoaded===1,"Bilder wurden nicht geladen");
      check(!document.querySelector("[data-game-icon]").hidden,"Spielbild bleibt verborgen");
      return "Startscan, Game-Mode-Galerie und Bildanzeige bestanden.";
    })()`);
    console.log(result);win.destroy();app.exit(0);
  }catch(error){console.error(error);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
