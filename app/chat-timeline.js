// Keep existing message and image nodes alive during chat refreshes.
(function (root) {
  function key(node) {
    if (node.dataset.chatMessage) return "message:" + node.dataset.chatMessage;
    if (node.dataset.chatDayFor) return "day:" + node.dataset.chatDayFor;
    return node.classList.contains("social-empty") ? "empty" : null;
  }
  function textUpdate(current, next) {
    if (current && next && current.textContent !== next.textContent) current.textContent = next.textContent;
  }
  function optional(current, next, selector, before) {
    const old = current.querySelector(selector), fresh = next.querySelector(selector);
    if (!fresh) { old?.remove(); return; }
    if (!old) { current.insertBefore(fresh, current.querySelector(before)); return; }
    if (old.innerHTML !== fresh.innerHTML) old.replaceWith(fresh);
  }
  function foot(current, next) {
    const old = current.querySelector(".chat-message-foot"), fresh = next.querySelector(".chat-message-foot");
    if (!old || !fresh) return;
    const anchor = old.querySelector(".reaction-add");
    if (!anchor) return;
    const existing = new Map([...old.querySelectorAll("[data-react]")].map(el => [el.dataset.react, el]));
    let cursor = old.firstElementChild;
    for (const button of fresh.querySelectorAll("[data-react]")) {
      const item = existing.get(button.dataset.react) || button;
      existing.delete(button.dataset.react);
      item.className = button.className;
      textUpdate(item, button);
      if (item !== cursor) old.insertBefore(item, cursor || anchor);
      cursor = item.nextElementSibling;
    }
    for (const item of existing.values()) item.remove();
    const oldTime = old.querySelector(".chat-message-time"), newTime = fresh.querySelector(".chat-message-time");
    textUpdate(oldTime, newTime);
    if (oldTime && newTime) oldTime.title = newTime.title;
  }
  function message(current, next) {
    current.classList.toggle("mine", next.classList.contains("mine"));
    current.classList.toggle("grouped", next.classList.contains("grouped"));
    optional(current, next, ".chat-message-avatar", ".chat-quick-reactions");
    optional(current, next, ".chat-message-head", ".chat-message-body");
    textUpdate(current.querySelector(".chat-message-body"), next.querySelector(".chat-message-body"));
    const oldImage = current.querySelector(".chat-image-open"), newImage = next.querySelector(".chat-image-open");
    const oldName = current.querySelector(".chat-attachment-name"), newName = next.querySelector(".chat-attachment-name");
    if (oldImage && newImage) {
      oldImage.dataset.imageUrl = newImage.dataset.imageUrl;
      oldImage.dataset.imageName = newImage.dataset.imageName;
      const img = oldImage.querySelector("img"), incoming = newImage.querySelector("img");
      if (img && incoming) img.alt = incoming.alt;
      oldName?.remove();
    } else if (newImage && !oldImage) {
      oldName?.remove();
      current.insertBefore(newImage, current.querySelector(".chat-message-foot"));
    } else if (!oldImage) {
      if (newName && !oldName) current.insertBefore(newName, current.querySelector(".chat-message-foot"));
      else if (newName) textUpdate(oldName, newName);
      else oldName?.remove();
    }
    foot(current, next);
  }
  function patch(container, incoming) {
    const atEnd = container.scrollHeight - container.clientHeight - container.scrollTop < 35;
    const old = new Map([...container.children].map(node => [key(node), node]));
    const previousLast = container.querySelector(".chat-message:last-of-type")?.dataset.chatMessage;
    const nextNodes = [...incoming.children];
    const nextLast = nextNodes.filter(node => node.classList.contains("chat-message")).at(-1)?.dataset.chatMessage;
    const appended = nextLast && nextLast !== previousLast && !old.has("message:" + nextLast);
    let cursor = container.firstElementChild;
    for (const next of nextNodes) {
      const id = key(next), current = id && old.get(id), node = current || next;
      if (id) old.delete(id);
      if (current) {
        if (current.classList.contains("chat-message")) message(current, next);
        else textUpdate(current, next);
      }
      if (node !== cursor) container.insertBefore(node, cursor);
      cursor = node.nextElementSibling;
    }
    for (const node of old.values()) node.remove();
    if (appended && atEnd) container.scrollTop = container.scrollHeight;
  }
  // Signed URLs can change on each refresh. Keep a loaded preview untouched.
  document.addEventListener("load", event => {
    const img = event.target;
    if (img instanceof HTMLImageElement && img.matches(".chat-attachment") && img.naturalWidth && img.naturalHeight) {
      img.width = img.naturalWidth;
      img.height = img.naturalHeight;
    }
  }, true);
  document.addEventListener("error", event => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement) || !img.matches(".chat-attachment")) return;
    const url = img.closest(".chat-image-open")?.dataset.imageUrl;
    if (url && url !== img.getAttribute("src") && url !== img.dataset.retryUrl) {
      img.dataset.retryUrl = url;
      img.src = url;
    }
  }, true);
  root.GhostChatTimeline = { patch };
})(window);
