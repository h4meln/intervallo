import {
  $,
  esc,
  icon,
  boot,
  api,
  action,
  active,
  duration,
  intervalDuration,
  freshDraft,
  storeDraft,
  readDraft,
  forgetProjectDraft,
  confirmAction,
  notice,
  afterNavigation,
} from "./core.js";
import { picture } from "./branding.js";
boot(async (data) => {
  const list = await api("studio/library"),
    host = $("#projects");
  async function edit(p, duplicate) {
    const record = await api("studio/project?id=" + encodeURIComponent(p.ID));
    if (record.project.DraftEmptySequence) record.project.Sequence = [];
    if (duplicate) {
      record.project.ID = "";
      delete record.project.DraftStep;
      record.project.Name = ("Copia di " + record.project.Name).slice(0, 120);
      record.revision = "";
    }
    const saved = !duplicate && readDraft(p.ID);
    if (
      saved &&
      saved.base === record.revision &&
      (await confirmAction(
        "Continuare le modifiche locali?",
        p.Name + " ha una bozza su questo dispositivo.",
        "Continua bozza",
        "edit",
        { cancelLabel: "Apri versione salvata" },
      ))
    )
      storeDraft(saved);
    else freshDraft(record.project, record.revision);
    location.assign(
      "/prepara/" +
        ({ interval: "intervallo", review: "verifica" }[
          record.project.DraftStep
        ] || "film"),
    );
  }
  async function removeProject(p) {
    const record = await api("studio/project?id=" + encodeURIComponent(p.ID));
    const draft = Boolean(record.project.DraftStep);
    if (draft !== Boolean(p.DraftStep))
      throw new Error("La scheda è cambiata. Riapri l’archivio.");
    const confirmed = await confirmAction(
      draft ? "Eliminare la bozza?" : "Eliminare la proiezione?",
      draft
        ? "La preparazione salvata verrà rimossa dall’archivio."
        : "La scaletta e il punto di stacco verranno eliminati dall’archivio. Il film e i contenuti dell’intervallo resteranno nelle cartelle della sala.",
      draft ? "Elimina bozza" : "Elimina proiezione",
      "trash",
      { project: record.project },
    );
    if (!confirmed) return;
    await api("studio/delete", { ID: p.ID, Base: record.revision });
    forgetProjectDraft(p.ID);
    list.splice(
      list.findIndex((item) => item.ID === p.ID),
      1,
    );
    data = await api("status");
    $("#search-label").hidden = list.length < 2;
    if (list.length < 2) $("#search").value = "";
    draw();
    const message = draft ? "Bozza eliminata." : "Proiezione eliminata.";
    if (list.length) notice(message);
    else afterNavigation(message);
  }
  function draw() {
    host.replaceChildren();
    if (!list.length) {
      location.replace(
        readDraft()?.p?.ID ? "/prepara/film?nuova=1" : "/prepara/film",
      );
      return;
    }
    const search = $("#search").value.trim().toLocaleLowerCase();
    const matches = list.filter((p) =>
      p.Name.toLocaleLowerCase().includes(search),
    );
    if (!matches.length) {
      host.innerHTML =
        '<p class="panel wide">Nessuna proiezione corrisponde alla ricerca.</p>';
      return;
    }
    for (const p of matches) {
      if (p.DraftStep) {
        const card = document.createElement("article");
        card.className = "library-card draft-card";
        const step = {
          film: "1 · Film e stacco",
          interval: "2 · Intervallo",
          review: "3 · Verifica",
        }[p.DraftStep];
        card.innerHTML = `<div class="archive-cover" aria-hidden="true"></div><span class="eyebrow">Bozza</span><h2><button class="open-project" aria-label="Riprendi la preparazione di ${esc(p.Name)}">${esc(p.Name)}</button></h2><p>${esc(step)}</p><div class="actions"><button type="button" class="button">${icon("edit")}Riprendi bozza</button><button type="button" class="button danger-quiet" data-delete>${icon("trash")}Elimina</button></div>`;
        picture(card.querySelector(".archive-cover"), p.Cover);
        for (const b of card.querySelectorAll("button:not([data-delete])")) {
          b.onclick = () => action(b, () => edit(p, false));
        }
        const remove = card.querySelector("[data-delete]");
        remove.onclick = () => action(remove, () => removeProject(p));
        host.append(card);
        continue;
      }
      const selected =
        p.ID === data.project.ID &&
        JSON.stringify(p) === JSON.stringify(data.project);
      const card = document.createElement("article");
      card.className = "library-card" + (selected ? " active" : "");
      card.innerHTML =
        '<div class="archive-cover" aria-hidden="true"></div><span class="eyebrow">' +
        (selected ? "Selezionata" : "Salvata") +
        '</span><h2><button class="open-project" aria-label="Apri il telecomando di ' +
        esc(p.Name) +
        '">' +
        esc(p.Name) +
        "</button></h2><p>" +
        (p.BreakMode === "none"
          ? "Film senza intervallo"
          : (p.BreakMode === "manual"
              ? "Su comando"
              : "Stacco " + duration(p.Cut)) +
            " · Pausa " +
            duration(intervalDuration(p))) +
        '</p><div class="actions"><button class="button"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#edit"></use></svg>Modifica</button><button class="button subtle"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#copy"></use></svg>Duplica</button><button class="button danger-quiet" data-delete><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#trash"></use></svg>Elimina</button></div>';
      picture(card.querySelector(".archive-cover"), p.Cover);
      const [open, change, copy, remove] = card.querySelectorAll("button");
      open.disabled = active(data.state) && !selected;
      change.disabled = selected && data.live.Protected;
      open.onclick = () =>
        action(open, async () => {
          if (!selected) {
            if (
              !(await confirmAction(
                "Seleziona per la sala",
                p.Name +
                  " diventerà la proiezione selezionata in " +
                  data.appearance.Room +
                  ".",
                "Seleziona per la sala",
                "check",
              ))
            )
              return;
            await api("studio/select", { ID: p.ID });
          }
          location.assign("/diretta");
        });
      change.onclick = () => action(change, () => edit(p, false));
      copy.onclick = () => action(copy, () => edit(p, true));
      remove.disabled = selected && active(data.state);
      remove.onclick = () => action(remove, () => removeProject(p));
      host.append(card);
    }
  }
  $("#search").oninput = draw;
  $("#search-label").hidden = list.length < 2;
  draw();
});
