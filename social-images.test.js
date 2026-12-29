const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createSocialService}=require("./social-service");
const chat="11111111-1111-4111-8111-111111111111";
const user="22222222-2222-4222-8222-222222222222";
function fixture(options={}){
  const calls=[];
  const bucket={
    async upload(key,bytes,settings){calls.push(["upload",key,bytes.length,settings]);return {error:options.uploadError};},
    async remove(keys){calls.push(["remove",keys]);return {};},
    async createSignedUrls(keys){return options.signError?{error:Error("Bilder nicht abrufbar")}:
      {data:keys.map(key=>({path:key,signedUrl:"https://example.test/"+key})).reverse()};}
  };
  const client={
    auth:{async getSession(){return {data:{session:{user:{id:user}}}};}},
    storage:{from(){return bucket;}},
    async rpc(name,args){
      calls.push([name,args]);
      if(name==="has_ghostcore_access")return {data:true};
      if(name==="social_list_messages")return {data:options.messages||[]};
      if(name==="social_send_image_message"&&options.messageError)return {error:{message:"Fehler"}};
      return {data:true};
    }
  };
  return {calls,service:createSocialService({getClient:()=>client,getWindow:()=>null,getGameLibrary:()=>null})};
}
function imageFile(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ghost-chat-image-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,"bild.png");
  fs.writeFileSync(file,Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1]));
  return file;
}
test("Bild wird hochgeladen und als Chatnachricht eingetragen",async t=>{
  const {service,calls}=fixture();
  assert.deepEqual(await service.sendImage(chat,imageFile(t)),{sent:true,fileName:"bild.png"});
  const upload=calls.find(c=>c[0]==="upload");
  const message=calls.find(c=>c[0]==="social_send_image_message");
  assert.equal(upload[1],message[1].p_attachment_path);
  assert.equal(upload[3].contentType,"image/png");
});
test("Fehlgeschlagener Nachrichteneintrag räumt den Upload auf",async t=>{
  const {service,calls}=fixture({messageError:true});
  await assert.rejects(service.sendImage(chat,imageFile(t)),/Fehler/);
  assert.ok(calls.some(c=>c[0]==="remove"));
});
test("Bildlinks werden nach Pfad zugeordnet und Fehler blockieren den Chat nicht",async()=>{
  const messages=[{attachment_path:"a"},{attachment_path:"b"},{body:"Hallo"}];
  const ok=fixture({messages:structuredClone(messages)});
  const rows=await ok.service.listMessages(chat);
  assert.equal(rows.find(r=>r.attachment_path==="a").attachment_url,"https://example.test/a");
  const failed=fixture({messages:structuredClone(messages),signError:true});
  const fallback=await failed.service.listMessages(chat);
  assert.equal(fallback.find(r=>r.attachment_path==="a").attachment_unavailable,true);
  assert.equal(fallback.length,3);
});
test("Fehlender Bildspeicher wird verständlich gemeldet",async t=>{
  const {service}=fixture({uploadError:{message:"Bucket not found"}});
  await assert.rejects(service.sendImage(chat,imageFile(t)),/202612270005_presence_images/);
});
test("Zwischenablage-Daten nutzen denselben Bildupload",async()=>{
  const {service,calls}=fixture();
  const bytes=new Uint8Array([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1]);
  assert.equal((await service.sendImageData(chat,bytes,"Screenshot.png")).fileName,"Screenshot.png");
  assert.ok(calls.some(c=>c[0]==="upload"));
  await assert.rejects(service.sendImageData(chat,new Uint8Array([1,2,3]),"x.png"),/Bild/);
});
test("Größere Bilder werden ohne Verkleinerung hochgeladen",async()=>{
  const {service,calls}=fixture();
  const bytes=new Uint8Array(6*1024*1024);
  bytes.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);
  await service.sendImageData(chat,bytes,"gross.png");
  assert.equal(calls.find(c=>c[0]==="upload")[2],bytes.length);
});
test("Laden markiert einen Chat nur auf ausdrücklichen Wunsch als gelesen",async()=>{
  const {service,calls}=fixture();
  await service.listMessages(chat);
  assert.ok(!calls.some(c=>c[0]==="social_mark_conversation_read"));
  await service.listMessages(chat,true);
  assert.ok(calls.some(c=>c[0]==="social_mark_conversation_read"));
});
