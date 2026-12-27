import { pickerView } from "./picker-view.js";
import {
  $,
  esc,
  fileName,
  icon,
  api,
  modal,
  pin,
  stationAccess,
  notice,
  toast,
} from "./core.js";

export function sendFile(file, onProgress = () => {}, signal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/import");
    xhr.setRequestHeader("X-Intervallo", "1");
    xhr.setRequestHeader("X-Pin", pin());
    xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable)
        onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () =>
      reject(new Error("Connessione interrotta durante la copia."));
    xhr.onabort = () => reject(new Error("Importazione annullata."));
    xhr.onload = () => {
      try {
        const result = JSON.parse(xhr.responseText);
        if (xhr.status !== 200)
          throw new Error(
            result.error || "Il server non ha completato la copia.",
          );
        resolve(result);
      } catch (e) {
        reject(e);
      }
    };
    if (signal?.aborted) {
      reject(new Error("Importazione annullata."));
      return;
    }
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export function pickFile(kind, title, acceptFolder = false) {
  const html = pickerView(stationAccess.local, kind);
  const dialog = modal(title, html),
    input = $("#upload-file"),
    status = $("#file-status");
  const images = ".png,.jpg,.jpeg,.bmp,.webp";
  const videos = ".mp4,.mkv,.mov,.avi,.m4v,.webm,.ts,.mpeg,.mpg";
  input.accept = kind === "image" ? images : kind === "video" ? videos : images + "," + videos;
  let result = null,
    upload = null,
    trail = [],
    entries = [],
    generation = 0;
  function choose(file) {
    result = file;
    dialog.close();
  }
  function render() {
    const query = $("#filter").value.toLocaleLowerCase();
    const items = entries.filter(
      (item) =>
        (kind === "media" || item.Kind === kind || item.Kind === "folder") &&
        item.Name.toLocaleLowerCase().includes(query),
    );
    $("#files").replaceChildren(
      ...items.map((item) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pick-entry";
        const folder = item.Kind === "folder";
        const detail = folder
          ? item.Path === "import/"
            ? "File caricati dai dispositivi"
            : !trail.length
              ? "Cartella autorizzata"
              : "Cartella"
          : (item.Kind === "image" ? "Immagine" : "Video") +
            " · " +
            (item.Name.split(".").pop() || "").toUpperCase();
        btn.innerHTML =
          '<span class="media-glyph">' +
          icon(folder ? "folder" : item.Kind === "image" ? "image" : "film") +
          "</span><span><strong>" +
          fileName(item.Name) +
          "</strong><small>" +
          esc(detail) +
          "</small></span>" +
          icon("arrow");
        btn.onclick = () =>
          item.Kind === "folder" ? browse([...trail, item]) : choose(item);
        return btn;
      }),
    );
    if (!items.length)
      $("#files").innerHTML =
        '<p class="pick-empty">' +
        (query
          ? "Nessun risultato. Prova con un altro nome."
          : "Questa cartella non contiene file compatibili.") +
        "</p>";
  }
  async function browse(next) {
    const revision = ++generation;
    entries = [];
    $("#filter").disabled = true;
    $("#browse").hidden = false;
    $("#files").innerHTML = '<p class="pick-empty">Lettura della cartella…</p>';
    $("#file-status").textContent = "";
    try {
      const files = await api(
        "files?path=" + encodeURIComponent(next.at(-1)?.Path || ""),
      );
      if (!isOpen() || revision !== generation) return;
      trail = next;
      entries = files;
      $("#directory").textContent =
        trail.map((x) => x.Name).join(" / ") || "Cartelle disponibili";
      $("#back-folder").disabled = !trail.length;
      $("#filter").disabled = false;
      $("#filter").value = "";
      render();
    } catch (e) {
      if (isOpen() && revision === generation) {
        $("#files").textContent = "Cartella non disponibile.";
        toast(e.message, {type:"error", label:"Riprova", run:() => browse(next)});
      }
    }
  }
  const picker = dialog.querySelector(".media-picker");
  const isOpen = () => dialog.open && picker.isConnected;
  let nativeRequest;
  async function windowsChoice(folder, location) {
    if (nativeRequest) return;
    nativeRequest = new AbortController();
    const options = { signal: nativeRequest.signal };
    const controls = [
      "#local-choice",
      "#server-choice",
      "#add-source",
      "#root-form button",
      "#root-path",
      "#back-folder",
      "#filter",
    ].map($).filter(Boolean);
    controls.forEach((b) => (b.disabled = true));
    ++generation;
    $("#browse").hidden = true;
    status.textContent = location ? "Collegamento alla cartella…" : folder
      ? "Scegli una cartella nella finestra di Windows."
      : "Scegli il file nella finestra di Windows.";
    let message = "", failed = false,
      next = trail;
    try {
      if (folder) {
        const path = location || (await api("pick-folder", {}, options)).path;
        if (path && isOpen()) {
          status.textContent = "Collegamento alla cartella…";
          const entry = (await api("storage", { Path: path }, options)).folder;
          if (!isOpen()) return;
          if (acceptFolder) choose(entry);
          else {
            next = [entry];
            $("#root-form").closest("details").open = false;
            $("#root-path").value = "";
            message = "Cartella collegata. Ora scegli il file.";
          }
        }
      } else {
        const file = await api("link-file?kind=" + kind, {}, options);
        if (file && isOpen()) choose(file);
      }
    } catch (e) {
      failed = true;
      message = e.message;
    } finally {
      nativeRequest = null;
      if (isOpen() && !result) {
        controls.forEach((b) => (b.disabled = false));
        await browse(next);
        if (message && isOpen()) notice(message, failed);
      }
    }
  }
  if (stationAccess.local) {
    $("#add-source").onclick = () => windowsChoice(true);
    $("#root-form").onsubmit = (e) => {
      e.preventDefault();
      windowsChoice(true, $("#root-path").value);
    };
  }
  browse([]);
  $("#local-choice").onclick = () =>
    stationAccess.local ? windowsChoice(false) : input.click();
  if (stationAccess.local) input.remove();
  $("#server-choice").onclick = () => browse([]);
  $("#filter").oninput = render;
  $("#back-folder").onclick = () => browse(trail.slice(0, -1));
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    if (
      !input.accept
        .split(",")
        .includes("." + file.name.split(".").pop().toLowerCase())
    ) {
      input.value = "";
      notice("Scegli un file del tipo indicato.", true);
      return;
    }
    upload = new AbortController();
    ++generation;
    $("#browse").hidden = true;
    $("#transfer").hidden = false;
    $("#transfer").value = 0;
    $("#local-choice").disabled =
      $("#server-choice").disabled =
      $("#dismiss").disabled =
        true;
    $("#cancel-copy").hidden = false;
    status.textContent = "Copia di " + file.name + "…";
    try {
      choose(
        await sendFile(
          file,
          (n) => {
            $("#transfer").value = n;
            status.textContent = "Copia sul server · " + n + "%";
          },
          upload.signal,
        ),
      );
    } catch (e) {
      if (isOpen()) toast(e.message, {type:upload.signal.aborted ? "info" : "error"});
    } finally {
      upload = null;
      input.value = "";
      $("#local-choice").disabled =
        $("#server-choice").disabled =
        $("#dismiss").disabled =
          false;
      $("#cancel-copy").hidden = true;
      if (!result && isOpen()) {
        $("#transfer").hidden = true;
        await browse(trail);
      }
    }
  };
  $("#cancel-copy").onclick = () => upload?.abort();
  const cancel = (e) => {
    if (upload) e.preventDefault();
  };
  dialog.addEventListener("cancel", cancel);
  return new Promise((resolve) =>
    dialog.addEventListener(
      "close",
      () => {
        ++generation;
        nativeRequest?.abort();
        dialog.removeEventListener("cancel", cancel);
        resolve(result);
      },
      { once: true },
    ),
  );
}

export const cardPresets = [
  {
    Style: "biglietto",
    Title: "Benvenuti in sala",
    Font: "serif",
    Position: "center",
    Scale: "standard",
  },
  {
    Style: "raggiera",
    Title: "Intervallo",
    Font: "sans",
    Position: "left",
    Scale: "grande",
  },
  {
    Style: "pellicola",
    Title: "Tra poco si riparte",
    Font: "mono",
    Position: "center",
    Scale: "standard",
  },
];
const palettes = {
  biglietto: ["#ead8b4", "#f6e8cd"],
  raggiera: ["#512239", "#9b5335"],
  pellicola: ["#172b32", "#254247"],
  sipario: ["#56271e", "#b86949"],
  notte: ["#102522", "#38665c"],
  inchiostro: ["#202139", "#53577d"],
};
export function drawCard(canvas, design) {
  const ctx = canvas.getContext("2d"),
    [dark, light] = palettes[design.Style] || palettes.notte,
    w = 1280,
    h = 720;
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  const g = ctx.createLinearGradient(0, h, w, 0);
  g.addColorStop(0, dark);
  g.addColorStop(1, light);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  if (design.Style === "biglietto") {
    ctx.strokeStyle = "#765a39";
    ctx.lineWidth = 3;
    ctx.strokeRect(32, 32, w - 64, h - 64);
    ctx.strokeRect(42, 42, w - 84, h - 84);
    ctx.setLineDash([6, 10]);
    for (const x of [70, w - 70]) {
      ctx.beginPath();
      ctx.moveTo(x, 50);
      ctx.lineTo(x, h - 50);
      ctx.stroke();
    }
  } else if (design.Style === "raggiera") {
    ctx.fillStyle = "#ffcc94";
    ctx.globalAlpha = 0.13;
    for (let i = 0; i < 32; i++) {
      const a = (i * Math.PI) / 16;
      ctx.beginPath();
      ctx.moveTo(w, h);
      ctx.arc(w, h, w * 1.5, a, a + 0.075);
      ctx.closePath();
      ctx.fill();
    }
  } else if (design.Style === "pellicola") {
    ctx.fillStyle = "#0d181b";
    ctx.fillRect(0, 0, w, 64);
    ctx.fillRect(0, h - 64, w, 64);
    ctx.fillStyle = "#d8cbb1";
    for (let x = 14; x < w; x += 62) {
      ctx.fillRect(x, 18, 33, 23);
      ctx.fillRect(x, h - 41, 33, 23);
    }
  } else {
    ctx.globalAlpha = 0.13;
    ctx.strokeStyle = "#fff0cc";
    ctx.lineWidth = 2;
    for (let r = 120; r < 1400; r += 29) {
      ctx.beginPath();
      ctx.arc(w * 1.14, -h * 0.35, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
  const center = design.Position === "center",
    x = center ? w / 2 : 100,
    y = design.Position === "lower" ? h * 0.72 : h * 0.5;
  ctx.textAlign = center ? "center" : "left";
  ctx.fillStyle = design.Style === "biglietto" ? "#89523a" : "#eec99c";
  ctx.fillRect(center ? x - 44 : x, y - 110, 88, 4);
  function fit(text, initial, family, x, y, maxWidth) {
    let size = initial;
    ctx.font = size + "px " + family;
    while (ctx.measureText(text).width > maxWidth && size > 16) {
      ctx.font = --size + "px " + family;
    }
    ctx.fillText(text, x, y, maxWidth);
  }
  ctx.fillStyle = design.Style === "biglietto" ? "#392c25" : "#fffaee";
  const family =
    {
      serif: "Georgia, serif",
      sans: "Arial, sans-serif",
      mono: "Consolas, monospace",
    }[design.Font] || "Georgia, serif";
  fit(
    design.Title,
    design.Scale === "grande" ? 102 : design.Scale === "piccolo" ? 65 : 82,
    family,
    x,
    y,
    w - 200,
  );
  fit(design.Subtitle, 31, '"Segoe UI", sans-serif', x, y + 65, w - 200);
}
export function designCard(role, existing, room) {
  const opening = role === "Opening";
  const d = {
    Title: opening ? "Intervallo" : "Si torna in sala",
    Subtitle: room,
    Style: "notte",
    Font: "serif",
    Position: "left",
    Scale: "standard",
    ...existing,
  };
  const dialog = modal(
    "Personalizza il cartello",
    '<canvas id="canvas" class="card-preview" width="1280" height="720"></canvas><form id="design-form" class="stack"><label>Titolo del cartello<input id="card-title" maxlength="64" required></label><label>Seconda riga<input id="card-sub" maxlength="100"></label><label>Stile<select id="card-style"><option value="notte">Velluto verde</option><option value="sipario">Sipario</option><option value="inchiostro">Inchiostro</option><option value="biglietto">Biglietto avorio</option><option value="raggiera">Raggiera ambrata</option><option value="pellicola">Pellicola</option></select></label><div class="card-type-controls"><label>Carattere<select id="card-font"><option value="serif">Classico · Georgia</option><option value="sans">Moderno · Arial</option><option value="mono">Macchina da scrivere · Consolas</option></select></label><label>Posizione<select id="card-position"><option value="left">A sinistra</option><option value="center">Centrato</option><option value="lower">In basso a sinistra</option></select></label><label>Dimensione titolo<select id="card-scale"><option value="piccolo">Piccola</option><option value="standard">Media</option><option value="grande">Grande</option></select></label></div><button class="button primary"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#check"></use></svg>Usa questo cartello</button></form>',
  );
  let result = null;
  for (const [selector, key] of [
    ["#card-title", "Title"],
    ["#card-sub", "Subtitle"],
    ["#card-style", "Style"],
    ["#card-font", "Font"],
    ["#card-position", "Position"],
    ["#card-scale", "Scale"],
  ]) {
    const el = $(selector);
    el.value = d[key];
    el.oninput = () => {
      d[key] = el.value;
      drawCard($("#canvas"), d);
    };
  }
  drawCard($("#canvas"), d);
  let saving = false;
  const prevent = (e) => {
    if (saving) e.preventDefault();
  };
  dialog.addEventListener("cancel", prevent);
  $("#design-form").onsubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    saving = true;
    e.submitter.disabled = true;
    $("#dismiss").disabled = true;
    try {
      const blob = await new Promise((resolve) =>
        $("#canvas").toBlob(resolve, "image/png"),
      );
      if (!blob) throw new Error("Impossibile creare il cartello.");
      const file = new File(
        [blob],
        opening ? "Cartello intervallo.png" : "Cartello ripresa.png",
        { type: "image/png" },
      );
      const entry = await sendFile(file);
      result = { entry, design: d };
      dialog.close();
    } catch (error) {
      notice(error.message, true);
    } finally {
      saving = false;
      e.submitter.disabled = false;
      $("#dismiss").disabled = false;
    }
  };
  return new Promise((resolve) =>
    dialog.addEventListener(
      "close",
      () => {
        dialog.removeEventListener("cancel", prevent);
        resolve(result);
      },
      { once: true },
    ),
  );
}
