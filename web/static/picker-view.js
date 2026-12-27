import { icon } from "./core.js";

export function pickerView(local, kind) {
  const title = local ? "Collega da questo PC" : "Carica dal dispositivo";
  const detail = local
    ? "Apri un file senza copiarlo."
    : "Scegli un file da copiare sul PC di proiezione.";
  const name = kind === "image" ? "un’immagine" : kind === "video" ? "un video" : "un file";
  return `<div class="media-picker">
    <div class="pick-actions">
      <button id="local-choice" class="pick-original" type="button"><span class="media-glyph">${icon(local ? "display" : "upload")}</span><span><strong>${title}</strong><small>${detail}</small></span></button>
      ${local ? `<button id="add-source" class="pick-original" type="button"><span class="media-glyph">${icon("folder")}</span><span><strong>Collega cartella</strong><small>Includi tutte le sottocartelle.</small></span></button>` : ""}
    </div>
    ${local ? `<details class="network-choice"><summary>${icon("network")}Usa un percorso di rete${icon("down")}</summary>
      <form id="root-form"><input id="root-path" required aria-label="Percorso della cartella" placeholder="&#92;&#92;server&#92;cinema" autocomplete="off" spellcheck="false"><button class="button">${icon("plus")}Collega</button></form>
    </details><p class="picker-hint">Le cartelle collegate saranno accessibili ai dispositivi associati alla sala.</p>` : ""}
    <input id="upload-file" type="file" hidden>
    <section class="explorer" id="browse" aria-label="Cartelle della sala">
      <div class="explorer-header"><button type="button" id="server-choice" class="explorer-home" title="Torna alle cartelle della sala">${icon("folder")}Cartelle della sala</button></div>
      <div class="explorer-tools"><button type="button" id="back-folder" aria-label="Cartella precedente" disabled>${icon("back")}</button><span id="directory" class="explorer-path">Tutte le cartelle</span><input id="filter" type="search" aria-label="Cerca in questa cartella" placeholder="Cerca in questa cartella"></div>
      <div class="pick-list" id="files" aria-label="Scegli ${name} o apri una cartella"></div>
    </section>
    <div class="dialog-status" id="file-status" role="status"></div><progress id="transfer" class="progress" max="100" hidden></progress><button id="cancel-copy" class="button" type="button" hidden>${icon("close")}Annulla copia</button></div>`;
}
