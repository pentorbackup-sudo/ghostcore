const test=require("node:test"), assert=require("node:assert/strict");
const fs=require("node:fs"), os=require("node:os"), path=require("node:path");
const {createGameDnaService,summarizeSettings}=require("./game-dna-service");

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ghost-dna-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let time=1000;
  const options={filePath:path.join(dir,"dna.json"),now:()=>time,initialCpu:()=>({idle:0,total:0}),
    sampleSystem:()=>({current:{idle:0,total:0},cpu:42,ram:65})};
  return {options,advance:ms=>{time+=ms;},service:createGameDnaService(options)};
}
test("erfasst getrennte Spielprofile, Messwerte, Einstellungen und Notizen dauerhaft",t=>{
  const {service,options,advance}=fixture(t);
  const session=service.setGame({id:"steam:1",name:"Spiel"});
  service.attachSettings("steam:1",session,{priorityEnabled:true,priority:"AboveNormal",backgroundPrograms:[{path:"unused"}]});
  advance(15000);service.checkpoint();advance(15000);
  service.setGame({id:"steam:2",name:"Anderes Spiel"});
  service.saveNotes("steam:1","Testnotiz");service.stop();
  const profile=service.getProfile("steam:1");
  assert.equal(profile.sessions[0].durationMs,30000);
  assert.equal(profile.sessions[0].stats.cpu.sum/profile.sessions[0].stats.cpu.count,42);
  assert.equal(profile.sessions[0].settings.backgroundCount,1);
  assert.equal(profile.sessions[0].settings.backgroundPrograms,undefined);
  assert.equal(profile.sessions[0].active,false);
  assert.equal(createGameDnaService(options).getProfile("steam:1").notes,"Testnotiz");
  assert.equal(service.getProfile("steam:2").sessions.length,1);
});
test("Schlafzeit wird nicht als Spielzeit oder Messverlauf gezählt",t=>{
  const {service,advance}=fixture(t);
  service.setGame({id:"g:1",name:"Spiel"});advance(15000);service.suspend();
  advance(3600000);service.resume();advance(15000);service.stop();
  const sessions=service.getProfile("g:1").sessions;
  assert.equal(sessions.length,2);
  assert.deepEqual(sessions.map(s=>s.durationMs),[15000,15000]);
});
test("ignoriert verspätete Einstellungen und begrenzt Notizen",t=>{
  const {service}=fixture(t);
  const old=service.setGame({id:"g:1",name:"Spiel"});
  service.setGame(null);service.setGame({id:"g:1",name:"Spiel"});
  service.attachSettings("g:1",old,{priorityEnabled:true});
  assert.equal(service.getProfile("g:1").sessions[0].settings,undefined);
  assert.throws(()=>service.saveNotes("g:1","x".repeat(2001)));
  assert.equal(summarizeSettings({}).backgroundCount,0);service.stop();
});
test("behandelt eine Änderung der Erkennung während des Schlafs",t=>{
  const {service}=fixture(t);
  service.setGame({id:"g:1",name:"Spiel"});service.suspend();
  service.setGame({id:"g:2",name:"Anderes Spiel"});service.setGame(null);service.resume();
  assert.equal(service.getProfile("g:2").sessions.length,0);service.stop();
});
test("überschreibt eine unlesbare Profildatei nicht",t=>{
  const {options}=fixture(t);
  fs.writeFileSync(options.filePath,"{unvollständig");
  const service=createGameDnaService({...options,onError:()=>{}});
  service.setGame({id:"g:1",name:"Spiel"});service.checkpoint();
  assert.throws(()=>service.getProfile("g:1"),/nicht gelesen/);
  assert.throws(()=>service.saveNotes("g:1","Notiz"),/nicht gespeichert/);
  assert.equal(fs.readFileSync(options.filePath,"utf8"),"{unvollständig");
});
