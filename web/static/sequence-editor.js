import {
  $,
  api,
  esc,
  baseName,
  icon,
  imageURL,
  modal,
  duration,
  notice,
} from "./core.js";
import { pickFile, designCard } from "./media.js";
import { timeFields } from "./controls.js";

function migrate(p) {
  if (Array.isArray(p.Sequence)) return;
  p.Sequence = [
    {
      Kind: "image",
      File: p.Opening,
      Design: p.Cards?.Opening,
      Seconds: p.OpeningSeconds,
    },
  ];
  if (p.Loop)
    p.Sequence.push({ Kind: "video", File: p.Loop, Seconds: p.LoopSeconds });
  else if (p.OpeningSeconds + p.LoopSeconds <= 86400)
    p.Sequence[0].Seconds += p.LoopSeconds;
  else p.Sequence.push({ ...p.Sequence[0], Seconds: p.LoopSeconds });
  p.Sequence.push({
    Kind: "image",
    File: p.Closing,
    Design: p.Cards?.Closing,
    Seconds: p.ResumeSeconds,
  });
  p.AutoResume = p.ResumeSeconds > 0;
}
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
    b.innerHTML = '<img alt=""><strong>' + label + "</strong>";
    b.onclick = () => done(file);
    stock.append(b);
    preview(b.querySelector("img"), file);
  }
  const design = document.createElement("button");
  design.type = "button";
  design.className = "button";
  design.id = "design-card";
  design.textContent = current?.Design
    ? "Modifica testo e stile"
    : "Crea un cartello con il tuo testo";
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
  if (
    kind === "video" &&
    (current?.Kind !== "video" || current.File !== file)
  ) {
    try {
      seconds = (await api("duration?path=" + encodeURIComponent(file)))
        .seconds;
    } catch {
      seconds = 60;
      notice(
        "Durata del video non disponibile. Controlla il tempo prima di continuare.",
      );
    }
  }
  return {
    Kind: kind,
    File: file,
    Design: settings,
    Seconds: Math.min(86400, seconds),
  };
}

export function intervalPage(p, room, persist, nextForm) {
  migrate(p);
  const items = p.Sequence,
    host = $("#sequence"),
    add = $("#add-item");
  let dragFrom = -1,
    busy = false;
  function normalize() {
    items.forEach((s, i) => {
      if (!s.Seconds && (p.AutoResume || i < items.length - 1)) s.Seconds = 5;
    });
  }
  function move(from, to) {
    if (
      busy ||
      from < 0 ||
      from >= items.length ||
      to < 0 ||
      to >= items.length ||
      from === to
    )
      return;
    items.splice(to, 0, items.splice(from, 1)[0]);
    normalize();
    draw();
    host.children[to]?.querySelector(".select-content")?.focus();
  }
  async function choose(index) {
    if (busy) return;
    busy = true;
    const form = $("#wizard-form");
    form.inert = true;
    try {
      const item = await content(
        items[index],
        room,
        index === items.length - 1,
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
    host.replaceChildren();
    for (const [i, s] of items.entries()) {
      const last = i === items.length - 1,
        video = s.Kind === "video";
      const title = video ? "Video in loop" : "Cartello";
      const article = document.createElement("article");
      article.className = "sequence-item";
      article.innerHTML = `<button type="button" class="select-content" aria-label="Sostituisci contenuto ${i + 1}">${video ? icon("film") : '<img alt="">'}<b aria-hidden="true">+</b></button>
        <div class="item-info"><small>${i + 1} di ${items.length} · ${title}</small><h3>${esc(s.Design?.Title || baseName(s.File))}</h3>
        <small>${video ? "La clip si ripete per il tempo impostato." : "L’immagine resta sullo schermo."}</small><fieldset><legend>Tempo in sala</legend><div class="time-fields"></div></fieldset></div>
        <div class="item-order"><button type="button" data-move="-1" aria-label="Sposta prima">↑</button><button type="button" data-move="1" aria-label="Sposta dopo">↓</button><button type="button" class="remove" aria-label="Rimuovi elemento">Rimuovi</button></div>`;
      host.append(article);
      if (!video) preview(article.querySelector("img"), s.File);
      const thumb = article.querySelector(".select-content");
      if (video) {
        thumb.dataset.clip = s.File;
        visibleClips.observe(thumb);
      }
      thumb.onclick = () => choose(i);
      thumb.draggable = true;
      thumb.ondragstart = (e) => {
        dragFrom = i;
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(i));
      };
      thumb.ondragend = () => {
        dragFrom = -1;
        host
          .querySelectorAll(".over")
          .forEach((el) => el.classList.remove("over"));
      };
      article.ondragover = (e) => {
        if (dragFrom >= 0) {
          e.preventDefault();
          article.classList.add("over");
        }
      };
      article.ondragleave = () => article.classList.remove("over");
      article.ondrop = (e) => {
        e.preventDefault();
        move(dragFrom, i);
        dragFrom = -1;
      };
      for (const b of article.querySelectorAll("[data-move]")) {
        const to = i + Number(b.dataset.move);
        b.disabled = to < 0 || to >= items.length;
        b.onclick = () => move(i, to);
      }
      article.querySelector(".remove").onclick = () => {
        items.splice(i, 1);
        draw();
        add.focus();
      };
      const fields = article.querySelector(".time-fields");
      timeFields(fields, s.Seconds, false, "Elemento " + (i + 1), (n) => {
        s.Seconds = n;
        persist();
      });
      if (last && !p.AutoResume) {
        article.querySelector("legend").textContent = "Ripresa dal telecomando";
        const wait = document.createElement("label");
        wait.className = "item-manual";
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = s.Seconds > 0;
        wait.append(toggle, "Attendi un tempo minimo");
        fields.before(wait);
        fields.hidden = !toggle.checked;
        const hint = document.createElement("small");
        hint.textContent = s.Seconds
          ? "Al termine potrai premere «Riprendi film»."
          : "«Riprendi film» è disponibile appena compare il contenuto.";
        fields.after(hint);
        toggle.onchange = () => {
          s.Seconds = toggle.checked ? 5 : 0;
          draw();
        };
      }
    }
    $("#empty-sequence").hidden = items.length > 0;
    add.disabled = items.length >= 128;
    $("#next").disabled = items.length === 0;
    persist();
  }
  add.onclick = () => choose(items.length);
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
