(function(){
  const limit=50*1024*1024;
  const drafts=new Map();
  const preparing=new Map();
  let nextKey=0;
  const common=/\.(png|jpe?g|gif|webp|bmp|avif|svg|tiff?|ico|heic|heif)$/i;
  const isImage=file=>Boolean(file&&(file.type?.startsWith("image/")||common.test(file.name||"")));
  const list=id=>drafts.get(id)||[];
  function remove(id,key){
    const item=list(id).find(entry=>entry.key===key);
    if(item)URL.revokeObjectURL(item.preview);
    const remaining=list(id).filter(entry=>entry.key!==key);
    if(remaining.length)drafts.set(id,remaining);else drafts.delete(id);
  }
  function canvasBlob(canvas,type,quality){
    return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error("Bild konnte nicht umgewandelt werden.")),type,quality));
  }
  async function prepare(file){
    if(!isImage(file))throw Error("Bitte eine Bilddatei auswählen.");
    const supported=["image/png","image/jpeg","image/gif","image/webp"].includes(file.type.toLowerCase());
    if(supported&&file.size<=limit)return {blob:file,name:file.name||"screenshot.png"};
    const url=URL.createObjectURL(file);
    try{
      const image=new Image();
      await new Promise((resolve,reject)=>{
        image.onload=resolve;image.onerror=()=>reject(Error("Dieses Bildformat kann Ghost Core auf diesem PC nicht öffnen."));
        image.src=url;
      });
      if(!image.naturalWidth||!image.naturalHeight)throw Error("Das Bild hat keine gültige Größe.");
      const canvas=document.createElement("canvas");
      let scale=Math.min(1,4096/Math.max(image.naturalWidth,image.naturalHeight));
      for(let attempt=0;attempt<12;attempt++,scale*=0.75){
        canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
        canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
        const blob=await canvasBlob(canvas,"image/png");
        if(blob.size<=limit){
          const base=(file.name||"screenshot").replace(/\.[^.]*$/,"");
          return {blob,name:base+".png"};
        }
      }
      throw Error("Das Bild ist auch nach der Verkleinerung größer als 50 MB.");
    }finally{URL.revokeObjectURL(url);}
  }
  async function add(id,files,onChange,onError){
    preparing.set(id,(preparing.get(id)||0)+1);onChange();
    try{
      for(const file of Array.from(files||[])){
        if(!isImage(file))continue;
        try{
          const {blob,name}=await prepare(file);
          const bytes=new Uint8Array(await blob.arrayBuffer());
          const item={key:String(++nextKey),name,bytes,preview:URL.createObjectURL(blob)};
          drafts.set(id,[...list(id),item]);onChange();
        }catch(error){onError(error.message||"Bild konnte nicht vorbereitet werden.");}
      }
    }finally{
      const count=(preparing.get(id)||1)-1;
      if(count)preparing.set(id,count);else preparing.delete(id);
      onChange();
    }
  }
  function markup(id){
    return list(id).map(item=>`<div class="chat-draft-image">
      <img src="${escapeHtml(item.preview)}" alt="">
      <span>${escapeHtml(item.name)}</span>
      <button type="button" data-remove-chat-image="${escapeHtml(item.key)}" aria-label="Bild entfernen">×</button>
    </div>`).join("");
  }
  window.GhostChatAttachments={list,remove,add,markup,isImage,isPreparing:id=>preparing.has(id)};
})();
