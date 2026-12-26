import {
  $,
  api,
  boot,
  esc,
  baseName,
  fileName,
  duration,
  modal,
  icon,
  confirmAction,
  notice,
  action,
} from "./core.js";
import { pickFile } from "./media.js";
import { addSource } from "./asset-source.js";
import { stepLabel } from "./plan.js";
const filters =
  '<div class="asset-filter"><label>Cerca nella libreria<span class="asset-search">' +
  icon("search") +
  '<input type="search" id="asset-search" placeholder="Nome del file o del modello"></span></label><label>Tipo<select id="type"><option value="">Tutti i contenuti</option><option value="image">Immagini</option><option value="video">Video</option><option value="design">Cartelli modificabili</option><option value="template">Modelli</option><option value="missing">Da ricollegare</option></select></label></div><div id="asset-count" role="status"></div><div id="shelf"></div>';
function sourceButtons(kind, current) {
  return `<div class="asset-toolbar">
  <button type="button" class="button primary" id="new-asset">${icon("plus")}${kind ? "Aggiungi file" : "Aggiungi contenuto"}</button>
  <button type="button" class="button" data-source="stock">${icon("archive")}Repertorio</button>
  ${current?.Design ? '<button type="button" class="button" id="edit-design">' + icon("edit") + "Modifica cartello</button>" : ""}
 </div>`;
}
export async function chooseAsset(options = {}) {
  const { kind, title = "Scegli dalla libreria", current } = options;
  const d = modal(title, sourceButtons(kind, current) + filters);
  $("#type option[value=template]").remove();
  if (kind) {
    $("#type").closest("label").remove();
    $(".asset-filter").classList.add("fixed-kind");
  }
  let selected, source;
  const closed = new Promise((resolve) =>
    d.addEventListener("close", resolve, { once: true }),
  );
  const start = (key) => {
    source = key;
    d.close();
  };
  $("#new-asset").onclick = () => start(kind || "new");
  $("[data-source=stock]").onclick = () => start("stock");
  if ($("#edit-design")) $("#edit-design").onclick = () => start("design");
  const shelf = $("#shelf");
  shelf.textContent = "Apertura libreria…";
  populate(
    (asset) => {
      selected = asset;
      d.close();
    },
    kind,
    title,
  ).catch((e) => {
    if (shelf.isConnected) shelf.textContent = e.message;
  });
  await closed;
  for (const v of shelf.querySelectorAll("video")) v.pause();
  if (!source) return selected;
  const result = await addSource({
    ...options,
    source: source === "new" ? undefined : source,
  });
  return result || chooseAsset(options);
}
export async function chooseProjectFile(kind, title) {
  const a = await chooseAsset({
    kind,
    title,
    room: document.querySelector("[data-room]")?.textContent,
  });
  return (
    a && {
      Path: a.File,
      Name: baseName(a.File),
      Kind: a.Kind,
      Design: a.Design,
    }
  );
}
async function populate(choose, kind, title) {
  const shelf = $("#shelf");
  const data = await api("assets");
  if (!shelf.isConnected || (choose && !$("#dialog").open)) return;
  function draw() {
    const type = kind || $("#type").value,
      q = $("#asset-search").value.toLowerCase().trim();
    for (const clip of shelf.querySelectorAll("video")) clip.pause();
    shelf.replaceChildren();
    const matches = (a) =>
      [a.Name, a.File, a.Design?.Title, ...(a.Used || [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    if (!choose && (!type || type === "template"))
      for (const t of data.templates || []) {
        if (!matches(t)) continue;
        const card = document.createElement("article");
        card.className = "panel asset template-card";
        const steps = [...(t.LeadIn || []), ...(t.Sequence || [])];
        const description =
          t.BreakMode === "none"
            ? "Solo prefilm"
            : t.AutoResume
              ? "Ripresa automatica"
              : "Ripresa manuale";
        card.innerHTML = `<div class="model-banner">
          <span>${icon("list")}Modello di scaletta</span>
          <h3>${esc(t.Name)}</h3>
          <small>${steps.length} ${steps.length === 1 ? "contenuto" : "contenuti"} · ${description}</small>
        </div><ol class="model-steps" tabindex="0" aria-label="Contenuti del modello">
        ${steps.map((x, i) => `<li>${icon(x.Kind === "video" ? "film" : "image")}${fileName(baseName(x.File))}<span>${stepLabel(t, x, i === steps.length - 1 && !!t.Sequence?.length, duration)}</span></li>`).join("")}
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
              await populate();
            }
          });
        shelf.append(card);
      }
    for (const a of data.items) {
      if (
        !matches(a) ||
        (type &&
          !(
            a.Kind === type ||
            (type === "design" && a.Design) ||
            (type === "missing" && !a.Available)
          ))
      )
        continue;
      const card = document.createElement("article");
      card.className = "panel asset";
      card.dataset.file = a.File;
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
          const unsupported = () => {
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
            } catch {
              unsupported();
            }
          };
          video.onerror = unsupported;
          sync();
          video.onloadedmetadata = () => {
            if (!a.Active && Number.isFinite(video.duration))
              meta.textContent = duration(Math.ceil(video.duration));
          };
          if (a.Seconds && !a.Active) meta.textContent = duration(a.Seconds);
          const observer = new IntersectionObserver((entries) => {
            if (!video.isConnected) {
              observer.disconnect();
              return;
            }
            if (entries[0].isIntersecting) video.preload = "metadata";
            else video.pause();
          });
          observer.observe(video);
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
      } else {
        if (a.Design)
          add("Crea variante", "edit", async () => {
            const made = await addSource({
              source: "design",
              current: a,
              room: document.querySelector("[data-room]")?.textContent,
            });
            if (made) await reveal(made);
          });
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
              await populate();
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
            await populate();
          }
        }).disabled = a.Active;
      }
      shelf.append(card);
    }
    const count = shelf.childElementCount;
    $("#asset-count").textContent =
      count === 1 ? "1 contenuto" : count + " contenuti";
    if (!count) {
      shelf.innerHTML = `<div class="panel empty-shelf"><span class="tile-icon">${icon("search")}</span><div><h3>Nessun contenuto trovato</h3><p>Prova con un altro nome o cambia il filtro.</p></div><button class="button">${icon("reset")}Azzera filtri</button></div>`;
      shelf.querySelector("button").onclick = () => {
        $("#asset-search").value = "";
        if (!kind) {
          $("#type").value = "";
          $("#type").dispatchEvent(new Event("change", { bubbles: true }));
        } else draw();
        $("#asset-search").focus();
      };
    }
  }
  $("#asset-search").oninput = draw;
  if (!kind) $("#type").onchange = draw;
  draw();
}
async function reveal(asset) {
  $("#type").value = "";
  $("#type").dispatchEvent(new Event("change", { bubbles: true }));
  $("#asset-search").value = "";
  await populate();
  const card = [...$("#shelf").children].find(
    (c) => c.dataset.file === asset.File,
  );
  if (card) {
    card.classList.add("recent-asset");
    card.scrollIntoView({ block: "nearest" });
  }
  notice(
    "Disponibile in libreria · " +
      (asset.Design?.Title || baseName(asset.File)),
  );
}
if (document.body.dataset.view === "assets")
  boot(async (data) => {
    $("#collection").innerHTML = filters;
    $(".page-head .actions").innerHTML = sourceButtons();
    for (const b of document.querySelectorAll(".asset-toolbar button"))
      b.onclick = () =>
        action(b, async () => {
          const asset = await addSource({
            room: data.appearance.Room,
            source: b.dataset.source,
          });
          if (asset) await reveal(asset);
        });
    await populate();
  });
