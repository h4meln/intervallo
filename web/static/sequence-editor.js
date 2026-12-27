import {
  $,
  api,
  esc,
  baseName,
  fileName,
  icon,
  modal,
  duration,
  notice,
  toast,
  dismissToast,
  fieldError,
  afterNavigation,
} from "./core.js";
import { chooseAsset } from "./assets.js";
import { preview } from "./asset-source.js";
import { timeFields } from "./controls.js";

import { editSequence, moveSegment, syncLast, playsOnce } from "./plan.js";
import { grip, reorderList } from "./reorder.js";

const clipFrames = new Map();
const waitingClips = new Map();
let decoding = false;
async function clipFrame(file) {
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Anteprima scaduta")),
        5000,
      );
      video.onerror = () => {
        clearTimeout(timer);
        reject(new Error("Formato non disponibile"));
      };
      video.onloadedmetadata = () => {
        video.currentTime = Math.min(1, video.duration / 4);
      };
      video.onseeked = () => {
        clearTimeout(timer);
        resolve();
      };
      video.src = "/api/studio/clip?path=" + encodeURIComponent(file);
    });
    const frame = document.createElement("canvas");
    frame.width = 224;
    frame.height = 126;
    const ctx = frame.getContext("2d"),
      ratio = Math.max(
        frame.width / video.videoWidth,
        frame.height / video.videoHeight,
      );
    const w = video.videoWidth * ratio,
      h = video.videoHeight * ratio;
    ctx.drawImage(video, (frame.width - w) / 2, (frame.height - h) / 2, w, h);
    return frame.toDataURL("image/jpeg", 0.76);
  } catch {
    return "";
  } finally {
    video.onerror = video.onloadedmetadata = video.onseeked = null;
    video.removeAttribute("src");
    video.load();
  }
}
async function loadClipFrames() {
  if (decoding) return;
  decoding = true;
  try {
    while (waitingClips.size) {
      const [thumb, file] = waitingClips.entries().next().value;
      waitingClips.delete(thumb);
      if (!thumb.isConnected) continue;
      if (!clipFrames.has(file)) {
        if (clipFrames.size >= 128)
          clipFrames.delete(clipFrames.keys().next().value);
        clipFrames.set(file, await clipFrame(file));
      }
      const src = clipFrames.get(file);
      if (src && thumb.isConnected) {
        const image = new Image();
        image.alt = "";
        image.src = src;
        thumb.prepend(image);
      }
    }
  } finally {
    decoding = false;
  }
}
const visibleClips = new IntersectionObserver((entries) => {
  for (const e of entries)
    if (e.isIntersecting) {
      visibleClips.unobserve(e.target);
      waitingClips.set(e.target, e.target.dataset.clip);
    }
  loadClipFrames();
});
async function content(current, room, last) {
  const asset = await chooseAsset({ current, room, last });
  if (!asset) return null;
  const { File: file, Design: settings, Kind: kind } = asset;
  let seconds = current?.Seconds || 5;
  if (kind === "video") {
    const result = await api("duration?path=" + encodeURIComponent(file));
    seconds = Math.max(1, Math.ceil(result.milliseconds / 1000));
    if (!Number.isFinite(seconds))
      throw new Error(
        "Durata del video non disponibile. Riprova a selezionarlo.",
      );
  }
  return {
    Advance: current?.Advance || "auto",
    MinWait: current?.MinWait || 0,
    MaxWait: current?.MaxWait || 0,
    Repeat: current?.Repeat || false,
    Kind: kind,
    File: file,
    Design: settings,
    Seconds: Math.min(86400, seconds),
    ...(kind === "video" ? { NaturalSeconds: Math.min(86400, seconds) } : {}),
  };
}

export function intervalPage(p, room, persist, nextForm) {
  editSequence(p);
  const none = p.BreakMode === "none";
  if (none) {
    $("h1").textContent = "Prima e dopo il film";
    $(".page-head p:last-child").textContent =
      "Il film scorrerà senza interruzioni. Puoi aggiungere contenuti prima e dopo la proiezione.";
    $("#sequence").closest("section").hidden = true;
    $(".film-divider").lastChild.textContent = " Film intero";
    $("#second-film").hidden = true;
    $("#second-film").removeAttribute("data-order");
  }
  $("#save-template").onclick = async () => {
    const d = modal(
      "Salva come modello",
      '<label>Nome del modello<input id="model-name" autofocus required maxlength="80" placeholder="Es. Rassegna del venerdì"></label><p class="template-note">Il modello contiene durate, cartelli e regole di ripresa. Il film e lo stacco restano nella proiezione.</p><button class="button primary" id="model-create">' +
        icon("save") +
        "Salva modello</button>",
    );
    $("#model-create").onclick = async () => {
      try {
        if (!$("#model-name").reportValidity()) return;
        await api("assets", {
          Action: "template",
          Template: { ...p, Name: $("#model-name").value },
        });
        d.close();
        notice("Modello salvato in Repertorio › Scalette.");
      } catch (e) {
        $("#model-name").setCustomValidity(e.message);
        $("#model-name").reportValidity();
        $("#model-name").oninput = () => $("#model-name").setCustomValidity("");
      }
    };
  };
  $("#load-template").onclick = async () => {
    try {
      const { templates } = await api("assets?view=templates");
      const d = modal(
        "Usa modello",
        "<p>Sostituisci la scaletta con una copia modificabile. Il film non cambia.</p>",
      );
      for (const t of templates || []) {
        const b = document.createElement("button");
        b.className = "button model-action";
        const count = (t.BreakMode === "none" ? 0 : t.Sequence?.length || 0) + (t.LeadIn?.length || 0) + (t.LeadOut?.length || 0);
        b.innerHTML = `<span class="tile-icon">${icon("list")}</span><span>${esc(t.Name)}
        <small>${count} ${count === 1 ? "contenuto" : "contenuti"} · ${t.BreakMode === "none" ? "Senza intervallo" : t.AutoResume ? "Ripresa automatica" : "Ripresa manuale"}</small></span>${icon("arrow")}`;
        b.onclick = () => {
          for (const key of [
            "Sequence",
            "LeadIn",
            "LeadOut",
            "AutoResume",
            "MaxWait",
            "RepeatFinal",
            "BreakMode",
          ])
            p[key] = structuredClone(t[key]);
          if (p.BreakMode === "manual" || p.BreakMode === "none")
            delete p.ResumeAtMS;
          persist();
          d.close();
          afterNavigation("Modello applicato alla scaletta.");
          location.reload();
        };
        $("#dialog-body").append(b);
      }
      if (!templates?.length)
        $("#dialog-body").textContent =
          "Non ci sono ancora modelli. Salva una scaletta per riutilizzarla in altri film.";
    } catch (e) {
      notice(e.message, true);
    }
  };
  const host = $("#sequence"),
    leadHost = $("#lead-sequence"),
    outroHost = $("#outro-sequence"),
    add = $("#add-item");
  let busy = false;
  function waitError(error) {
    toast(error.textContent, {
      type:"error", key:"wait", label:"Vedi nella scaletta",
      run:() => error.closest(".step-wait")?.scrollIntoView({block:"center"}),
    });
  }
  function move(from, to, keyboard) {
    if (busy) return;
    try {
      moveSegment(p, from, to);
      draw();
      if (keyboard)
        $("#wizard-form")
          .querySelectorAll("[data-order]")
          [to]?.querySelector(".drag-grip")
          ?.focus({ preventScroll: true });
    } catch (e) {
      notice(e.message, true);
    }
  }
  async function choose(index, items = p.Sequence) {
    if (busy) return;
    notice("");
    busy = true;
    const form = $("#wizard-form");
    form.inert = true;
    try {
      const item = await content(
        items[index],
        room,
        items === p.Sequence && index === items.length - 1,
      );
      if (item) {
        items[index] = item;

        draw();
      }
    } catch (e) {
      notice(e.message, true);
    } finally {
      busy = false;
      form.inert = false;
    }
  }
  function draw() {
    dismissToast("wait");
    syncLast(p);
    visibleClips.disconnect();
    drawGroup(leadHost, p.LeadIn, "lead");
    drawGroup(outroHost, p.LeadOut, "outro");
    $("#add-outro").disabled = p.LeadOut.length >= 128;
    if (!none) drawGroup(host, p.Sequence, "pause");
    $("#empty-sequence").hidden = p.Sequence.length > 0;
    add.disabled = p.Sequence.length >= 128;
    $("#add-lead").disabled = p.LeadIn.length >= 128;
    persist();
  }
  function drawGroup(container, items, section) {
    container.replaceChildren();
    for (const [i, s] of items.entries()) {
      const final = i === items.length - 1,
        last = section === "pause" && final,
        video = s.Kind === "video";
      const once = playsOnce(p, s, last),
        manual = s.Advance === "manual";
      const title = s.File.startsWith("studio/Conto alla rovescia")
        ? "Conto alla rovescia"
        : video
          ? "Video in loop"
          : "Cartello";
      const id = section + "-" + i,
        modeName = last ? "resume" : "advance-" + id;
      const nextLabel = last
        ? "Ripresa del film"
        : section === "outro" && final
          ? "Fine della proiezione"
          : section === "lead" && final
          ? "Avvio del film"
          : "Passaggio al successivo";
      const article = document.createElement("article");
      article.className = "sequence-item";
      article.dataset.order = "";
      article.innerHTML = `<button type="button" class="select-content" aria-label="Sostituisci contenuto ${i + 1}">${video ? icon("film") : '<img alt="">'}<b aria-hidden="true">${icon("plus")}</b></button>
       <div class="item-info"><small>${i + 1} di ${items.length} · ${title}</small><h3>${fileName(s.Design?.Title || baseName(s.File))}</h3>
       <small class="resume-hint">${once ? "Un passaggio, poi appare il cartello di attesa." : manual ? (video ? "Il video si ripete fino al comando." : "Il cartello resta visibile fino al comando.") : last ? "Al termine il film riprende automaticamente." : video ? "Il video si ripete per il tempo impostato." : "L’immagine resta visibile per il tempo impostato."}</small>
       <div class="step-setting"><div><span class="step-label">${nextLabel}</span><div class="step-modes" role="radiogroup" aria-label="${nextLabel} · elemento ${i + 1}">${[
         ["auto", "clock", last || (section === "outro" && final) ? "Automatica" : "Automatico"],
         ["manual", "live", "Manuale"],
       ]
         .map(
           ([value, glyph, label]) =>
             `<label><input type="radio" name="${modeName}" value="${value}" ${value === s.Advance ? "checked" : ""}><span>${icon(glyph)}${label}</span></label>`,
         )
         .join("")}</div></div>
        ${manual ? "" : '<fieldset><legend>Tempo in sala</legend><div class="time-fields"></div></fieldset>'}
       </div></div>
       <div class="item-order">${grip("elemento " + (i + 1))}<button type="button" class="remove" aria-label="Rimuovi elemento ${i + 1}" title="Rimuovi elemento">${icon("trash")}</button></div>`;
      const redraw = (selector) => {
        draw();
        container.children[i]
          ?.querySelector(selector)
          ?.focus({ preventScroll: true });
      };
      for (const input of article.querySelectorAll(".step-modes input")) {
        input.onchange = () => {
          s.Advance = input.value;
          if (s.Advance === "auto") {
            s.MinWait = 0;
            s.MaxWait = 0;
            s.Repeat = false;
          }
          if (!s.Seconds) s.Seconds = s.NaturalSeconds || 5;
          redraw(".step-modes input:checked");
        };
      }
      container.append(article);
      if (!video) preview(article.querySelector("img"), s.File);
      const thumb = article.querySelector(".select-content");
      if (video) {
        thumb.dataset.clip = s.File;
        visibleClips.observe(thumb);
      }
      thumb.onclick = () => choose(i, items);
      article.querySelector(".remove").onclick = () => {
        items.splice(i, 1);
        draw();
        (section === "lead" ? $("#add-lead") : section === "outro" ? $("#add-outro") : add).focus();
      };
      if (manual) {
        const controls = document.createElement("div");
        controls.className = "step-wait";
        controls.id = last ? "wait-options" : "options-" + id;
        article.append(controls);
        const toggle = (key, label, hint, field, def) => {
          const row = document.createElement("div");
          const name = last ? field : id + "-" + field;
          row.innerHTML = `<label class="switch-row"><span>${label}<small>${hint}</small></span><input type="checkbox" role="switch" id="${name}" ${s[key] ? "checked" : ""}><span class="switch-track" aria-hidden="true"></span></label>`;
          controls.append(row);
          row.querySelector("input").onchange = (e) => {
            s[key] = e.target.checked ? def : key === "Repeat" ? false : 0;
            redraw("#" + name);
          };
          if (s[key] && key !== "Repeat") {
            const fields = document.createElement("div");
            fields.className = "time-fields";
            fields.id =
              last && key === "MaxWait" ? "wait-time" : name + "-time";
            row.append(fields);
            timeFields(fields, s[key], false, label + " · " + (i + 1), (n) => {
              s[key] = n;
              syncLast(p);
              persist();
              checkTimes(true);
            });
          }
        };
        if (s.File.startsWith("studio/Conto alla rovescia "))
          toggle(
            "Repeat",
            "Ripeti il conto alla rovescia",
            "Se disattivato, i tempi di attesa iniziano dopo il conto.",
            "repeat-final",
            true,
          );
        toggle(
          "MinWait",
          "Attesa minima",
          "Blocca il comando fino allo scadere.",
          "wait-min",
          Math.min(s.MaxWait || 10, 10),
        );
        toggle(
          "MaxWait",
          "Attesa massima",
          last
            ? "Alla scadenza il film riparte da solo."
            : section === "outro" && final
              ? "Alla scadenza la proiezione termina da sola."
              : "Alla scadenza avanza anche senza comando.",
          "wait-limit",
          Math.max(300, s.MinWait || 0),
        );
        const error = document.createElement("small");
        error.className = "step-error";
        controls.append(error);
        function checkTimes(report = false) {
          const invalid = [...controls.querySelectorAll(".time-fields")].some(
            (f) =>
              [...f.querySelectorAll("input")].every(
                (input) => Number(input.value) === 0,
              ),
          );
          const message = invalid
            ? "Imposta almeno un secondo oppure disattiva il limite."
            : s.MaxWait && s.MaxWait < s.MinWait
              ? "L’attesa massima deve essere almeno pari alla minima."
              : "";
          if (message === error.textContent) return;
          error.textContent = message;
          if (report) waitError(error);
        }
        checkTimes();
        continue;
      }
      const fields = article.querySelector(".time-fields");
      timeFields(fields, s.Seconds, false, "Elemento " + (i + 1), (n) => {
        s.Seconds = n;
        persist();
      });
      if (video) {
        const reset = document.createElement("button");
        reset.type = "button";
        reset.className = "button subtle reset-length";
        reset.innerHTML =
          icon("clock") +
          (s.NaturalSeconds
            ? "Usa durata del video · " + duration(s.NaturalSeconds)
            : "Usa durata del video");
        reset.onclick = async () => {
          reset.disabled = true;
          try {
            const result = await api(
              "duration?path=" + encodeURIComponent(s.File),
            );
            s.Seconds = s.NaturalSeconds = Math.min(
              86400,
              Math.max(1, result.seconds),
            );
            draw();
          } catch (e) {
            notice(e.message, true);
          } finally {
            reset.disabled = false;
          }
        };
        article.querySelector(".item-info").append(reset);
      }
    }
  }
  reorderList($("#wizard-form"), "[data-order]", move);
  add.onclick = () => choose(p.Sequence.length);
  $("#add-lead").onclick = () => choose(p.LeadIn.length, p.LeadIn);
  $("#add-outro").onclick = () => choose(p.LeadOut.length, p.LeadOut);
  draw();
  nextForm(async () => {
    const bad = $(".step-error:not(:empty)");
    if (bad) return waitError(bad);
    if (!none && !p.Sequence.length) {
      toast("Aggiungi un contenuto all’intervallo.", {
        type:"error", label:"Apri libreria", run:() => add.click(),
      });
      return;
    }
    for (const [i, s] of [...p.LeadIn, ...(none ? [] : p.Sequence), ...p.LeadOut].entries()) {
      if (
        (s.Advance === "auto" && (s.Seconds < 1 || s.Seconds > 86400)) ||
        s.MinWait > 86400 ||
        s.MaxWait > 86400
      )
        return fieldError(
          $("#wizard-form").querySelectorAll(".sequence-item")[i].querySelector(".time-fields input"),
          "Controlla i tempi dell’elemento " +
            (i + 1) +
            ". Puoi impostare da 1 secondo a 24 ore.",
        );
    }
    persist();
    location.assign("/prepara/verifica");
  });
}
