import {
  $,
  esc,
  icon,
  boot,
  action,
  active,
  duration,
  intervalDuration,
  widgetNames,
  runList,
  demo,
  phases,
  readDraft,
  watch,
} from "./core.js";
import { picture } from "./branding.js";
boot((initial, access) => {
  let previous;
  function render(data) {
    const signature = JSON.stringify([
      data.revision,
      data.state.Phase,
      data.state.Rehearsal,
      data.state.SegmentIndex,
      data.state.Paused,
      data.appearance,
    ]);
    if (signature === previous) return;
    previous = signature;
    picture($(".hero"), data.appearance.Cover || "");
    const p = data.project,
      has = Boolean(p.Film),
      playing = active(data.state);
    const draft = readDraft();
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
      $("#hero-action").innerHTML = "Apri telecomando " + icon("arrow");
    } else if (draft?.p?.Film) {
      $("#hero-title").textContent = "Riprendi la preparazione.";
      $("#hero-sub").textContent =
        draft.p.Name || "La tua bozza è pronta su questo dispositivo.";
      $("#hero-action").textContent = "Continua la bozza";
    }
    $("#demo").disabled = playing;
    $("#demo").onclick = (e) => action(e.currentTarget, demo);
    const steps =
      '<ol class="mini-steps"><li><b>1</b>Film e stacco</li><li><b>2</b>Intervallo</li><li><b>3</b>Verifica</li></ol>';
    const widgets = {
      show: [
        icon("film"),
        has
          ? "<h3>" +
            esc(p.Name) +
            "</h3><p>Stacco a " +
            duration(p.Cut) +
            " · Pausa di " +
            duration(intervalDuration(p)) +
            '</p><a href="/diretta">Apri proiezione ' +
            icon("arrow") +
            "</a>"
          : "<h3>La prima proiezione</h3>" +
            steps +
            '<a href="/prepara/film">Inizia la preparazione ' +
            icon("arrow") +
            "</a>",
      ],
      sequence: [
        icon("list"),
        has
          ? runList(p, data.state.Phase, data.state.SegmentIndex)
          : '<p>La sequenza comparirà qui dopo il salvataggio del primo film.</p><a href="/progetti">Apri le proiezioni ' +
            icon("arrow") +
            "</a>",
      ],
      connection: [
        icon("network"),
        "<h3>" +
          (access.local
            ? "Porta il telecomando in sala"
            : "Telecomando collegato") +
          "</h3><p>" +
          (access.local
            ? "Usa un secondo computer o un telefono collegato alla stessa rete."
            : "I comandi vengono eseguiti sul PC di proiezione.") +
          '</p><a href="/postazione">' +
          (access.local ? "Indirizzo e PIN" : "Vedi postazione") +
          " " +
          icon("arrow") +
          "</a>",
      ],
    };
    $("#widgets").innerHTML =
      data.appearance.Widgets.filter((w) => w.Visible)
        .map(
          (w) =>
            '<article class="widget ' +
            (w.Size === "wide" ? "wide" : "") +
            '"><div class="widget-head"><span class="eyebrow">' +
            esc(w.Title || widgetNames[w.Key]) +
            '</span><span class="tile-icon">' +
            widgets[w.Key][0] +
            "</span></div>" +
            widgets[w.Key][1] +
            "</article>",
        )
        .join("") ||
      '<a href="/aspetto">Aggiungi riquadri alla panoramica ' +
        icon("arrow") +
        "</a>";
  }
  render(initial);
  watch(render);
});
