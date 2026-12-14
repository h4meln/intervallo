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
  forgetProjectDraft,
  confirmAction,
  notice,
  demo,
} from "./core.js";
import { picture } from "./branding.js";
boot(async (data) => {
  const list = await api("studio/library"),
    host = $("#projects");
  async function edit(p, duplicate) {
    const record = await api("studio/project?id=" + encodeURIComponent(p.ID));
    if (duplicate) {
      record.project.ID = "";
      record.project.Name = ("Copia di " + record.project.Name).slice(0, 120);
      record.revision = "";
    }
    freshDraft(record.project, record.revision);
    location.assign("/prepara/film");
  }
  function draw() {
    host.replaceChildren();
    if (!list.length) {
      host.innerHTML =
        '<section class="panel empty"><span class="tile-icon">' +
        icon("archive") +
        '</span><h2>Il tuo archivio è pronto</h2><p>Qui ritroverai le proiezioni salvate. Per familiarizzare con i comandi puoi aprire la demo inclusa.</p><button class="button" id="demo"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#test"></use></svg>Esplora la demo</button></section>';
      $("#demo").onclick = (e) => action(e.currentTarget, demo);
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
      const selected = p.ID === data.project.ID;
      const card = document.createElement("article");
      card.className = "library-card" + (selected ? " active" : "");
      card.innerHTML =
        '<div class="archive-cover" aria-hidden="true"></div><span class="eyebrow">' +
        (selected ? "Selezionata" : "Salvata") +
        '</span><h2><button class="open-project" aria-label="Apri il telecomando di ' +
        esc(p.Name) +
        '">' +
        esc(p.Name) +
        "</button></h2><p>Stacco " +
        duration(p.Cut) +
        " · Pausa " +
        duration(intervalDuration(p)) +
        '</p><div class="actions"><button class="button"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#edit"></use></svg>Modifica</button><button class="button subtle"><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#copy"></use></svg>Duplica</button><button class="button danger-quiet" data-delete><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#trash"></use></svg>Elimina</button></div>';
      picture(card.querySelector(".archive-cover"), p.Cover);
      const [open, change, copy, remove] = card.querySelectorAll("button");
      open.disabled = active(data.state) && !selected;
      change.disabled = copy.disabled = active(data.state);
      open.onclick = () =>
        action(open, async () => {
          if (!selected) await api("studio/select", { ID: p.ID });
          location.assign("/diretta");
        });
      change.onclick = () => action(change, () => edit(p, false));
      copy.onclick = () => action(copy, () => edit(p, true));
      remove.disabled = selected && active(data.state);
      remove.onclick = () =>
        action(remove, async () => {
          const record = await api(
            "studio/project?id=" + encodeURIComponent(p.ID),
          );
          if (
            !(await confirmAction(
              "Eliminare la proiezione?",
              "La scaletta e il punto di stacco verranno eliminati dall’archivio. Il film e i contenuti dell’intervallo resteranno nelle cartelle della sala.",
              "Elimina proiezione",
              "trash",
              { project: record.project },
            ))
          )
            return;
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
          notice("Proiezione eliminata.");
        });
      host.append(card);
    }
  }
  $("#search").oninput = draw;
  $("#search-label").hidden = list.length < 2;
  draw();
});
