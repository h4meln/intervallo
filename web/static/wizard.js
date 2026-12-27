import {
  $,
  esc,
  confirmAction,
  cutMS,
  timedBreak,
  precise,
  icon,
  boot,
  api,
  action,
  duration,
  baseName,
  fileName,
  stationAccess,
  readDraft,
  storeDraft,
  finishDraft,
  freshDraft,
  defaultProject,
  notice,
  toast,
  fieldError,
  afterNavigation,
  runList,
} from "./core.js";
import { picture } from "./branding.js";
import { findScene } from "./preview.js";
import { chooseProjectFile } from "./assets.js";
import { intervalPage } from "./sequence-editor.js";
import { timeFields } from "./controls.js";
import { intervalDuration } from "./core.js";
let draft,
  project,
  probing = false;
function persist() {
  storeDraft(draft);
  const summary = $("#minimum-time");
  if (summary)
    summary.textContent =
      (project.Sequence?.some((s) => s.Advance === "manual")
        ? "Durata minima · "
        : "Durata · ") + duration(intervalDuration(project));
  const status = $(".draft-status");
  if (status) status.textContent = "Modifiche su questo dispositivo";
}
function nextForm(handler) {
  $("#wizard-form").onsubmit = (e) => {
    e.preventDefault();
    action(e.submitter, handler);
  };
}
async function filmPage() {
  let scanned;
  async function tracks() {
    const file = project.Film;
    if (!file || file === scanned) return;
    scanned = file;
    $(".track-panel").hidden = false;
    try {
      const result = await api(
        "assets/tracks?path=" + encodeURIComponent(file),
      );
      if (scanned !== file) return;
      for (const [id, key, label, items] of [
        ["#track", "AudioTrack", "Predefinita", result.audio],
        ["#sub", "Subtitle", "Disattivati", result.subs],
      ]) {
        const el = $(id);
        el.replaceChildren(
          new Option(label, ""),
          ...(items || []).map((t) => new Option(t.Name, t.ID)),
        );
        el.value = project[key] ?? "";
        el.onchange = () => {
          if (el.value === "") delete project[key];
          else project[key] = Number(el.value);
          persist();
        };
        if (el.value === "") delete project[key];
      }
      $("#tracks-note").textContent = result.audio?.length
        ? "In uso anche alla ripresa"
        : "Nessuna traccia audio rilevata";
    } catch (e) {
      if (scanned !== file) return;
      $("#tracks-note").textContent = "Tracce non disponibili";
      notice(e.message, true);
    }
  }
  for (const b of document.querySelectorAll("[data-mode]"))
    b.onclick = () => {
      project.BreakMode = b.dataset.mode;
      if (!timedBreak(project)) delete project.ResumeAtMS;
      paint();
      persist();
    };
  $("#same-cut").onchange = () => {
    if ($("#same-cut").checked) delete project.ResumeAtMS;
    else project.ResumeAtMS = cutMS(project);
    paint();
    persist();
  };
  $("#resume-scene").onclick = () =>
    findScene(
      project,
      (ms) => {
        project.ResumeAtMS = ms;
        persist();
        paint();
      },
      true,
    );

  function paintCover() {
    picture($(".film-source"), project.Cover);
    picture($("#cover-preview"), project.Cover || "");
    $("#reset-cover").disabled = !project.Cover;
  }
  $("#choose-cover").onclick = (e) =>
    action(e.currentTarget, async () => {
      const file = await chooseProjectFile(
        "image",
        "Scegli la copertina della proiezione",
      );
      if (file) {
        project.Cover = file.Path;
        persist();
        paintCover();
      }
    });
  $("#reset-cover").onclick = () => {
    project.Cover = "";
    persist();
    paintCover();
  };
  paintCover();
  const name = $("#name");
  name.value = project.Name;
  name.oninput = () => {
    project.Name = name.value;
    persist();
  };
  function paint() {
    tracks();
    const mode = project.BreakMode || "programmed";
    for (const b of document.querySelectorAll("[data-mode]"))
      b.setAttribute("aria-pressed", b.dataset.mode === mode);
    $("#mode-info").textContent = {
      programmed: "Il film si fermerà al punto scelto.",
      manual:
        "Avvia la pausa dal telecomando. Il film ripartirà dal punto effettivo.",
      none: "Film senza interruzioni. Puoi aggiungere contenuti prima e dopo il film.",
    }[mode];
    name.required = !!project.Film;
    const cutFields = $(".film-cut fieldset");
    cutFields.disabled = cutFields.hidden = !timedBreak(project);
    $("#find-scene").hidden = $("#resume-block").hidden =
      !project.Film || !timedBreak(project);
    $("#resume-scene").hidden = $("#same-cut").checked =
      project.ResumeAtMS == null;
    $("#resume-scene").innerHTML =
      icon("target") +
      "Ripresa · " +
      precise(project.ResumeAtMS ?? cutMS(project));
    const diff = (project.ResumeAtMS ?? cutMS(project)) - cutMS(project);
    $("#resume-info").textContent = diff
      ? (diff > 0 ? "Si saltano " : "Si rivedono ") +
        Math.abs(diff) / 1000 +
        " s di film"
      : "";

    $("#film-name").innerHTML = project.Film
      ? fileName(baseName(project.Film))
      : "Scegli un film";
    $("#film-detail").textContent = project.Film
      ? project.Film.startsWith("linked/")
        ? "File originale collegato da questo PC"
        : project.Film.startsWith("import/")
          ? "File importato nella sala"
          : "File della sala"
      : stationAccess.local
        ? "Apri il file originale da questo PC o scegli dalle cartelle della sala."
        : "Carica un film dal tuo dispositivo o scegli dalle cartelle della sala.";
    $("#pick-film").innerHTML =
      icon("folder") + (project.Film ? "Cambia film" : "Scegli il film");
    $("#duration-info").textContent = draft.length
      ? "Durata del film · " + duration(draft.length)
      : project.Film
        ? "Il film riprenderà dal punto scelto."
        : "La durata apparirà dopo la scelta del film.";
    $("#cut-detail").textContent = project.CutMillis
      ? "Stacco a " +
        duration(project.Cut) +
        "," +
        String(project.CutMillis).padStart(3, "0")
      : "";
    timeFields($("#cut"), project.Cut, true, "Punto di stacco", (n) => {
      project.CutMillis = 0;
      $("#cut-detail").textContent = "";
      project.Cut = n;
      $("#resume-info").textContent =
        project.ResumeAtMS == null
          ? ""
          : "Ripresa a " + precise(project.ResumeAtMS);
      persist();
    });
  }
  paint();
  $("#find-scene").onclick = () =>
    findScene(project, (ms) => {
      project.Cut = Math.floor(ms / 1000);
      project.CutMillis = ms % 1000;
      persist();
      paint();
    });
  $("#pick-film").onclick = (e) =>
    action(e.currentTarget, async () => {
      notice("");
      const entry = await chooseProjectFile("video", "Scegli il film");
      if (!entry) return;
      const previous = project.Film;
      project.Film = entry.Path;
      if (previous !== entry.Path) {
        delete project.AudioTrack;
        delete project.Subtitle;
        delete project.ResumeAtMS;
      }
      draft.length = 0;
      if (
        !project.Name ||
        (project.DraftStep && project.Name === "Proiezione senza titolo") ||
        project.Name === baseName(previous).replace(/\.[^.]+$/, "")
      ) {
        project.Name = entry.Name.replace(/\.[^.]+$/, "");
        name.value = project.Name;
      }
      persist();
      paint();
      probing = true;
      $("#next").disabled = true;
      $("#duration-info").textContent = "Lettura della durata…";
      try {
        const length = await api(
          "duration?path=" + encodeURIComponent(entry.Path),
        );
        draft.length = length.seconds;
        if (
          !previous ||
          project.Cut * 1000 + (project.CutMillis || 0) >= length.milliseconds
        ) {
          const mid = Math.max(1, Math.round(length.milliseconds / 2));
          project.Cut = Math.floor(mid / 1000);
          project.CutMillis = mid % 1000;
        }
        persist();
        paint();
      } catch (e) {
        $("#duration-info").textContent = "Durata non disponibile";
        notice(e.message, true);
      } finally {
        probing = false;
        $("#next").disabled = false;
      }
    });
  function validFilm() {
    if (probing) return false;
    if (!project.Film) {
      toast("Scegli il film da proiettare.", {
        type:"error", label:"Apri libreria", run:() => $("#pick-film").click(),
      });
      return false;
    }
    if (!project.Name.trim()) {
      fieldError(name, "Inserisci il titolo della proiezione.");
      return false;
    }
    if (timedBreak(project) &&
        ((project.Cut <= 0 && !project.CutMillis) ||
          project.Cut > 86400 ||
          (draft.length && project.Cut >= draft.length))) {
      fieldError($("#cut input"), "Scegli uno stacco dopo l’inizio e prima della fine del film.");
      return false;
    }
    return true;
  }
  for (const link of document.querySelectorAll(".stepper a:not([aria-current])"))
    link.onclick = event => {
      if (!$("#wizard-form").reportValidity() || !validFilm()) event.preventDefault();
    };
  nextForm(async () => {
    if (!validFilm()) return;
    if (!(await approveSkip())) return;
    persist();
    location.assign("/prepara/intervallo");
  });
}
async function approveSkip() {
  const diff = (project.ResumeAtMS ?? cutMS(project)) - cutMS(project);
  if (
    !timedBreak(project) ||
    !(diff > 0) ||
    draft.approved === project.ResumeAtMS + "-" + diff
  )
    return true;
  if (
    !(await confirmAction(
      "Saltare " + diff / 1000 + " secondi?",
      "Alla ripresa il pubblico non vedrà il tratto tra " +
        precise(cutMS(project)) +
        " e " +
        precise(project.ResumeAtMS) +
        ".",
      "Conferma salto",
      "forward",
    ))
  )
    return false;
  draft.approved = project.ResumeAtMS + "-" + diff;
  persist();
  return true;
}
async function reviewPage(data) {
  const occupied = data.live.Protected;
  $("#finish").hidden = occupied;
  if (occupied)
    toast("Diretta in corso. Puoi salvare un’altra proiezione in archivio.", {glyph:"live"});
  function showReport(r) {
    $("#checks").replaceChildren();
    for (const i of r.Items || []) {
      const row = document.createElement("div");
      row.className = "check-result " + i.Severity;
      row.innerHTML =
        icon(
          i.Severity === "ok"
            ? "check"
            : i.Severity === "warning"
              ? "alert"
              : "shield",
        ) +
        "<div><strong>" +
        esc(i.Label) +
        "</strong><small>" +
        esc(i.File ? baseName(i.File) + " · " : "") +
        esc(i.Reason) +
        " " +
        esc(i.Remedy) +
        "</small></div>";
      if (i.Network || (i.Severity === "error" && i.File)) {
        const b = document.createElement("button");
        b.className = "button subtle";
        b.innerHTML = i.Network
          ? icon("copy") + "Copia in sala"
          : icon("folder") + "Sostituisci";
        b.onclick = () =>
          action(b, async () => {
            const entry = i.Network
              ? await api("assets", { Action: "copy", File: i.File })
              : await chooseProjectFile(
                  i.File.match(/\.(png|jpe?g|bmp|webp)$/i) ? "image" : "video",
                  "Sostituisci contenuto",
                );
            if (!entry) return;
            if (project.Film === i.File && !i.Network) {
              delete project.AudioTrack;
              delete project.Subtitle;
            }
            for (const k of ["Film", "Opening", "Closing", "Loop"])
              if (project[k] === i.File) project[k] = entry.Path;
            for (const v of [
              ...(project.LeadIn || []),
              ...(project.Sequence || []),
              ...(project.LeadOut || []),
            ])
              if (v.File === i.File) v.File = entry.Path;
            persist();
            $("#rundown").innerHTML = runList(project);
            await check();
          });
        row.append(b);
      }
      $("#checks").append(row);
    }
    $("#checks").insertAdjacentHTML(
      "beforeend",
      "<small>Verifica a campione. Non controlla ogni fotogramma.</small>",
    );
  }

  $("#project-name").textContent = project.Name;
  $("#rundown").innerHTML = runList(project);
  async function check() {
    $("#save-only").disabled =
      $("#check").disabled =
      $("#finish").disabled =
        true;
    $("#checks").setAttribute("aria-busy", "true");
    $("#checks").textContent =
      "Controllo dei file, del punto di stacco e dello schermo…";
    try {
      const report = await api("studio/check", { Project: project });
      showReport(report);
      $("#save-only").disabled = $("#finish").disabled = false;
    } catch (e) {
      if (e.report?.Items) showReport(e.report);
      else $("#checks").textContent = "Verifica non completata.";
      toast(e.message, {type:"error", label:"Vedi controllo tecnico",
        run:() => $("#checks").scrollIntoView({block:"center"})});
    } finally {
      $("#checks").setAttribute("aria-busy", "false");
      $("#check").disabled = false;
    }
  }
  $("#check").onclick = check;
  for (const b of [$("#finish"), $("#save-only")])
    b.onclick = (e) =>
      action(e.currentTarget, async () => {
        if (!(await approveSkip())) return;
        const only = b.id === "save-only";
        await api("studio/save", {
          ArchiveOnly: only,
          Project: project,
          Base: draft.base,
          DraftID: draft.id,
        });
        finishDraft(draft);
        afterNavigation(only ? "Proiezione salvata in archivio." : "Proiezione salvata e selezionata.");
        location.assign(only ? "/progetti" : "/diretta");
      });
  await check();
}
boot(async (data) => {
  const view = document.body.dataset.view;

  $("#wizard-form")?.removeAttribute("inert");
  const fresh = new URLSearchParams(location.search).has("nuova");
  if (fresh) {
    freshDraft(defaultProject());
    history.replaceState(null, "", location.pathname);
  }
  draft = readDraft();
  if (!draft?.p) {
    freshDraft(
      data.project.Film ? data.project : defaultProject(),
      data.project.Film ? data.revision : "",
    );
    draft = readDraft();
  }
  project = draft.p;
  project.Cards ??= {};
  const saveDraft = $("#save-draft");
  const copyDraft = !!project.ID && !project.DraftStep;
  saveDraft.hidden = false;
  if (copyDraft) saveDraft.innerHTML = icon("copy") + "Salva copia in bozza";
  saveDraft.onclick = (e) =>
    action(e.currentTarget, async () => {
      const form = $("#wizard-form") || $("#finish").parentElement;
      form.inert = true;
      try {
        await api("studio/draft", {
          Project: copyDraft ? { ...project, ID: "" } : project,
          DraftID: draft.id,
          Base: copyDraft ? "" : draft.base,
          Step: view,
        });
        finishDraft(draft);
        afterNavigation("Bozza salvata.");
        location.assign("/progetti");
      } finally {
        form.inert = false;
      }
    });
  if (
    view !== "film" &&
    (!project.Film ||
      !project.Name.trim() ||
      (timedBreak(project) && project.Cut <= 0 && !project.CutMillis))
  ) {
    location.replace("/prepara/film");
    return;
  }
  if (view === "film") await filmPage();
  else if (view === "interval")
    intervalPage(project, data.appearance.Room, persist, nextForm);
  else await reviewPage(data);
});
