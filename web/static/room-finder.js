import { $, api, icon, toast, dismissToast, confirmAction } from "./core.js";

const permission = role => role === "control" ? "Visualizzazione e comandi" : "Solo visualizzazione";
const portrait = key => "/static/sale/" + encodeURIComponent(key) + ".png";
const label = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};

export function roomFinder(refreshRooms) {
  const panel = $("#finder"), list = $("#available-rooms"), access = $("#requested-role");
  const add = $("#add-room"), back = $("#back-rooms"), send = $("#send-invite");
  const visible = $("#visible-room"), request = $("#room-request"), status = $("#scan-status");
  let searching = false, started = 0, selected = null, lost = false;
  let state = {}, previous, busy = false, reading = false, version = 0, resultID;
  let signature, bannerTimer;

  function resetSearch() {
    selected = null;
    lost = false;
    started = Date.now();
    access.value = "view";
    access.dispatchEvent(new Event("change"));
    state.rooms = [];
    signature = undefined;
  }
  function changeView(find) {
    version++;
    searching = find;
    if (find) resetSearch();
    $("#linked-info").hidden = true;
    paint();
    window.scrollTo(0,0);
    refresh();
  }
  function selectRoom(room) {
    if (selected?.ID !== room.ID) {
      access.value = "view";
      access.dispatchEvent(new Event("change"));
    }
    selected = room;
    lost = false;
    renderSearch();
  }
  function renderSearch() {
    const rooms = state.rooms || [];
    if (selected && !rooms.some(r => r.ID === selected.ID && r.Pin === selected.Pin)) {
      selected = null;
      lost = true;
    }
    if (!selected && !lost && rooms.length) selected = rooms[0];
    const current = rooms.find(r => r.ID === selected?.ID);
    const loading = !rooms.length && Date.now() - started < 4200 && !state.problem;
    status.dataset.mode = loading ? "looking" : rooms.length ? "found" : "empty";
    label(status, loading ? "Cerco sale in rete…" : !rooms.length ? "Nessuna sala trovata"
      : rooms.length === 1 ? "1 sala disponibile in rete" : rooms.length + " sale disponibili in rete");
    const hint = $("#scan-hint");
    const instructions = "Sull’altro PC apri Le mie sale e attiva «Visibile in rete». I due computer devono essere sulla stessa rete privata.";
    const unavailable = lost ? "La sala scelta non è più disponibile. " : "";
    label(hint, rooms.length
      ? (lost ? unavailable + "Seleziona un’altra sala." : "")
      : state.problem || unavailable + instructions);
    hint.hidden = !hint.textContent;
    hint.classList.toggle("warning",lost);
    $("#invite-options").hidden = !rooms.length;
    $("#scan-empty").hidden = !!rooms.length || loading;
    list.hidden = !rooms.length;
    const next = JSON.stringify(rooms);
    if (signature !== next) {
      signature = next;
      const focus = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
      list.replaceChildren(...rooms.map(room => {
        const button = document.createElement("button");
        button.className = "room-option";
        button.type = "button";
        button.dataset.id = room.ID;
        button.innerHTML = '<span class="option-face"><img alt=""></span><strong></strong>'+icon("check");
        button.querySelector("img").src = portrait(room.Icon);
        button.querySelector("strong").textContent = room.Name;
        const same = rooms.filter(r => r.Name.localeCompare(room.Name, "it", {sensitivity:"base"}) === 0);
        if (same.length > 1) {
          let n = 6;
          while (n < room.ID.length && same.some(r => r.ID !== room.ID && r.ID.slice(0,n) === room.ID.slice(0,n))) n++;
          const id = document.createElement("small");
          id.textContent = "ID " + room.ID.slice(0,n).toUpperCase();
          button.append(id);
        }
        button.onclick = () => selectRoom(room);
        return button;
      }));
      if (focus) Array.from(list.children).find(b => b.dataset.id === focus)?.focus({preventScroll:true});
    }
    for (const b of list.children) {
      b.setAttribute("aria-pressed",b.dataset.id === selected?.ID);
      b.disabled = busy;
    }
    label(send.querySelector("span"), current ? "Invita " + current.Name : "Invia richiesta");
    send.disabled = !current || busy;
  }
  function showResult(r) {
    if (!r || r.ID === resultID) return;
    resultID = r.ID;
    if (r.State === "linked") {
      searching = false;
      const banner = $("#linked-info");
      label(banner, r.Name + " è collegata.");
      banner.hidden = false;
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => banner.hidden = true, 10000);
      refreshRooms();
    } else {
      const messages = {
        declined:"Richiesta rifiutata.",
        cancelled:"Richiesta annullata.",
        expired:"Richiesta scaduta. Puoi inviare un nuovo invito.",
        unavailable:"Sala non disponibile. Controlla la rete e la visibilità sull’altro PC.",
      };
      toast(messages[r.State] || "Collegamento non completato.", {type:r.State==="cancelled" ? "info" : "warning"});
      if (searching) resetSearch();
    }
  }
  function renderRequest(p) {
    const incoming = p.Incoming, ready = p.State === "waiting";
    const img = $("#pair-icon");
    if (img.getAttribute("src") !== portrait(p.Icon)) img.src = portrait(p.Icon);
    label($("#pair-title"), incoming ? p.Name + " chiede di collegarsi" : "Invito a " + p.Name);
    label($("#pair-permission"), permission(p.Role));
    const remaining = Math.max(0,Math.ceil((p.Expires-Date.now())/1000));
    label($("#pair-time"), ready ? "Scade tra " + Math.floor(remaining/60) + " min " + String(remaining%60).padStart(2,"0") + " s" : "");
    label($("#pair-caption"), ({
      starting:"Invio della richiesta…",
      checking:"Verifica del collegamento in corso",
      cancelling:"Annullamento in corso…",
    })[p.State] || (incoming ? "Le cifre coincidono sui due PC?" : "In attesa di conferma"));
    label($("#pair-digits"), ready ? p.Digits.slice(0,3)+" "+p.Digits.slice(3) : "");
    $("#pair-accept").hidden = !incoming || !ready;
    $("#pair-decline").hidden = !incoming || !ready;
    $("#pair-cancel").hidden = incoming || !p.CanCancel;
    $("#pair-abandon").hidden = !p.CanAbandon;
    for (const b of request.querySelectorAll("button")) b.disabled = busy;
  }
  function paint() {
    const p = state.request;
    if (p) {
      searching = !p.Incoming;
      $("#linked-info").hidden = true;
      renderRequest(p);
    }
    const finding = searching && !p;
    const overview = !searching;
    label($(".rooms-heading h1"), searching ? "Aggiungi sala" : "Le mie sale");
    $("#rooms-status").hidden = !overview;
    $("#room-index").hidden = !overview;
    add.hidden = !overview || !!p;
    back.hidden = !finding;
    request.hidden = !p;
    panel.hidden = !finding;
    $("#manage").hidden = !finding;
    if (!finding) $("#manage").open = false;
    if (finding) renderSearch();
    $("#visibility-row").hidden = false;
    visible.checked = !!state.visible && !state.linked;
    visible.disabled = busy || !!p || !!state.linked;
    label($("#visibility-hint"),state.linked ? "Sala già associata. Visibilità sospesa fino allo scollegamento."
      : visible.checked ? "Le altre regie possono invitarti. Decidi tu se accettare."
        : "Attiva per ricevere inviti sulla rete privata.");
    $("#invite").disabled = !!p;
    $("#join").disabled = !!p || !!state.linked;
    previous = p;
  }
  function offline() {
    if (state.request) state.request.State = "checking";
    else if (searching) {
      state.rooms = [];
      state.problem = "Verifica del collegamento in corso";
    }
    if (state.request || searching) paint();
  }
  async function refresh(command) {
    if (!command && (reading || busy || document.hidden)) return;
    const generation = version;
    reading = true;
    try {
      const data = await api("rooms/discovery"+(searching && !state.request ? "?scan=1" : ""),command,
        {signal:AbortSignal.timeout(4500)});
      if (generation !== version) return;
      dismissToast("finder-offline");
      state = data;
      if (!data.request && data.result && (previous?.ID === data.result.ID || !resultID && !searching)) showResult(data.result);
      if (data.result) resultID = data.result.ID;
      if (!data.request && previous && searching && !data.result) resetSearch();
      paint();
    } catch (e) {
      if (generation !== version) return;
      if (command) toast(e.message,{type:"error"});
      else if (state.request || searching) {
        offline();
        toast("Verifica del collegamento in corso",{key:"finder-offline",glyph:"network",timeout:0});
      }
      paint();
    } finally { reading = false; }
  }
  async function submit(command) {
    if (busy) return;
    busy = true;
    version++;
    paint();
    try { await refresh(command); }
    finally {busy = false;paint();}
  }
  add.onclick = () => changeView(true);
  back.onclick = () => changeView(false);
  visible.onchange = () => submit({Action:"visibility",Visible:visible.checked});
  send.onclick = () => {
    if (selected) submit({Action:"start",ID:selected.ID,Pin:selected.Pin,Role:access.value});
  };
  $("#scan-again").onclick = () => {
    resetSearch();
    submit({Action:"retry"});
  };
  for (const op of ["accept","decline","cancel"]) {
    $("#pair-"+op).onclick = () => {
      if (state.request) submit({Action:op,ID:state.request.ID});
    };
  }
  $("#pair-abandon").onclick = async () => {
    const pending = state.request;
    if (pending?.CanAbandon && await confirmAction(
      "Interrompere la verifica?",
      pending.Incoming
        ? "Questa sala verrà scollegata. Se compare ancora sul coordinatore, revoca l’associazione prima di riprovare."
        : "La sala non ha confermato il collegamento. Se sull’altro PC risulta già associata, scollegala prima di invitarla di nuovo.",
      "Interrompi", "unlink"
    )) submit({Action:"abandon",ID:pending.ID});
  };
  document.addEventListener("visibilitychange", () => {if (!document.hidden) refresh();});
  return {refresh,offline};
}
