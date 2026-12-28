const {app,dialog,shell,nativeImage}=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createGameLibrary}=require("../game-library");
app.whenReady().then(async()=>{
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"ghost-discovery-"));
  let exitCode=0;
  try{
    const isolatedApp=Object.create(app);
    isolatedApp.getPath=name=>name==="userData"?temporary:app.getPath(name);
    const library=createGameLibrary({app:isolatedApp,dialog,shell,nativeImage});
    const started=Date.now();
    const [first,second]=await Promise.all([library.list(),library.list()]);
    if(first.length!==second.length) throw Error("Parallele Erkennung lieferte unterschiedliche Ergebnisse.");
    const counts={};
    for(const game of first) counts[game.launcher]=(counts[game.launcher]||0)+1;
    let loadedArtwork;
    if(process.argv.includes("--icons")){
      const local=first.filter(game=>game.hasArtwork);
      const icons=await Promise.all(local.map(game=>library.getIcon(game.id)));
      loadedArtwork=icons.filter(icon=>/^data:image\/(png|jpeg);base64,/.test(icon)).length;
      if(loadedArtwork!==local.length) throw Error("Lokale Spielgrafiken konnten nicht vollständig geladen werden.");
    }
    let officialArtwork;
    if(process.argv.includes("--artwork")){
      const results=await Promise.all(first.map(game=>library.getArtwork(game.id)));
      officialArtwork=results.filter(item=>item&&/^data:image\/(png|jpeg);base64,/.test(item.data)).length;
    }
    console.log(JSON.stringify({games:first.length,launchers:counts,elapsedMs:Date.now()-started,
      loadedArtwork,officialArtwork,titles:process.argv.includes("--names")?first.map(game=>({name:game.name,launcher:game.launcher,hasArtwork:game.hasArtwork})):undefined}));
  }catch(error){console.error(error);exitCode=1;}
  finally{
    const cache=path.join(temporary,"artwork-cache");
    try{
      if(fs.existsSync(cache)){
        for(const entry of fs.readdirSync(cache,{withFileTypes:true})) if(entry.isFile()) fs.unlinkSync(path.join(cache,entry.name));
        fs.rmdirSync(cache);
      }
      fs.rmdirSync(temporary);
    }catch{}
    app.exit(exitCode);
  }
});
