const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createPlaytimeTracker}=require("./playtime-service");

test("erfasst Sitzungen, Schlafpausen und Tageswechsel dauerhaft",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ghost-playtime-test-"));
  const file=path.join(dir,"playtime.json");
  let time=new Date(2026,0,2,23,59,30).getTime();
  const tracker=createPlaytimeTracker({filePath:file,now:()=>time});
  try{
    tracker.setGame("Rocket League");time+=60000;
    let snapshot=tracker.snapshot();
    assert.equal(snapshot.totalMs,60000);assert.equal(snapshot.todayMs,30000);
    assert.equal(snapshot.activeName,"Rocket League");
    tracker.suspend();time+=3600000;tracker.resume();time+=15000;
    tracker.setGame("VALORANT");time+=10000;tracker.stop();
    snapshot=tracker.snapshot();
    assert.equal(snapshot.totalMs,85000);assert.equal(snapshot.activeName,null);
    assert.equal(snapshot.games.find(g=>g.name==="Rocket League").totalMs,75000);
    const restored=createPlaytimeTracker({filePath:file,now:()=>time});
    assert.equal(restored.snapshot().totalMs,85000);
    assert.equal(restored.snapshot().games.length,2);
    restored.setGame("rocket league");restored.stop();
    assert.equal(restored.snapshot().games.find(g=>g.name==="Rocket League").sessions,2);
  }finally{
    if(fs.existsSync(file))fs.unlinkSync(file);
    const temporary=`${file}.tmp`;if(fs.existsSync(temporary))fs.unlinkSync(temporary);
    fs.rmdirSync(dir);
  }
});
