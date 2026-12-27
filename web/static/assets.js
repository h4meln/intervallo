import {
  $, api, boot, esc, baseName, fileName, modal, icon, confirmAction, notice, action,
} from "./core.js";
import { drawCard, cardPresets } from "./media.js";
import { addSource } from "./asset-source.js";
import { mediaCard, templateCard } from "./asset-card.js";

function toolbar({current, kind}, selecting) {
  return `<div class="asset-toolbar">
    <button type="button" class="button primary" id="new-asset">${icon("plus")}${selecting && kind ? "Aggiungi file" : "Aggiungi contenuti"}</button>
    <button type="button" class="button" data-source="stock"></button>
    ${current?.Design ? '<button type="button" class="button" id="edit-design">' + icon("edit") + "Modifica cartello</button>" : ""}
  </div>`;
}

function folderCard(folder, open, detach) {
  const card = document.createElement("article");
  const imported = folder.Path === "import/";
  const root = folder.Path.endsWith("/");
  const detail = folder.Location || (imported ? "File caricati dai dispositivi" : root ? "Cartella della sala" : "Sottocartella");
  card.className = "panel asset folder-card";
  card.dataset.folder = folder.Path;
  card.innerHTML = `<button type="button" class="folder-open" aria-label="Apri cartella ${esc(folder.Name)}">
    <span class="sample folder-cover">
      <svg viewBox="0 0 100 80" aria-hidden="true">
        <path d="M7 64V16a7 7 0 0 1 7-7h23l11 10h38a7 7 0 0 1 7 7v38a7 7 0 0 1-7 7H14a7 7 0 0 1-7-7Z"/>
        <rect x="15" y="24" width="70" height="32" rx="4"/>
        <path d="M6 38q-1-6 6-6h76q7 0 6 6l-3 27q-1 6-7 6H16q-6 0-7-6Z"/>
      </svg>
    </span>
    <span class="folder-name">${fileName(folder.Name)}${icon("arrow")}</span>
    <span class="folder-location">${icon(imported ? "upload" : folder.Location?.startsWith("\\\\") ? "network" : root ? "display" : "folder")}${fileName(detail)}</span>
    <span class="folder-action">Apri cartella${icon("arrow")}</span>
    </button>`;
  card.querySelector("button").onclick = () => open(folder.Path);
  if (folder.CanDetach && detach) {
    const remove = document.createElement("button");
    remove.className = "folder-detach";
    remove.type = "button";
    remove.title = "Scollega " + folder.Name;
    remove.setAttribute("aria-label", "Scollega cartella " + folder.Name);
    remove.innerHTML = icon("trash");
    remove.onclick = () => action(remove, () => detach(folder));
    card.append(remove);
  }
  return card;
}

function creationCard(title, subtitle, glyph, click, preset) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "stock-card panel asset";
  const image = preset
    ? '<canvas width="640" height="360" aria-hidden="true"></canvas>'
    : '<img src="/static/leader.webp" alt="">';
  b.innerHTML = `<span class="sample">${image}<span class="create-badge">${icon("plus")}</span></span>
    <strong>${icon(glyph)}${esc(title)}</strong><small>${esc(subtitle)}</small>`;
  if (preset) drawCard(b.querySelector("canvas"), preset);
  b.onclick = () => action(b, click);
  return b;
}

function assetLocation(asset) {
  if (asset.Kind === "folder" || asset.File.startsWith("linked/")) return {};
  if (asset.Design) return {tab:"models"};
  if (asset.File.startsWith("studio/")) return {tab:asset.Kind === "video" ? "videos" : "ready"};
  if (asset.File.startsWith("import/")) return {path:"import/"};
  const parent = asset.File.slice(0,asset.File.lastIndexOf("/"));
  return {path:parent.includes("/") ? parent : parent + "/"};
}

const tabs = [
  ["ready","Cartelli pronti","image"],
  ["models","Personalizzabili","edit"],
  ["videos","Video","film"],
  ["templates","Scalette","list"],
];

function locationState() {
  const params = new URLSearchParams(location.hash.slice(1));
  const tab = params.get("repertorio");
  if (tabs.some(([key]) => key === tab)) return {tab};
  return {path:params.get("cartella") || ""};
}

function storeLocation({path, tab}) {
  const params = new URLSearchParams();
  if (tab) params.set("repertorio", tab);
  else if (path) params.set("cartella", path);
  const target = location.pathname + location.search + (params.size ? "#" + params : "");
  if (location.pathname + location.search + location.hash !== target)
    history.pushState(null, "", target);
}

// The page and the projection picker share the same folders, filters and stock.
function library(host, options, start, choose) {
  const selecting = !!choose;
  const {kind, current, room} = options;
  const actions = selecting ? host : $(".page-head .actions");
  actions.innerHTML = toolbar(options, selecting);
  const container = document.createElement("div");
  container.className = "collection-body";
  host.append(container);
  const switcher = actions.querySelector("[data-source=stock]");
  const fresh = actions.querySelector("#new-asset");
  const observer = new IntersectionObserver((entries) => {
    for (const {target, isIntersecting} of entries) {
      if (!target.isConnected) continue;
      if (isIntersecting) target.preload = "metadata";
      else target.pause();
    }
  });
  let state = {}, previousPath = "", request, shelf, count, search, type, data;
  function clear() {
    observer.disconnect();
    for (const v of container.querySelectorAll("video")) {
      v.pause();
      v.removeAttribute("src");
      v.load();
    }
    shelf?.replaceChildren();
  }
  function stop() {
    request?.abort();
    clear();
  }
  async function create(source, variant = current) {
    if (selecting) return start(source, state);
    const asset = await addSource({room, current: variant, source, acceptFolder: true});
    if (!asset) return;
    await render(assetLocation(asset), true);
    const card = Array.from(shelf.children).find((card) =>
      asset.Kind === "folder" ? card.dataset.folder === asset.Path : card.dataset.file === asset.File,
    );
    if (card) {
      card.classList.add("recent-asset");
      card.scrollIntoView({block:"nearest"});
    }
    notice(asset.Kind === "folder" ? "Cartella collegata · " + asset.Name :
      "Contenuto disponibile · " + (asset.Design?.Title || baseName(asset.File)));
  }
  fresh.onclick = () => action(fresh, () => create("file"));
  switcher.onclick = () => {
    if (state.tab) navigate({path:previousPath});
    else {
      previousPath = state.path || "";
      navigate({tab:kind === "video" ? "videos" : "ready"});
    }
  };
  if (current?.Design) actions.querySelector("#edit-design").onclick = () => create("design");

  const navigate = (next) => {
    if (!selecting) notice("");
    return render(next, true);
  };
  const open = (path) => navigate({path});
  const refresh = () => load();
  async function detach(folder) {
    const deps = folder.Used?.length ? "In uso in «" + folder.Used.join("», «") + "». " : "";
    if (!await confirmAction("Scollegare «" + folder.Name + "»?",
      deps + "I file sul disco restano intatti. La sala e i dispositivi associati perderanno l’accesso tramite questa cartella. Per ripristinarlo, ricollega lo stesso percorso.",
      "Scollega cartella", "trash")) return;
    await api("storage", {Action:"detach", Path:folder.Path});
    await refresh();
    notice("Cartella scollegata · " + folder.Name);
  }
  function crumbs(root) {
    const nav = container.querySelector(".asset-path");
    nav.replaceChildren();
    function part(name, path, active) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = name;
      b.title = name;
      if (active) b.setAttribute("aria-current","page");
      else b.onclick = () => open(path);
      nav.append(b);
    }
    part("Libreria", "", false);
    if (!root) return;
    const [id, ...parts] = state.path.replace(/\/$/,"").split("/");
    let key = id + "/";
    part(root, key, !parts.length);
    for (const [i, name] of parts.entries()) {
      key += (i ? "/" : "") + name;
      part(name, key, i === parts.length - 1);
    }
  }
  function render(next, remember = false) {
    stop();
    state = next;
    if (!selecting && remember) storeLocation(state);
    if (selecting) $("#dialog").scrollTop = 0;
    const stock = Boolean(state.tab);
    const showType = !kind && !stock;
    switcher.innerHTML = stock ? icon("back") + "I miei file" : icon("archive") + "Repertorio";
    if (!selecting) {
      $("h1").textContent = stock ? "Repertorio" : "Libreria";
      $(".page-head p:last-child").textContent = stock
        ? "Personalizza i cartelli, prepara un conto alla rovescia o ritrova le scalette salvate."
        : options.local ? "Collega file e cartelle da questo PC o dalla rete della sala." : "Sfoglia le cartelle della sala o carica un file dal dispositivo.";
    }
    const availableTabs = tabs.filter(([key]) => key === "templates" ? !selecting :
      kind === "video" ? key === "videos" : kind !== "image" || key !== "videos");
    container.innerHTML = `
      ${state.path ? '<nav class="asset-path" aria-label="Percorso della cartella"></nav>' : ""}
      ${stock && availableTabs.length > 1 ? `<div class="stock-filters" role="group" aria-label="Tipo di repertorio">
        ${availableTabs.map(([key,label,glyph]) => `<button type="button" data-shelf="${key}" aria-pressed="${state.tab===key}">${icon(glyph)}${label}</button>`).join("")}</div>` : ""}
      <div class="asset-filter${showType ? "" : " fixed-kind"}">
        <label>${stock ? "Cerca nel repertorio" : state.path ? "Cerca in questa cartella" : "Cerca nella libreria"}
          <span class="asset-search">${icon("search")}<input type="search" id="asset-search" placeholder="${stock ? "Nome o titolo" : "Nome del file o della cartella"}"></span>
        </label>
        ${showType ? `<label>Tipo<select id="type"><option value="">Tutti i contenuti</option><option value="image">Immagini</option><option value="video">Video</option>${!state.path && !selecting ? '<option value="missing">Da ricollegare</option>' : ""}</select></label>` : ""}
        ${state.tab==="models" ? `<button type="button" class="button" id="design-card">${icon("edit")}Crea cartello</button>` : ""}
      </div>
      <div id="asset-count" role="status"></div><div id="shelf"></div>`;
    if (state.path) crumbs("");
    for (const b of container.querySelectorAll("[data-shelf]"))
      b.onclick = () => navigate({tab:b.dataset.shelf});
    const design = container.querySelector("#design-card");
    if (design) design.onclick = () => action(design, () => create("design"));
    search = container.querySelector("#asset-search");
    type = container.querySelector("#type");
    shelf = container.querySelector("#shelf");
    count = container.querySelector("#asset-count");
    search.oninput = () => { if (data) draw(); };
    if (type) type.onchange = () => {
      if (!data || type.value === "missing" || data.missing) load();
      else draw();
    };
    return load();
  }
  async function load() {
    stop();
    data = null;
    const pending = new AbortController();
    request = pending;
    const missing = type?.value === "missing";
    const view = state.tab ? "stock" : missing ? "missing" : "files";
    count.textContent = "Apertura in corso…";
    try {
      const result = await api("assets?" + new URLSearchParams({view,path:state.path || ""}),
        undefined, {signal:pending.signal});
      if (pending.signal.aborted || !container.isConnected) return;
      data = {...result,missing};
      if (state.path) crumbs(data.root);
      draw();
    } catch (e) {
      if (pending.signal.aborted) return;
      count.textContent = "Caricamento non riuscito.";
      notice(e.message, true);
      shelf.innerHTML = `<button class="button" type="button">${icon("reset")}Riprova</button>`;
      shelf.firstElementChild.onclick = refresh;
    }
  }
  function draw() {
    clear();
    const filter = kind || type?.value;
    const query = search.value.toLocaleLowerCase().trim();
    const matches = (...words) => words.filter(Boolean).join(" ").toLocaleLowerCase().includes(query);
    for (const folder of data.folders) {
      if (matches(folder.Name, folder.Location))
        shelf.append(folderCard(folder, open, selecting ? null : detach));
    }
    const tab = state.tab;
    if (tab === "templates") {
      for (const t of data.templates || [])
        if (matches(t.Name)) shelf.append(templateCard(t, refresh));
    }
    if (tab === "models") {
      for (const preset of cardPresets)
        if (matches(preset.Title))
          shelf.append(creationCard(preset.Title, "Personalizza testo e stile", "edit",
            () => create(preset), {...preset,Subtitle:room}));
    }
    if (tab === "videos" && matches("Conto alla rovescia", "Countdown")) {
      const countdown = creationCard("Conto alla rovescia", "Scegli una durata da 1 a 60 secondi",
        "clock", () => create("countdown"));
      countdown.dataset.stockVideo = "countdown";
      shelf.append(countdown);
    }
    for (const a of data.items) {
      if (filter && filter !== "missing" && a.Kind !== filter) continue;
      if (tab && assetLocation(a).tab !== tab) continue;
      if (!matches(baseName(a.File),a.Design?.Title,...(a.Used || []))) continue;
      shelf.append(mediaCard(a, {shelf, kind, choose, create, refresh, observe:v => observer.observe(v)}));
    }
    const total = shelf.childElementCount;
    const folders = shelf.querySelectorAll(".folder-card").length;
    const files = total - folders;
    shelf.classList.toggle("mixed", folders > 0 && files > 0);
    count.textContent = [folders && (folders === 1 ? "1 cartella" : folders+" cartelle"),
      files && (files === 1 ? "1 contenuto" : files+" contenuti")].filter(Boolean).join(" · ");
    if (total) return;
    const filtered = query || type?.value;
    let title = "La libreria è vuota";
    let hint = options.local ? "Aggiungi un file o collega la prima cartella della sala." :
      "Carica un file o collega una cartella dal PC di proiezione.";
    if (filtered) {
      title = data.missing && !query ? "Nessun file da ricollegare" : "Nessun risultato";
      hint = "Azzera i filtri per vedere tutti i contenuti.";
    } else if (tab === "templates") {
      title = "Nessuna scaletta salvata";
      hint = "Quando prepari l’intervallo, scegli «Salva come modello» per ritrovare qui la tua scaletta.";
    } else if (state.path) {
      title = "Nessun file compatibile";
      hint = "Scegli un’altra cartella o aggiorna dopo aver aggiunto i file.";
    } else if (tab || kind) {
      title = "Nessun contenuto disponibile";
      hint = "Aggiungi un file o scegli dal repertorio.";
    }
    shelf.innerHTML = `<div class="panel empty-shelf"><span class="tile-icon">${icon(filtered ? "search" : "folder")}</span>
      <div><h3>${title}</h3><p>${hint}</p></div>
      ${filtered || state.path ? `<button type="button" class="button">${icon("reset")}${filtered ? "Azzera filtri" : "Aggiorna"}</button>` : ""}</div>`;
    const reset = shelf.querySelector("button");
    if (reset) reset.onclick = () => {
      search.value = "";
      if (type) {
        type.value = "";
        type.dispatchEvent(new Event("change",{bubbles:true}));
      } else draw();
      if (!filtered) refresh();
      search.focus();
    };
  }
  return {render,stop};
}

export async function chooseAsset(options = {}) {
  let state = {};
  while (true) {
    const d = modal(options.title || "Scegli dalla libreria", '<div id="asset-picker"></div>');
    let selected, source;
    const page = library($("#asset-picker"), options, (choice, current) => {
      source = choice;
      state = current;
      d.close();
    }, (asset) => {
      selected = asset;
      d.close();
    });
    page.render(state);
    await new Promise(resolve => d.addEventListener("close", resolve, {once:true}));
    page.stop();
    if (!source) return selected;
    const made = await addSource({...options, source});
    if (made) return made;
  }
}
export async function chooseProjectFile(kind, title) {
  const a = await chooseAsset({kind, title, room:$("[data-room]")?.textContent});
  return a && {Path:a.File, Name:baseName(a.File), Kind:a.Kind, Design:a.Design};
}
if (document.body.dataset.view === "assets")
  boot(async (data, access) => {
    const page = library($("#collection"), {room:data.appearance.Room, local:access.local});
    window.addEventListener("popstate", () => page.render(locationState()));
    await page.render(locationState());
  });
