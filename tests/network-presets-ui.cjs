const {app,BrowserWindow,nativeImage}=require("electron");
const path=require("node:path");
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false});
  try{
    for(const file of ["roblox-wide.jpg","rob-run-wide.jpg"]){
      const image=nativeImage.createFromPath(path.join(__dirname,"..","app","assets","game-art",file));
      const {width,height}=image.getSize();
      if(image.isEmpty()||width/height<1.7) throw Error(`Kein Breitbild: ${file}`);
    }
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    const result=await win.webContents.executeJavaScript(`(()=>{
      const check=(v,m)=>{if(!v)throw Error(m)};
      const adapter={status:"Up",mediaType:"802.3",ipv4Mtu:1492,powerManagement:{allowComputerToTurnOffDevice:"Enabled"}};
      check(networkPerformancePreset("stable",adapter).values.enabled===false,"Stabil fehlt");
      check(networkPerformancePreset("gaming",adapter).values.mtu===1500,"Gaming fehlt");
      check(!networkPerformancePreset("gaming",{...adapter,mediaType:"Native 802.11"}),"WLAN wurde als Ethernet behandelt");
      check(!networkPerformancePreset("stable",{...adapter,status:"Down"}),"Inaktiver Adapter erlaubt");
      check(networkPerformancePreset("stable",{...adapter,powerManagement:{allowComputerToTurnOffDevice:"Disabled"}}).current,"Ist-Wert fehlt");
      return "Breitbilder und Preset-Auswahl geprüft, keine Systemänderung.";
    })()`);
    console.log(result);win.destroy();app.exit(0);
  }catch(error){console.error(error);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
