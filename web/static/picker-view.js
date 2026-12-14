import { icon } from "./core.js";

export function pickerView(local, kind) {
  const title = local ? "Collega da questo PC" : "Carica dal dispositivo";
  const detail = local
    ? "Apri il file originale in Esplora file."
    : "Scegli il file da copiare sul PC di proiezione.";
  const name = kind === "image" ? "un’immagine" : "un video";
  return `<div class="media-picker">
    <button id="local-choice" class="pick-original" type="button"><span class="media-glyph">${icon(local ? "display" : "upload")}</span><span><strong>${title}</strong><small>${detail}</small></span>${icon("arrow")}</button>
    <input id="upload-file" type="file" hidden>
    <section class="explorer" id="browse" aria-label="Cartelle della sala">
      <div class="explorer-header"><button type="button" id="server-choice" class="explorer-home" title="Torna alle cartelle della sala">${icon("folder")}Cartelle della sala</button><button type="button" id="add-source" class="button subtle" hidden><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#shield"></use></svg>Autorizza cartella</button></div>
      <div class="explorer-tools"><button type="button" id="back-folder" aria-label="Cartella precedente" disabled>${icon("back")}</button><span id="directory" class="explorer-path">Tutte le cartelle</span><input id="filter" type="search" aria-label="Cerca in questa cartella" placeholder="Cerca in questa cartella"></div>
      <div class="pick-list" id="files" aria-label="Scegli ${name} o apri una cartella"></div>
    </section>
    <div class="dialog-status" id="file-status" role="status"></div><progress id="transfer" class="progress" max="100" hidden></progress><button id="cancel-copy" class="button" type="button" hidden><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#close"></use></svg>Annulla copia</button></div>`;
}
