import {
  active,
  baseName,
  duration,
  esc,
  icon,
  intervalDuration,
  runList,
  widgetNames,
} from "./core.js";
import { editSequence } from "./plan.js";

const glyph = { show: "film", sequence: "list", connection: "network" };
export function tiles(data, access, { preview = false, grip } = {}) {
  const p = data.project,
    has = Boolean(p.Film),
    playing = active(data.state);
  const link = (url, name, symbol) =>
    preview
      ? ""
      : '<a class="tile-link" href="' +
        url +
        '">' +
        icon(symbol) +
        esc(name) +
        "</a>";
  function show() {
    if (!has)
      return (
        "<h3>Prepara il primo film</h3><p>Scegli il film, componi l’intervallo e verifica la proiezione.</p>" +
        link("/prepara/film", "Inizia la preparazione", "plus")
      );
    return (
      "<h3>" +
      esc(p.Name) +
      '</h3><p class="file-caption">' +
      icon("film") +
      esc(baseName(p.Film)) +
      '</p><dl class="show-stats"><div><dt>Stacco del film</dt><dd>' +
      duration(p.Cut) +
      "</dd></div><div><dt>Intervallo programmato</dt><dd>" +
      duration(intervalDuration(p)) +
      "</dd></div></dl>" +
      link("/diretta", "Apri telecomando", "live")
    );
  }
  function sequence() {
    if (!has)
      return (
        "<p>La prima e la seconda parte del film racchiuderanno i contenuti del tuo intervallo.</p>" +
        link("/progetti", "Apri le proiezioni", "archive")
      );
    const plan = structuredClone(p);
    if (!playing) editSequence(plan);
    const editable = !playing && !preview && plan.Sequence?.length > 1;
    return (
      (editable
        ? '<p class="tile-hint">Trascina i contenuti dell’intervallo per cambiare l’ordine.</p>'
        : "") +
      runList(
        plan,
        data.state.Phase,
        data.state.SegmentIndex,
        editable ? grip : null,
      )
    );
  }
  function connection() {
    if (!access.local)
      return (
        "<h3>Telecomando associato</h3><p>Puoi controllare la proiezione da questo dispositivo.</p>" +
        link("/diretta", "Apri telecomando", "live")
      );
    const url = access.urls?.[0];
    if (!url)
      return (
        "<h3>Collega il PC alla rete</h3><p>Il QR comparirà quando la sala avrà un indirizzo di rete locale.</p>" +
        link("/postazione", "Apri postazione", "network")
      );
    return (
      '<div class="quick-pair"><img alt="QR per aprire il telecomando" width="136" height="136" src="/api/studio/qr?address=' +
      encodeURIComponent(url) +
      '"><div><h3>Apri sul telefono</h3><p>Inquadra il QR dalla rete della sala.</p><small>PIN di associazione</small><strong class="pair-pin">' +
      esc(access.pin) +
      "</strong></div></div>" +
      link("/postazione", "Indirizzi e dispositivi", "network")
    );
  }
  const contents = { show, sequence, connection };
  return (
    data.appearance.Widgets.filter((w) => w.Visible)
      .map(
        (w) =>
          '<article data-widget="' +
          w.Key +
          '" class="widget ' +
          (w.Size === "wide" ? "wide" : "") +
          '"><div class="widget-head"><span class="tile-icon">' +
          icon(glyph[w.Key]) +
          "</span><h2>" +
          esc(w.Title || widgetNames[w.Key]) +
          "</h2></div>" +
          contents[w.Key]() +
          "</article>",
      )
      .join("") ||
    (preview
      ? "<p>Tutti i riquadri sono nascosti.</p>"
      : link("/aspetto", "Aggiungi riquadri", "sliders"))
  );
}
