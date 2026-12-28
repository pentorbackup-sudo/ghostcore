const fs=require("node:fs");
const path=require("node:path");

const normalizeGameName=name=>String(name||"").trim().toLocaleLowerCase("de-DE");
function localDay(time){
  const date=new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}
function createPlaytimeTracker({filePath,now=Date.now,onError=console.error}){
  const games=Object.create(null);
  let active=null,cursor=0,paused=false,stopped=false;
  try{
    const saved=JSON.parse(fs.readFileSync(filePath,"utf8"));
    if(saved.version===1&&saved.games&&typeof saved.games==="object"){
      for(const game of Object.values(saved.games)){
        if(!game||typeof game.name!=="string"||!Number.isFinite(game.totalMs)||game.totalMs<0) continue;
        const key=normalizeGameName(game.name);if(!key) continue;
        const days=Object.fromEntries(Object.entries(game.days||{}).filter(([day,ms])=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(ms)&&ms>=0));
        games[key]={name:game.name,totalMs:game.totalMs,sessions:Number.isFinite(game.sessions)?Math.max(0,game.sessions):0,days,lastPlayedAt:game.lastPlayedAt};
      }
    }
  }catch(error){if(error.code!=="ENOENT") onError("Spielzeit konnte nicht geladen werden.",error);}
  function save(){
    try{
      fs.mkdirSync(path.dirname(filePath),{recursive:true});
      const temporary=`${filePath}.tmp`;
      fs.writeFileSync(temporary,JSON.stringify({version:1,games}),"utf8");
      fs.renameSync(temporary,filePath);
    }catch(error){onError("Spielzeit konnte nicht gespeichert werden.",error);}
  }
  function addElapsed(game,from,to){
    while(from<to){
      const midnight=new Date(from);midnight.setHours(24,0,0,0);
      const end=Math.min(to,midnight.getTime());
      const elapsed=end-from,day=localDay(from);
      game.totalMs+=elapsed;game.days[day]=(game.days[day]||0)+elapsed;
      from=end;
    }
  }
  function checkpoint(){
    if(!active||paused||stopped) return;
    const time=now();
    if(time>cursor){addElapsed(games[active],cursor,time);cursor=time;save();}
    else cursor=time;
  }
  function setGame(name){
    if(stopped) return;
    const clean=typeof name==="string"?name.trim().slice(0,200):"";
    const key=normalizeGameName(clean);
    if(key===active) return;
    checkpoint();active=key||null;cursor=now();
    if(!active) return;
    const game=games[active]||{name:clean,totalMs:0,sessions:0,days:{}};
    game.name=game.name||clean;game.sessions++;game.lastPlayedAt=new Date(cursor).toISOString();
    games[active]=game;save();
  }
  function snapshot(){
    const copy=Object.fromEntries(Object.entries(games).map(([key,game])=>[key,{...game,days:{...game.days}}]));
    const time=now();
    if(active&&!paused&&!stopped&&time>cursor) addElapsed(copy[active],cursor,time);
    const today=localDay(time);
    const list=Object.entries(copy).map(([key,game])=>({name:game.name,totalMs:game.totalMs,todayMs:game.days[today]||0,sessions:game.sessions,lastPlayedAt:game.lastPlayedAt,active:key===active&&!paused}));
    return {games:list,totalMs:list.reduce((sum,g)=>sum+g.totalMs,0),todayMs:list.reduce((sum,g)=>sum+g.todayMs,0),activeName:active&&!paused?games[active].name:null};
  }
  function suspend(){if(paused||stopped)return;checkpoint();paused=true;}
  function resume(){if(!paused||stopped)return;paused=false;cursor=now();}
  function stop(){if(stopped)return;checkpoint();stopped=true;active=null;}
  return {setGame,checkpoint,snapshot,suspend,resume,stop};
}
module.exports={createPlaytimeTracker,normalizeGameName};
