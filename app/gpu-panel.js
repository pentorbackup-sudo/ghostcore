const gpuState={status:"idle",devices:[],error:"",selected:"",profile:null,profileStatus:"idle",profileError:"",preference:2,busy:false,request:0,elapsed:null};

function gpuGames(){
  return gameLibrary.games.filter(game=>typeof game.exePath==="string"&&/\.exe$/i.test(game.exePath));
}
function gpuPage(){
  const s=gpuState, games=gpuGames();
  const devices=s.devices.map(d=>`<article class="gpu-device"><div class="gpu-device-icon"><i data-lucide="monitor"></i></div><div><h3>${escapeHtml(d.name||"Grafikadapter")}</h3><p>Treiber ${escapeHtml(d.driver||"nicht verfügbar")}</p></div></article>`).join("");
  const options=games.map(g=>`<option value="${escapeHtml(g.id)}" ${s.selected===g.id?"selected":""}>${escapeHtml(g.name)}</option>`).join("");
  return `<div class="page gpu-page">
    <div class="page-head"><div><div class="crumb"><i data-lucide="monitor"></i>Hardware</div><h1>Grafikkarte</h1><p>Grafikadapter erkennen und Windows-Grafikpräferenzen pro Spiel verwalten.</p></div>
      <button class="btn btn-ghost" id="gpu-refresh" ${s.status==="loading"||s.busy?"disabled":""}><i data-lucide="refresh-cw"></i> Erneut erkennen</button></div>
    <section class="card gpu-section"><div class="gpu-section-title"><div><h2>Erkannte Grafikadapter</h2><p>Hardware und Treiberversion laut Windows.</p></div><span class="management-badge">${s.status==="ready"?`${s.devices.length} erkannt`:"Hardware"}</span></div>
      ${s.status==="loading"||s.status==="idle"?'<p class="gpu-muted">Grafikadapter werden erkannt …</p>':s.error?`<p class="management-warning">${escapeHtml(s.error)}</p>`:devices||'<p class="gpu-muted">Windows hat keinen Grafikadapter gemeldet.</p>'}
    </section>
    <section class="card gpu-section"><div class="gpu-section-title"><div><h2>Grafikprofil pro Spiel</h2><p>Wähle die von Windows bevorzugte Grafikleistung für eine lokale Spiel-EXE.</p></div></div>
      <label class="gpu-field">Spiel<select id="gpu-game" ${s.busy||!games.length?"disabled":""}><option value="">Spiel auswählen</option>${options}</select></label>
      ${gameLibrary.status==="loading"?'<p class="gpu-muted">Spielebibliothek wird geladen …</p>':!games.length?'<p class="gpu-muted">Keine Spiel-EXE erkannt. Füge das Spiel in der Spielebibliothek über seine lokale EXE hinzu.</p>':""}
      ${s.selected?`<div class="gpu-profile">
        <p>Aktueller Windows-Wert <b>${s.profileStatus==="loading"?"Wird gelesen …":escapeHtml(s.profile?.preference||"Unbekannt")}</b></p>
        ${s.profileError?`<p class="management-warning">${escapeHtml(s.profileError)}</p>`:""}
        <label class="gpu-field">Gewünschte Präferenz<select id="gpu-preference" ${s.busy?"disabled":""}>
          ${[[2,"Hohe Leistung"],[1,"Energiesparen"],[0,"Windows-Standard"]].map(([v,label])=>`<option value="${v}" ${s.preference===v?"selected":""}>${label}</option>`).join("")}</select></label>
        <div class="gpu-actions"><button class="btn btn-primary" id="gpu-apply" ${s.busy||s.profileStatus!=="ready"?"disabled":""}>Präferenz anwenden</button>
        <button class="btn btn-ghost" id="gpu-restore" ${s.busy||!s.profile?.canRestore?"disabled":""}>Sicherung wiederherstellen</button></div>
      </div>`:""}
      ${s.elapsed!==null?`<p class="gpu-muted">Letzter Vorgang inklusive Prüfung: ${formatOperationTime(s.elapsed)}</p>`:""}
      <p class="gpu-muted">Windows entscheidet über die tatsächliche GPU-Auswahl. Bei nur einem Adapter kann die Präferenz ohne Wirkung bleiben. Starte das Spiel nach einer Änderung neu.</p>
    </section></div>`;
}
function renderGpuPage(){
  if(state.page!=="gpu")return;
  const content=$("#content");
  if(!replacePageContent(gpuPage()))return;
  icons(); bindGpuActions();
}
async function loadGpuHardware(){
  const s=gpuState;if(s.status==="loading")return;
  s.status="loading";s.error="";renderGpuPage();
  try{
    if(!window.ghostGpu)throw Error("Grafikverwaltung ist in dieser Version nicht verfügbar.");
    s.devices=await window.ghostGpu.hardware();s.status="ready";
  }catch(error){s.status="error";s.error=error.message||"Grafikadapter konnten nicht erkannt werden.";}
  renderGpuPage();
}
async function loadGpuProfile(id){
  const s=gpuState,request=++s.request;
  s.selected=id;s.profile=null;s.profileError="";s.profileStatus=id?"loading":"idle";s.elapsed=null;renderGpuPage();
  if(!id)return;
  try{
    const profile=await window.ghostGpu.profile(id);
    if(request!==s.request)return;
    s.profile=profile;s.profileStatus="ready";
  }catch(error){
    if(request!==s.request)return;
    s.profileStatus="error";s.profileError=error.message||"Grafikprofil konnte nicht gelesen werden.";
  }
  renderGpuPage();
}
async function changeGpuProfile(restore){
  const s=gpuState,id=s.selected,preference=s.preference;
  if(!id||s.busy||s.profileStatus!=="ready")return;
  const confirmed=await confirmInApp({title:restore?"Grafikprofil wiederherstellen?":"Grafikpräferenz anwenden?",
    message:restore?"Die gesicherte ursprüngliche Windows-Präferenz wird wiederhergestellt.":"Die Windows-Grafikpräferenz für dieses Spiel wird geändert. Der vorherige Wert wird gesichert.",
    confirmLabel:restore?"Wiederherstellen":"Anwenden"});
  if(!confirmed)return;
  s.busy=true;s.profileError="";renderGpuPage();const started=performance.now();
  try{s.profile=restore?await window.ghostGpu.restore(id):await window.ghostGpu.apply(id,preference);}
  catch(error){s.profileError=error.message||"Grafikprofil konnte nicht geändert werden.";}
  finally{s.elapsed=performance.now()-started;s.busy=false;renderGpuPage();}
}
function bindGpuActions(){
  $("#gpu-refresh")?.addEventListener("click",loadGpuHardware);
  $("#gpu-game")?.addEventListener("change",e=>void loadGpuProfile(e.target.value));
  $("#gpu-preference")?.addEventListener("change",e=>{gpuState.preference=Number(e.target.value);});
  $("#gpu-apply")?.addEventListener("click",()=>void changeGpuProfile(false));
  $("#gpu-restore")?.addEventListener("click",()=>void changeGpuProfile(true));
}
function initGpuPage(){
  bindGpuActions();
  if(gpuState.status==="idle")void loadGpuHardware();
  if(gameLibrary.status==="idle")void loadGameLibrary().then(renderGpuPage);
}
