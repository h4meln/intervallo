import { $, cutMS, duration, esc, icon, modal, timedBreak } from "./core.js";
import { stepper } from "./controls.js";
import { cabinPictures } from "./cabina-frames.js";

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const pad = n => String(n).padStart(2, "0");
const hms = ms => [Math.floor(ms/3600000), Math.floor(ms/60000)%60, Math.floor(ms/1000)%60];
const stamp = (ms, fine = false) => {
  const part = String(ms%1000).padStart(3,"0").replace(/0+$/, "");
  return hms(ms).map(pad).join(":") + (fine ? "," + (part || "0") : "");
};
const isFilm = s => ["first","second"].includes(s.Phase);
const identity = l => JSON.stringify([l.RoomID, l.SessionID, l.project.ID,
  l.project.Film, l.Revision, l.DurationMS]);
export function sameTarget(a, b) {
  return identity(a) === identity(b) && a.Version === b.Version &&
    a.Mask === b.Mask && a.state.Phase === b.state.Phase &&
    a.state.SegmentIndex === b.state.SegmentIndex;
}

// Escape, the X and Annulla all discard the pending decision.
export function chooseCross(title, ms, cut) {
  const d = modal("Oltre lo stacco", `
    <p class="cross-room">${esc(title)}</p>
    <p id="confirm-message">Hai scelto ${stamp(ms,true)}. Lo stacco è a ${stamp(cut,true)}.
    Vuoi fare l’intervallo prima di riprendere da qui?</p>
    <div class="cross-actions">
      <button id="yes" class="button primary">${icon("break")} Fai l’intervallo</button>
      <button id="skip" class="button">${icon("next")} Salta l’intervallo</button>
      <button id="no" class="button subtle">${icon("back")} Annulla</button>
    </div>`);
  d.classList.add("confirmation");
  d.setAttribute("aria-describedby", "confirm-message");
  $("#no").focus({preventScroll:true});
  return new Promise(resolve => {
    let choice;
    $("#no").onclick = () => d.close();
    $("#yes").onclick = () => { choice = "break"; d.close(); };
    $("#skip").onclick = () => { choice = "skip"; d.close(); };
    d.addEventListener("close", () => resolve(choice), {once:true});
  });
}

// Keep each command tied to the actual phase, including legacy intermissions.
function cueFor(l) {
  const s = l.state, p = l.project;
  if (l.Mask) return l.AfterFilm
    ? ["Schermo protetto", "Finale", "", "return", "Torna alla scaletta"]
    : ["Torna al film da", stamp(l.ReturnMS), "", "return", "Torna al film"];
  if (s.Phase === "first" && p.BreakMode !== "none")
    return timedBreak(p)
      ? ["Intervallo tra", duration(l.UntilCut), "Stacco a " + stamp(cutMS(p)), "break", "Anticipa"]
      : ["Intervallo", "Manuale", "Quando sei pronto", "break", "Inizia intervallo"];
  if (isFilm(s)) return ["Alla fine del film", duration(Math.max(0, Math.ceil((l.DurationMS-l.PositionMS)/1000))),
    s.Phase === "second" ? "Intervallo già trascorso" : "Senza intervallo"];
  const i = s.SegmentIndex, phase = s.Phase;
  let cmd = "next", label = "Avanti", head = "Prossimo tra";
  if (phase === "holding" || phase === "closing") {
    cmd = "resume"; label = "Riprendi"; head = "Ripresa tra";
  } else if (phase === "loop" || phase === "opening") {
    cmd = "closing"; label = "Alla ripresa";
  } else if (phase === "lead" && i === p.LeadIn?.length-1) {
    label = "Avvia il film ora"; head = "Inizio tra";
  } else if (phase === "outro" && i === p.LeadOut?.length-1) {
    label = "Concludi proiezione"; head = "Fine tra";
  } else if (phase === "segment" && i === p.Sequence?.length-1) {
    const last = p.Sequence[i];
    const manual = last.Advance === "manual" || (!last.Advance && !p.AutoResume);
    label = manual ? "All’attesa" : "Riprendi";
    head = manual ? "Attesa tra" : "Ripresa tra";
  }
  if (s.Minimum) head = "Disponibile tra";
  else if (s.Once) head = "Conto alla rovescia";
  else if (!s.Remaining && (s.Manual || phase === "closing" || phase === "holding")) head = "In attesa da";
  return [head, duration(s.Minimum || s.Remaining || l.Elapsed), s.Manual ? "Su comando" : "", cmd, label];
}

export function createCabina(root, issue) {
  const q = key => root.querySelector(key);
  const c = key => q(`[data-c="${key}"]`);
  const show = (selector, yes) => { q(selector).hidden = !yes; };
  const text = (selector, value) => {
    const node = q(selector);
    if (node.textContent !== value) node.textContent = value;
  };
  const press = (key, yes) => c(key).setAttribute("aria-pressed", String(!!yes));
  const strip = q(".frames input"), volume = q("#live-volume");
  const pictures = cabinPictures(root);
  let loadedReel = false;
  let live, id, locked = true, editing = false, chosen = false, invalid = false;
  let mark = null, target = 0, zoom = null, movingVolume = false;
  const end = () => Math.max(0,live.DurationMS-1);
  const position = () => clamp(live.Mask ? live.ReturnMS : live.PositionMS, 0, end());
  const canEdit = () => !live.Mask && isFilm(live.state) && end() > 0;
  const controls = [...root.querySelectorAll("button,input")];
  const undo = c("undo");
  undo.classList.add("tile");
  undo.innerHTML = icon("reset") + "<b>Annulla anticipo</b>";
  c("seek").after(undo);

  function disabled(node, condition) {
    node.toggleAttribute("data-blocked", Boolean(condition));
    node.disabled = locked || Boolean(condition);
  }
  function bind(key, cmd, blocked = false) {
    const button = c(key);
    if (cmd) button.dataset.command = cmd;
    else delete button.dataset.command;
    disabled(button, !cmd || blocked);
  }
  function lock(value) {
    locked = !!value;
    for (const el of controls) el.disabled = locked || el.hasAttribute("data-blocked");
  }
  function reset() {
    editing = chosen = invalid = false;
    zoom = null;
  }
  function open(time, selected, focus = false) {
    if (locked || !canEdit()) return;
    reset();
    target = clamp(time, 0, end());
    editing = true;
    chosen = selected;
    render();
    if (focus) c("close").focus({preventScroll:true});
  }
  function cancel() {
    reset();
    render();
    c("seek").focus({preventScroll:true});
  }
  function center() {
    zoom = clamp(target - 5000, 0, Math.max(0, end()-10000));
  }
  function choose(time, input) {
    if (!editing || locked) return;
    chosen = true;
    invalid = false;
    target = clamp(Math.round(time), 0, end());
    if (zoom !== null && (target < zoom || target > zoom+10000)) center();
    updateEditor(input);
    ribbon();
  }
  const fields = ["Ore", "Min", "Sec"].map((unit, i) => {
    const max = i ? 59 : 99;
    const group = stepper("Destinazione in " + unit.toLowerCase(), 0, 0, max, unit, () => {});
    const [less, more] = group.querySelectorAll("button");
    const input = group.querySelector("input"), caption = group.querySelector("span");
    group.className = "group";
    const label = document.createElement("label");
    label.append(input, caption);
    group.replaceChildren(less, label, more);
    q(".units").append(group);
    controls.push(less, more, input);
    input.type = "text";
    input.removeAttribute("style");
    input.maxLength = 2;
    input.autocomplete = "off";
    input.onfocus = () => input.select();
    input.onblur = () => {
      if (!input.hasAttribute("aria-invalid")) input.value = pad(Number(input.value));
    };
    input.oninput = () => {
      let total = 0;
      invalid = false;
      for (const f of fields) {
        const bad = !/^\d{1,2}$/.test(f.input.value) || +f.input.value > f.max;
        if (bad) f.input.setAttribute("aria-invalid","true");
        else f.input.removeAttribute("aria-invalid");
        invalid ||= bad;
        total = total*60 + Number(f.input.value);
      }
      const ms = total*1000 + target%1000;
      if (!invalid && ms > end()) {
        invalid = true;
        input.setAttribute("aria-invalid","true");
      }
      if (invalid) updateEditor();
      else choose(ms, input);
    };
    const delta = [3600000,60000,1000][i];
    less.className = more.className = "";
    less.textContent = "−";
    more.textContent = "+";
    less.onclick = () => choose(target-delta);
    more.onclick = () => choose(target+delta);
    input.onkeydown = e => {
      if (e.key === "Enter" && !c("commit").disabled) {
        e.preventDefault();
        c("commit").focus();
        return;
      }
      if (!["ArrowUp","ArrowDown"].includes(e.key)) return;
      e.preventDefault();
      (e.key === "ArrowUp" ? more : less).click();
      input.select();
    };
    return {input, less, more, max, delta};
  });
  const fine = [...root.querySelectorAll("[data-d]")];
  fine.forEach(b => b.onclick = () => choose(target+Number(b.dataset.d)*100));
  function updateEditor(except) {
    const parts = hms(target);
    fields.forEach(({input, less, more, delta}, i) => {
      if (!invalid) {
        input.removeAttribute("aria-invalid");
        if (input !== except && (document.activeElement !== input || Number(input.value) !== parts[i])) input.value = pad(parts[i]);
      }
      disabled(less, target < delta);
      disabled(more, target+delta > end());
    });
    for (const b of fine) disabled(b, target+Number(b.dataset.d)*100 < 0 || target+Number(b.dataset.d)*100 > end());
    press("whole", zoom === null);
    press("zoom", zoom !== null);
    const delta = target-position(), cut = cutMS(live.project);
    const cross = live.state.Phase === "first" && timedBreak(live.project) && target >= cut;
    const diff = (delta > 0 ? "+" : "−") + (Math.abs(delta)<60000
      ? (Math.abs(delta)/1000).toLocaleString("it-IT", {maximumFractionDigits:3})+" s"
      : duration(Math.floor(Math.abs(delta)/1000)));
    const hint = invalid ? "Inserisci un tempo valido entro " + stamp(end(),true)
      : !chosen ? "Scegli il punto da mostrare"
      : cross ? "Oltre lo stacco di " + stamp(cut,cut%1000 !== 0)
      : mark?.ms === target ? mark.manual ? "Punto segnato" : "Posizione prima del salto"
      : !delta ? "Sei sul punto in sala" : diff+" rispetto alla sala";
    text(".destination .display", stamp(target,true));
    text(".destination .sub", hint);
    text(".commit span", cross ? "Prosegui…" : live.state.Paused ? "Sposta in pausa" : "Conferma salto");
    disabled(c("commit"), invalid || !chosen || !delta || !canEdit());
  }
  function ribbon() {
    const lo = zoom ?? 0, hi = zoom === null ? end() : Math.min(end(), lo+10000);
    const at = editing ? target : position();
    const percent = ms => (ms-lo)*100/Math.max(1,hi-lo)+"%";
    strip.min = lo; strip.max = hi; strip.value = at;
    strip.setAttribute("aria-valuetext",stamp(at,true));
    const box = q(".frames");
    box.style.setProperty("--at", percent(at));
    box.classList.toggle("zoomed", zoom !== null);
    function pin(name, ms, enabled) {
      const node = q(".frames ."+name);
      node.hidden = !enabled || ms<lo || ms>hi;
      if (!node.hidden) node.style.left = percent(ms);
    }
    pin("tick", cutMS(live.project), timedBreak(live.project));
    pin("in-film", position(), editing);
    pin("saved", mark?.ms, !!mark);
    if (editing) {
      const labels = q(".graduations").children;
      [lo,Math.floor((lo+hi)/2),hi].forEach((ms,i) => {
        labels[i].textContent = stamp(ms, zoom !== null);
      });
    }
    pictures.draw(position(), editing && !invalid ? target : null, live.Mask);
  }
  function sound() {
    const muted = !!(live.Sound.Mute || live.Mask);
    const vol = movingVolume ? volume.valueAsNumber : live.Sound.Volume;
    if (!movingVolume) volume.value = vol;
    volume.parentElement.style.setProperty("--vol", vol+"%");
    q(".ir-audio").classList.toggle("silence", muted);
    text(".ir-audio output", muted ? "Muto" : vol+"%");
    c("mute").children[0].hidden = muted;
    c("mute").children[1].hidden = !muted;
    c("mute").setAttribute("aria-label", muted ? "Riattiva audio" : "Disattiva audio");
    text(".mute-label", muted ? "Riattiva" : "Muto");
    press("mute",muted);
    show(".ir-badge", editing);
    show(".mute-label", editing);
    text(".ir-badge .num",stamp(position()));
    text(".ir-badge .word",live.state.Paused ? "In pausa" : "In sala");
    bind("mute","mute",live.Mask);
    disabled(volume, live.Mask || editing);
  }
  function render() {
    const s = live.state, mask = live.Mask, film = isFilm(s), time = position();
    const available = canEdit();
    q(".c-unit").classList.toggle("in-edit",editing);
    q(".cabina-top").classList.toggle("editing",editing);
    q(".live").classList.toggle("masked",!!mask);
    q(".live").classList.toggle("paused",s.Paused || !!mask);
    text(".cabina-name",live.appearance.Room);
    text(".live .display", mask ? mask === "black" ? "Schermo nero" : "Messaggio in sala" : stamp(time));
    text(".live .phase", mask ? "Audio disattivato" : $("#phase").textContent);
    text(".live .duration", stamp(live.DurationMS));
    show(".live .duration", !mask && !!live.DurationMS);
    show(".destination", editing);
    show(".editbox",editing);
    show(".graduations", editing);
    show(".cue",!editing);
    show(".cabina-actions",!editing);
    show(".reel",!mask);
    show(".protected",!!mask);
    if (mask) text(".protected span", live.AfterFilm
      ? "La scaletta finale è ferma. Riprenderà dal contenuto interrotto."
      : "Il film è fermo. Riprenderà da "+stamp(live.ReturnMS)+".");
    const [head,timeText,info,cmd,label] = cueFor(live);
    const minutes = !mask && ["segment","loop"].includes(s.Phase) && !s.Once && !s.Manual;
    text(".cue-head span",head);
    text(".cue-time",timeText);
    q(".cue-time").classList.toggle("long", timeText.length > 6);
    text(".cue-info",info);
    q(".cue").classList.toggle("rest",minutes);
    q(".cue").classList.toggle("ended",!minutes && (mask || !film || s.Phase === "second" || !timedBreak(live.project)));
    show(".cup",cmd === "break");
    show(".minutes",minutes);
    show(".cue-act",!!cmd);
    bind("minus", minutes ? "shorten" : null, s.Remaining <= 60);
    bind("plus", minutes ? "extend" : null, s.Remaining >= 86400-60);
    bind("cue", cmd, cmd === "break" ? s.Paused : !mask && (s.Once || s.Minimum > 0));
    if (cmd) {
      text(".cue-act span",label);
      c("cue").setAttribute("aria-label",label === "Avanti" ? "Passa al successivo"
        : label === "Riprendi" ? "Riprendi film" : label === "Anticipa" ? "Anticipa intervallo" : label);
    }
    const early = live.Early && !film && !mask && !live.AfterFilm;
    c("seek").hidden = early;
    undo.hidden = !early;
    bind("undo",early ? "undo" : null);
    disabled(c("seek"),!available);
    disabled(strip,!available);
    disabled(c("mark"),!available);
    c("forget").hidden = !mark;
    q(".save-group").classList.toggle("has-point",!!mark);
    text('[data-c="mark"] b', mark ? stamp(mark.ms) : "Segna punto");
    text('[data-c="mark"] small', mark ? mark.manual ? "Apri il punto segnato" : "Prima del salto" : "Conserva la posizione attuale");
    c("mark").setAttribute("aria-label",mark ? "Apri in anteprima il punto "+stamp(mark.ms,true) : "Segna il punto in sala");
    bind("stop","stop");
    c("stop").setAttribute("aria-label",s.Rehearsal ? "Termina prova" : "Termina proiezione");
    bind("back","back10",!available || editing || time <= 0);
    bind("ahead","forward10",!available || editing || time >= end());
    bind("play",s.Paused ? "play" : "pause",!film || mask);
    c("play").setAttribute("aria-label",s.Paused ? "Continua il film in sala" : "Metti in pausa il film in sala");
    c("play").children[0].hidden = s.Paused || !film || !!mask;
    c("play").children[1].hidden = !c("play").children[0].hidden;
    bind("black","black",mask === "black");
    press("black",mask === "black");
    const message = live.Sound.Courtesy?.trim();
    bind("notice",message ? "courtesy" : null,mask === "courtesy");
    c("notice").title = message || "Imposta il messaggio in Postazione";
    press("notice",mask === "courtesy");
    sound();
    if (editing) updateEditor();
    ribbon();
  }
  c("seek").onclick = () => open(position(),false,true);
  c("mark").onclick = () => {
    if (mark) open(mark.ms,true,true);
    else { mark = {ms:position(),manual:true}; render(); }
  };
  c("forget").onclick = () => {
    mark = null;
    render();
    c("mark").focus({preventScroll:true});
  };
  c("close").onclick = cancel;
  c("half").onclick = () => { zoom = null; choose(Math.floor(live.DurationMS/2)); };
  c("zoom").onclick = () => { center(); render(); };
  c("whole").onclick = () => { zoom = null; render(); };
  c("commit").onclick = () => issue(c("commit"),"seek",target);
  strip.oninput = () => {
    if (!editing) open(strip.valueAsNumber,true);
    else choose(strip.valueAsNumber);
  };
  strip.onclick = () => {
    if (!editing) open(strip.valueAsNumber, true);
  };
  strip.onkeydown = e => {
    if (e.key === "Enter" && !editing) open(position(),false);
    if (["ArrowLeft","ArrowRight"].includes(e.key)) {
      e.preventDefault();
      const delta = (e.key === "ArrowLeft" ? -1 : 1) * (zoom === null ? 1000 : 100);
      if (editing) choose(target+delta);
      else open(position()+delta,true);
    }
  };
  root.onkeydown = e => {
    if (editing && e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
  };
  volume.oninput = () => {movingVolume = true; sound();};
  volume.onchange = () => {
    movingVolume = false;
    issue(volume, "volume",volume.valueAsNumber);
  };
  volume.onpointercancel = () => {movingVolume=false; sound();};
  for (const key of ["stop","play","back","ahead","cue","minus","plus","black","notice","mute","undo"]) {
    const button = c(key);
    button.onclick = () => issue(button, button.dataset.command);
  }
  return {
    lock,
    update(next, coordinated) {
      const session = next.Protected ? identity(next) : null;
      if (session !== id) {
        id = session;
        mark = null;
        movingVolume = false;
        reset();
        pictures.load(session ? next : null,coordinated);
        loadedReel = !!next.Reel;
      } else if (session && !!next.Reel !== loadedReel) {
        pictures.load(next,coordinated);
        loadedReel = !!next.Reel;
      }
      if (live && (live.state.Phase !== next.state.Phase || next.Mask || next.Finishing)) reset();
      live = next;
      root.hidden = !session;
      if (!session) {
        for (const button of controls) delete button.dataset.command;
        return;
      }
      render();
    },
    jumped(source, result) {
      if (!id || id !== identity(source) || id !== identity(result)) return;
      if (!mark?.manual) mark = {ms:clamp(source.PositionMS,0,end()),manual:false};
      reset();
      render();
    },
  };
}
