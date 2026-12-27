import {
  $,
  all,
  modal,
  commandFor,
  esc,
  cutMS,
  timedBreak,
  precise,
  boot,
  api,
  active,
  phases,
  duration,
  runList,
  confirmAction,
  notice,
  toast,
  dismissToast,
  baseName,
  fileName,
  icon,
} from "./core.js";

import { liveAlerts } from "./room-alerts.js";
import { picture } from "./branding.js";
import { pickFile } from "./media.js";
const room = new URLSearchParams(location.search).get("room");
let alerts;
const compact = matchMedia("(max-width:760px)");
function dockMenu() {
  const menu = $("#menu");
  const parent =
    compact.matches && document.body.classList.contains("in-show")
      ? $("#room-strip")
      : $(".topbar");
  if (menu.parentElement !== parent) parent.prepend(menu);
}
const freshnessLimit = 4000;
let readController, timer;
let offline = false,
  checking = false,
  ending = false,
  connectionReported = false,
  readOnly = false,
  last = 0,
  request = 0;
function connection(lost = false, details) {
  if (lost && !connectionReported) {
    connectionReported = true;
    toast(details || "Collegamento interrotto. Comandi sospesi.", {
      key:"connection", type:"error", timeout:0, glyph:"unlink",
    });
  }
  if (!lost && connectionReported) {
    connectionReported = false;
    dismissToast("connection");
  }
  offline = lost;
  checking = false;
  renderConnection();
}
function suspended() {
  return busy || offline || readOnly || checking || latest?.live.Finishing || document.hidden;
}
function renderConnection() {
  const strip = $("#room-strip");
  const closing = ending || latest?.live.Finishing;
  strip.classList.toggle("lost", offline);
  strip.classList.toggle("updating", !!(closing || checking));
  const when = last ? new Date(last).toLocaleTimeString("it-IT") : "In attesa";
  $("#freshness").textContent = offline ? "Comandi sospesi · " + when
    : closing ? "Chiusura in corso…"
    : checking ? "Verifica collegamento…"
    : (readOnly ? "Sola lettura · " : "Collegata · ") + when;
  for (const b of all("[data-command],#sound-bar input"))
    b.disabled =
      suspended() ||
      (["next", "resume"].includes(b.dataset.command) &&
        (latest?.state.Minimum > 0 || latest?.state.Once));
}
function fromSnapshot(live) {
  return {...live,live,revision:live.Revision,interrupted:live.Interrupted};
}
// Only status reads may be superseded. Never abort or retry a control POST.
function cancelRead() {
  clearTimeout(timer);
  request++;
  readController?.abort();
  readController = null;
}
async function refresh(follow = false) {
  cancelRead();
  if (document.hidden) return;
  const n = request;
  const controller = readController = new AbortController();
  const timeout = setTimeout(() => controller.abort(), room || checking ? 3600 : 10000);
  const version = latest?.live.Version;
  const started = performance.now();
  const headers = follow ? {
    "X-Intervallo-Version": String(latest.live.Version),
    "X-Intervallo-Room": latest.live.RoomID,
  } : {};
  try {
    let data;
    if (room) {
      const r = await api("rooms", undefined, {
        headers,
        signal: controller.signal,
      });
      if (n !== request) return;
      alerts?.render(r);
      const v = r.rooms.find((x) => x.Data.RoomID === room);
      if (!v) throw new Error("Sala non associata.");
      readOnly = !v.Control;
      document
        .querySelectorAll("[data-room]")
        .forEach((node) => (node.textContent = v.Data.appearance.Room));
      document.querySelectorAll("[data-room-icon]").forEach((node) => {
        const src =
          "/static/sale/" +
          encodeURIComponent(v.Data.appearance.RoomIcon || "classica") +
          ".png";
        if (node.getAttribute("src") !== src) node.src = src;
      });
      if (!v.Online) {
        last = v.Last;
        $("#room-name").textContent = v.Data.appearance.Room;
        connection(true);
        return;
      }
      data = fromSnapshot(v.Data);
    } else data = await api("status", undefined, {headers, signal:controller.signal});
    if (n !== request) return;

    last = Date.now();
    paint(data);
    connection();
  } catch (e) {
    if (n === request) {
      connection(true, controller.signal.aborted ? undefined : e.message);
      if (room) alerts?.lost();
    }
  } finally {
    clearTimeout(timeout);
    if (readController === controller) {
      readController = null;
      const updated = latest?.live.Version !== version;
      const delay = !offline && (updated || (follow && performance.now()-started > 40)) ? 15 : 800;
      timer = setTimeout(() => refresh(!!latest?.live.Protected && !!latest.live.Version && !offline), delay);
    }
  }
}
function acceptSnapshot(live, expected) {
  if (!live?.state || !live?.project || live.RoomID !== expected.RoomID) return false;
  // A poll already in flight must not put the previous button back.
  request++;
  if (live.Sequence >= latest.live.Sequence) {
    last = Date.now();
    paint(fromSnapshot(live));
    connection();
  }
  return true;
}
function point(ms) {
  return new Promise((resolve) => {
    const d = modal(
      "Scegli un punto",
      '<label>Tempo nel film<input id="exact" inputmode="decimal" placeholder="01:12:34,000"></label><small>Ore, minuti e secondi oppure secondi totali</small><div class="actions"><button id="point-ok" class="button primary">' +
        icon("target") +
        "Usa punto</button></div>",
    );
    const input = $("#exact");
    input.value = precise(ms);
    input.oninput = () => input.setCustomValidity("");
    let target = null;
    $("#point-ok").onclick = () => {
      const v = input.value.trim().replace(",", ".");
      if (!/^(?:\d+:){0,2}\d+(?:\.\d{1,3})?$/.test(v)) {
        input.setCustomValidity("Inserisci un tempo valido.");
        input.reportValidity();
        return;
      }
      target = Math.round(
        v.split(":").reduce((n, x) => n * 60 + Number(x), 0) * 1000,
      );
      d.close();
    };
    d.addEventListener("close", () => resolve(target), { once: true });
  });
}
let latest,
  busy = false,
  previous = "",
  phaseBefore = "";
const standard = {
  idle: [
    ["start", "Avvia"],
    ["test", "Prova lo stacco"],
  ],
  lead: [["next", "Passa al successivo"]],
  outro: [["next", "Passa al successivo"]],
  first: [["break", "Anticipa intervallo"]],
  opening: [["closing", "Passa alla ripresa"]],
  loop: [
    ["closing", "Passa alla ripresa"],
    ["shorten", "−1 minuto"],
    ["extend", "+1 minuto"],
  ],
  closing: [["resume", "Riprendi film"]],
  holding: [["resume", "Riprendi film"]],
  segment: [
    ["next", "Passa al successivo"],
    ["shorten", "−1 minuto"],
    ["extend", "+1 minuto"],
  ],
  second: [],
  done: [
    ["start", "Avvia"],
    ["test", "Ripeti la prova"],
  ],
  error: [
    ["start", "Avvia"],
    ["test", "Riprova lo stacco"],
  ],
};
function controlButton(host, command, label, style, p, s) {
  const b = document.createElement("button");
  b.className = "button " + style;
  const glyph = {
    start: "play",
    full: "list",
    recover: "play",
    restart: "reset",
    point: "target",
    return: "play",
    black: "shield",
    courtesy: "image",
    undo: "reset",
    seek: "target",
    mute: latest.live.Sound.Mute ? "mute" : "volume",
    volume: "volume",
    relink: "folder",
    "discard-recovery": "trash",
    test: "test",
    break: "break",
    closing: "next",
    resume: "play",
    next: s.Phase === "outro" && s.SegmentIndex === p.LeadOut?.length - 1 ? "check" : "next",
    shorten: "minus",
    extend: "plus",
    back10: "rewind",
    forward10: "forward",
    play: "play",
    pause: "pause",
    stop: "trash",
  }[command];
  b.innerHTML = icon(glyph);
  if (command === "pause") {
    b.setAttribute("aria-label", label);
    b.title = label;
  } else {
    b.append(document.createTextNode(label));
  }
  b.disabled = busy;
  b.dataset.command = command;
  b.onclick = async () => {
    if (suspended()) return;
    const l = latest.live,
      saved = latest.interrupted;
    const title = l.appearance.Room + " · " + (saved?.Project.Name || p.Name);
    const extra = saved ? { RecoveryID: saved.SessionID } : {};
    let cmd = command;
    if (
      cmd === "break" &&
      !(await confirmAction(
        p.BreakMode === "manual"
          ? "Iniziare l’intervallo?"
          : "Anticipare l’intervallo?",
        title + " · Il film riprenderà dal punto in cui lo fermi.",
        "Inizia intervallo",
        "break",
      ))
    )
      return;
    if (cmd === "full") {
      const sum = (xs = []) =>
        xs.reduce(
          (a, x) =>
            a +
            (x.Kind === "video"
              ? Math.min(x.Seconds || 3, x.NaturalSeconds || 3, 3)
              : 2),
          0,
        );
      const seconds =
        sum(p.LeadIn || []) + sum(p.LeadOut || []) +
        10 +
        (p.BreakMode === "none"
          ? 0
          : p.Sequence
            ? sum(p.Sequence)
            : 4 + (p.Loop ? 3 : 0));
      if (
        !(await confirmAction(
          "Prova completa",
          title +
            " · Circa " +
            duration(seconds) +
            " su " +
            (l.Destination || "schermo di sala") +
            ". Ogni contenuto sarà abbreviato e il film si fermerà da solo.",
          "Avvia prova",
          "test",
        ))
      )
        return;
    }
    if (
      cmd === "discard-recovery" &&
      !(await confirmAction(
        "Abbandonare il recupero?",
        title +
          " · Il punto salvato a " +
          precise(saved.PositionMS) +
          " verrà eliminato. La proiezione e i file resteranno in archivio.",
        "Abbandona recupero",
        "trash",
        { cancelLabel: "Annulla" },
      ))
    )
      return;
    if (cmd === "relink") {
      const f = await pickFile("video", "Ricollega il film interrotto");
      if (!f) return;
      extra.Relink = f.Path;
      cmd = "recover";
    }
    if (cmd === "point" || cmd === "seek") {
      const ms = await point(cmd === "point" ? saved.PositionMS : l.PositionMS);
      if (ms == null) return;
      extra.TargetMS = ms;
      if (
        (cmd === "seek" &&
          s.Phase === "first" &&
          timedBreak(p) &&
          ms >= cutMS(p)) ||
        (cmd === "point" &&
          !saved.Taken &&
          timedBreak(saved.Project) &&
          ms >= cutMS(saved.Project))
      ) {
        const take = await confirmAction(
          "Oltre lo stacco programmato",
          title +
            " · Vuoi mostrare la pausa e poi riprendere da " +
            precise(ms) +
            "?",
          "Mostra intervallo",
          "break",
          { cancelLabel: "Vai alla scelta del salto" },
        );
        extra.Cross = take ? "break" : "skip";
      }
      if (
        !(await confirmAction(
          "Andare a " + precise(ms) + "?",
          title +
            (extra.Cross === "skip" ? " · L’intervallo verrà saltato." : ""),
          "Conferma punto",
          "target",
        ))
      )
        return;
    }
    if (
      cmd === "restart" &&
      !(await confirmAction(
        "Ricominciare da capo?",
        title + " · Il punto salvato verrà sostituito.",
        "Ricomincia",
        "reset",
      ))
    )
      return;
    if (
      cmd === "recover" &&
      !(await confirmAction(
        "Riprendere la proiezione?",
        title +
          " · " +
          phases[saved.State.Phase] +
          " · " +
          precise(saved.PositionMS) +
          (extra.Relink
            ? " · Verifica il nuovo file " + baseName(extra.Relink)
            : ""),
        "Riprendi",
        "play",
      ))
    )
      return;
    if (cmd === "return") {
      extra.TargetMS = l.ReturnMS;
      if (
        !(await confirmAction(
          l.AfterFilm ? "Tornare ai contenuti finali?" : "Tornare al film?",
          l.AfterFilm ? title + " · Il pubblico vedrà di nuovo la scaletta dopo il film."
            : title + " · Ripresa a " + precise(extra.TargetMS) + ". Il pubblico vedrà di nuovo il film.",
          l.AfterFilm ? "Torna alla scaletta" : "Torna al film",
          "play",
        ))
      )
        return;
    }
    if (cmd === "volume") extra.Volume = Number($("#live-volume").value);

    const terminates = command === "stop" ||
      (command === "next" && s.Phase === "outro" && s.SegmentIndex === p.LeadOut?.length - 1);
    if (
      terminates &&
      !(await confirmAction(
        s.Rehearsal ? "Terminare la prova?" : "Terminare la proiezione?",
        l.appearance.Room +
          " · «" +
          p.Name +
          "» si fermerà e lo schermo della sala tornerà al desktop. Al prossimo avvio il film ripartirà dall’inizio.",
        s.Rehearsal ? "Termina prova" : "Termina proiezione",
        "trash",
        { cancelLabel: "Torna al telecomando" },
      ))
    )
      return;
    if (
      suspended() ||
      Date.now() - last > freshnessLimit ||
      latest.live.Version !== l.Version
    ) {
      notice(
        "Lo stato della sala è cambiato. Controlla prima di continuare.",
        true,
      );
      return;
    }
    busy = true;
    ending = terminates;
    renderConnection();
    notice("");
    const preparing = ["start", "recover", "restart", "point", "test", "full"].includes(cmd);
    const loading = setTimeout(() => {
      $("#room-strip").setAttribute("aria-busy", "true");
      if (preparing) $("#room-strip").classList.add("preparing");
      b.setAttribute("aria-busy", "true");
    }, preparing ? 150 : 350);
    try {
      const result = await api(room ? "rooms/" + room + "/control" : "control", {
        ...commandFor(latest.live, cmd),
        ...extra,
      }, {signal: AbortSignal.timeout(60000)});
      // Both endpoints acknowledge the actual post-command state. Invalidate
      // older polls rather than waiting for another trip through the network.
      const live = room ? result : result.live;
      if (!acceptSnapshot(live, l)) await refresh();
    } catch (e) {
      if (cmd === "next" && e.report?.code === "step_advanced" &&
          acceptSnapshot(e.report.live, l)) {
        toast(e.message, {key:"advanced-step",type:"info",glyph:"next",timeout:2600});
        return;
      }
      notice(
        e.report
          ? e.message
          : "Esito da verificare. Controlla lo stato prima di riprovare.",
        true,
      );
      await refresh();
    } finally {
      clearTimeout(loading);
      b.removeAttribute("aria-busy");
      $("#room-strip").removeAttribute("aria-busy");
      $("#room-strip").classList.remove("preparing");
      busy = ending = false;
      renderConnection();
    }
  };
  host.append(b);
}
function paint(data) {
  if (data.state.Error !== latest?.state.Error)
    toast(data.state.Error, {key:"playback", type:"error"});
  latest = data;
  const l = data.live,
    saved = data.interrupted;
  $("#room-name").textContent = l.appearance.Room;
  $("#room-film").textContent = l.project.Film
    ? l.project.Name
    : "Nessuna proiezione";
  $("#estimate").textContent = [l.End, l.Warning, l.Probe]
    .filter(Boolean)
    .join(" · ");

  const p = data.project,
    s = data.state,
    key = s.Phase;
  document.body.classList.toggle("in-show", !!l.Protected);
  dockMenu();
  const has = Boolean(p.Film),
    film = ["first", "second"].includes(key);
  const items = key === "lead" ? p.LeadIn : key === "outro" ? p.LeadOut : p.Sequence;
  const item = items?.[s.SegmentIndex];
  const finalOutro = key === "outro" && s.SegmentIndex === items?.length - 1;
  picture($(".stage"), room ? "" : p.Cover);
  const manual =
    s.Manual || key === "holding" || (key === "closing" && !p.ResumeSeconds);
  $("#show-name").hidden = has;
  $("#show-name").textContent = has
    ? p.Name
    : "Prepara una proiezione per usare il telecomando.";
  $("#projection-mode").textContent = active(s)
    ? s.Rehearsal
      ? l.Full
        ? "PROVA · Completa"
        : "PROVA · Stacco"
      : "In proiezione"
    : "In attesa";
  $("#phase").textContent = l.Mask
    ? l.Mask === "black"
      ? "Schermo nero"
      : "Messaggio in sala"
    : !has
      ? "Nessuna proiezione"
      : s.Paused
        ? "Film in pausa"
        : key === "segment"
          ? item?.Kind === "video"
            ? "Video in loop"
            : "Cartello"
          : key === "first" && p.BreakMode === "none"
            ? "Film in corso"
            : phases[key];
  if (s.Manual && !l.Mask)
    $("#phase").textContent = key === "outro" ? "Dopo il film · Attesa" : s.Minimum
      ? "Attesa minima"
      : key === "holding"
        ? "Attesa ripresa"
        : "Attesa operatore";
  const labels = {
    idle: "Punto di stacco",
    lead: "Tempo prima del prossimo passaggio",
    outro: finalOutro ? "Fine della proiezione tra" : "Prossimo contenuto tra",
    first: "All’intervallo",
    second: "Posizione nel film",
    opening: "Fine del cartello tra",
    loop: "Tempo di pausa rimasto",
    closing: "Ripresa automatica tra",
    done: "Ultima posizione",
    error: "Proiezione ferma",
    segment: "Tempo dell’elemento rimasto",
  };
  $("#film-position").textContent = film
    ? "Posizione " + duration(s.Position)
    : "";
  $("#timer-label").textContent =
    (key === "first" || key === "idle") && !timedBreak(p)
      ? key === "idle"
        ? p.BreakMode === "manual"
          ? "Intervallo su comando"
          : "Senza intervallo"
        : "Posizione nel film"
      : !has
        ? "Tempo di proiezione"
        : s.Paused
          ? "Posizione in pausa"
          : manual
            ? "Il film riprenderà da"
            : labels[key];
  if (s.Manual)
    $("#timer-label").textContent = s.Minimum
      ? "Comando disponibile tra"
      : s.Remaining
        ? "Avanzamento automatico tra"
        : "In attesa da";
  const left = key === "first" ? l.UntilCut : s.Remaining;
  const timed =
    ["lead", "outro", "first", "segment", "loop", "opening", "closing"].includes(key) &&
    !manual &&
    (key !== "first" || timedBreak(p));
  $("#counter").textContent = has
    ? duration(
        key === "idle"
          ? timedBreak(p)
            ? p.Cut
            : 0
          : s.Manual
            ? s.Minimum || s.Remaining || l.Elapsed
            : timed && !s.Paused
              ? left
              : s.Position,
      )
    : "—";
  const limit = {
    first: timedBreak(p) ? p.Cut : 0,
    opening: p.OpeningSeconds,
    loop: p.LoopSeconds,
    closing: p.ResumeSeconds,
    lead: item?.Seconds,
    outro: item?.Seconds,
    segment: item?.Seconds,
  }[key];
  const bar = $("#progress-time");
  bar.hidden = !limit || manual;
  if (!bar.hidden) {
    bar.max = Math.max(limit, left);
    bar.value = bar.max - left;
  }
  const cue = {
    idle: !timedBreak(p)
      ? "La prova completa include i contenuti prima e dopo il film."
      : "Avvia il film per il pubblico oppure prova gli ultimi cinque secondi prima dello stacco.",
    first:
      p.BreakMode === "none"
        ? "Il film scorrerà fino alla fine."
        : p.BreakMode === "manual"
          ? "Inizia l’intervallo quando sei pronto."
          : "Lo stacco avverrà automaticamente al punto scelto.",
    opening: "Il cartello di apertura è in proiezione.",
    loop: "Puoi regolare il tempo o passare alla ripresa.",
    closing: "Il film ripartirà allo scadere.",
    lead: baseName(item?.File),
    outro: baseName(item?.File),
    segment: baseName(item?.File),
    second: "La seconda parte del film è in proiezione.",
    done: "La proiezione è terminata.",
  };
  const cueText = !has
    ? "Apri la preparazione e scegli il film."
    : (s.Error
        ? s.Error + (l.AfterFilm ? " Controlla il contenuto finale e riprova." : " Controlla la sala o conferma il ritorno al film.")
        : "") ||
      (s.Paused
        ? "Fotogramma fermo a " + duration(s.Position) + "."
        : s.Manual
          ? (s.Minimum
              ? "Attendi prima di continuare."
              : key === "holding"
                ? "Premi «Riprendi film» quando sei pronto."
                : key === "lead" && s.SegmentIndex === p.LeadIn.length - 1
                  ? "Premi «Avvia il film ora» quando sei pronto."
                  : finalOutro ? "Premi «Concludi proiezione» quando sei pronto."
                  : "Premi «Passa al successivo» quando sei pronto.") +
            (key === "holding"
              ? " Ripresa da " + duration(s.Position) + "."
              : "")
          : manual
            ? "In attesa da " +
              duration(l.Elapsed) +
              (s.Remaining ? " · Ripresa tra " + duration(s.Remaining) : "")
            : cue[key] || "");
  const caption = $("#cue");
  if (caption.textContent !== cueText) {
    if ((key === "lead" || key === "segment" || key === "outro") && !s.Error && !s.Manual)
      caption.innerHTML = fileName(cueText);
    else caption.textContent = cueText;
  }
  $("#audio-track").textContent = [
    l.AudioName,
    l.Sound.Mute ? "Audio disattivato" : "",
    film
      ? duration(s.Position) +
        (l.DurationMS > 0
          ? " / " + duration(Math.ceil(l.DurationMS / 1000))
          : "")
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const sig = JSON.stringify([
    key,
    s.SegmentIndex,
    s.Paused,
    s.Manual,
    s.Once,
    !!s.Minimum,
    l.Version,
    l.Mask,
    !!l.Sound.Courtesy?.trim(),
    saved?.SessionID,
    data.revision,
  ]);
  if (previous === sig) return;
  previous = sig;
  const retry = $("#retry-action"),
    advanced = $("#advanced"),
    controls = $("#commands"),
    transport = $("#transport"),
    stop = $("#stop-control");
  if (phaseBefore !== key) advanced.open = false;
  phaseBefore = key;
  advanced.hidden = !l.Protected;
  $("#film-controls").hidden = !film;
  $("#transport-hint").textContent =
    key === "first"
      ? timedBreak(p)
        ? "Oltre lo stacco puoi scegliere se fare l’intervallo."
        : "Inserisci il tempo esatto in cui riposizionare il film."
      : "Puoi rivedere una scena della seconda parte o tornare più indietro. L’intervallo è già trascorso.";
  for (const host of [
    controls,
    transport,
    stop,
    retry,
    $("#quick #sound-bar"),
    $("#jump"),
    $("#shield"),
    $("#full-action"),
    $("#recovery"),
    $("#next-media"),
  ])
    host.replaceChildren();
  const add = (id, c, label, style = "subtle") =>
    controlButton($(id), c, label, style, p, s);
  $("#recovery").hidden = !saved || active(s);
  $("#quick").hidden = !l.Protected || !!l.Mask;
  transport.hidden = !film;
  const next = ["lead", "segment", "outro"].includes(key)
    ? items?.[s.SegmentIndex + 1]
    : key === "second" || (key === "first" && p.BreakMode === "none")
      ? p.LeadOut?.[0] : null;
  $("#next-media").hidden = !next;
  if (next) {
    $("#next-media").innerHTML =
      icon(next.Kind === "video" ? "film" : "image") +
      "<div><small>A seguire</small>" +
      fileName(baseName(next.File)) +
      "</div>";
    if (!room && next.Kind === "video") {
      const video = document.createElement("video");
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.src =
        "/api/studio/clip?path=" + encodeURIComponent(next.File) + "#t=0.1";
      $("#next-media").prepend(video);
    }
    if (!room && next.Kind === "image") {
      const img = new Image();
      img.src =
        "/api/studio/image?size=cover&path=" + encodeURIComponent(next.File);
      $("#next-media").prepend(img);
    }
  }
  if (saved && !active(s)) {
    $("#recovery").innerHTML =
      '<p class="eyebrow">' +
      icon("reset") +
      "Proiezione interrotta</p><h2>" +
      esc(saved.Project.Name) +
      "</h2><p>" +
      esc(phases[saved.State.Phase]) +
      " · " +
      precise(saved.PositionMS) +
      (saved.RemainingMS
        ? " · Residuo " + duration(Math.ceil(saved.RemainingMS / 1000))
        : "") +
      (saved.State.Paused ? " · In pausa" : "") +
      '</p><div class="actions"></div>';
    for (const [cmd, label] of [
      ["recover", "Riprendi"],
      ["point", "Scegli un punto"],
      ["restart", "Ricomincia"],
      ["relink", "Ricollega film"],
      ["discard-recovery", "Abbandona recupero"],
    ])
      if ((!room || cmd !== "relink") && !(saved.State.Phase==="outro" && cmd==="relink"))
        add(
          "#recovery .actions",
          cmd,
          label,
          cmd === "recover"
            ? "primary"
            : cmd === "discard-recovery"
              ? "subtle danger-quiet"
              : "",
        );
  } else if (!has)
    controls.innerHTML =
      '<a class="button light" href="/prepara/film"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#film"></use></svg>Prepara proiezione</a>';
  else {
    if (!l.Protected) add("#full-action", "full", "Prova completa");
    if (l.Mask) add("#commands", "return", l.AfterFilm ? "Torna alla scaletta" : "Torna al film", "primary");
    else
      for (const [i, [cmd, label]] of (standard[key] || []).entries()) {
        if (
          (cmd === "test" && !timedBreak(p)) ||
          (cmd === "break" && p.BreakMode === "none")
        )
          continue;

        if (s.Paused && cmd === "break") continue;
        if ((s.Manual || s.Once) && (cmd === "extend" || cmd === "shorten"))
          continue;
        const last =
          key === "segment" && s.SegmentIndex === p.Sequence.length - 1;
        controlButton(
          cmd === "test" ? retry : controls,
          cmd,
          s.Once && cmd === "next"
            ? "Conto alla rovescia in corso"
            : finalOutro && cmd === "next" ? "Concludi proiezione"
            : last && cmd === "next"
              ? p.AutoResume
                ? "Riprendi film ora"
                : "Passa all’attesa"
              : key === "lead" && s.SegmentIndex === p.LeadIn.length - 1
                ? "Avvia il film ora"
                : cmd === "break" && p.BreakMode === "manual"
                  ? "Inizia intervallo"
                  : label,
          cmd !== "test" && i === 0 ? "primary" : "subtle",
          p,
          s,
        );
      }
    if (film)
      for (const [cmd, label] of [
        ["back10", "−10 s"],
        s.Paused ? ["play", "Continua film"] : ["pause", "Metti in pausa"],
        ["forward10", "+10 s"],
      ])
        controlButton(
          transport,
          cmd,
          label,
          cmd === "pause" || cmd === "play" ? "primary" : "",
          p,
          s,
        );
    if (l.Protected) {
      if (l.Early && !film && !l.Mask)
        add("#commands", "undo", "Annulla anticipo");
      if (film) add("#jump", "seek", "Vai a un punto");
      const shield = l.Mask ? "#commands" : "#shield";
      if (l.Mask !== "black") add(shield, "black", "Oscura");
      if (l.Mask !== "courtesy" && l.Sound.Courtesy?.trim())
        add(shield, "courtesy", "Mostra messaggio");
      add("#sound-bar", "mute", l.Sound.Mute ? "Riattiva" : "Muto");
      const slider = document.createElement("input");
      slider.type = "range";
      slider.min = 0;
      slider.max = 100;
      slider.id = "live-volume";
      slider.value = l.Sound.Volume;
      slider.setAttribute("aria-label", "Volume del lettore");
      $("#sound-bar").append(slider);
      add("#sound-bar", "volume", l.Sound.Volume + "%");
      const apply = $("[data-command=volume]");
      slider.oninput = () => {
        slider.style.setProperty("--volume", slider.value + "%");
        apply.lastChild.textContent = slider.value + "%";
      };
      slider.oninput();
      slider.onchange = () => apply.click();

      if (!finalOutro || s.Minimum || s.Once || l.Mask) controlButton(
        stop,
        "stop",
        s.Rehearsal ? "Termina prova" : "Termina proiezione",
        "danger-quiet",
        p,
        s,
      );
    }
  }
  controls.classList.toggle(
    "launch-controls",
    !!controls.querySelector("[data-command=start]"),
  );
  $("#command-panel").hidden = !controls.childElementCount;
  $("#rundown").innerHTML = has
    ? runList(p, key, s.SegmentIndex)
    : "La sequenza sarà visibile dopo il salvataggio.";
}
boot(async (data, access) => {
  compact.addEventListener("change", dockMenu);
  dockMenu();
  if (access.local || location.protocol === "https:") {
    alerts = liveAlerts(room);
    if (!room) {
      // Keep local transport responsive even if the coordinator is unavailable.
      let checking = false;
      const watch = async () => {
        if (checking || document.hidden) return;
        checking = true;
        try {
          const r = await api("rooms", undefined, {
            signal: AbortSignal.timeout(3200),
          });
          alerts.render(r);
        } catch {
          alerts.lost();
        } finally {
          checking = false;
        }
      };
      watch();
      setInterval(watch, 1000);
      window.addEventListener("online", watch);
      document.addEventListener("visibilitychange", watch);
    }
    window.addEventListener("offline", alerts.lost);
  }
  if (room) {
    document.body.classList.add("remote-room");
    $("#side-role").textContent = "Regia multisala";
    $(".room-emblem").href = "/sale";
    $(".room-emblem").title = "Le mie sale";
    $(".room-emblem").setAttribute("aria-label", "Le mie sale");
    $(".room small").textContent = "Sala controllata";
    $(".station-link").hidden = true;
    $(".remote-page-actions a").href = "/sale";
    $(".remote-page-actions a").innerHTML = icon("layout") + "Le mie sale";
  } else {
    paint(data);
    last = Date.now();
    connection();
  }
  // A stale timer alone is not evidence that the server is unreachable.
  // Lock the controls and confirm with a new, non-waiting status request.
  function verify() {
    if (document.hidden) return;
    checking = true;
    renderConnection();
    refresh();
  }
  setInterval(() => {
    if (!offline && !checking && last && Date.now() - last > freshnessLimit) verify();
  }, 850);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelRead();
      checking = true;
      renderConnection();
    } else verify();
  });
  window.addEventListener("offline", () => {
    cancelRead();
    connection(true);
    timer = setTimeout(() => refresh(), 800);
  });
  window.addEventListener("online", verify);
  await refresh();
});
