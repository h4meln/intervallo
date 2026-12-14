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

export function pickFile(kind, title) {
  const html = pickerView(stationAccess.local, kind);
  const dialog = modal(title, html),
    input = $("#upload-file"),
    status = $("#file-status");
  input.accept =
    kind === "image"
      ? ".png,.jpg,.jpeg,.bmp,.webp"
      : ".mp4,.mkv,.mov,.avi,.m4v,.webm,.ts,.mpeg,.mpg";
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
        (item.Kind === kind || item.Kind === "folder") &&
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
          : (kind === "image" ? "Immagine" : "Video") +
            " · " +
            (item.Name.split(".").pop() || "").toUpperCase();
        btn.innerHTML =
          '<span class="media-glyph">' +
          icon(folder ? "folder" : kind === "image" ? "image" : "film") +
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
      if (!dialog.open || revision !== generation) return;
      trail = next;
      entries = files;
      $("#directory").textContent =
        trail.map((x) => x.Name).join(" / ") || "Cartelle disponibili";
      $("#back-folder").disabled = !trail.length;
      $("#filter").disabled = false;
      $("#filter").value = "";
      render();
    } catch (e) {
      if (revision === generation) {
        $("#files").textContent = "";
        status.textContent = e.message;
      }
    }
  }
  $("#add-source").hidden = !stationAccess?.local;
  const picker = dialog.querySelector(".media-picker");
  const isOpen = () => dialog.open && picker.isConnected;
  let nativeRequest;
  async function windowsChoice(folder) {
    if (nativeRequest) return;
    nativeRequest = new AbortController();
    const options = { signal: nativeRequest.signal };
    const controls = [
      "#local-choice",
      "#server-choice",
      "#add-source",
      "#back-folder",
      "#filter",
    ].map($);
    controls.forEach((b) => (b.disabled = true));
    ++generation;
    $("#browse").hidden = true;
    status.textContent = folder
      ? "Scegli una cartella nella finestra di Windows."
      : "Scegli il file nella finestra di Windows.";
    let message = "",
      next = trail;
    try {
      if (folder) {
        const { path } = await api("pick-folder", {}, options);
        if (path && isOpen()) {
          await api("storage", { Path: path }, options);
          const data = await api("status", undefined, options);
          const index = data.roots.findIndex(
            (root) => root.toLowerCase() === path.toLowerCase(),
          );
          next = index < 0 ? [] : [{ Path: index + "/", Name: path }];
        }
      } else {
        const file = await api("link-file?kind=" + kind, {}, options);
        if (file && isOpen()) choose(file);
      }
    } catch (e) {
      message = e.message;
    } finally {
      nativeRequest = null;
      if (isOpen() && !result) {
        controls.forEach((b) => (b.disabled = false));
        await browse(next);
        if (message && isOpen()) status.textContent = message;
      }
    }
  }
  $("#add-source").onclick = () => windowsChoice(true);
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
      status.textContent = "Scegli un file del tipo indicato.";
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
      status.textContent = e.message;
    } finally {
      upload = null;
      input.value = "";
      $("#local-choice").disabled =
        $("#server-choice").disabled =
        $("#dismiss").disabled =
          false;
      $("#cancel-copy").hidden = true;
      if (!result && dialog.open) {
        const message = status.textContent;
        await browse(trail);
        status.textContent = message;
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

const palettes = {
  sipario: ["#56271e", "#b86949"],
  notte: ["#102522", "#38665c"],
  inchiostro: ["#202139", "#53577d"],
};
function drawCard(canvas, design) {
  const ctx = canvas.getContext("2d"),
    [dark, light] = palettes[design.Style] || palettes.notte,
    w = canvas.width,
    h = canvas.height;
  const g = ctx.createLinearGradient(0, h, w, 0);
  g.addColorStop(0, dark);
  g.addColorStop(1, light);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = 0.13;
  ctx.strokeStyle = "#fff0cc";
  ctx.lineWidth = 2;
  for (let r = 120; r < 1400; r += 29) {
    ctx.beginPath();
    ctx.arc(w * 1.14, -h * 0.35, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = "#eec99c";
  ctx.fillRect(72, 235, 95, 4);
  function fit(text, initial, family, x, y, maxWidth) {
    let size = initial;
    ctx.font = size + "px " + family;
    while (ctx.measureText(text).width > maxWidth && size > 16) {
      ctx.font = --size + "px " + family;
    }
    ctx.fillText(text, x, y, maxWidth);
  }
  ctx.fillStyle = "#fffaee";
  fit(design.Title, 82, "Georgia", 70, 363, w - 140);
  fit(design.Subtitle, 31, '"Segoe UI", sans-serif', 74, 438, w - 148);
}
export function designCard(role, existing, room) {
  const opening = role === "Opening";
  const d = {
    Title: opening ? "Intervallo" : "Si torna in sala",
    Subtitle: room,
    Style: "notte",
    ...existing,
  };
  const dialog = modal(
    "Personalizza il cartello",
    '<canvas id="canvas" class="card-preview" width="1280" height="720"></canvas><form id="design-form" class="stack"><label>Titolo del cartello<input id="card-title" maxlength="64" required></label><label>Seconda riga<input id="card-sub" maxlength="100"></label><label>Stile<select id="card-style"><option value="notte">Velluto verde</option><option value="sipario">Sipario</option><option value="inchiostro">Inchiostro</option></select></label><p id="design-error" role="status"></p><button class="button primary"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#check"></use></svg>Usa questo cartello</button></form>',
  );
  let result = null;
  for (const [selector, key] of [
    ["#card-title", "Title"],
    ["#card-sub", "Subtitle"],
    ["#card-style", "Style"],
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
      $("#design-error").textContent = error.message;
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
