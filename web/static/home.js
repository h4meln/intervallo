import {
  $,
  api,
  boot,
  active,
  phases,
  readDraft,
  watch,
  notice,
} from "./core.js";
import { picture } from "./branding.js";
import { tiles } from "./dashboard.js";
import { grip, reorderList } from "./reorder.js";
import { editSequence, moveSegment } from "./plan.js";
boot((initial, access) => {
  if (access.local)
    setInterval(async () => {
      try {
        const a = await api("access");
        if (JSON.stringify(a.urls) !== JSON.stringify(access.urls)) {
          access.urls = a.urls;
          previous = "";
        }
      } catch {}
    }, 5000);
  let previous,
    saving = false;
  function render(data) {
    const signature = JSON.stringify([
      data.revision,
      data.interrupted?.SessionID,
      data.state.Phase,
      data.state.Rehearsal,
      data.state.SegmentIndex,
      data.state.Paused,
      data.appearance,
    ]);
    if (saving || signature === previous) return;
    previous = signature;
    picture($(".hero"), data.project.Cover || "");
    const p = data.project,
      has = Boolean(p.Film),
      playing = active(data.state);
    const draft = readDraft();
    $("#hero-state").textContent = playing
      ? data.state.Rehearsal
        ? "Prova in sala"
        : "In proiezione"
      : has
        ? "Proiezione selezionata"
        : "Preparazione";
    $("#hero-title").textContent = "Prepara la tua prima proiezione.";
    $("#hero-sub").textContent =
      "Scegli il film e decidi quando fare intervallo.";
    $("#hero-action").href = "/prepara/film";
    if (playing || has) {
      $("#hero-title").textContent = playing
        ? data.state.Rehearsal
          ? "Prova dello stacco in corso."
          : "Proiezione in corso."
        : p.Name;
      $("#hero-sub").textContent = playing
        ? (data.state.Paused ? "Film in pausa" : phases[data.state.Phase]) +
          " · Apri il telecomando per controllare la sala."
        : "Proiezione selezionata. Puoi provare lo stacco o avviare il film dal telecomando.";
      $("#hero-action").href = "/diretta";
    } else if (draft?.p?.Film) {
      $("#hero-title").textContent = "Riprendi la preparazione.";
      $("#hero-sub").textContent =
        draft.p.Name || "La tua bozza è pronta su questo dispositivo.";
    }
    if (data.interrupted) {
      $("#hero-title").textContent =
        "Recupera " + data.interrupted.Project.Name;
      $("#hero-sub").textContent =
        "Sessione interrotta · " +
        phases[data.interrupted.State.Phase] +
        " · Apri il telecomando per scegliere come riprendere.";
      $("#hero-action").href = "/diretta";
    }
    const widgets = $("#widgets");
    widgets.innerHTML = tiles(data, access, { grip });
    const list = widgets.querySelector("[data-widget=sequence] .rundown");
    if (list && !playing && list.querySelector(".drag-grip")) {
      reorderList(list, "[data-order]", async (from, to, keyboard) => {
        if (saving) return;
        saving = true;
        list.inert = true;
        const plan = structuredClone(p);
        editSequence(plan);
        try {
          const timed = moveSegment(plan, from, to);
          await api("studio/save", {
            Project: plan,
            Base: data.revision,
            SelectedOnly: true,
          });
          notice(
            timed
              ? "Ordine salvato. Il contenuto spostato dall’attesa ora dura 5 secondi."
              : "Ordine della scaletta salvato.",
          );
        } catch (e) {
          notice(e.message, true);
        } finally {
          saving = false;
          list.inert = false;
        }
        try {
          previous = "";
          render(await api("status"));
          if (keyboard)
            widgets
              .querySelectorAll("[data-order]")
              [to]?.querySelector(".drag-grip")
              ?.focus({ preventScroll: true });
        } catch (e) {
          notice(e.message, true);
        }
      });
    }
  }
  render(initial);
  watch(render);
});
