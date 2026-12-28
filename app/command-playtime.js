(() => {
  "use strict";
  let data=null, inFlight=null;
  const normalize=name=>String(name||"").trim().toLocaleLowerCase("de-DE");
  function format(ms){
    if(!Number.isFinite(ms)||ms<0) return "—";
    const minutes=Math.floor(ms/60000),hours=Math.floor(minutes/60);
    if(ms>0&&minutes===0) return "< 1 Min.";
    return hours?`${hours} Std. ${String(minutes%60).padStart(2,"0")} Min.`:`${minutes} Min.`;
  }
  function forGame(name){return data?.games.find(game=>normalize(game.name)===normalize(name))||null;}
  function paint(){
    const set=(selector,text)=>document.querySelectorAll(selector).forEach(el=>{if(el.textContent!==text)el.textContent=text;});
    set("[data-playtime-today]",format(data?.todayMs));
    set("[data-playtime-total]",format(data?.totalMs));
    set("[data-playtime-active]",data?data.activeName||"Kein Spiel erkannt":"—");
    document.querySelectorAll("[data-playtime-game]").forEach(el=>{
      const game=forGame(el.dataset.playtimeGame);
      const value=game?`${format(game.totalMs)}${game.active?" · läuft":""}`:"Noch nicht erfasst";
      if(el.textContent!==value) el.textContent=value;
    });
  }
  async function refresh(){
    if(!window.ghostPlaytime) return null;
    if(inFlight) return inFlight;
    inFlight=(async()=>{
      try{data=await window.ghostPlaytime.getSnapshot();paint();return data;}
      catch(error){console.warn("Spielzeit konnte nicht geladen werden.",error.message);return null;}
    })();
    try{return await inFlight;}finally{inFlight=null;}
  }
  window.CommandPlaytime={format,forGame,refresh,paint,get data(){return data;}};
  setInterval(()=>{
    if(document.querySelector("#app.active")) void refresh();
  },15000);
})();
