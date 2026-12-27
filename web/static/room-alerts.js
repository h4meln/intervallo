import { $, icon, phases, duration, notice } from "./core.js";

export function roomInfo(v) {
  const d = v.Data,
    s = d.state;
  if (v.Online && s.Phase === "idle" && !d.project.Film && !d.Interrupted)
    return [4, "film", "Libera", ""];
  if (!v.Online) return [0, "unlink", "Collegamento perso", "Comandi sospesi"];
  if (d.Interrupted)
    return [0, "reset", "Sessione interrotta", "Recupero disponibile"];
  if (s.Error || d.Mask)
    return [
      0,
      "shield",
      s.Error ? "Errore di proiezione" : "Schermo protetto",
      s.Error || "Controlla la sala",
    ];
  if (s.Manual && s.Minimum > 0)
    return [4, "clock", "Attesa minima", "Comando tra " + duration(s.Minimum)];
  if (
    s.Manual ||
    s.Phase === "holding" ||
    (s.Phase === "closing" && !s.Remaining)
  )
    return [
      1,
      "play",
      "Attesa operatore",
      v.Control
        ? s.Phase === "outro" && s.SegmentIndex === d.project.LeadOut?.length - 1
          ? "Puoi concludere la proiezione"
          : s.Phase === "outro" || s.Phase === "lead" || s.Phase === "segment"
          ? "Puoi avanzare nella scaletta"
          : "Puoi riprendere il film"
        : "In attesa di un comando",
    ];
  if (d.UntilCut > 0 && !s.Paused)
    return [
      d.UntilCut <= 60 ? 2 : 4,
      "clock",
      phases[s.Phase],
      "Intervallo tra " + duration(d.UntilCut),
    ];
  return [
    s.Paused ? 3 : 4,
    s.Paused ? "pause" : "film",
    s.Paused ? "Film in pausa" : phases[s.Phase] || "In attesa",
    s.Remaining
      ? "Prossimo passaggio tra " + duration(s.Remaining)
      : s.Phase === "idle" || s.Phase === "done"
        ? ""
        : d.End || "",
  ];
}

// The displayed phase may stay unchanged when a room enters the last minute.
// The event identity belongs to the room and session, never to the countdown.
export function roomEvent(view) {
  const [priority, glyph, phase, detail] = roomInfo(view);
  if (priority > 2) return null;
  const d = view.Data;
  const kind = !view.Online
    ? "offline"
    : d.Interrupted
      ? "interrupted"
      : priority === 2
        ? "cut"
        : priority === 1
          ? "waiting"
          : d.state.Error
            ? "error"
            : "protected";
  const seconds = d.UntilCut;
  const message =
    kind === "cut"
      ? "Intervallo tra " + seconds + (seconds === 1 ? " secondo" : " secondi")
      : phase;
  return {
    priority,
    glyph,
    kind,
    message,
    detail,
    key: [
      kind,
      d.SessionID || d.Interrupted?.SessionID || "",
      d.RoomID,
      ...(kind === "waiting" ? [d.state.Phase, d.state.SegmentIndex] : []),
    ].join("/"),
  };
}

export function createSignals(input) {
  const pref = "intervallo-room-sounds",
    seen = "intervallo-room-events";
  let audio,
    previous = new Set(),
    pending = false;
  try {
    input.checked = sessionStorage.getItem(pref) === "on";
    previous = new Set(JSON.parse(sessionStorage.getItem(seen) || "[]"));
  } catch {}
  function signal() {
    if (!input.checked || document.hidden) return;
    if (audio?.state !== "running") {
      pending = true;
      return;
    }
    pending = false;
    const o = audio.createOscillator(),
      gain = audio.createGain();
    gain.gain.value = 0.08;
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.25);
    o.frequency.value = 720;
    o.connect(gain);
    gain.connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.26);
  }
  function enable() {
    if (!input.checked || audio?.state === "running") return;
    try {
      audio ??= new AudioContext();
      audio.onstatechange = () => {
        if (audio.state === "running" && pending) signal();
      };
      audio
        .resume()
        .then(() => {
          if (pending) signal();
        })
        .catch(unavailable);
    } catch {
      unavailable();
    }
  }
  function unavailable() {
    input.checked = false;
    try {
      sessionStorage.removeItem(pref);
    } catch {}
    notice("Avvisi sonori non disponibili su questo dispositivo.", true);
  }
  input.onchange = () => {
    try {
      sessionStorage.setItem(pref, input.checked ? "on" : "off");
    } catch {}
    pending = false;
    if (input.checked) {
      enable();
      signal();
    }
  };
  // On navigation a mobile browser can defer the new AudioContext until a tap.
  document.addEventListener("pointerup", enable);
  document.addEventListener("keydown", enable);
  enable();
  return (views) => {
    if (document.hidden) return;
    const events = views.map(roomEvent).filter(Boolean);
    const keys = new Set(events.map((e) => e.key));
    if (!keys.size) pending = false;
    if ([...keys].some((key) => !previous.has(key))) signal();
    if (
      keys.size !== previous.size ||
      [...keys].some((key) => !previous.has(key))
    ) {
      try {
        sessionStorage.setItem(seen, JSON.stringify([...keys]));
      } catch {}
    }
    previous = keys;
  };
}

export function liveAlerts(selected) {
  const host = $("#other-rooms"),
    tools = $("#room-tools"),
    announce = createSignals($("#live-sounds"));
  const elements = new Map();
  function render(result) {
    const current = selected || result.self;
    const rooms = result.rooms;
    announce(rooms);
    tools.hidden = rooms.length < 2 && !selected && !$("#live-sounds").checked;
    const events = rooms
      .filter((v) => v.Data.RoomID !== current)
      .map((view) => ({ view, alert: roomEvent(view) }))
      .filter((x) => x.alert)
      .sort(
        (a, b) =>
          a.alert.priority - b.alert.priority ||
          a.view.Data.appearance.Room.localeCompare(
            b.view.Data.appearance.Room,
            "it",
            { numeric: true },
          ) ||
          a.view.Data.RoomID.localeCompare(b.view.Data.RoomID),
      );
    host.hidden = !events.length;
    const active = new Set(events.map((e) => e.view.Data.RoomID));
    for (const [id, node] of elements)
      if (!active.has(id)) {
        node.remove();
        elements.delete(id);
      }
    for (const [i, { view, alert }] of events.entries()) {
      const id = view.Data.RoomID;
      let node = elements.get(id);
      if (!node) {
        node = document.createElement("a");
        node.className = "other-alert";
        node.innerHTML =
          '<span class="alert-icon"></span><span class="alert-main"><strong></strong><span></span></span><span class="alert-link"></span>';
        elements.set(id, node);
      }
      if (host.children[i] !== node)
        host.insertBefore(node, host.children[i] || null);
      if (view.Online)
        node.href =
          id === result.self
            ? "/diretta"
            : "/diretta?room=" + encodeURIComponent(id);
      else node.removeAttribute("href");
      const action = view.Online
        ? view.Control
          ? "Apri telecomando"
          : "Solo lettura"
        : "Offline";
      if (node.dataset.event !== alert.kind || node.dataset.action !== action) {
        node.dataset.event = alert.kind;
        node.dataset.action = action;
        node.querySelector(".alert-icon").innerHTML = icon(alert.glyph);
        node.querySelector(".alert-link").innerHTML =
          action + (view.Online ? icon("arrow") : "");
      }
      const name = node.querySelector("strong"),
        message = node.querySelector(".alert-main span");
      if (name.textContent !== view.Data.appearance.Room)
        name.textContent = view.Data.appearance.Room;
      if (message.textContent !== alert.message)
        message.textContent = alert.message;
    }
  }
  function lost() {
    elements.clear();
    host.replaceChildren();
    if (tools.hidden) return;
    const label = document.createElement("span");
    label.className = "other-alert";
    label.textContent = "Avvisi delle altre sale non aggiornati";
    host.append(label);
    host.hidden = false;
    elements.set("lost", label);
  }
  return { render, lost };
}
