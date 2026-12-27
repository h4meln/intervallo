// A dialog is in the browser's top layer. Its messages must live there too.
export function createToasts(icon) {
  const active = new Map();
  const dialog = document.querySelector("#dialog");
  const pendingKey = "intervallo-next-toast";
  const symbols = { success:"check", error:"alert", info:"bell", update:"update", warning:"alert" };

  function dismissToast(key = "feedback") {
    active.get(key)?.close();
  }
  function stackFor(parent) {
    let stack = parent.querySelector(":scope > .toast-stack");
    if (!stack) {
      stack = document.createElement("div");
      stack.className = "toast-stack";
      parent.append(stack);
    }
    return stack;
  }
  function toast(message, {
    type = "info", key = "feedback", glyph = symbols[type],
    label, run, href, target, id,
    timeout = type === "error" || type === "warning" ? 10000 : 5500,
  } = {}) {
    if (!message) return dismissToast(key);
    const parent = dialog?.open ? dialog : document.body;
    const existing = active.get(key);
    if (existing?.message === message && existing.parent === parent &&
        existing.type === type && existing.target === target && !run && !href) {
      existing.restart();
      return;
    }
    dismissToast(key);
    let stack = stackFor(parent);
    const card = document.createElement("div");
    card.className = "toast";
    card.dataset.type = type;
    if (id) card.id = id;
    const body = document.createElement(href ? "a" : run ? "button" : "div");
    if (href) body.href = href;
    else if (run) body.type = "button";
    body.className = "toast-body";
    body.innerHTML = `<span class="tile-icon">${icon(glyph)}</span><span class="toast-copy"><strong></strong></span>`;
    if (label) {
      const link = document.createElement("small");
      link.textContent = label;
      link.insertAdjacentHTML("beforeend", icon("arrow"));
      body.lastElementChild.append(link);
    }
    const closeButton = document.createElement("button");
    closeButton.type = "button";
    closeButton.className = "icon-btn toast-close";
    closeButton.setAttribute("aria-label", "Chiudi avviso");
    closeButton.innerHTML = icon("close");
    const text = body.querySelector("strong");
    text.setAttribute("role", type === "error" ? "alert" : "status");
    text.setAttribute("aria-atomic","true");
    card.append(body,closeButton);
    stack.append(card);
    text.textContent = message;
    let timer, hovering = false;
    function close() {
      clearTimeout(timer);
      if (active.get(key) !== entry) return;
      active.delete(key);
      card.remove();
      if (!stack.childElementCount) stack.remove();
    }
    function restart() {
      clearTimeout(timer);
      if (!timeout || document.hidden || hovering) return;
      timer = setTimeout(() => {
        // A background window can change activeElement without a focusin event.
        if (card.contains(document.activeElement)) restart();
        else close();
      }, timeout);
    }
    function leaveDialog() {
      if (timeout) return close();
      // Offline warnings stay visible until the room is reachable again.
      entry.parent = document.body;
      const previous = stack;
      stack = stackFor(entry.parent);
      stack.append(card);
      if (!previous.childElementCount) previous.remove();
    }
    const entry = {parent, message, type, target, close, leaveDialog, restart, pause:() => clearTimeout(timer)};
    active.set(key, entry);
    closeButton.onclick = close;
    if (run) body.onclick = event => {
      event.preventDefault();
      close();
      run();
    };
    card.addEventListener("pointerenter", event => {
      if (event.pointerType !== "mouse") return;
      hovering = true;
      entry.pause();
    });
    card.addEventListener("pointerleave", () => {
      hovering = false;
      restart();
    });
    text.parentElement.addEventListener("scroll", restart, {passive:true});
    card.addEventListener("focusin", entry.pause);
    card.addEventListener("focusout", () => queueMicrotask(() => {
      if (card.isConnected) restart();
    }));
    restart();
  }

  function fieldError(field, message) {
    toast(message, {
      type:"error", label:"Vai al campo", target:field,
      run:() => {
        if (!field.isConnected) return;
        field.focus({preventScroll:true});
        field.scrollIntoView({block:"center"});
      },
    });
  }

  // Keep the browser's validation rules but report the first invalid field
  // through the same component, including forms created inside dialogs.
  let invalid;
  document.addEventListener("invalid", event => {
    event.preventDefault();
    if (invalid) return;
    const field = event.target;
    invalid = field;
    queueMicrotask(() => { invalid = null; });
    const prompts = {
      name:"Inserisci il titolo della proiezione.",
      room:"Inserisci il nome della sala.",
      pin:"Inserisci il PIN di 8 caratteri mostrato sul PC di sala.",
      "device-name":"Dai un nome al dispositivo.",
      "root-path":"Inserisci il percorso della cartella.",
      "card-title":"Inserisci il titolo del cartello.",
      "model-name":"Dai un nome al modello.",
      courtesy:"Inserisci il messaggio da mostrare al pubblico.",
    };
    let message = prompts[field.id] || "Completa questo campo per continuare.";
    if (field.type === "number") {
      const name = field.getAttribute("aria-label") || "Valore";
      message = name + " · Inserisci un numero intero da " + field.min + " a " + field.max + ".";
    }
    if (field.validity.customError) message = field.validationMessage;
    fieldError(field, message);
  }, true);
  document.addEventListener("input", event => {
    const target = active.get("feedback")?.target;
    if (target === event.target || target?.closest(".time-fields")?.contains(event.target))
      dismissToast();
  });
  document.addEventListener("visibilitychange", () => {
    for (const entry of active.values())
      if (document.hidden) entry.pause();
      else entry.restart();
  });
  dialog?.addEventListener("close", () => {
    if (dialog.open) return;
    for (const entry of active.values())
      if (entry.parent === dialog) entry.leaveDialog();
  });
  window.addEventListener("pagehide", () => {
    for (const entry of active.values()) entry.close();
  });

  // Short-lived confirmation for a successful save followed by navigation.
  function afterNavigation(message) {
    try {
      sessionStorage.setItem(pendingKey, JSON.stringify({message, time:Date.now()}));
    } catch {}
  }
  function showPending() {
    try {
      const pending = JSON.parse(sessionStorage.getItem(pendingKey));
      sessionStorage.removeItem(pendingKey);
      if (pending && Date.now() - pending.time < 30000)
        toast(pending.message, {type:"success"});
    } catch {}
  }
  return {toast, dismissToast, fieldError, afterNavigation, showPending};
}
