import { $, api, esc, icon, modal, imageURL } from "./core.js";
import { pickFile, designCard, drawCard, cardPresets } from "./media.js";
import { stepper } from "./controls.js";
export async function preview(img, file) {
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
async function chooseCountdown(initial = 10) {
  const d = modal(
    "Crea il conto alla rovescia",
    `<div class="leader-preview"><div class="leader-still" aria-hidden="true"><b></b></div><video muted playsinline preload="none" hidden></video></div><form id="leader-form"><div class="leader-duration"><div><h3>Da quale numero parti?</h3><p>Un secondo per numero, fino a 1. Il video può essere riutilizzato nelle tue proiezioni.</p></div><div id="leader-length" class="time-fields"></div></div><p role="status" id="leader-status"></p><div class="form-footer"><button class="button" type="button" id="leader-play">${icon("play")}Anteprima</button><button class="button primary">${icon("check")}Usa conto alla rovescia</button></div></form>`,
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
export async function addSource({
  current,
  room,
  last,
  source,
  kind: filter,
} = {}) {
  let choice = source;
  if (!choice || choice === "stock") {
    const dialog = modal(
      source === "stock" ? "Repertorio della sala" : "Aggiungi alla libreria",
      `
    <div class="content-choices">
      <button type="button" class="content-choice" data-source="image">${icon("image")}<strong>Immagine propria</strong><small>Collega un file o caricalo in sala</small></button>
      <button type="button" class="content-choice" data-source="stock" aria-expanded="false">${icon("archive")}<strong>Repertorio</strong><small>Cartelli, clip e conti alla rovescia</small></button>
      <button type="button" class="content-choice" data-source="video">${icon("film")}<strong>Video proprio</strong><small>Aggiungi un film o una clip</small></button>
    </div><div class="stock-gallery" id="stock" hidden></div>`,
    );

    const done = (value) => {
      choice = value;
      dialog.close();
    };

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
      b.innerHTML =
        '<img alt=""><strong>' + icon("image") + label + "</strong>";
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
    if (source === "stock") {
      dialog.querySelector(".content-choices").hidden = true;
      stock.hidden = false;
      choice = null;
      if (filter) {
        for (const b of filters.children)
          b.hidden =
            filter === "video"
              ? b.dataset.shelf !== "videos"
              : b.dataset.shelf === "videos";
        if (filter === "video")
          filters.querySelector("[data-shelf=videos]").click();
      }
    }
    await new Promise((resolve) =>
      dialog.addEventListener("close", resolve, { once: true }),
    );
  }
  if (!choice) return null;
  let kind = "image",
    file,
    settings;
  if (choice === "countdown") {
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
      kind === "image" ? "Scegli un’immagine" : "Scegli un video",
    );
    if (!entry) return null;
    file = entry.Path;
  }
  await api("assets", { Action: "include", File: file, Design: settings });
  return { File: file, Kind: kind, Design: settings, Available: true };
}
