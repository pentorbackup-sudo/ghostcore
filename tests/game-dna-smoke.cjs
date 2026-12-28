const {app,BrowserWindow}=require("electron");
const path=require("node:path");
app.whenReady().then(async()=>{
  const win=new BrowserWindow({show:false});
  try{
    await win.loadFile(path.join(__dirname,"..","app","index.html"));
    const result=await win.webContents.executeJavaScript(`(async()=>{
      const check=(ok,message)=>{if(!ok)throw Error(message)};
      const wait=()=>new Promise(resolve=>setTimeout(resolve,30));
      let notes="";
      const profile={game:{id:"test:1",name:"Testspiel",launcher:"Steam"},notes:"",hardware:{cpu:"Test-CPU",ramBytes:17179869184},
        settings:{priorityEnabled:false,fullscreenOptimization:false,backgroundCount:0},playtime:{totalMs:60000,sessions:1},
        sessions:[{id:"session:1",startedAt:1000,endedAt:31000,durationMs:30000,active:false,
          stats:{cpu:{sum:80,count:2,max:50},ram:{sum:120,count:2,max:65}},points:[{at:1000,cpu:30,ram:55},{at:31000,cpu:50,ram:65}]}]};
      window.ghostGameDna={get:async()=>profile,saveNotes:async(_id,text)=>{notes=text;return {...profile,notes:text}}};
      document.querySelector("#app").classList.add("active");dashboardStartupScanRequested=true;
      gameLibrary.status="ready";gameLibrary.games=[{id:"test:1",name:"Testspiel",launcher:"Steam",status:"installed"}];
      go("library");const button=document.querySelector('[data-game-dna="test:1"]');check(button,"DNA-Schaltfläche fehlt");
      button.click();await wait();const dialog=document.querySelector(".dna-dialog");
      check(dialog.open&&dialog.textContent.includes("Testspiel"),"DNA-Dialog fehlt");
      check(dialog.querySelector(".dna-cpu-line")&&dialog.querySelector(".dna-ram-line"),"Messdiagramm fehlt");
      dialog.querySelector("#dna-notes").value="Notiz";dialog.querySelector("[data-dna-save]").click();await wait();
      check(notes==="Notiz"&&dialog.querySelector("#dna-status").textContent==="Gespeichert","Notizen nicht gespeichert");
      dialog.querySelector("[data-dna-close]").click();check(!dialog.open,"Dialog schließt nicht");
      return "Game-DNA-UI erfolgreich geprüft.";
    })()`);
    console.log(result);win.destroy();app.exit(0);
  }catch(error){console.error(error);if(!win.isDestroyed())win.destroy();app.exit(1);}
});
