import {
  $,
  icon,
  boot,
  api,
  action,
  active,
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
  runList,
} from "./core.js";
import { picture } from "./branding.js";
import { findScene } from "./preview.js";
import { pickFile } from "./media.js";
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
      "Tempo programmato · " + duration(intervalDuration(project));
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
  function paintCover() {
    picture($(".film-source"), project.Cover);
    picture($("#cover-preview"), project.Cover || "");
    $("#reset-cover").disabled = !project.Cover;
  }
  $("#choose-cover").onclick = (e) =>
    action(e.currentTarget, async () => {
      const file = await pickFile(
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
    $("#find-scene").hidden = !project.Film;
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
      const entry = await pickFile("video", "Scegli il film");
      if (!entry) return;
      const previous = project.Film;
      project.Film = entry.Path;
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
        $("#duration-info").textContent = e.message;
      } finally {
        probing = false;
        $("#next").disabled = false;
      }
    });
  nextForm(async () => {
    if (probing) return;
    if (!project.Film) throw new Error("Scegli il film da proiettare.");
    if (
      !project.Name.trim() ||
      (project.Cut <= 0 && !project.CutMillis) ||
      project.Cut > 86400 ||
      (draft.length && project.Cut >= draft.length)
    )
      throw new Error(
        "Scegli uno stacco dopo l’inizio e prima della fine del film.",
      );
    persist();
    location.assign("/prepara/intervallo");
  });
}
async function reviewPage() {
  $("#project-name").textContent = project.Name;
  $("#rundown").innerHTML = runList(project);
  async function check() {
    $("#check").disabled = $("#finish").disabled = true;
    $("#checks").textContent =
      "Controllo dei file, del punto di stacco e dello schermo…";
    try {
      const { length } = await api("studio/check", { Project: project });
      $("#checks").innerHTML =
        '<ul class="checklist">' +
        [
          "Film leggibile · " + duration(length),
          "Cartelli e contenuti disponibili",
          "Punto di stacco valido",
          "Schermo di proiezione disponibile",
        ]
          .map((t) => "<li>" + icon("check") + t + "</li>")
          .join("") +
        "</ul>";
      $("#finish").disabled = false;
    } catch (e) {
      $("#checks").textContent = e.message;
    } finally {
      $("#check").disabled = false;
    }
  }
  $("#check").onclick = check;
  $("#finish").onclick = (e) =>
    action(e.currentTarget, async () => {
      await api("studio/save", {
        Project: project,
        Base: draft.base,
        DraftID: draft.id,
      });
      finishDraft(draft);
      location.assign("/diretta");
    });
  await check();
}
boot(async (data) => {
  const view = document.body.dataset.view;
  if (active(data.state)) {
    notice("La proiezione è in corso. Apri il telecomando per controllarla.");
    $("#wizard-form")?.setAttribute("inert", "");
    $("#finish")?.setAttribute("disabled", "");
    return;
  }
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
  saveDraft.hidden = !!project.ID && !project.DraftStep;
  saveDraft.onclick = (e) =>
    action(e.currentTarget, async () => {
      const form = $("#wizard-form") || $("#finish").parentElement;
      form.inert = true;
      try {
        await api("studio/draft", {
          Project: project,
          DraftID: draft.id,
          Base: draft.base,
          Step: view,
        });
        finishDraft(draft);
        location.assign("/progetti");
      } finally {
        form.inert = false;
      }
    });
  if (
    view !== "film" &&
    (!project.Film ||
      !project.Name.trim() ||
      (project.Cut <= 0 && !project.CutMillis))
  ) {
    location.replace("/prepara/film");
    return;
  }
  if (view === "film") await filmPage();
  else if (view === "interval")
    intervalPage(project, data.appearance.Room, persist, nextForm);
  else await reviewPage();
});
