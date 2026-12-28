const fs=require("node:fs"),path=require("node:path");
const {execFile}=require("node:child_process");

const GPU_SCRIPT=String.raw`
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$data=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($payload)) | ConvertFrom-Json
if ($data.mode -eq 'hardware') {
  $devices=@(Get-CimInstance -ClassName Win32_VideoController -ErrorAction Stop | ForEach-Object {
    [ordered]@{name=[string]$_.Name; driver=[string]$_.DriverVersion; status=[string]$_.Status}
  })
  [ordered]@{devices=$devices} | ConvertTo-Json -Compress -Depth 4
  exit
}
$keyName='Software\Microsoft\DirectX\UserGpuPreferences'
$name=[string]$data.exe
if ($data.mode -eq 'read') {
  $key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($keyName,$false)
  try {
    $value=$null
    if ($key -and $key.GetValueNames() -contains $name) {
      if ($key.GetValueKind($name) -ne [Microsoft.Win32.RegistryValueKind]::String) { throw 'Unbekannter Grafikpräferenz-Typ.' }
      $value=[string]$key.GetValue($name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    }
    [ordered]@{value=$value} | ConvertTo-Json -Compress
  } finally { if ($key) { $key.Dispose() } }
} elseif ($data.mode -eq 'write') {
  $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($keyName)
  try {
    if ($null -eq $data.value) { $key.DeleteValue($name,$false) }
    else { $key.SetValue($name,[string]$data.value,[Microsoft.Win32.RegistryValueKind]::String) }
    [ordered]@{ok=$true} | ConvertTo-Json -Compress
  } finally { $key.Dispose() }
} else { throw 'Unbekannte Grafikaktion.' }
`;
function runGpuCommand(payload){
  if(process.platform!=="win32") return Promise.reject(new Error("Grafikeinstellungen sind nur unter Windows verfügbar."));
  const encoded=Buffer.from(JSON.stringify(payload),"utf8").toString("base64");
  const script=Buffer.from(`$payload='${encoded}'\n${GPU_SCRIPT}`,"utf16le").toString("base64");
  return new Promise((resolve,reject)=>execFile("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",script],
    {windowsHide:true,timeout:12000,maxBuffer:256*1024,encoding:"utf8"},(error,stdout,stderr)=>{
      if(error) return reject(new Error((stderr||"").trim()||error.message));
      try{resolve(JSON.parse(stdout.trim()));}catch{reject(new Error("Windows lieferte ungültige Grafikkartendaten."));}
    }));
}
function mergeGpuPreference(value,preference=2){
  if(![0,1,2].includes(preference))throw Error("Ungültige Grafikpräferenz.");
  const parts=String(value||"").split(";").filter(part=>part&&!/^GpuPreference=/i.test(part));
  return [...parts,`GpuPreference=${preference}`].join(";")+";";
}
function gpuPreferenceLabel(value){
  const match=String(value||"").match(/(?:^|;)GpuPreference=(\d+)(?:;|$)/i);
  return match?({0:"Windows-Standard",1:"Energiesparen",2:"Hohe Leistung"}[match[1]]||"Unbekannt"):"Windows-Standard";
}
function createGpuService({filePath,getGame,run=runGpuCommand}){
  let queue=Promise.resolve();
  function serial(fn){const next=queue.then(fn,fn);queue=next.then(()=>{},()=>{});return next;}
  function readStore(){
    try{
      const store=JSON.parse(fs.readFileSync(filePath,"utf8"));
      if(store.version!==1||!store.entries||typeof store.entries!=="object"||Array.isArray(store.entries)) throw Error("Ungültige Grafik-Sicherung.");
      return store;
    }catch(error){if(error.code==="ENOENT")return {version:1,entries:{}};throw error;}
  }
  function save(store){fs.mkdirSync(path.dirname(filePath),{recursive:true});fs.writeFileSync(filePath+".tmp",JSON.stringify(store),"utf8");fs.renameSync(filePath+".tmp",filePath);}
  async function executable(id){
    const game=await getGame(id), exe=game?.exePath;
    if(typeof exe!=="string"||!path.isAbsolute(exe)||path.extname(exe).toLowerCase()!==".exe"||!fs.statSync(exe).isFile())
      throw new Error("Für dieses Spiel wurde keine lokale EXE gefunden.");
    return path.resolve(exe);
  }
  async function read(exe){const result=await run({mode:"read",exe});if(!result||!(result.value===null||typeof result.value==="string"))throw Error("Grafikpräferenz konnte nicht gelesen werden.");return result.value;}
  async function write(exe,value){await run({mode:"write",exe,value});if(await read(exe)!==value)throw Error("Windows hat die Grafikpräferenz nicht bestätigt.");}
  async function profile(id){const exe=await executable(id),value=await read(exe),entry=readStore().entries[id];
    return {preference:gpuPreferenceLabel(value),canRestore:!!entry&&entry.exe===exe};}
  function apply(id,preference=2){return serial(async()=>{
    if(![0,1,2].includes(preference))throw Error("Ungültige Grafikpräferenz.");
    const exe=await executable(id),current=await read(exe),store=readStore(),prior=store.entries[id];
    if(prior&&prior.exe!==exe)throw Error("Die Sicherung gehört zu einer anderen Spiel-EXE.");
    if(prior&&current!==prior.applied)throw Error("Die Grafikpräferenz wurde außerhalb von Ghost Core geändert. Bitte zuerst die Sicherung prüfen.");
    const applied=mergeGpuPreference(current,preference);
    if(current===applied)return profile(id);
    store.entries[id]={exe,original:prior?prior.original:current,applied};save(store);
    try{await write(exe,applied);}catch(error){
      try{await write(exe,current);if(prior)store.entries[id]=prior;else delete store.entries[id];save(store);}catch{}
      throw error;
    }
    return profile(id);
  });}
  function restore(id){return serial(async()=>{
    const exe=await executable(id),store=readStore(),entry=store.entries[id];
    if(!entry||entry.exe!==exe||!(entry.original===null||typeof entry.original==="string")||typeof entry.applied!=="string")
      throw Error("Keine passende Grafik-Sicherung vorhanden.");
    const current=await read(exe);
    if(current!==entry.applied&&current!==entry.original)throw Error("Die Grafikpräferenz wurde außerhalb von Ghost Core geändert. Sie bleibt unverändert.");
    if(current!==entry.original)await write(exe,entry.original);
    delete store.entries[id];save(store);return profile(id);
  });}
  async function hardware(){const result=await run({mode:"hardware"});return Array.isArray(result?.devices)?result.devices:[];}
  return {hardware,profile,apply,restore};
}
module.exports={createGpuService,mergeGpuPreference,gpuPreferenceLabel};
