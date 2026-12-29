(function(){
  let viewer=null,stage=null,image=null,zoom=1,previousFocus=null,sourceName="",saving=false;
  function layout(){
    if(!stage||!image?.naturalWidth)return;
    const fit=Math.min(stage.clientWidth/image.naturalWidth,stage.clientHeight/image.naturalHeight,1);
    image.style.width=Math.max(1,Math.round(image.naturalWidth*fit*zoom))+"px";
    image.style.height=Math.max(1,Math.round(image.naturalHeight*fit*zoom))+"px";
    viewer.querySelector("[data-zoom-label]").textContent=Math.round(zoom*100)+" %";
  }
  function close(){
    if(!viewer)return;
    if(document.fullscreenElement===viewer)void document.exitFullscreen().catch(()=>{});
    viewer.remove();viewer=null;stage=null;image=null;
    previousFocus?.focus?.({preventScroll:true});previousFocus=null;
    window.removeEventListener("resize",layout);
  }
  async function save(){
    if(saving||!image)return;
    saving=true;
    const button=viewer.querySelector("[data-save]"),status=viewer.querySelector(".chat-viewer-status");
    const url=image.src,name=sourceName;
    button.disabled=true;status.textContent="Bild wird geladen …";
    try{
      const response=await fetch(url);
      if(!response.ok)throw Error("Bild konnte nicht geladen werden. Öffne den Chat erneut.");
      const blob=await response.blob();
      if(blob.size>50*1024*1024)throw Error("Bild ist größer als 50 MB.");
      const saved=await window.ghostSocial.saveImage(new Uint8Array(await blob.arrayBuffer()),name);
      status.textContent=saved?"Bild gespeichert.":"";
    }catch(error){status.textContent=error.message||"Bild konnte nicht gespeichert werden.";}
    finally{saving=false;button.disabled=false;}
  }
  function open(button){
    const original=button.querySelector("img");if(!original)return;
    close();previousFocus=button;sourceName=button.dataset.imageName||original.alt||"chat-bild.png";zoom=1;
    viewer=document.createElement("section");
    viewer.className="chat-media-viewer";viewer.setAttribute("role","dialog");
    viewer.setAttribute("aria-modal","true");viewer.setAttribute("aria-label","Bildansicht");
    viewer.innerHTML=`<header class="chat-viewer-head"><span class="chat-viewer-name"></span>
      <div class="chat-viewer-actions">
        <button type="button" data-out aria-label="Verkleinern">−</button>
        <span data-zoom-label>100 %</span><button type="button" data-in aria-label="Vergrößern">+</button>
        <button type="button" data-fit>Einpassen</button><button type="button" data-full>Vollbild</button>
        <button type="button" data-save>Speichern</button><button type="button" data-close aria-label="Bildansicht schließen">×</button>
      </div></header><div class="chat-viewer-stage"><img alt=""></div>
      <div class="chat-viewer-status" role="status"></div>`;
    viewer.querySelector(".chat-viewer-name").textContent=sourceName;
    stage=viewer.querySelector(".chat-viewer-stage");image=stage.querySelector("img");
    image.alt=original.alt;image.addEventListener("load",layout);image.src=button.dataset.imageUrl||original.src;
    viewer.querySelector("[data-close]").onclick=close;
    viewer.querySelector("[data-in]").onclick=()=>{zoom=Math.min(4,zoom*1.25);layout();};
    viewer.querySelector("[data-out]").onclick=()=>{zoom=Math.max(0.5,zoom/1.25);layout();};
    viewer.querySelector("[data-fit]").onclick=()=>{zoom=1;layout();stage.scrollTo(0,0);};
    viewer.querySelector("[data-full]").onclick=async()=>{
      try{
        if(document.fullscreenElement)await document.exitFullscreen();
        else if(viewer.requestFullscreen)await viewer.requestFullscreen();
      }catch{viewer.querySelector(".chat-viewer-status").textContent="Vollbild ist auf diesem Bildschirm nicht verfügbar.";}
      layout();
    };
    viewer.querySelector("[data-save]").onclick=()=>void save();
    viewer.addEventListener("click",event=>{if(event.target===viewer||event.target===stage)close();});
    document.body.appendChild(viewer);window.addEventListener("resize",layout);
    viewer.querySelector("[data-close]").focus();
    if(image.complete)layout();
  }
  document.addEventListener("click",event=>{
    const button=event.target.closest("[data-view-chat-image]");if(button)open(button);
  });
  document.addEventListener("keydown",event=>{
    if(!viewer)return;
    if(event.key==="Escape"){event.preventDefault();close();}
    else if(event.key==="Tab"){
      const buttons=[...viewer.querySelectorAll("button:not(:disabled)")],first=buttons[0],last=buttons.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    }
  });
  document.addEventListener("fullscreenchange",layout);
})();
