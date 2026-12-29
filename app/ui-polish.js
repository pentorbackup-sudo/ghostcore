// Rendering helpers for the desktop shell. The app supplies state and actions.
// Avoid replacing the page when background refreshes produce identical markup.
function replacePageContent(markup) {
  const content = document.querySelector("#content");
  if (!content) return false;
  if (content._pageKey === state.page && content._pageMarkup === markup) return false;
  const active = document.activeElement;
  const focusId = active?.id && content.contains(active) ? active.id : null;
  const selection = focusId && typeof active.selectionStart === "number"
    ? [active.selectionStart, active.selectionEnd] : null;
  const scroll = content.scrollTop;
  const details = new Map(Array.from(content.querySelectorAll("details[id]"), el => [el.id, el.open]));
  content.innerHTML = markup;
  content._pageKey = state.page;
  content._pageMarkup = markup;
  content.querySelectorAll("details[id]").forEach(el => {
    if (details.has(el.id)) el.open = details.get(el.id);
  });
  const replacement = focusId && document.getElementById(focusId);
  if (replacement && content.contains(replacement)) {
    replacement.focus({ preventScroll: true });
    if (selection && typeof replacement.setSelectionRange === "function") {
      try { replacement.setSelectionRange(...selection); } catch {}
    }
  }
  content.scrollTop = scroll;
  return true;
}

function renderPendingIcons() {
  if (!window.lucide?.icons) return;
  document.querySelectorAll("i[data-lucide]").forEach(node => {
    const name = node.getAttribute("data-lucide");
    const key = name.split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join("");
    const definition = lucide.icons[key];
    if (!definition) return;
    const attributes = Object.fromEntries(Array.from(node.attributes, attr => [attr.name, attr.value]));
    attributes.class = ["lucide", "lucide-" + name, attributes.class].filter(Boolean).join(" ");
    const [tag, defaults, children] = definition;
    const svg = lucide.createElement([tag, { ...defaults, ...attributes }, children]);
    node.replaceWith(svg);
  });
}

function renderStableNav() {
  const root = document.querySelector("#nav");
  if (!root) return;
  if (!root.dataset.stableNav) {
    root.innerHTML = NAV.map(group => `<section class="nav-group">
      <h6>${escapeHtml(group.group)}</h6>
      ${group.items.map(item => `<button class="nav-item ${item.comingSoon ? "coming-soon" : ""} ${item.isNew ? "is-new" : ""}" type="button" data-id="${item.id}" title="${escapeHtml(item.label)}">
        <i data-lucide="${item.icon}"></i><span class="lbl">${escapeHtml(item.label)}</span>
        ${item.isNew ? '<span class="nav-badge">NEW</span>' : ""}
        ${item.comingSoon ? '<span class="nav-badge soon">Coming Soon</span>' : ""}
        <span class="count mono" hidden></span></button>`).join("")}
    </section>`).join("");
    root.dataset.stableNav = "true";
    root.addEventListener("click", event => {
      const button = event.target.closest(".nav-item[data-id]");
      if (button && root.contains(button) && button.dataset.id !== state.page) go(button.dataset.id);
    });
    icons();
  }
  root.querySelectorAll(".nav-item").forEach(button => {
    const active = button.dataset.id === state.page;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
    const count = activeCount(button.dataset.id);
    const label = button.querySelector(".count");
    if (label.textContent !== String(count || "")) label.textContent = count || "";
    label.hidden = !count;
  });
}

function renderStableFriendRail(renderContent) {
  const root = document.querySelector("#friend-rail-list");
  if (!root) return;
  updateFriendRailProfile();
  const signature = JSON.stringify([
    socialState.status, socialState.error, Boolean(socialState.profile?.username),
    socialState.connections.map(p => [p.username, p.display_name, p.avatar_url, p.relationship]),
    socialState.conversations.map(c => [c.conversation_id,c.username,c.unread_count]),
    socialState.presence.map(p => [p.username, p.online, p.status, p.game_name]),
    socialState.friendRailQuery, Boolean(socialState.currentGame)
  ]);
  if (root._socialSignature === signature) return;
  const groups = new Map(Array.from(root.querySelectorAll(".friend-rail-section"),
    section => [section.dataset.railGroup, section.open]));
  const openMenus = new Set(Array.from(root.querySelectorAll(".friend-rail-menu[open]"),
    menu => menu.dataset.railMenu));
  const scroll = root.scrollTop;
  renderContent();
  root.querySelectorAll(".friend-rail-section").forEach(section => {
    if (groups.has(section.dataset.railGroup)) section.open = groups.get(section.dataset.railGroup);
  });
  root.querySelectorAll(".friend-rail-menu").forEach(menu => {
    if (openMenus.has(menu.dataset.railMenu)) menu.open = true;
  });
  root.scrollTop = scroll;
  root._socialSignature = signature;
}

function friendHubAvatar(person) {
  const url = typeof person.avatar_url === "string" && /^https:\/\//i.test(person.avatar_url)
    ? `<img src="${escapeHtml(person.avatar_url)}" alt="" loading="lazy">`
    : escapeHtml(socialInitial(person.display_name || person.username));
  return `<span class="hub-avatar">${url}</span>`;
}

function friendHubIdentity(person, subtitle = "") {
  const presence = person.relationship === "friend" && subtitle ? presenceFor(person.username) : null;
  const dot = person.relationship === "friend" && subtitle ? `<span class="hub-presence ${friendPresenceClass(presence)}"></span>` : "";
  return `<span class="hub-person"><span class="hub-avatar-wrap">${friendHubAvatar(person)}${dot}</span><span class="hub-person-copy">
    <b>${escapeHtml(person.display_name || person.username)}</b>
    ${subtitle ? `<small class="${person.relationship === "friend" ? "presence-"+friendPresenceClass(presence) : ""}">${escapeHtml(subtitle)}</small>` : ""}
  </span></span>`;
}

function friendHubEmpty(icon, title, description) {
  return `<div class="hub-empty"><span class="hub-empty-icon"><i data-lucide="${icon}"></i></span>
    <span><b>${escapeHtml(title)}</b><small>${escapeHtml(description)}</small></span></div>`;
}

function friendSearchMarkup() {
  if (socialState.searchBusy) return '<div class="hub-search-note" role="status">Suche läuft …</div>';
  if (socialState.searchError) return `<div class="hub-search-note" role="status">${escapeHtml(socialState.searchError)}</div>`;
  if (socialState.searchQuery.trim().length < 2) return "";
  if (!socialState.searchResults.length) return '<div class="hub-search-note" role="status">Keine passenden Konten gefunden.</div>';
  const displayCounts = new Map();
  const displayKey = person => (person.display_name || person.username).trim().toLocaleLowerCase();
  socialState.searchResults.forEach(person => displayCounts.set(displayKey(person), (displayCounts.get(displayKey(person)) || 0) + 1));
  return socialState.searchResults.map(person => {
    const labels = {friend:"Befreundet", incoming:"Anfrage erhalten", outgoing:"Anfrage gesendet"};
    const action = person.relationship === "none"
      ? `<button class="btn btn-primary btn-sm" type="button" data-send-request="${escapeHtml(person.username)}"><i data-lucide="user-round-plus"></i> Anfrage senden</button>`
      : person.relationship === "friend"
        ? `<button class="btn btn-ghost btn-sm" type="button" data-open-user="${escapeHtml(person.username)}"><i data-lucide="message-circle"></i> Nachricht</button>`
        : `<span class="hub-tag">${escapeHtml(labels[person.relationship] || "")}</span>`;
    const disambiguation = displayCounts.get(displayKey(person)) > 1 ? `Discord-Benutzername: ${person.username}` : "";
    return `<div class="hub-person-row">${friendHubIdentity(person, disambiguation)}<div class="hub-row-actions">${action}</div></div>`;
  }).join("");
}

function friendHubLists() {
  const incoming = socialState.connections.filter(p => p.relationship === "incoming");
  const outgoing = socialState.connections.filter(p => p.relationship === "outgoing");
  const friends = socialState.connections.filter(p => p.relationship === "friend");
  const section = (icon, title, count, rows, empty) => `<section class="hub-section">
    <header class="hub-section-head"><span class="hub-section-icon"><i data-lucide="${icon}"></i></span>
      <h3>${title}</h3><span class="hub-count">${count}</span></header>
    <div class="hub-section-body">${rows || empty}</div></section>`;
  const friendRows = friends.map(person => {
    const presence = presenceFor(person.username);
    const status = friendPresenceText(presence);
    return `<div class="hub-person-row" data-friend-row data-friend-presence="${presence?.online?(presence.game_name?"playing":"online"):"offline"}">${friendHubIdentity(person, status)}
      <div class="hub-row-actions">
        <button class="hub-icon-action" type="button" data-open-user="${escapeHtml(person.username)}" aria-label="Nachricht an ${escapeHtml(person.username)}" title="Nachricht"><i data-lucide="message-circle"></i></button>
        <details class="hub-row-menu" data-social-menu="${escapeHtml(person.username)}"><summary aria-label="Weitere Aktionen für ${escapeHtml(person.username)}"><i data-lucide="ellipsis"></i></summary>
          <div class="hub-menu-options">
            ${socialState.currentGame ? `<button type="button" data-invite-game="${escapeHtml(person.username)}">Zum Spiel einladen</button>` : ""}
            <button type="button" data-remove-friend="${escapeHtml(person.username)}">Freund entfernen</button>
            <button type="button" data-block-user="${escapeHtml(person.username)}">Blockieren</button>
          </div></details>
      </div></div>`;
  }).join("");
  const incomingRows = incoming.map(person => `<div class="hub-person-row hub-request-row">${friendHubIdentity(person)}
    <div class="hub-row-actions"><button class="btn btn-primary btn-sm" type="button" data-respond="${escapeHtml(person.request_id)}" data-accept="true">Annehmen</button>
    <button class="btn btn-ghost btn-sm" type="button" data-respond="${escapeHtml(person.request_id)}" data-accept="false">Ablehnen</button></div></div>`).join("");
  const outgoingRows = outgoing.map(person => `<div class="hub-person-row hub-request-row">${friendHubIdentity(person, "Ausstehend")}
    <div class="hub-row-actions"><button class="btn btn-ghost btn-sm" type="button" data-cancel-request="${escapeHtml(person.request_id)}">Zurückziehen</button></div></div>`).join("");
  const blockedRows = socialState.blocks.map(person => `<div class="hub-person-row">${friendHubIdentity(person)}
    <button class="btn btn-ghost btn-sm" type="button" data-unblock-user="${escapeHtml(person.username)}">Entblocken</button></div>`).join("");
  return `<div class="hub-grid">
    ${section("users", "Freunde", friends.length, friends.length
      ? GhostChatWorkspace.friendTools() + friendRows + '<div class="workspace-friend-empty" hidden>Keine Freunde in dieser Ansicht.</div>'
      : "", friendHubEmpty("users", "Noch keine Freunde", "Suche oben nach einem Discord-Anzeigenamen."))}
    ${section("inbox", "Anfragen", incoming.length + outgoing.length,
      (incoming.length ? '<div class="hub-subhead">Eingehend</div>' + incomingRows : "") +
      (outgoing.length ? '<div class="hub-subhead">Ausgehend</div>' + outgoingRows : ""),
      friendHubEmpty("inbox", "Keine offenen Anfragen", "Eingehende und gesendete Anfragen erscheinen hier."))}
    </div>
    <details class="hub-blocked" data-social-section="blocked"><summary><i data-lucide="chevron-right"></i> Blockierte Konten <span class="hub-count">${socialState.blocks.length}</span></summary>
      <div class="hub-section-body">${blockedRows || friendHubEmpty("ban", "Keine blockierten Konten", "Blockierte Konten werden hier angezeigt.")}</div>
    </details>`;
}

function friendHubMarkup() {
  return `<div class="social-hub">
    <div class="social-hub-tabs" role="group" aria-label="Nachrichten und Freunde">
      <button type="button" data-social-view="chats"><i data-lucide="messages-square"></i> Chats</button>
      <button type="button" class="active" data-social-view="friends" aria-current="page"><i data-lucide="users"></i> Freunde & Anfragen</button>
    </div>
    <section class="hub-search-card">
      <span class="hub-search-icon"><i data-lucide="user-round-plus"></i></span>
      <div class="hub-search-main"><h3>Freunde hinzufügen</h3><p>Suche nach dem sichtbaren Discord-Anzeigenamen, auch mit Leerzeichen.</p>
        <label class="hub-search-field"><i data-lucide="search"></i><input id="social-user-search" maxlength="48" autocomplete="off" value="${escapeHtml(socialState.searchQuery)}" placeholder="Discord-Anzeigename, z. B. Rolex AZ" aria-label="Discord-Anzeigename suchen"></label>
        <div id="hub-search-results" class="hub-search-results" aria-live="polite">${friendSearchMarkup()}</div>
      </div>
    </section>
    ${friendHubLists()}
  </div>`;
}

function friendHubPage(error, syncNotice, noUsername) {
  return `<div class="page social-friends-page">
    <div class="page-head"><div><div class="crumb">GHOST CORE / NACHRICHTEN</div>
      <h2>Freunde & Nachrichten</h2><p>Verwalte deine Kontakte, Anfragen und privaten Chats.</p></div>
      <div class="head-actions">
        <button class="btn btn-ghost btn-sm" id="social-demo-open">Demo-Chat testen</button>
        <button class="btn btn-ghost btn-sm" id="social-refresh"><i data-lucide="rotate-cw"></i> Aktualisieren</button>
      </div>
    </div>
    ${socialState.demoMode ? '<div class="chat-demo-notice">Demo-Modus · Nachrichten bleiben lokal auf diesem PC.</div>' : ""}
    ${error}${syncNotice}
    ${noUsername ? '<div class="social-error">Dein Discord-Benutzername ist noch nicht verfügbar.</div>' : ""}
    ${friendHubMarkup()}
  </div>`;
}

function updateFriendSearchResults() {
  const root = document.querySelector("#hub-search-results");
  if (!root) return;
  const markup = friendSearchMarkup();
  if (root._source !== markup) {
    root.innerHTML = markup;
    root._source = markup;
    root.querySelectorAll("[data-send-request]").forEach(button => {
      button.onclick = () => sendSocialRequest(button.dataset.sendRequest);
    });
    root.querySelectorAll("[data-open-user]").forEach(button => {
      button.onclick = () => openConversation(button.dataset.openUser);
    });
    icons();
  }
  const content = document.querySelector("#content");
  if (content && state.page === "messages") content._socialMarkup = messagesPage();
}

let socialEmojiPicker = null;
let socialEmojiPickerAnchor = null;
let socialEmojiPickerMode = "";
let socialEmojiPickerMessage = "";
let socialEmojiPickerGroup = "Alle";
let socialEmojiPickerTone = "standard";
let socialEmojiPickerLimit = 160;
let socialEmojiSelection = null;
const socialRecentEmojis = [];
let socialEmojiEntries = null;

function closeSocialEmojiPicker(restoreFocus = false) {
  if (!socialEmojiPicker || socialEmojiPicker.hidden) return;
  const anchor = socialEmojiPickerAnchor;
  socialEmojiPicker.hidden = true;
  anchor?.setAttribute("aria-expanded", "false");
  socialEmojiPickerAnchor = null;
  if (restoreFocus && anchor?.isConnected) anchor.focus({ preventScroll: true });
}

function renderSocialEmojiOptions() {
  const picker = socialEmojiPicker;
  const query = picker.querySelector("input").value.trim().toLocaleLowerCase();
  const normalize = value => value.normalize("NFKD").replace(/\p{M}|\uFE0F/gu, "").toLocaleLowerCase();
  if (!socialEmojiEntries) socialEmojiEntries = GhostSocialEmojis.groups.flatMap(group =>
    group.items.map(([emoji, label, keywords = ""]) => ({
      emoji, label, group: group.name, search: normalize([emoji, label, keywords, group.name].join(" ")),
      tone: emoji.match(/[🏻🏼🏽🏾🏿]/gu) || [],
    })));
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const exact = query ? socialEmojiEntries.filter(item =>
    item.emoji.replace(/\uFE0F/g, "") === query.replace(/\uFE0F/g, "")) : [];
  const filtered = (exact.length ? exact : socialEmojiEntries).filter(item => {
    if (socialEmojiPickerGroup !== "Alle" && item.group !== socialEmojiPickerGroup) return false;
    if (terms.length) return terms.every(term => item.search.includes(term));
    if (socialEmojiPickerTone === "standard") return !item.tone.length || item.group === "Bausteine";
    if (socialEmojiPickerTone === "all") return true;
    return item.tone.includes(socialEmojiPickerTone);
  });
  if (!query && socialEmojiPickerGroup === "Alle") {
    const rank = new Map(socialRecentEmojis.map((emoji, index) => [emoji, index]));
    filtered.sort((a, b) => (rank.get(a.emoji) ?? 100) - (rank.get(b.emoji) ?? 100));
  }
  picker.querySelector(".emoji-picker-grid").innerHTML = filtered.length
    ? filtered.slice(0, socialEmojiPickerLimit).map(item => `<button type="button" class="emoji-option" data-emoji="${escapeHtml(item.emoji)}" title="${escapeHtml(item.label)}" aria-label="${escapeHtml(item.label)}">${item.emoji}</button>`).join("")
    : '<p class="emoji-no-results">Kein Emoji gefunden.</p>';
  const more = picker.querySelector(".emoji-picker-more");
  more.hidden = filtered.length <= socialEmojiPickerLimit;
  more.textContent = `Mehr anzeigen (${Math.min(socialEmojiPickerLimit, filtered.length)} / ${filtered.length})`;
  picker.querySelectorAll("[data-emoji-group]").forEach(button =>
    button.setAttribute("aria-pressed", String(button.dataset.emojiGroup === socialEmojiPickerGroup)));
}

function ensureSocialEmojiPicker() {
  if (socialEmojiPicker) return socialEmojiPicker;
  const picker = document.createElement("section");
  picker.className = "emoji-picker";
  picker.hidden = true;
  picker.setAttribute("role", "dialog");
  picker.setAttribute("aria-label", "Emoji auswählen");
  picker.innerHTML = `<div class="emoji-picker-title"><b>Emoji auswählen</b><button type="button" class="emoji-picker-close" aria-label="Emoji-Auswahl schließen">×</button></div>
    <input type="search" class="emoji-search" placeholder="Emoji suchen …" aria-label="Emoji suchen" autocomplete="off">
    <label class="emoji-tone-label">Hauttöne <select class="emoji-tone-select" aria-label="Hauttöne auswählen">
      <option value="standard">Ohne Varianten</option><option value="all">Alle Varianten</option>
      <option value="🏻">Hell</option><option value="🏼">Mittelhell</option><option value="🏽">Mittel</option>
      <option value="🏾">Mitteldunkel</option><option value="🏿">Dunkel</option></select></label>
    <div class="emoji-picker-groups">${["Alle", ...GhostSocialEmojis.groups.map(group => group.name)].map(name =>
      `<button type="button" data-emoji-group="${escapeHtml(name)}">${escapeHtml(name)}</button>`).join("")}</div>
    <div class="emoji-picker-grid"></div>
    <button type="button" class="emoji-picker-more" hidden>Mehr anzeigen</button>`;
  document.body.appendChild(picker);
  socialEmojiPicker = picker;
  picker.querySelector("input").addEventListener("input", () => {
    socialEmojiPickerLimit = 160;
    if (picker.querySelector("input").value.trim()) socialEmojiPickerGroup = "Alle";
    renderSocialEmojiOptions();
    picker.querySelector(".emoji-picker-grid").scrollTop = 0;
  });
  picker.querySelector(".emoji-tone-select").addEventListener("change", event => {
    socialEmojiPickerTone = event.target.value;
    socialEmojiPickerLimit = 160;
    picker.querySelector("input").value = "";
    renderSocialEmojiOptions();
    picker.querySelector(".emoji-picker-grid").scrollTop = 0;
  });
  picker.addEventListener("click", event => {
    const close = event.target.closest(".emoji-picker-close");
    const group = event.target.closest("[data-emoji-group]");
    const option = event.target.closest("[data-emoji]");
    if (close) { closeSocialEmojiPicker(true); return; }
    if (group) {
      socialEmojiPickerGroup = group.dataset.emojiGroup;
      socialEmojiPickerLimit = 160;
      picker.querySelector("input").value = "";
      renderSocialEmojiOptions();
      picker.querySelector(".emoji-picker-grid").scrollTop = 0;
      return;
    }
    if (event.target.closest(".emoji-picker-more")) {
      socialEmojiPickerLimit += 160;
      renderSocialEmojiOptions();
      return;
    }
    if (!option) return;
    const emoji = option.dataset.emoji;
    const mode = socialEmojiPickerMode;
    const message = socialEmojiPickerMessage;
    const selection = socialEmojiSelection;
    const previous = socialRecentEmojis.indexOf(emoji);
    if (previous >= 0) socialRecentEmojis.splice(previous, 1);
    socialRecentEmojis.unshift(emoji);
    if (socialRecentEmojis.length > 12) socialRecentEmojis.pop();
    closeSocialEmojiPicker();
    if (mode === "reaction") {
      void applySocialReaction(message, emoji);
    } else {
      const input = document.querySelector("#chat-message-input");
      if (!input) return;
      const [start, end] = selection || [input.selectionStart, input.selectionEnd];
      if (input.value.length - (end - start) + emoji.length > input.maxLength) {
        input.focus();
        return;
      }
      input.setRangeText(emoji, start, end, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
    }
  });
  document.addEventListener("pointerdown", event => {
    if (!picker.hidden && !picker.contains(event.target) && !socialEmojiPickerAnchor?.contains(event.target))
      closeSocialEmojiPicker();
  });
  document.addEventListener("keydown", event => {
    if (picker.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSocialEmojiPicker(true);
    }
    const option = event.target.closest?.(".emoji-option");
    if (!option || !["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) return;
    const options = Array.from(picker.querySelectorAll(".emoji-option"));
    const offset = { ArrowLeft:-1, ArrowRight:1, ArrowUp:-8, ArrowDown:8 }[event.key];
    const next = options[options.indexOf(option) + offset];
    if (next) { event.preventDefault(); next.focus(); }
  }, true);
  window.addEventListener("resize", () => closeSocialEmojiPicker());
  document.addEventListener("scroll", event => {
    if (!picker.hidden && !picker.contains(event.target)) closeSocialEmojiPicker();
  }, true);
  return picker;
}

function openSocialEmojiPicker(anchor, mode, message = "") {
  if (socialEmojiPickerAnchor === anchor && !socialEmojiPicker?.hidden) {
    closeSocialEmojiPicker(true);
    return;
  }
  closeSocialEmojiPicker();
  const picker = ensureSocialEmojiPicker();
  socialEmojiPickerAnchor = anchor;
  socialEmojiPickerMode = mode;
  socialEmojiPickerMessage = message;
  socialEmojiPickerGroup = "Alle";
  socialEmojiPickerTone = "standard";
  socialEmojiPickerLimit = 160;
  picker.querySelector(".emoji-tone-select").value = socialEmojiPickerTone;
  const input = document.querySelector("#chat-message-input");
  socialEmojiSelection = input ? [input.selectionStart, input.selectionEnd] : null;
  picker.querySelector("input").value = "";
  picker.querySelector(".emoji-picker-title b").textContent = mode === "reaction" ? "Reaktion auswählen" : "Emoji auswählen";
  renderSocialEmojiOptions();
  picker.hidden = false;
  anchor.setAttribute("aria-expanded", "true");
  const rect = anchor.getBoundingClientRect();
  const width = picker.offsetWidth, height = picker.offsetHeight;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
  const top = rect.top >= height + 12 ? rect.top - height - 8 : Math.min(rect.bottom + 8, window.innerHeight - height - 8);
  picker.style.left = left + "px";
  picker.style.top = Math.max(8, top) + "px";
  picker.querySelector("input").focus({ preventScroll: true });
}
