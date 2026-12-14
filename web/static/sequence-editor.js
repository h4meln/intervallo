import {
  $,
  api,
  esc,
  baseName,
  fileName,
  icon,
  imageURL,
  modal,
  duration,
  notice,
} from "./core.js";
import { pickFile, designCard } from "./media.js";
import { timeFields } from "./controls.js";

import { editSequence, moveSegment } from "./plan.js";
import { grip, reorderList } from "./reorder.js";

async function preview(img, file) {
  try {
    const url = await imageURL(file);
    if (!img.isConnected) {
      URL.revokeObjectURL(url);
      return;
    }
    img.onload = img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  } catch {
    img.alt = "Anteprima non disponibile";
  }
}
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
  const dialog = modal(
    current ? "Sostituisci contenuto" : "Aggiungi contenuto",
    `
    <div class="content-choices">
      <button type="button" class="content-choice" data-source="image">${icon("image")}<strong>Immagine propria</strong><small>Scegli un file dalla tua raccolta</small></button>
      <button type="button" class="content-choice" data-source="stock" aria-expanded="false">${icon("archive")}<strong>Repertorio</strong><small>Cartelli pronti o con il tuo testo</small></button>
      <button type="button" class="content-choice" data-source="video">${icon("film")}<strong>Video in loop</strong><small>Ripeti una clip durante la pausa</small></button>
    </div><div class="stock-gallery" id="stock" hidden></div>`,
  );
  let choice;
  const done = (value) => {
    choice = value;
    dialog.close();
  };
  const stock = $("#stock");
  for (const [label, file] of [
    ["Intervallo", "studio/Intervallo.jpg"],
    ["Ripresa", "studio/Ripresa.jpg"],
  ]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stock-card";
    b.innerHTML = '<img alt=""><strong>' + icon("image") + label + "</strong>";
    b.onclick = () => done(file);
    stock.append(b);
    preview(b.querySelector("img"), file);
  }
  const design = document.createElement("button");
  design.type = "button";
  design.className = "button";
  design.id = "design-card";
  design.innerHTML =
    icon("edit") +
    (current?.Design
      ? "Modifica testo e stile"
      : "Crea un cartello con il tuo testo");
  design.onclick = () => done("design");
  stock.append(design);
  for (const b of dialog.querySelectorAll("[data-source]"))
    b.onclick = () => {
      if (b.dataset.source !== "stock") return done(b.dataset.source);
      stock.hidden = !stock.hidden;
      b.setAttribute("aria-expanded", String(!stock.hidden));
    };
  await new Promise((resolve) =>
    dialog.addEventListener("close", resolve, { once: true }),
  );
  if (!choice) return null;
  let kind = "image",
    file,
    settings;
  if (choice.startsWith("studio/")) file = choice;
  else if (choice === "design") {
    const result = await designCard(
      last ? "Closing" : "Opening",
      current?.Design,
      room,
    );
    if (!result) return null;
    file = result.entry.Path;
    settings = result.design;
  } else {
    kind = choice;
    const entry = await pickFile(
      kind,
      kind === "image" ? "Scegli un’immagine" : "Scegli il video da ripetere",
    );
    if (!entry) return null;
    file = entry.Path;
  }
  let seconds = current?.Seconds ?? 5;
  if (kind === "video") {
    const result = await api("duration?path=" + encodeURIComponent(file));
    seconds = Math.max(1, Math.ceil(result.milliseconds / 1000));
    if (!Number.isFinite(seconds))
      throw new Error(
        "Durata del video non disponibile. Riprova a selezionarlo.",
      );
  }
  return {
    Kind: kind,
    File: file,
    Design: settings,
    Seconds: Math.min(86400, seconds),
    ...(kind === "video" ? { NaturalSeconds: Math.min(86400, seconds) } : {}),
  };
}

export function intervalPage(p, room, persist, nextForm) {
  editSequence(p);
  p.LeadIn ??= [];
  const host = $("#sequence"),
    leadHost = $("#lead-sequence"),
    add = $("#add-item");
  let busy = false;
  function normalize() {
    p.Sequence.forEach((s, i) => {
      if (!s.Seconds && (p.AutoResume || i < p.Sequence.length - 1))
        s.Seconds = 5;
    });
  }
  function move(from, to) {
    if (busy) return;
    try {
      if (moveSegment(p, from, to))
        notice("Il contenuto spostato dall’attesa ora dura 5 secondi.");
      draw();
      $("#wizard-form")
        .querySelectorAll("[data-order]")
        [to]?.querySelector(".drag-grip")
        ?.focus({ preventScroll: true });
    } catch (e) {
      notice(e.message, true);
    }
  }
  async function choose(index, before = false) {
    if (busy) return;
    busy = true;
    const items = before ? p.LeadIn : p.Sequence;
    const form = $("#wizard-form");
    form.inert = true;
    try {
      const item = await content(
        items[index],
        room,
        !before && index === items.length - 1,
      );
      if (item) {
        items[index] = item;
        normalize();
        draw();
      }
    } catch (e) {
      notice(e.message, true);
    } finally {
      busy = false;
      form.inert = false;
    }
  }
  function manualHint(seconds) {
    return seconds
      ? "Al termine potrai premere «Riprendi film»."
      : "«Riprendi film» è disponibile appena compare il contenuto.";
  }
  function draw() {
    visibleClips.disconnect();
    drawGroup(leadHost, p.LeadIn, true);
    drawGroup(host, p.Sequence, false);
    $("#empty-sequence").hidden = p.Sequence.length > 0;
    add.disabled = p.Sequence.length >= 128;
    $("#add-lead").disabled = p.LeadIn.length >= 128;
    $("#next").disabled = p.Sequence.length === 0;
    persist();
  }
  function drawGroup(container, items, before) {
    container.replaceChildren();
    for (const [i, s] of items.entries()) {
      const last = !before && i === items.length - 1,
        video = s.Kind === "video";
      const title = video ? "Video in loop" : "Cartello";
      const article = document.createElement("article");
      article.className = "sequence-item";
      article.dataset.order = "";
      article.innerHTML = `<button type="button" class="select-content" aria-label="Sostituisci contenuto ${i + 1}">${video ? icon("film") : '<img alt="">'}<b aria-hidden="true">${icon("plus")}</b></button>
        <div class="item-info"><small>${i + 1} di ${items.length} · ${title}</small><h3>${fileName(s.Design?.Title || baseName(s.File))}</h3>
        <small>${video ? "La clip si ripete per il tempo impostato." : "L’immagine resta sullo schermo."}</small><fieldset><legend>Tempo in sala</legend><div class="time-fields"></div></fieldset></div>
        <div class="item-order">${grip("elemento " + (i + 1))}<button type="button" class="remove" aria-label="Rimuovi elemento ${i + 1}" title="Rimuovi elemento">${icon("trash")}</button></div>`;
      container.append(article);
      if (!video) preview(article.querySelector("img"), s.File);
      const thumb = article.querySelector(".select-content");
      if (video) {
        thumb.dataset.clip = s.File;
        visibleClips.observe(thumb);
      }
      thumb.onclick = () => choose(i, before);
      article.querySelector(".remove").onclick = () => {
        items.splice(i, 1);
        draw();
        (before ? $("#add-lead") : add).focus();
      };
      const fields = article.querySelector(".time-fields");
      timeFields(fields, s.Seconds, false, "Elemento " + (i + 1), (n) => {
        s.Seconds = n;
        if (fields.nextElementSibling?.classList.contains("manual-hint")) {
          fields.nextElementSibling.textContent = manualHint(n);
          article.querySelector(".item-manual input").checked = n > 0;
        }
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
      if (last && !p.AutoResume) {
        article.querySelector("legend").textContent = "Ripresa dal telecomando";
        const wait = document.createElement("label");
        wait.className = "item-manual";
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = s.Seconds > 0;
        toggle.setAttribute("role", "switch");
        const track = document.createElement("span");
        track.className = "switch-track";
        track.setAttribute("aria-hidden", "true");
        wait.append(toggle, track, "Attendi un tempo minimo");
        fields.before(wait);
        fields.hidden = !toggle.checked;
        const hint = document.createElement("small");
        hint.className = "manual-hint";
        hint.textContent = manualHint(s.Seconds);
        fields.onfocusout = (event) => {
          if (!s.Seconds && !fields.contains(event.relatedTarget))
            fields.hidden = true;
        };
        fields.after(hint);
        toggle.onchange = () => {
          s.Seconds = toggle.checked ? s.NaturalSeconds || 5 : 0;
          draw();
        };
      }
    }
  }
  reorderList($("#wizard-form"), "[data-order]", move);
  add.onclick = () => choose(p.Sequence.length);
  $("#add-lead").onclick = () => choose(p.LeadIn.length, true);
  for (const option of document.querySelectorAll("[name=resume]")) {
    option.checked = (option.value === "auto") === Boolean(p.AutoResume);
    option.onchange = () => {
      p.AutoResume = option.value === "auto";
      normalize();
      draw();
    };
  }
  draw();
  nextForm(async () => {
    if (p.LeadIn.some((s) => s.Seconds < 1 || s.Seconds > 86400))
      throw new Error(
        "Imposta da 1 secondo a 24 ore per ogni contenuto prima del film.",
      );
    const items = p.Sequence;
    if (!items.length) throw new Error("Aggiungi un contenuto all’intervallo.");
    for (const [i, s] of items.entries()) {
      if (
        s.Seconds > 86400 ||
        (!s.Seconds && (i !== items.length - 1 || p.AutoResume))
      )
        throw new Error(
          "Controlla il tempo dell’elemento " +
            (i + 1) +
            ". Puoi impostare da 1 secondo a 24 ore.",
        );
    }
    persist();
    location.assign("/prepara/verifica");
  });
}
