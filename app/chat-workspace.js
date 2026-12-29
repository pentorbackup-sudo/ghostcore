// Local tools for the chat view. Saved markers contain IDs only.
(function (root) {
  const views = new Map(), drafts = new Map();
  let context = { id: "", account: "" };
  let listQuery = "", unreadOnly = false, friendFilter = "all";
  const storageKey = "ghostcore.saved-messages.v1";
  const viewKey = (account, id) => JSON.stringify([account, id]);
  function view() {
    const key = viewKey(context.account, context.id);
    if (!views.has(key)) views.set(key, { mode: "", query: "", index: 0 });
    return views.get(key);
  }
  function saved() {
    try { return JSON.parse(localStorage.getItem(storageKey) || "{}") || {}; }
    catch { return {}; }
  }
  function savedIds() {
    const ids = saved()[viewKey(context.account, context.id)];
    return new Set(Array.isArray(ids) ? ids : []);
  }
  function toggleSaved(id) {
    const all = saved(), key = viewKey(context.account, context.id), ids = savedIds();
    if (ids.has(id)) ids.delete(id); else ids.add(id);
    all[key] = [...ids];
    try { localStorage.setItem(storageKey, JSON.stringify(all)); } catch {}
  }
  function header() {
    return `<button class="icon-btn workspace-chat-action" type="button" data-chat-mode="search" aria-label="Nachrichten suchen" title="Nachrichten suchen" aria-pressed="false"><i data-lucide="search"></i></button>
      <button class="icon-btn workspace-chat-action" type="button" data-chat-mode="saved" aria-label="Gemerkte Nachrichten" title="Gemerkte Nachrichten" aria-pressed="false"><i data-lucide="bookmark"></i></button>`;
  }
  function panel() {
    return `<div class="workspace-chat-panel" hidden>
      <label class="workspace-chat-search"><i data-lucide="search"></i><input id="chat-local-search" type="search" placeholder="In diesem Chat suchen …" aria-label="In diesem Chat suchen"></label>
      <span class="workspace-search-count" role="status"></span>
      <button type="button" data-chat-step="-1" aria-label="Vorheriger Treffer"><i data-lucide="chevron-up"></i></button>
      <button type="button" data-chat-step="1" aria-label="Nächster Treffer"><i data-lucide="chevron-down"></i></button>
      <button type="button" data-chat-panel-close aria-label="Chat-Ansicht schließen"><i data-lucide="x"></i></button>
    </div>`;
  }
  function actions(id) {
    // The ID is escaped by the caller before it is inserted into markup.
    return `<span class="workspace-message-actions">
      <button type="button" data-message-action="quote" data-action-id="${id}" title="Zitat einfügen" aria-label="Zitat einfügen"><i data-lucide="quote"></i></button>
      <button type="button" data-message-action="copy" data-action-id="${id}" title="Text kopieren" aria-label="Text kopieren"><i data-lucide="copy"></i></button>
      <button type="button" data-message-action="save" data-action-id="${id}" title="Lokal merken" aria-label="Nachricht lokal merken" aria-pressed="false"><i data-lucide="bookmark"></i></button>
    </span>`;
  }
  function listTools() {
    return `<div class="workspace-list-tools">
      <label><i data-lucide="search"></i><input id="chat-list-search" type="search" placeholder="Chats suchen" aria-label="Chats suchen"></label>
      <button type="button" data-chat-unread aria-pressed="false" title="Nur ungelesene Chats" aria-label="Nur ungelesene Chats"><i data-lucide="mail"></i></button>
    </div><div class="workspace-list-empty" hidden>Keine passenden Chats.</div>`;
  }
  function friendTools() {
    return `<div class="workspace-friend-filters" role="group" aria-label="Freunde filtern">
      ${[["all","Alle"],["online","Online"],["playing","Im Spiel"]].map(([id,label])=>
        `<button type="button" data-friend-filter="${id}" aria-pressed="${friendFilter===id}">${label}</button>`).join("")}
    </div>`;
  }
  function refreshList() {
    const list = document.querySelector("#social-list-content");
    const tools = document.querySelector(".workspace-list-tools");
    if (tools) {
      const input = tools.querySelector("input");
      if (input.value !== listQuery) input.value = listQuery;
      tools.querySelector("[data-chat-unread]").setAttribute("aria-pressed", String(unreadOnly));
    }
    if (list) {
      let count = 0;
      list.querySelectorAll("[data-open-conversation]").forEach(row => {
        const match = row.textContent.toLocaleLowerCase().includes(listQuery.trim().toLocaleLowerCase());
        const visible = match && (!unreadOnly || Boolean(row.querySelector(".unread-count")));
        row.hidden = !visible; if (visible) count++;
      });
      const empty = document.querySelector(".workspace-list-empty");
      if (empty) empty.hidden = !(list.querySelector("[data-open-conversation]") && !count);
    }
    let count = 0;
    document.querySelectorAll("[data-friend-filter]").forEach(button =>
      button.setAttribute("aria-pressed", String(button.dataset.friendFilter === friendFilter)));
    document.querySelectorAll("[data-friend-row]").forEach(row => {
      const visible = friendFilter === "all" || row.dataset.friendPresence === friendFilter ||
        (friendFilter === "online" && row.dataset.friendPresence === "playing");
      row.hidden = !visible; if (visible) count++;
    });
    const friendEmpty = document.querySelector(".workspace-friend-empty");
    if (friendEmpty) friendEmpty.hidden = count > 0;
  }
  function refreshChat(scroll = false) {
    const chat = document.querySelector(".chat-window");
    if (!chat || !context.id) return;
    const current = view(), ids = savedIds();
    const panel = chat.querySelector(".workspace-chat-panel");
    if (!panel) return;
    panel.hidden = !current.mode;
    const search = panel.querySelector("input");
    search.parentElement.hidden = current.mode !== "search";
    if (search.value !== current.query) search.value = current.query;
    panel.querySelectorAll("[data-chat-step]").forEach(b => b.hidden = current.mode !== "search");
    chat.querySelectorAll("[data-chat-mode]").forEach(b =>
      b.setAttribute("aria-pressed", String(b.dataset.chatMode === current.mode)));
    const matches = [];
    chat.querySelectorAll("[data-chat-message]").forEach(row => {
      const id = row.dataset.chatMessage;
      const text = row.querySelector(".chat-message-body")?.textContent || "";
      const match = Boolean(current.query.trim()) && text.toLocaleLowerCase().includes(current.query.trim().toLocaleLowerCase());
      row.hidden = current.mode === "saved" && !ids.has(id);
      row.classList.toggle("workspace-match", current.mode === "search" && match);
      row.classList.remove("workspace-current-match");
      if (match) matches.push(row);
      const save = row.querySelector('[data-message-action="save"]');
      save?.setAttribute("aria-pressed", String(ids.has(id)));
    });
    chat.querySelectorAll(".chat-day-divider").forEach(d => d.hidden = current.mode === "saved");
    const count = panel.querySelector(".workspace-search-count");
    if (current.mode === "saved") {
      const visible = chat.querySelectorAll("[data-chat-message]:not([hidden])").length;
      count.textContent = visible ? `Lokal gemerkt · ${visible}` : "Keine gemerkten Nachrichten in diesem Verlauf";
    } else {
      current.index = Math.min(Math.max(0, current.index), Math.max(0, matches.length - 1));
      count.textContent = current.query.trim() ? `${matches.length ? current.index + 1 : 0} / ${matches.length}` : "Suche im geladenen Verlauf";
      if (current.mode === "search" && matches[current.index]) {
        matches[current.index].classList.add("workspace-current-match");
        if (scroll) matches[current.index].scrollIntoView({ block: "center" });
      }
    }
  }
  function mount(id, account) {
    context = { id: id || "", account: account || "" };
    const input = document.querySelector("#chat-message-input");
    const key = viewKey(context.account, context.id);
    if (input && !input.value) input.value = drafts.get(key) || "";
    const scroll = document.querySelector("#chat-messages");
    const jump = document.querySelector(".workspace-jump-latest");
    if (scroll && jump) {
      const updateJump = () => { jump.hidden = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 80; };
      scroll.onscroll = updateJump;
      jump.onclick = () => {
        const reduced = document.documentElement.dataset.appearanceMotion === "reduced" ||
          matchMedia("(prefers-reduced-motion: reduce)").matches;
        scroll.scrollTo({ top: scroll.scrollHeight, behavior: reduced ? "instant" : "smooth" });
      };
      updateJump();
    }
    refreshList(); refreshChat();
  }
  function clearDraft(id, body) {
    const key = viewKey(context.account, id);
    if (drafts.get(key) === body) drafts.delete(key);
  }
  function copyText(text) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
    const area = document.createElement("textarea");
    area.value = text; area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    const ok = document.execCommand("copy"); area.remove();
    return ok ? Promise.resolve() : Promise.reject(Error("Kopieren fehlgeschlagen"));
  }
  if (root) {
    root.document.addEventListener("input", event => {
      const target = event.target;
      if (target.id === "chat-message-input" && context.id) drafts.set(viewKey(context.account, context.id), target.value);
      if (target.id === "chat-local-search") { view().query = target.value; view().index = 0; refreshChat(true); }
      if (target.id === "chat-list-search") { listQuery = target.value; refreshList(); }
    });
    root.document.addEventListener("click", async event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-chat-unread")) { unreadOnly = !unreadOnly; refreshList(); return; }
      if (button.dataset.friendFilter) { friendFilter = button.dataset.friendFilter; refreshList(); return; }
      if (button.dataset.chatMode || button.hasAttribute("data-chat-panel-close")) {
        const current = view();
        current.mode = button.dataset.chatMode === current.mode ? "" : (button.dataset.chatMode || "");
        refreshChat();
        if (current.mode === "search") document.querySelector("#chat-local-search")?.focus();
        return;
      }
      if (button.dataset.chatStep) {
        const current = view();
        const count = document.querySelectorAll(".workspace-match").length;
        if (count) current.index = (current.index + Number(button.dataset.chatStep) + count) % count;
        refreshChat(true); return;
      }
      if (button.dataset.messageAction) {
        const row = button.closest("[data-chat-message]");
        const text = row?.querySelector(".chat-message-body")?.textContent || "";
        if (button.dataset.messageAction === "save") { toggleSaved(button.dataset.actionId); refreshChat(); return; }
        if (button.dataset.messageAction === "copy" && text) {
          try { await copyText(text); root.toast?.("Nachricht kopiert", "copy"); }
          catch { root.toast?.("Kopieren nicht möglich", "triangle-alert"); }
        }
        if (button.dataset.messageAction === "quote" && text) {
          const input = document.querySelector("#chat-message-input");
          if (!input) return;
          const quote = text.split("\n").map(line => "> " + line).join("\n") + "\n";
          if (quote.length + input.value.length > input.maxLength) {
            root.toast?.("Zitat ist für den Entwurf zu lang", "triangle-alert"); return;
          }
          input.value = quote + input.value;
          input.dispatchEvent(new Event("input", { bubbles: true })); input.focus();
        }
      }
    });
    root.document.addEventListener("keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" &&
          document.querySelector(".chat-window [data-chat-mode=search]")) {
        event.preventDefault();
        if (view().mode !== "search") document.querySelector("[data-chat-mode=search]")?.click();
        document.querySelector("#chat-local-search")?.focus();
        return;
      }
      if (event.key === "Escape" && event.target.id === "chat-local-search") {
        view().mode = ""; refreshChat();
        document.querySelector('[data-chat-mode="search"]')?.focus();
      }
    });
  }
  const api = { header, panel, actions, listTools, friendTools, mount, clearDraft };
  if (root) root.GhostChatWorkspace = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof window === "undefined" ? null : window);
