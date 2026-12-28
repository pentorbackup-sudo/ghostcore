(() => {
  "use strict";
  const trigger=document.getElementById("notification-trigger");
  if(!trigger) return;
  const paths={
    message:'<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H5l1.5-3.5A8.5 8.5 0 1 1 21 11.5Z"/>',
    friend:'<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M19 8v6m-3-3h6"/>',
    update:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
    warning:'<path d="M10.3 4.5 2.5 18a2 2 0 0 0 1.7 3h15.6a2 2 0 0 0 1.7-3L13.7 4.5a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 4h.01"/>',
  };
  const icon=kind=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[kind]||paths.update}</svg>`;
  const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const labels={message:"Nachrichten",friend:"Freunde",update:"Updates",warning:"Warnungen"};
  const panel=document.createElement("section");
  panel.id="notification-center"; panel.className="notification-center"; panel.hidden=true;
  panel.setAttribute("aria-label","Benachrichtigungscenter");
  document.body.appendChild(panel);
  let account="", items=[], desktop=true, filter="all", detailId="", connections=null, conversations=null;
  const storageKey=()=>`ghostcore.notifications.v1.${account}`;
  function save(){
    if(!account) return;
    try{localStorage.setItem(storageKey(),JSON.stringify({items,desktop}));}catch{}
  }
  function timeLabel(value){
    const date=new Date(value);
    if(!Number.isFinite(date.getTime())) return "Gerade eben";
    const age=Date.now()-date.getTime();
    if(age>=0&&age<60000) return "Gerade eben";
    if(age>=0&&age<3600000) return `Vor ${Math.floor(age/60000)} Min.`;
    return date.toLocaleString("de-DE",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
  }
  function render(){
    const unread=items.filter(item=>!item.read).length;
    document.getElementById("notification-pip").hidden=!unread;
    trigger.setAttribute("aria-label",unread?`Benachrichtigungen, ${unread} ungelesen`:"Benachrichtigungen");
    const list=filter==="all"?items:items.filter(item=>item.kind===filter);
    const detail=items.find(item=>item.id===detailId);
    const scroll=panel.querySelector(".notification-list")?.scrollTop||0;
    panel.innerHTML=`<div class="notification-heading"><div><span class="notification-eyebrow">GHOST CORE</span><h2>Benachrichtigungen</h2><p>${unread?`${unread} ungelesen`:"Alles gelesen"}</p></div><button type="button" class="notification-close" data-notify-close aria-label="Schließen">×</button></div>
      <div class="notification-tools"><button type="button" data-notify-read ${unread?"":"disabled"}>Alle als gelesen markieren</button><label><input type="checkbox" data-notify-desktop ${desktop?"checked":""}> Windows</label></div>
      <div class="notification-filters" aria-label="Benachrichtigungen filtern">${[["all","Alle"],...Object.entries(labels)].map(([key,label])=>`<button type="button" data-notify-filter="${key}" aria-pressed="${filter===key}">${label}</button>`).join("")}</div>
      <div class="notification-list">${detail?`<div class="notification-detail"><button type="button" data-notify-back>← Zurück</button><h3>${esc(detail.title)}</h3><p>${esc(detail.body)}</p><ul>${(detail.notes||[]).map(note=>`<li>${esc(note)}</li>`).join("")}</ul></div>`:list.length?list.map(item=>`<button type="button" class="notification-item ${item.read?"":"is-unread"}" data-notify-id="${esc(item.id)}"><span class="notification-icon ${esc(item.kind)}">${icon(item.kind)}</span><span class="notification-copy"><b>${esc(item.title)}</b><span>${esc(item.body)}</span><small>${esc(timeLabel(item.at))}</small></span>${item.read?"":'<i class="notification-dot" aria-label="Ungelesen"></i>'}</button>`).join(""):`<div class="notification-empty">${icon("update")}<b>Keine Meldungen</b><span>Hier erscheinen deine Benachrichtigungen.</span></div>`}</div>`;
    panel.querySelector(".notification-list").scrollTop=scroll;
  }
  function close(){panel.hidden=true;detailId="";trigger.setAttribute("aria-expanded","false");}
  function open(){
    const rect=trigger.getBoundingClientRect();
    panel.style.right=`${Math.max(12,innerWidth-rect.right)}px`;
    panel.style.top=`${rect.bottom+8}px`;
    render();panel.hidden=false;trigger.setAttribute("aria-expanded","true");
  }
  function route(target){
    if(!target||!account) return;
    if(target.page==="friends") openFriendsMenu();
    else if(target.page==="chat"&&target.conversationId) {
      go("messages"); void openConversationById(target.conversationId,target.username||"");
    }else if(target.page==="dashboard") go("dashboard");
  }
  function add(item,{native=false,read=false}={}){
    if(!account||!item.id||items.some(existing=>existing.id===item.id)) return;
    const entry={...item,at:item.at||new Date().toISOString(),read};
    items.unshift(entry);items=items.slice(0,150);save();render();
    if(native&&desktop&&!read) window.ghostNotificationsNative?.show({title:entry.title,body:entry.body,target:{...entry.target,notificationId:entry.id}});
  }
  const stamp=value=>{
    const d=new Date(value);return Number.isFinite(d.getTime())?d.toISOString():String(value||"");
  };
  const messageKey=(id,at)=>`message:${id}:${stamp(at)}`;
  function messageEntry(id,at,conversation){
    const name=conversation?.display_name||conversation?.username;
    return {id:messageKey(id,at),kind:"message",title:name?`Nachricht von ${name}`:"Neue Nachricht",body:"Öffne den Chat, um die Nachricht zu lesen.",at:stamp(at),target:{page:"chat",conversationId:id,username:conversation?.username||""}};
  }
  function activate(username,version){
    if(!username||account===username) return;
    account=username;items=[];desktop=true;connections=null;conversations=null;filter="all";
    try{
      const saved=JSON.parse(localStorage.getItem(storageKey())||"null");
      if(Array.isArray(saved?.items)) items=saved.items.slice(0,150);
      if(typeof saved?.desktop==="boolean") desktop=saved.desktop;
    }catch{}
    const releaseNotes={
      "4.3.9":["Benachrichtigungscenter mit Kategorien und Lesestatus.","Windows-Benachrichtigungen für Nachrichten und Freundschaftsanfragen.","Benachrichtigungen lassen sich über die Glocke öffnen."],
      "4.3.10":["Command Center mit Schnellzugriffen.","Game Hub mit lokal erfasster Spielzeit und Sortierung.","Ghost Core läuft nach dem Schließen im Infobereich weiter."],
      "4.3.11":["Spiele werden beim Start automatisch eingelesen.","Game Hub lädt lokale Symbole und offizielle Cover.","Game Mode zeigt erkannte Spiele mit Bildern in einer Galerie."],
      "4.3.12":["Ältere Energie-Backups werden wieder korrekt gelesen.","Neue Energie-Backups speichern 32-Bit-Werte im richtigen Format.","Die Tweak-Liste und gespeicherte Snapshots unterstützen ältere Werte."],
      "4.4.0":["Game DNA ist im Game Hub verfügbar.","Lokale Sitzungsverläufe zeigen CPU- und RAM-Auslastung.","Spieleinstellungen, Hardware und eigene Notizen sind pro Spiel sichtbar."],
      "4.4.1":["Game Hub nutzt überarbeitete Banner und vollständig lesbare Titel.","Die Systemprüfung zeigt ihren Ablauf mit klaren Phasen.","Die Dashboard-Ansicht verzichtet auf den großen System-Score."],
      "4.4.2":["Roblox und ROB RUN haben getrennte Breitbilder.","Netzwerk-Presets für Adapter-Energie und Ethernet-MTU sind verfügbar."],
    };
    if(version) add({id:`release:${version}`,kind:"update",title:`Ghost Core ${version}`,body:"Versionshinweise zur installierten Ausgabe.",notes:releaseNotes[version]||[]});
    render();
  }
  function sync(nextConnections,nextConversations){
    if(!account) return;
    if(Array.isArray(nextConnections)){
      const previous=connections;
      nextConnections.forEach(person=>{
        const name=person.display_name||person.username||"Ein Freund";
        const old=previous?.find(p=>p.request_id===person.request_id);
        if(person.relationship==="incoming") add({id:`request:${person.request_id}`,kind:"friend",title:`Freundschaftsanfrage von ${name}`,body:"Öffne deine Freunde, um zu antworten.",at:person.created_at,target:{page:"friends"}},{native:previous!==null});
        if(old?.relationship==="outgoing"&&person.relationship==="friend") add({id:`accepted:${person.request_id}`,kind:"friend",title:`${name} ist jetzt dein Freund`,body:"Eure Freundschaftsanfrage wurde angenommen.",target:{page:"friends"}},{native:true});
      });
      connections=nextConnections.map(p=>({request_id:p.request_id,relationship:p.relationship}));
    }
    if(Array.isArray(nextConversations)){
      const previous=conversations;
      nextConversations.forEach(conversation=>{
        const count=Number(conversation.unread_count)||0;
        const old=previous?.get(conversation.conversation_id)||0;
        if(count>old&&conversation.last_message_at) add(messageEntry(conversation.conversation_id,conversation.last_message_at,conversation),{native:previous!==null});
      });
      conversations=new Map(nextConversations.map(c=>[c.conversation_id,Number(c.unread_count)||0]));
    }
  }
  function receiveMessage(event,known,visible){
    if(!account||!event.conversationId||!event.createdAt) return;
    const conversation=known?.find(c=>c.conversation_id===event.conversationId);
    add(messageEntry(event.conversationId,event.createdAt,conversation),{native:!visible,read:visible});
  }
  function requestSent(name){add({id:`sent:${name}:${Date.now()}`,kind:"friend",title:"Freundschaftsanfrage gesendet",body:`Deine Anfrage an ${name} wurde gesendet.`,target:{page:"friends"}},{native:true});}
  function warning(message){
    if(!account) return;
    const body=String(message||"Ein Vorgang benötigt Aufmerksamkeit.").slice(0,240);
    add({id:`warning:${body}:${Math.floor(Date.now()/60000)}`,kind:"warning",title:"Hinweis von Ghost Core",body},{native:true});
  }
  function deactivate(){account="";items=[];connections=null;conversations=null;close();render();}
  trigger.addEventListener("click",()=>panel.hidden?open():close());
  panel.addEventListener("click",event=>{
    const button=event.target.closest("button");if(!button) return;
    if(button.hasAttribute("data-notify-close")){close();trigger.focus();}
    else if(button.hasAttribute("data-notify-read")){items.forEach(item=>item.read=true);save();render();}
    else if(button.hasAttribute("data-notify-back")){detailId="";render();}
    else if(button.dataset.notifyFilter){filter=button.dataset.notifyFilter;detailId="";render();}
    else if(button.dataset.notifyId){
      const item=items.find(entry=>entry.id===button.dataset.notifyId);if(!item) return;
      item.read=true;save();
      if(item.kind==="update"){detailId=item.id;render();return;}
      render();close();route(item.target);
    }
  });
  panel.addEventListener("change",event=>{
    if(event.target.matches("[data-notify-desktop]")){desktop=event.target.checked;save();}
  });
  document.addEventListener("pointerdown",event=>{if(!panel.hidden&&!panel.contains(event.target)&&!trigger.contains(event.target)) close();});
  document.addEventListener("keydown",event=>{if(event.key==="Escape"&&!panel.hidden){close();trigger.focus();}});
  window.addEventListener("resize",()=>{if(!panel.hidden) open();});
  window.ghostNotificationsNative?.onOpen(target=>{
    const item=items.find(entry=>entry.id===target?.notificationId);
    if(item){item.read=true;save();render();}
    close();route(target);
  });
  window.GhostNotifications={activate,deactivate,sync,receiveMessage,requestSent,warning};
  render();
})();
