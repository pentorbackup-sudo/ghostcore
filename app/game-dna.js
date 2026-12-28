(() => {
  "use strict";
  const dialog = document.createElement("dialog");
  dialog.className = "dna-dialog";
  dialog.setAttribute("aria-labelledby", "dna-title");
  document.body.appendChild(dialog);
  let gameId = null, data = null, selected = null, generation = 0;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const duration = ms => window.CommandPlaytime?.format(ms) ?? "—";
  const percent = n => Number.isFinite(n) ? `${Math.round(n)} %` : "—";
  const average = stat => stat && Number.isFinite(stat.sum) && stat.count > 0 ? stat.sum / stat.count : null;
  const date = time => Number.isFinite(time) ? new Date(time).toLocaleString("de-DE", {dateStyle:"medium",timeStyle:"short"}) : "—";
  const icon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>`;
  function chart(points) {
    const valid = Array.isArray(points) ? points.filter(p => p && Number.isFinite(p.at)) : [];
    if (!valid.some(p => Number.isFinite(p.cpu) || Number.isFinite(p.ram))) return `<div class="dna-empty-chart">Für diese Sitzung liegen noch keine Messwerte vor.</div>`;
    const left=34, right=598, top=10, bottom=138, start=valid[0].at, span=Math.max(1,valid.at(-1).at-start);
    const x = t => left + Math.max(0,Math.min(1,(t-start)/span))*(right-left);
    const y = v => bottom - Math.max(0,Math.min(100,v))/100*(bottom-top);
    const lines = key => {
      const groups=[]; let group=[];
      for (const p of valid) {
        if (Number.isFinite(p[key]) && p[key]>=0 && p[key]<=100) group.push([x(p.at),y(p[key])]);
        else if(group.length){groups.push(group);group=[];}
      }
      if(group.length) groups.push(group);
      return groups.map(g => g.length===1 ? `<circle cx="${g[0][0]}" cy="${g[0][1]}" r="3" class="dna-${key}-dot"/>`
        : `<polyline points="${g.map(([a,b])=>`${a.toFixed(1)},${b.toFixed(1)}`).join(" ")}" class="dna-${key}-line"/>`).join("");
    };
    const grid=[0,25,50,75,100].map(v=>`<line x1="${left}" x2="${right}" y1="${y(v)}" y2="${y(v)}"/><text x="0" y="${y(v)+4}">${v}%</text>`).join("");
    return `<svg class="dna-chart" viewBox="0 0 610 150" role="img" aria-label="Verlauf der systemweiten CPU- und RAM-Auslastung">${grid}${lines("cpu")}${lines("ram")}</svg>`;
  }
  function paintSessions() {
    const area=dialog.querySelector("#dna-sessions"); if(!area || !data) return;
    const sessions=Array.isArray(data.sessions)?data.sessions:[];
    if(!sessions.some(s=>s.id===selected)) selected=sessions[0]?.id || null;
    const session=sessions.find(s=>s.id===selected);
    if(!session){area.innerHTML=`<div class="dna-empty">Noch keine Sitzungen erfasst. Starte das Spiel mit laufendem Ghost Core, um den Verlauf aufzubauen.</div>`;return;}
    area.innerHTML=`<div class="dna-session-detail"><div class="dna-session-head"><div><b>${esc(date(session.startedAt))}</b><small>${session.active?"Sitzung läuft":esc(duration(session.durationMs))}</small></div><div class="dna-legend"><span>CPU</span><span>RAM</span></div></div>
      ${chart(session.points)}<div class="dna-metrics"><span>CPU Ø <b>${percent(average(session.stats?.cpu))}</b></span><span>RAM Ø <b>${percent(average(session.stats?.ram))}</b></span><span>CPU Spitze <b>${session.stats?.cpu?.count?percent(session.stats.cpu.max):"—"}</b></span></div>
      ${session.settings?`<small class="dna-session-setting">Sitzungsprofil · Priorität ${session.settings.priorityEnabled?esc(session.settings.priority):"Standard"} · Vollbildoption ${session.settings.fullscreenOptimization?"an":"aus"}</small>`:""}</div>
      <div class="dna-session-list" aria-label="Sitzungen">${sessions.map(s=>`<button type="button" data-dna-session="${esc(s.id)}" aria-pressed="${s.id===selected}"><span>${esc(date(s.startedAt))}${s.active?" · live":""}</span><b>${esc(duration(s.durationMs))}</b></button>`).join("")}</div>`;
  }
  function render() {
    const s=data.settings, p=data.playtime, h=data.hardware;
    dialog.innerHTML=`<header class="dna-header"><span class="dna-mark">${icon}</span><div><div class="dna-kicker">GHOST CORE · GAME DNA</div><h2 id="dna-title">${esc(data.game.name)}</h2><p>${esc(data.game.launcher)} · Lokales Spielprofil</p></div><button type="button" class="dna-close" data-dna-close aria-label="Schließen">×</button></header>
      <div class="dna-body"><div class="dna-stats"><div><small>Gesamtspielzeit</small><b>${duration(p?.totalMs)}</b></div><div><small>Sitzungen gesamt</small><b>${Number.isFinite(p?.sessions)?p.sessions:"—"}</b></div><div><small>DNA-Verlauf</small><b>${data.sessions.length} Einträge</b></div></div>
      <section class="dna-section"><div class="dna-section-title"><h3>Sitzungsverlauf</h3><span>Systemweite Werte</span></div><p>Messung etwa alle 15 Sekunden, solange das Spiel erkannt wird. Das Diagramm zeigt die letzten 240 Messpunkte. FPS und GPU werden hier nicht erfasst.</p><div id="dna-sessions"></div></section>
      <section class="dna-section"><div class="dna-section-title"><h3>Aktuelles Spieleprofil</h3><button type="button" class="dna-text-button" data-dna-settings>Bearbeiten ↗</button></div>
      <div class="dna-setting-grid"><span>Priorität <b>${s.priorityEnabled?esc(s.priority):"Standard"}</b></span><span>Vollbildoption <b>${s.fullscreenOptimization?"An":"Aus"}</b></span><span>Hintergrundprogramme <b>${s.backgroundCount}</b></span></div></section>
      <section class="dna-section"><h3>Hardware</h3><div class="dna-hardware"><span>${esc(h.cpu||"CPU unbekannt")}</span><span>${Number.isFinite(h.ramBytes)?`${(h.ramBytes/1073741824).toFixed(1)} GiB RAM`:"RAM unbekannt"}</span></div></section>
      <section class="dna-section"><h3>Eigene Notizen</h3><label for="dna-notes" class="dna-label">Tipps, Einstellungen oder Beobachtungen zu diesem Spiel</label><textarea id="dna-notes" maxlength="2000" rows="3" placeholder="Notiz hinzufügen …">${esc(data.notes)}</textarea><div class="dna-save-row"><span id="dna-status" role="status"></span><button type="button" class="dna-save" data-dna-save>Notizen speichern</button></div></section></div>`;
    paintSessions();
  }
  async function open(id) {
    const token=++generation; gameId=id; data=null; selected=null;
    dialog.innerHTML=`<header class="dna-header"><h2 id="dna-title">Game DNA</h2><button class="dna-close" data-dna-close aria-label="Schließen">×</button></header><div class="dna-body">Profil wird geladen …</div>`;
    if(!dialog.open) dialog.showModal();
    try { const result=await window.ghostGameDna.get(id); if(token!==generation||!dialog.open) return; data=result; render(); }
    catch(error) { if(token===generation&&dialog.open) dialog.querySelector(".dna-body").innerHTML=`<div class="dna-empty">${esc(error.message||"Profil konnte nicht geladen werden.")} <button class="dna-text-button" data-dna-retry>Erneut versuchen</button></div>`; }
  }
  dialog.addEventListener("close",()=>{generation++;gameId=null;data=null;selected=null;});
  dialog.addEventListener("click",async event=>{
    const button=event.target.closest("button");
    if(!button){if(event.target===dialog) dialog.close();return;}
    if(button.hasAttribute("data-dna-close")){dialog.close();return;}
    if(button.hasAttribute("data-dna-retry")){void open(gameId);return;}
    if(button.hasAttribute("data-dna-session")){selected=button.dataset.dnaSession;paintSessions();return;}
    if(button.hasAttribute("data-dna-settings")){const id=gameId;dialog.close();void window.openGameSettings?.(id);return;}
    if(button.hasAttribute("data-dna-save")&&gameId){
      const status=dialog.querySelector("#dna-status"), notes=dialog.querySelector("#dna-notes").value, token=generation;
      button.disabled=true; status.textContent="Speichert …";
      try {const result=await window.ghostGameDna.saveNotes(gameId,notes);if(token===generation){data=result;status.textContent="Gespeichert";}}
      catch(error){if(token===generation) status.textContent=error.message||"Speichern fehlgeschlagen";}
      finally{button.disabled=false;}
    }
  });
  document.addEventListener("click",event=>{
    const button=event.target.closest("[data-game-dna]");
    if(button) void open(button.dataset.gameDna);
  });
  setInterval(async()=>{
    if(!dialog.open||!gameId||!data?.sessions?.some(s=>s.active)) return;
    const token=generation;
    try{const result=await window.ghostGameDna.get(gameId);if(token===generation&&dialog.open){data.sessions=result.sessions;paintSessions();}}catch{}
  },15000);
})();
