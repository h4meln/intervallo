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
import { pickFile, designCard, drawCard, cardPresets } from "./media.js";
import { timeFields, stepper } from "./controls.js";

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
async function chooseCountdown(initial = 10) {
  const d = modal(
    "Crea il conto alla rovescia",
    `<div class="leader-preview"><div class="leader-still" aria-hidden="true"><b></b></div><video muted playsinline preload="none" hidden></video></div><form id="leader-form"><div class="leader-duration"><div><h3>Da quale numero parti?</h3><p>Un secondo per numero, fino a 1. Il video segue la modalità di ripresa della scaletta.</p></div><div id="leader-length" class="time-fields"></div></div><p role="status" id="leader-status"></p><div class="form-footer"><button class="button" type="button" id="leader-play">${icon("play")}Anteprima</button><button class="button primary">${icon("check")}Usa conto alla rovescia</button></div></form>`,
  );
  let seconds = initial,
    result = null;
  const video = d.querySelector("video"),
    status = $("#leader-status");
  const still = d.querySelector(".leader-still");
  function resetDial() {
    still.querySelector("b").textContent = String(seconds);
    still.hidden = false;
    video.hidden = true;
  }
  video.onended = resetDial;
  resetDial();
  $("#leader-length").append(
    stepper(
      "Durata del conto alla rovescia",
      seconds,
      1,
      60,
      "Secondi",
      (n) => {
        seconds = n;
        resetDial();
        video.pause();
        video.removeAttribute("src");
        video.load();
        status.textContent = "";
      },
    ),
  );
  function file() {
    return "studio/Conto alla rovescia " + seconds + " s.mp4";
  }
  $("#leader-play").onclick = async () => {
    video.src = "/api/studio/clip?path=" + encodeURIComponent(file());
    try {
      await video.play();
      still.hidden = true;
      video.hidden = false;
      status.textContent = "";
    } catch (error) {
      if (error.name === "AbortError") return;
      resetDial();
      status.textContent = "Anteprima video non disponibile in questo browser.";
    }
  };
  $("#leader-form").onsubmit = (e) => {
    e.preventDefault();
    result = file();
    d.close();
  };
  await new Promise((resolve) =>
    d.addEventListener("close", resolve, { once: true }),
  );
  video.pause();
  video.removeAttribute("src");
  video.load();
  return result;
}
async function content(current, room, last) {
  const dialog = modal(
    current ? "Sostituisci contenuto" : "Aggiungi contenuto",
    `
    <div class="content-choices">
      <button type="button" class="content-choice" data-source="image">${icon("image")}<strong>Immagine propria</strong><small>Scegli un file dalla tua raccolta</small></button>
      <button type="button" class="content-choice" data-source="stock" aria-expanded="false">${icon("archive")}<strong>Repertorio</strong><small>Cartelli, clip e conti alla rovescia</small></button>
      <button type="button" class="content-choice" data-source="video">${icon("film")}<strong>Video in loop</strong><small>Ripeti una clip durante la pausa</small></button>
    </div><button type="button" class="button subtle" id="browse-assets">${icon("archive")} Dalla libreria della sala</button><div class="stock-gallery" id="stock" hidden></div>`,
  );
  let choice;
  const done = (value) => {
    choice = value;
    dialog.close();
  };
  $("#browse-assets").onclick = () => done("assets");
  const stock = $("#stock");
  const filters = document.createElement("div");
  filters.className = "stock-filters";
  filters.setAttribute("role", "group");
  filters.setAttribute("aria-label", "Tipo di repertorio");
  stock.append(filters);
  function shelf(key, label, glyph) {
    const group = document.createElement("div"),
      tab = document.createElement("button");
    group.className = "stock-shelf";
    group.hidden = key !== "ready";
    group.id = "stock-" + key;
    tab.type = "button";
    tab.dataset.shelf = key;
    tab.setAttribute("aria-controls", group.id);
    tab.innerHTML = icon(glyph) + esc(label);
    tab.setAttribute("aria-pressed", String(!group.hidden));
    tab.onclick = () => {
      for (const b of filters.children) {
        const selected = b === tab;
        b.setAttribute("aria-pressed", String(selected));
        document.getElementById(b.getAttribute("aria-controls")).hidden =
          !selected;
      }
    };
    filters.append(tab);
    stock.append(group);
    return group;
  }
  const ready = shelf("ready", "Cartelli pronti", "image");
  for (const [label, file] of [
    ["Intervallo", "studio/Intervallo.jpg"],
    ["Ripresa", "studio/Ripresa.jpg"],
  ]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stock-card";
    b.innerHTML = '<img alt=""><strong>' + icon("image") + label + "</strong>";
    b.onclick = () => done(file);
    ready.append(b);
    preview(b.querySelector("img"), file);
  }
  const models = shelf("models", "Personalizzabili", "edit");
  for (const preset of cardPresets) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stock-card";
    b.innerHTML = `<canvas width="320" height="180" aria-hidden="true"></canvas><strong>${icon("edit")}${esc(preset.Title)}</strong>`;
    drawCard(b.querySelector("canvas"), { ...preset, Subtitle: room });
    b.onclick = () => done(preset);
    models.append(b);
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
  models.append(design);
  const clips = shelf("videos", "Video", "film");
  for (const [label, caption, poster, value] of [
    [
      "Sala al tramonto",
      "Clip · 18 secondi",
      "sala.webp",
      "studio/Una sala al tramonto.mp4",
    ],
    [
      "Conto alla rovescia",
      "Pellicola · scegli da 1 a 60 secondi",
      "leader.webp",
      "countdown",
    ],
  ]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "stock-card";
    b.innerHTML = `<img src="/static/${poster}" alt=""><strong>${icon("film")}${label}</strong><small>${caption}</small>`;
    b.dataset.stockVideo = value;
    b.onclick = () => done(value);
    clips.append(b);
  }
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
  if (choice === "assets") {
    const { chooseAsset } = await import("./assets.js");
    const asset = await chooseAsset();
    if (!asset) return null;
    kind = asset.Kind;
    file = asset.File;
    settings = asset.Design;
  } else if (choice === "countdown") {
    kind = "video";
    file = await chooseCountdown(
      Number(current?.File?.match(/Conto alla rovescia (\d+) s/)?.[1]) || 10,
    );
    if (!file) return null;
  } else if (typeof choice === "string" && choice.startsWith("studio/")) {
    file = choice;
    if (file.endsWith(".mp4")) kind = "video";
  } else if (choice === "design" || typeof choice === "object") {
    const result = await designCard(
      last ? "Closing" : "Opening",
      typeof choice === "object" ? choice : current?.Design,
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
  const none = p.BreakMode === "none";
  if (none) {
    $("h1").textContent = "Prima della proiezione";
    $(".page-head p:last-child").textContent =
      "Il film scorrerà senza interruzioni. Puoi preparare un breve benvenuto.";
    $("#sequence").closest("section").hidden = true;
    $(".choices").closest("section").hidden = true;
    $(".film-divider").textContent = "Film intero";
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
        await api("assets", {
          Action: "template",
          Template: { ...p, Name: $("#model-name").value },
        });
        d.close();
        notice("Modello disponibile in Libreria.");
      } catch (e) {
        $("#model-name").setCustomValidity(e.message);
        $("#model-name").reportValidity();
        $("#model-name").oninput = () => $("#model-name").setCustomValidity("");
      }
    };
  };
  $("#load-template").onclick = async () => {
    try {
      const { templates } = await api("assets");
      const d = modal(
        "Usa modello",
        "<p>Sostituisci la scaletta con una copia modificabile. Il film non cambia.</p>",
      );
      for (const t of templates || []) {
        const b = document.createElement("button");
        b.className = "button model-action";
        const count = (t.Sequence?.length || 0) + (t.LeadIn?.length || 0);
        b.innerHTML = `<span class="tile-icon">${icon("list")}</span><span>${esc(t.Name)}
        <small>${count} ${count === 1 ? "contenuto" : "contenuti"} · ${t.BreakMode === "none" ? "Solo prefilm" : t.AutoResume ? "Ripresa automatica" : "Ripresa manuale"}</small></span>${icon("arrow")}`;
        b.onclick = () => {
          for (const key of [
            "Sequence",
            "LeadIn",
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
  $("#repeat-final").onchange = (e) => {
    p.RepeatFinal = e.target.checked;
    draw();
  };
  $("#wait-limit").onchange = (e) => {
    p.MaxWait = e.target.checked ? 300 : 0;
    draw();
  };

  const host = $("#sequence"),
    leadHost = $("#lead-sequence"),
    add = $("#add-item");
  let busy = false;
  function normalize() {
    p.Sequence.forEach((s, i) => {
      if (!s.Seconds && (p.AutoResume || i < p.Sequence.length - 1))
        s.Seconds = s.NaturalSeconds || 5;
    });
  }
  function move(from, to, keyboard) {
    if (busy) return;
    try {
      if (moveSegment(p, from, to))
        notice("Il contenuto spostato dall’attesa ora dura 5 secondi.");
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
  function draw() {
    visibleClips.disconnect();
    drawGroup(leadHost, p.LeadIn, true);
    if (!none) drawGroup(host, p.Sequence, false);
    $("#wait-options").hidden = !!p.AutoResume;
    $("#repeat-final").closest("label").hidden = !p.Sequence.at(
      -1,
    )?.File.startsWith("studio/Conto alla rovescia");
    $("#repeat-final").checked = !!p.RepeatFinal;
    $("#wait-limit").checked = !!p.MaxWait;
    $("#wait-time").hidden = !p.MaxWait;
    $("#wait-hint").textContent = p.MaxWait
      ? "Alla scadenza il film ripartirà anche senza un comando."
      : "Senza limite, il film resta in attesa anche se il telefono si scollega.";
    if (p.MaxWait)
      timeFields($("#wait-time"), p.MaxWait, false, "Attesa massima", (n) => {
        p.MaxWait = n;
        persist();
      });
    $("#empty-sequence").hidden = p.Sequence.length > 0;
    add.disabled = p.Sequence.length >= 128;
    $("#add-lead").disabled = p.LeadIn.length >= 128;
    $("#next").disabled = !none && p.Sequence.length === 0;
    persist();
  }
  function drawGroup(container, items, before) {
    container.replaceChildren();
    for (const [i, s] of items.entries()) {
      const last = !before && i === items.length - 1,
        video = s.Kind === "video";
      const once =
        last &&
        !p.AutoResume &&
        !p.RepeatFinal &&
        s.File.startsWith("studio/Conto alla rovescia");
      const title = once
        ? "Conto alla rovescia"
        : video
          ? "Video in loop"
          : "Cartello";
      const article = document.createElement("article");
      article.className = "sequence-item";
      article.dataset.order = "";
      article.innerHTML = `<button type="button" class="select-content" aria-label="Sostituisci contenuto ${i + 1}">${video ? icon("film") : '<img alt="">'}<b aria-hidden="true">${icon("plus")}</b></button>
        <div class="item-info"><small>${i + 1} di ${items.length} · ${title}</small><h3>${fileName(s.Design?.Title || baseName(s.File))}</h3>
        <small>${once ? "Un solo passaggio, poi appare il cartello di attesa." : last && !p.AutoResume ? (video ? "La clip si ripete fino al comando di ripresa." : "Il cartello resta in sala fino al comando di ripresa.") : video ? "La clip si ripete per il tempo impostato." : "L’immagine resta sullo schermo."}</small><fieldset><legend>Tempo in sala</legend><div class="time-fields"></div></fieldset></div>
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
      if (last && !p.AutoResume) {
        article.querySelector("fieldset").remove();
        continue;
      }
      const fields = article.querySelector(".time-fields");
      timeFields(fields, s.Seconds, false, "Elemento " + (i + 1), (n) => {
        s.Seconds = n;
        persist();
      });
      if (last) {
        const hint = document.createElement("small");
        hint.className = "resume-hint";
        hint.textContent = "Al termine il film riprende automaticamente.";
        fields.after(hint);
      }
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
    if (none) {
      persist();
      location.assign("/prepara/verifica");
      return;
    }
    if (!p.AutoResume && $("#wait-limit").checked && !p.MaxWait)
      throw new Error("Imposta un limite di almeno un secondo.");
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
