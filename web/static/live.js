import {
  $,
  boot,
  api,
  active,
  phases,
  duration,
  watch,
  runList,
  confirmAction,
  notice,
  baseName,
  fileName,
  icon,
} from "./core.js";

import { picture } from "./branding.js";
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
    test: "test",
    break: "break",
    closing: "next",
    resume: "play",
    next: "next",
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
    if (busy) return;
    if (
      command === "stop" &&
      !(await confirmAction(
        s.Rehearsal ? "Terminare la prova?" : "Terminare la proiezione?",
        "«" +
          p.Name +
          "» si fermerà e lo schermo della sala tornerà al desktop. Al prossimo avvio il film ripartirà dall’inizio.",
        s.Rehearsal ? "Termina prova" : "Termina proiezione",
        "trash",
        { cancelLabel: "Torna al telecomando" },
      ))
    )
      return;
    busy = true;
    paint(latest);
    notice("");
    try {
      await api("control", {
        Command: command,
        ProjectID: p.ID,
        Phase: s.Phase,
        SegmentIndex: s.SegmentIndex,
      });
      latest = await api("status");
    } catch (e) {
      notice(e.message, true);
    } finally {
      busy = false;
      paint(latest);
    }
  };
  host.append(b);
}
function paint(data) {
  latest = data;
  const p = data.project,
    s = data.state,
    key = s.Phase;
  const has = Boolean(p.Film),
    film = ["first", "second"].includes(key);
  const item = (key === "lead" ? p.LeadIn : p.Sequence)?.[s.SegmentIndex];
  picture($(".stage"), p.Cover);
  const manual = key === "holding" || (key === "closing" && !p.ResumeSeconds);
  $("#show-name").textContent = has
    ? p.Name
    : "Prepara una proiezione per usare il telecomando.";
  $("#projection-mode").textContent = active(s)
    ? s.Rehearsal
      ? "Prova dello stacco"
      : "In proiezione"
    : "In attesa";
  $("#phase").textContent = !has
    ? "Nessuna proiezione"
    : s.Paused
      ? "Film in pausa"
      : key === "segment"
        ? item?.Kind === "video"
          ? "Video in loop"
          : "Cartello"
        : phases[key];
  const labels = {
    idle: "Punto di stacco",
    lead: "Tempo prima del prossimo passaggio",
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
  $("#timer-label").textContent = !has
    ? "Tempo di proiezione"
    : s.Paused
      ? "Posizione in pausa"
      : manual
        ? "Il film riprenderà da"
        : labels[key];
  const left = key === "first" ? Math.max(0, p.Cut - s.Position) : s.Remaining;
  const timed =
    ["lead", "first", "segment", "loop", "opening", "closing"].includes(key) &&
    !manual;
  $("#counter").textContent = has
    ? duration(key === "idle" ? p.Cut : timed && !s.Paused ? left : s.Position)
    : "—";
  const limit = {
    first: p.Cut,
    opening: p.OpeningSeconds,
    loop: p.LoopSeconds,
    closing: p.ResumeSeconds,
    lead: item?.Seconds,
    segment: item?.Seconds,
  }[key];
  const bar = $("#progress-time");
  bar.hidden = !limit || manual;
  if (!bar.hidden) {
    bar.max = Math.max(limit, left);
    bar.value = bar.max - left;
  }
  const cue = {
    idle: "Avvia il film per il pubblico oppure prova gli ultimi cinque secondi prima dello stacco.",
    first: "Lo stacco avverrà automaticamente al punto scelto.",
    opening: "Il cartello di apertura è in proiezione.",
    loop: "Puoi regolare il tempo o passare alla ripresa.",
    closing: "Il film ripartirà allo scadere.",
    lead: baseName(item?.File),
    segment: baseName(item?.File),
    second: "La seconda parte del film è in proiezione.",
    done: "Il film è arrivato alla fine.",
  };
  const cueText = !has
    ? "Apri la preparazione e scegli il film."
    : s.Error ||
      (s.Paused
        ? "Fotogramma fermo a " +
          duration(s.Position) +
          ". Apri i controlli avanzati per continuare."
        : manual
          ? "Premi Riprendi film quando la sala è pronta."
          : cue[key] || "");
  const caption = $("#cue");
  if (caption.textContent !== cueText) {
    if ((key === "lead" || key === "segment") && !s.Error)
      caption.innerHTML = fileName(cueText);
    else caption.textContent = cueText;
  }
  const sig = JSON.stringify([
    key,
    s.SegmentIndex,
    s.Paused,
    busy,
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
  advanced.hidden = !active(s);
  $("#film-controls").hidden = !film;
  $("#transport-hint").textContent =
    key === "first"
      ? "Il salto in avanti arriva al massimo al punto di stacco."
      : "Puoi rivedere una scena della seconda parte o tornare più indietro. L’intervallo è già trascorso.";
  for (const host of [controls, transport, stop, retry]) host.replaceChildren();
  if (!has)
    controls.innerHTML =
      '<a class="button light" href="/prepara/film"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#film"></use></svg>Prepara proiezione</a>';
  else {
    for (const [i, [cmd, label]] of (standard[key] || []).entries()) {
      if (s.Paused && cmd === "break") continue;
      const last =
        key === "segment" && s.SegmentIndex === p.Sequence.length - 1;
      controlButton(
        cmd === "test" ? retry : controls,
        cmd,
        last && cmd === "next"
          ? p.AutoResume
            ? "Riprendi film ora"
            : "Passa all’attesa"
          : key === "lead" && s.SegmentIndex === p.LeadIn.length - 1
            ? "Avvia il film ora"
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
    if (active(s)) {
      controlButton(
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
boot((data) => {
  paint(data);
  watch(paint);
});
