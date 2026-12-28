const test=require("node:test");
const assert=require("node:assert/strict");
const {createWindowsManagementService}=require("./windows-management-service");
test("Autostart-Inventar bleibt bei unlesbarer Sicherung verfügbar",async()=>{
  const service=createWindowsManagementService({
    app:{getPath:()=> "C:/test"},
    storage:{getItem:()=>"{invalid"},
    runPowerShell:async action=>{
      assert.equal(action,"startup-scan");
      return {items:[],isAdmin:false};
    }
  });
  const result=await service.scanStartup();
  assert.deepEqual(result.items,[]);
  assert.ok(result.backupWarning);
});
