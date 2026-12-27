import {
  $,
  api,
  boot,
  esc,
  icon,
  notice,
  toast,
  dismissToast,
  afterNavigation,
  action,
  confirmAction,
  modal,
  appearance,
} from "./core.js";
import { roomInfo, createSignals } from "./room-alerts.js";
const clock = (t) =>
  t ? new Date(t).toLocaleTimeString("it-IT") : "In attesa";
// Keep focus, taps and decoded images intact between status updates.
function updateText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
function makeCard(id) {
  const card = document.createElement("article");
  card.dataset.roomId = id;
  card.className = "hall-card";
  card.innerHTML = `<a class="hall-link">
    <img alt="" class="hall-portrait" draggable="false">
    <span class="hall-state"><span></span><strong></strong></span>
    <div class="hall-copy">
      <h2></h2>
      <p class="hall-title"></p>
      <div class="hall-event"></div>
    </div>
    <div class="hall-foot"><span class="hall-action"></span><small></small></div>
    </a>
    <button class="edit-portrait" type="button" hidden>${icon("edit")}</button>`;
  return card;
}
function renderCard(card, v, result) {
  const d = v.Data,
    id = d.RoomID,
    self = id === result.self;
  const [priority, glyph, phase, detail] = roomInfo(v);
  const part = (s) => card.querySelector(s);
  const link = part("a"),
    room = d.appearance.Room || "Sala",
    key = d.appearance.RoomIcon || "classica";
  const location = self
    ? "/diretta"
    : "/diretta?room=" + encodeURIComponent(id);
  if (v.Online) link.setAttribute("href", location);
  else link.removeAttribute("href");
  card.classList.toggle("offline", !v.Online);
  card.dataset.priority = priority;
  if (card.dataset.portrait !== key) {
    card.dataset.portrait = key;
    part("img").src = "/static/sale/" + encodeURIComponent(key) + ".png";
  }
  const action = !v.Online
    ? "Offline"
    : v.Control
      ? "Apri telecomando"
      : "Solo lettura";
  if (part(".hall-action").dataset.action !== action) {
    part(".hall-action").dataset.action = action;
    part(".hall-action").innerHTML =
      icon(!v.Online ? "unlink" : v.Control ? "live" : "eye") +
      action +
      (v.Online ? icon("arrow") : "");
  }
  if (part(".hall-state").dataset.glyph !== glyph) {
    part(".hall-state").dataset.glyph = glyph;
    part(".hall-state span").innerHTML = icon(glyph);
  }
  updateText(
    part(".hall-state strong"),
    (v.Online && d.state.Rehearsal ? "Prova · " : "") + phase,
  );
  updateText(part("h2"), room);
  updateText(
    part(".hall-title"),
    d.Interrupted?.Project.Name ||
      (d.project.Film && d.project.Name) ||
      (v.Online
        ? "Nessuna proiezione selezionata"
        : "Proiezione non disponibile"),
  );
  updateText(part(".hall-event"), detail);
  updateText(part("small"), (self ? "Questa sala · " : "") + clock(v.Last));
  part("small").title = (self ? "Questa sala · " : "") + "Ultimo aggiornamento";
  const edit = part("button");
  edit.hidden = !result.manage;
  edit.title = "Cambia immagine di " + room;
  edit.setAttribute("aria-label", edit.title);
  edit.onclick = () => choosePortrait(v, result);
}
async function choosePortrait(v, result) {
  const { RoomID: id, appearance: look } = v.Data,
    local = id === result.self;
  const d = modal(
    "Immagine della sala",
    `<form id="portrait-form">
  <h3>${esc(look.Room)}</h3>
  <p>${local ? "La scelta vale anche per la regia e l’icona di Windows." : "La scelta sarà visibile a chi usa questo coordinatore. La regia di origine manterrà la propria immagine."}</p>
  <fieldset class="room-icons" aria-label="Scegli una figura">${$("#icon-picker").innerHTML}</fieldset>
  <div class="actions">
  ${result.customIcons?.[id] ? `<button type="button" class="button subtle" id="reset-portrait">${icon("reset")}Usa originale</button>` : ""}
  <button type="button" class="button" id="cancel-portrait">Annulla</button>
  <button class="button primary" id="save-portrait">${icon("check")}Applica immagine</button></div></form>`,
  );
  const form = $("#portrait-form"),
    radios = Array.from(form.querySelectorAll("input"));
  const current = radios.find((r) => r.value === look.RoomIcon) || radios[0];
  current.checked = true;
  current.focus({ preventScroll: true });
  $("#cancel-portrait").onclick = () => d.close();
  async function save(key) {
    if (form.inert) return;
    form.inert = true;
    try {
      const updated = await api("rooms", { Action: "icon", ID: id, Icon: key });
      if (local) appearance(updated);
      if (form.isConnected) d.close();
      notice("Immagine della sala aggiornata.");
      await refreshRooms();
    } catch (e) {
      notice(e.message, true);
    } finally {
      form.inert = false;
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    save(form.querySelector("input:checked").value);
  };
  if ($("#reset-portrait")) $("#reset-portrait").onclick = () => save("");
}
function renderAccess(rooms, self) {
  const peers = rooms.filter((x) => x.Data.RoomID !== self);
  const signature = JSON.stringify(
    peers.map(({ Control, Data: d }) => [
      d.RoomID,
      d.appearance.Room,
      d.appearance.RoomIcon,
      Control,
    ]),
  );
  const list = $("#peer-list");
  if (list.dataset.signature === signature) return;
  list.dataset.signature = signature;
  $("#room-access").hidden = !peers.length;
  list.replaceChildren();
  for (const { Control, Data: d } of peers) {
    const row = document.createElement("div");
    row.innerHTML = `<img src="/static/sale/${encodeURIComponent(d.appearance.RoomIcon || "classica")}.png" alt=""><span><strong>${esc(d.appearance.Room)}</strong><small>${Control ? "Visualizzazione e comandi" : "Solo visualizzazione"}</small></span><button class="button subtle">${icon("unlink")}Revoca</button>`;
    const b = row.querySelector("button");
    b.onclick = () =>
      action(b, async () => {
        if (
          await confirmAction(
            "Revocare la sala?",
            d.appearance.Room +
              " non potrà più collegarsi con queste credenziali.",
            "Revoca",
            "unlink",
          )
        ) {
          await api("rooms", { Action: "revoke", ID: d.RoomID });
          await refreshRooms();
        }
      });
    list.append(row);
  }
}
let refreshRooms;
boot(async (data, access) => {
  const sounds = $("#sounds"),
    manage = $("#manage"),
    list = $("#rooms");
  if (!access.local && location.protocol !== "https:") {
    $(".room-sound").hidden = true;
    $("#rooms-status").hidden = true;
    $("#rooms-secure").hidden = false;
    return;
  }
  const announce = createSignals(sounds);
  const cards = new Map();
  let connectionIssue = "";
  let busy = false,
    again = false;
  async function poll() {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    try {
      const result = await api("rooms", undefined, {
        signal: AbortSignal.timeout(3200),
      });
      if ((result.problem || "") !== connectionIssue) {
        connectionIssue = result.problem || "";
        if (connectionIssue) toast(connectionIssue, {type:"warning", key:"connection", timeout:0});
        else dismissToast("connection");
      }
      const rooms = result.rooms.sort(
        (a, b) =>
          roomInfo(a)[0] - roomInfo(b)[0] ||
          Number(b.Data.RoomID === result.self) -
            Number(a.Data.RoomID === result.self) ||
          a.Data.appearance.Room.localeCompare(b.Data.appearance.Room, "it", {
            numeric: true,
          }) ||
          a.Data.RoomID.localeCompare(b.Data.RoomID),
      );
      announce(rooms);
      const ids = new Set(rooms.map((x) => x.Data.RoomID));
      for (const [id, card] of cards)
        if (!ids.has(id)) {
          card.remove();
          cards.delete(id);
        }
      const focus = list.contains(document.activeElement)
        ? document.activeElement
        : null;
      for (const [index, v] of rooms.entries()) {
        const id = v.Data.RoomID;
        if (!cards.has(id)) cards.set(id, makeCard(id));
        const card = cards.get(id);
        renderCard(card, v, result);
        if (list.children[index] !== card)
          list.insertBefore(card, list.children[index] || null);
      }
      if (focus && document.activeElement !== focus)
        focus.focus({ preventScroll: true });
      const online = rooms.filter((x) => x.Online).length;
      const status = $("#rooms-status");
      status.classList.toggle(
        "warning",
        !!result.problem || online !== rooms.length,
      );
      updateText(
        status,
        (online === 1 ? "1 sala connessa" : online + " sale connesse") +
            (rooms.length > online
              ? " · " + (rooms.length - online) + " offline"
              : ""),
      );
      manage.hidden = !result.manage;
      $("#add-room").hidden = !result.manage;
      if (result.manage) {
        renderAccess(rooms, result.self);
        $("#join-form").hidden = !!result.link;
        $("#unlink").hidden = !result.link;
        updateText(
          $("#link-info"),
          result.link
            ? "Coordinatore · " + result.link
            : "Inserisci i dati generati sull’altro PC per condividere lo stato di questa sala.",
        );
        $("#coordinator-info").hidden = !result.port;
        if (result.port)
          updateText(
            $("#https"),
            (access.urls || [])
              .map(
                (u) =>
                  "https://" +
                  new URL(u).hostname +
                  ":" +
                  result.port +
                  "/sale",
              )
              .join("\n") +
              "\nImpronta SHA-256\n" +
              result.pin,
          );
      }
    } catch (e) {
      const status = $("#rooms-status");
      status.classList.add("warning");
      updateText(status, "Collegamento alle sale interrotto");
      if (!connectionIssue) toast(e.message, {type:"error", key:"connection", glyph:"unlink", timeout:0});
      connectionIssue = e.message;
      announce(
        [...cards.keys()].map((RoomID) => ({
          Online: false,
          Data: { RoomID, state: {} },
        })),
      );
      for (const card of cards.values()) {
        card.classList.add("offline");
        card.querySelector("a").removeAttribute("href");
        updateText(card.querySelector("strong"), "Collegamento perso");
        updateText(card.querySelector(".hall-event"), "Comandi sospesi");
        const glyph = card.querySelector(".hall-state");
        if (glyph.dataset.glyph !== "unlink") {
          glyph.dataset.glyph = "unlink";
          glyph.querySelector("span").innerHTML = icon("unlink");
        }
        card.querySelector(".hall-action").dataset.action = "";
        card.querySelector(".hall-action").innerHTML =
          icon("unlink") + "Offline";
      }
    } finally {
      busy = false;
      if (again) {
        again = false;
        poll();
      }
    }
  }
  refreshRooms = poll;
  $("#add-room").onclick = () => {
    const d = modal(
      "Aggiungi sala",
      `<div class="room-choice">
    <p>Ogni PC con Intervallo gestisce una sala. Apri Intervallo anche sull’altro PC e collegali alla stessa rete.</p>
    <p class="room-here">${icon("display")} Su questo PC · <strong>${esc(data.appearance.Room)}</strong></p>
    <button class="pick-room" data-panel="invite"><span class="tile-icon">${icon("plus")}</span><span><strong>Invita una sala</strong><small>Gestisci le altre sale da qui. Scegli i permessi e genera un codice.</small></span>${icon("arrow")}</button>
    <button class="pick-room" data-panel="join"><span class="tile-icon">${icon("network")}</span><span><strong>Ho un codice</strong><small>Collega questa sala al PC che ha generato l’invito.</small></span>${icon("arrow")}</button>
    <a class="button subtle" href="/aspetto">${icon("edit")}Cambia il nome di questa sala</a></div>`,
    );
    for (const b of d.querySelectorAll(".pick-room"))
      b.onclick = () => {
        d.close();
        manage.open = true;
        const panel = $("#" + b.dataset.panel + "-panel");
        for (const row of manage.querySelectorAll(".room-tools section"))
          row.classList.toggle("chosen", row === panel);
        requestAnimationFrame(() => {
          const input =
            b.dataset.panel === "join" && !$("#join-form").hidden
              ? $("#address")
              : panel;
          input.focus({ preventScroll: true });
          panel.scrollIntoView({ block: "start" });
        });
      };
  };
  $("#invite").onclick = (e) =>
    action(e.currentTarget, async () => {
      const r = await api("rooms", {
        Action: "invite",
        Role: $("#grant").value,
      });
      $("#invite-code").value = r.code;
      $("#invitation").hidden = false;
      $("#invite-address").textContent =
        (access.urls || [])
          .map((a) => new URL(a).hostname + ":" + r.port)
          .join(" · ") ||
        "Nessun indirizzo di rete. Collega questo PC alla rete della sala.";
      $("#invitation").scrollIntoView({ block: "nearest" });
    });
  $("#invite-copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText($("#invite-code").value);
      notice("Codice copiato.");
    } catch {
      $("#invite-code").select();
      toast("Codice selezionato. Copialo con Ctrl+C.", {glyph:"copy"});
    }
  };
  $("#join").onclick = (e) =>
    action(e.currentTarget, async () => {
      if (
        !(await confirmAction(
          "Associare questa sala?",
          data.appearance.Room +
            " invierà lo stato e accetterà i permessi dell’invito. Conferma solo un coordinatore conosciuto.",
          "Conferma",
          "shield",
        ))
      )
        return;
      await api("rooms", {
        Action: "join",
        Address: $("#address").value.trim(),
        Code: $("#code").value,
      });
      afterNavigation("Sala associata.");
      location.reload();
    });
  $("#unlink").onclick = (e) =>
    action(e.currentTarget, async () => {
      if (
        !(await confirmAction(
          "Scollegare questa sala?",
          "Il coordinatore non riceverà più aggiornamenti da " +
            data.appearance.Room +
            ".",
          "Scollega",
          "unlink",
        ))
      )
        return;
      await api("rooms", { Action: "unlink" });
      afterNavigation("Sala scollegata.");
      location.reload();
    });
  await poll();
  setInterval(poll, 1000);
});
