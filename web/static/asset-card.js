import { api, esc, baseName, fileName, duration, icon, confirmAction, action, notice } from "./core.js";
import { pickFile } from "./media.js";
import { stepLabel } from "./plan.js";

export function templateCard(t, refresh) {
  const card = document.createElement("article");
  card.className = "panel asset template-card";
  const pause = t.BreakMode === "none" ? [] : t.Sequence || [];
  const steps = [...(t.LeadIn || []), ...pause, ...(t.LeadOut || [])];
  const description =
    t.BreakMode === "none"
      ? "Senza intervallo"
      : t.AutoResume
        ? "Ripresa automatica"
        : "Ripresa manuale";
  card.innerHTML = `<div class="model-banner">
    <span>${icon("list")}Modello di scaletta</span>
    <h3>${esc(t.Name)}</h3>
    <small>${steps.length} ${steps.length === 1 ? "contenuto" : "contenuti"} · ${description}</small>
  </div><ol class="model-steps" tabindex="0" aria-label="Contenuti del modello">
  ${steps.map((x, i) => `<li>${icon(x.Kind === "video" ? "film" : "image")}${fileName(baseName(x.File))}<span>${stepLabel(t, x, x === pause.at(-1), duration)}</span></li>`).join("")}
  </ol><div class="actions"><button class="button subtle">${icon("trash")} Rimuovi modello</button></div>`;
  const b = card.querySelector("button");
  b.onclick = () =>
    action(b, async () => {
      if (
        await confirmAction(
          "Rimuovere il modello?",
          t.Name + " · Le proiezioni esistenti non cambieranno.",
          "Rimuovi",
          "trash",
        )
      ) {
        await api("assets", { Action: "remove", ID: t.ID });
        notice("Modello rimosso · " + t.Name);
        await refresh();
      }
    });
  return card;
}

export function mediaCard(a, {shelf, kind, choose, create, refresh, observe}) {
  const card = document.createElement("article");
  card.className = "panel asset";
  card.dataset.file = a.File;
  if (a.File.startsWith("studio/")) card.classList.add("ready-media");
  const name = baseName(a.File);
  card.classList.toggle("missing", !a.Available);
  card.innerHTML = `<div class="sample"></div>
    <div class="asset-label"><span>${icon(a.Design ? "edit" : a.Kind === "video" ? "film" : "image")}${esc(a.Design ? "Cartello modificabile" : a.Origin)}</span>
    <small class="asset-meta"></small></div>
    <h3>${fileName(a.Design?.Title || name)}</h3>
    <small class="asset-uses">${esc(a.Used?.length ? "In uso · " + a.Used.join(", ") : "Nessuna proiezione")}</small>
    <div class="actions"></div>`;
  const meta = card.querySelector(".asset-meta"),
    sample = card.querySelector(".sample");
  meta.textContent = a.Active
    ? "In proiezione"
    : a.Available
      ? "Disponibile"
      : "File mancante";
  if (a.Available) {
    if (a.Kind === "video") {
      const video = document.createElement("video");
      video.preload = "none";
      video.muted = true;
      video.playsInline = true;
      video.src =
        "/api/studio/clip?path=" + encodeURIComponent(a.File) + "#t=0.1";
      const toggle = document.createElement("button");
      toggle.type = "button";
      const sync = () => {
        toggle.innerHTML = icon(video.paused ? "play" : "pause");
        toggle.setAttribute(
          "aria-label",
          (video.paused ? "Anteprima silenziosa di " : "Metti in pausa ") +
            name,
        );
        sample.classList.toggle("playing", !video.paused);
      };
      video.onplay = video.onpause = sync;
      let failed = false;
      const unsupported = () => {
        if (failed || !video.isConnected) return;
        failed = true;
        toggle.hidden = true;
        meta.textContent = "Anteprima non disponibile nel browser";
        if (!a.Seconds)
          api("duration?path=" + encodeURIComponent(a.File))
            .then((r) => (meta.textContent += " · " + duration(r.seconds)))
            .catch(() => {});
      };
      toggle.onclick = async () => {
        if (!video.paused) {
          video.pause();
          return;
        }
        for (const other of shelf.querySelectorAll("video"))
          if (other !== video) other.pause();
        try {
          await video.play();
        } catch (error) {
          if (error.name === "AbortError" || !video.isConnected) return;
          unsupported();
          notice("Anteprima non disponibile nel browser · " + name, true);
        }
      };
      video.onerror = unsupported;
      sync();
      video.onloadedmetadata = () => {
        if (!a.Active && Number.isFinite(video.duration))
          meta.textContent = duration(Math.ceil(video.duration));
      };
      if (a.Seconds && !a.Active) meta.textContent = duration(a.Seconds);
      observe(video);
      sample.append(video, toggle);
    } else {
      const img = new Image();
      img.loading = "lazy";
      img.alt = a.Design?.Title || name;
      img.src =
        "/api/studio/image?size=cover&path=" + encodeURIComponent(a.File);
      sample.append(img);
    }
  } else
    sample.innerHTML =
      '<span class="missing-label">' +
      icon("unlink") +
      "File da ricollegare</span>";
  function add(label, glyph, fn) {
    const b = document.createElement("button");
    b.className = "button subtle";
    b.innerHTML = icon(glyph) + esc(label);
    card.querySelector(".actions").append(b);
    b.onclick = () => action(b, fn);
    return b;
  }
  if (choose) {
    const select = add(
      kind ? "Scegli" : "Usa nella scaletta",
      "check",
      () => choose(a),
    );
    select.disabled = !a.Available;
    select.className = "button primary";
    if (a.Kind === "image" && a.Available) {
      sample.classList.add("pick-image");
      sample.onclick = () => select.click();
    }
  } else {
    if (a.Design)
      add("Crea variante", "edit", () => create("design", a));
    if (a.File.startsWith("studio/Conto alla rovescia "))
      add("Cambia durata", "clock", () => create("countdown", a));
    if (a.File.startsWith("studio/") && !a.File.startsWith("studio/Conto alla rovescia ")) {
      card.querySelector(".actions").remove();
      return card;
    }
    const deps = a.Used?.length
      ? "Usato da " + a.Used.join(", ") + ". "
      : "";
    if (!a.Available)
      add("Ricollega", "folder", async () => {
        const entry = await pickFile(a.Kind, "Ricollega " + name);
        if (
          entry &&
          (await confirmAction(
            "Sostituire il riferimento?",
            deps + "Nuovo file · " + entry.Name,
            "Ricollega",
            "folder",
          ))
        ) {
          await api("assets", {
            Action: "link",
            File: a.File,
            Key: entry.Path,
          });
          notice("Contenuto ricollegato · " + entry.Name);
          await refresh();
        }
      }).disabled = a.Active;
    add("Rimuovi", "trash", async () => {
      if (
        await confirmAction(
          "Rimuovere dalla libreria?",
          deps +
            "Il file originale e i riferimenti nelle proiezioni saranno conservati.",
          "Rimuovi",
          "trash",
        )
      ) {
        await api("assets", { Action: "hide", File: a.File });
        notice("Rimosso dalla libreria · " + name);
        await refresh();
      }
    }).disabled = a.Active;
  }
  return card;
}
