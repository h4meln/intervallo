import {
  $,
  esc,
  icon,
  boot,
  api,
  action,
  appearance,
  widgetNames,
} from "./core.js";

import { tiles } from "./dashboard.js";
import { grip, reorderList } from "./reorder.js";

const glyph = { show: "film", sequence: "list", connection: "network" };
const descriptions = {
  show: "Titolo, stacco e durata dell’intervallo",
  sequence: "Ordine dei contenuti in sala",
  connection: "Accesso al telecomando dalla rete locale",
};
const presets = {
  completo: [
    ["show", "wide", true],
    ["sequence", "normal", true],
    ["connection", "normal", true],
  ],
  sala: [
    ["sequence", "wide", true],
    ["show", "normal", true],
    ["connection", "normal", false],
  ],
  essenziale: [
    ["show", "wide", true],
    ["sequence", "normal", false],
    ["connection", "normal", false],
  ],
};
boot((data, access) => {
  const a = structuredClone(data.appearance);
  const choices = $("#icona-sala");
  choices.querySelector('input[value="' + a.RoomIcon + '"]').checked = true;
  choices.onchange = (event) => {
    a.RoomIcon = event.target.value;
    appearance(a);
  };
  function preview() {
    if ($(".layout-proof").open)
      $("#layout-preview").innerHTML = tiles(
        { ...data, appearance: a },
        access,
        { preview: true },
      );
  }
  $(".layout-proof").ontoggle = preview;
  for (const key of ["Room", "Theme", "Accent", "Density"]) {
    const field = $("#" + key.toLowerCase());
    field.value = a[key];
    field.oninput = () => {
      a[key] = field.value;
      appearance(a);
      preview();
    };
  }
  function reorder(from, to) {
    if (from < 0 || to < 0 || from === to) return;
    const [widget] = a.Widgets.splice(from, 1);
    a.Widgets.splice(to, 0, widget);
    draw();
    $("#widget-editor")
      .children[to]?.querySelector(".drag-grip")
      ?.focus({ preventScroll: true });
  }
  function draw() {
    $("#widget-editor").replaceChildren(
      ...a.Widgets.map((w, i) => {
        const row = document.createElement("div");
        row.className = "widget-row";
        row.dataset.key = w.Key;
        const name = widgetNames[w.Key];
        row.innerHTML =
          '<div class="widget-line">' +
          grip(name) +
          '<span class="tile-icon">' +
          icon(glyph[w.Key]) +
          "</span><div><strong>" +
          name +
          "</strong><small>" +
          descriptions[w.Key] +
          '</small></div><label class="show-widget"><input type="checkbox" aria-label="Mostra ' +
          name +
          '" ' +
          (w.Visible ? "checked" : "") +
          '><span>Visibile</span></label></div><div class="widget-fields"><label class="alias">Titolo del riquadro<input maxlength="48" placeholder="' +
          esc(name) +
          '" value="' +
          esc(w.Title || "") +
          '"></label><label>Larghezza<select><option value="normal">Mezza riga</option><option value="wide">Riga intera</option></select></label></div>';
        row.classList.toggle("widget-off", !w.Visible);
        const size = row.querySelector("select");
        size.value = w.Size;
        size.onchange = () => {
          w.Size = size.value;
          preview();
        };
        row.querySelector("input[type=checkbox]").onchange = (e) => {
          w.Visible = e.target.checked;
          row.classList.toggle("widget-off", !w.Visible);
          preview();
        };
        row.querySelector(".alias input").oninput = (e) => {
          w.Title = e.target.value;
          preview();
        };
        return row;
      }),
    );
    preview();
  }
  function preset(key) {
    a.Widgets = presets[key].map(([Key, Size, Visible]) => ({
      Key,
      Size,
      Visible,
      Title: a.Widgets.find((w) => w.Key === Key)?.Title || "",
    }));
    draw();
  }
  reorderList($("#widget-editor"), ".widget-row", reorder);
  draw();
  $("#defaults").onclick = () => preset("completo");
  $("#apply-preset").onclick = () => preset($("#preset").value);
  $("#appearance").onsubmit = (e) => {
    e.preventDefault();
    action(e.submitter, async () => {
      await api("studio/appearance", a);
      location.assign("/");
    });
  };
});
