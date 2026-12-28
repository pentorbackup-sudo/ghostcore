const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createGpuService,mergeGpuPreference,gpuPreferenceLabel}=require("./gpu-service");

function fixture(t,initial=null){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ghost-gpu-test-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const exe=path.join(dir,"game.exe");fs.writeFileSync(exe,"");
  let value=initial;
  const service=createGpuService({filePath:path.join(dir,"preferences.json"),getGame:async id=>{
    if(id!=="manual:test")throw Error("Spiel nicht gefunden.");return {exePath:exe};
  },run:async data=>{
    if(data.mode==="hardware")return {devices:[{name:"Test GPU"}]};
    if(data.mode==="read")return {value};
    if(data.mode==="write"){value=data.value;return {ok:true};}
    throw Error("Unbekannter Vorgang.");
  }});
  return {service,get:()=>value,set:v=>{value=v;}};
}
test("Grafikpräferenz erhält andere Einträge und akzeptiert nur Windows-Modi",()=>{
  assert.equal(mergeGpuPreference("Other=7;GpuPreference=1;",2),"Other=7;GpuPreference=2;");
  assert.equal(gpuPreferenceLabel(null),"Windows-Standard");
  assert.throws(()=>mergeGpuPreference("",9));
});
test("Profil kann geändert und exakt wiederhergestellt werden",async t=>{
  const f=fixture(t,"Other=7;GpuPreference=1;");
  assert.equal((await f.service.hardware())[0].name,"Test GPU");
  assert.equal((await f.service.apply("manual:test",2)).canRestore,true);
  assert.equal(f.get(),"Other=7;GpuPreference=2;");
  await f.service.apply("manual:test",0);
  assert.equal((await f.service.restore("manual:test")).canRestore,false);
  assert.equal(f.get(),"Other=7;GpuPreference=1;");
});
test("fehlender ursprünglicher Wert und externe Änderungen bleiben berücksichtigt",async t=>{
  const f=fixture(t);
  await f.service.apply("manual:test",2);
  f.set("GpuPreference=1;");
  await assert.rejects(f.service.restore("manual:test"),/außerhalb/);
  assert.equal(f.get(),"GpuPreference=1;");
  f.set("GpuPreference=2;");
  await f.service.restore("manual:test");
  assert.equal(f.get(),null);
  await assert.rejects(f.service.apply("unknown",2));
});
