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

import { pickFile } from "./media.js";
import { picture } from "./branding.js";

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
boot((data) => {
  const a = structuredClone(data.appearance);
  const choices = $("#icona-sala");
  choices.querySelector('input[value="' + a.RoomIcon + '"]').checked = true;
  choices.onchange = (event) => {
    a.RoomIcon = event.target.value;
    appearance(a);
  };
  function cover() {
    picture($("#cover-preview"), a.Cover || "");
    $("#reset-cover").disabled = !a.Cover;
  }
  $("#choose-cover").onclick = (e) =>
    action(e.currentTarget, async () => {
      const file = await pickFile("image", "Scegli la copertina della sala");
      if (file) {
        a.Cover = file.Path;
        cover();
      }
    });
  $("#reset-cover").onclick = () => {
    a.Cover = "";
    cover();
  };
  cover();
  function preview() {
    const view = $("#layout-preview");
    view.innerHTML =
      a.Widgets.filter((w) => w.Visible)
        .map(
          (w) =>
            '<div class="layout-mini ' +
            (w.Size === "wide" ? "wide" : "") +
            '">' +
            icon(
              { show: "film", sequence: "list", connection: "network" }[w.Key],
            ) +
            "<strong>" +
            esc(w.Title || widgetNames[w.Key]) +
            "</strong></div>",
        )
        .join("") ||
      "<p>La panoramica mostrerà solo la proiezione in copertina.</p>";
    $("#mini-room").textContent = a.Room || "La tua sala";
  }
  for (const key of ["Room", "Theme", "Accent", "Density"]) {
    const field = $("#" + key.toLowerCase());
    field.value = a[key];
    field.oninput = () => {
      a[key] = field.value;
      appearance(a);
      preview();
    };
  }
  let dragged = "";
  function reorder(from, to) {
    if (from < 0 || to < 0 || from === to) return;
    const [widget] = a.Widgets.splice(from, 1);
    a.Widgets.splice(to, 0, widget);
    draw();
  }
  function draw() {
    $("#widget-editor").replaceChildren(
      ...a.Widgets.map((w, i) => {
        const row = document.createElement("div");
        row.className = "widget-row";
        row.dataset.key = w.Key;
        const name = widgetNames[w.Key];
        row.innerHTML =
          '<div class="widget-settings"><label class="show-widget"><input type="checkbox" ' +
          (w.Visible ? "checked" : "") +
          ">" +
          name +
          '</label><label class="alias">Titolo del riquadro<input maxlength="48" placeholder="' +
          esc(name) +
          '" value="' +
          esc(w.Title || "") +
          '"></label></div><select aria-label="Larghezza ' +
          name +
          '"><option value="normal">Mezza riga</option><option value="wide">Riga intera</option></select><div class="button-row-end"><button type="button" class="icon-btn" aria-label="Sposta ' +
          name +
          ' prima">↑</button><button type="button" class="icon-btn" aria-label="Sposta ' +
          name +
          ' dopo">↓</button><span class="grip" draggable="true" title="Trascina per riordinare" aria-hidden="true">⠿</span></div>';
        const size = row.querySelector("select");
        size.value = w.Size;
        size.onchange = () => {
          w.Size = size.value;
          preview();
        };
        row.querySelector("input[type=checkbox]").onchange = (e) => {
          w.Visible = e.target.checked;
          preview();
        };
        row.querySelector(".alias input").oninput = (e) => {
          w.Title = e.target.value;
          preview();
        };
        const [up, down] = row.querySelectorAll("button");
        up.disabled = i === 0;
        down.disabled = i === a.Widgets.length - 1;
        up.onclick = () => reorder(i, i - 1);
        down.onclick = () => reorder(i, i + 1);
        row.querySelector(".grip").ondragstart = (e) => {
          dragged = w.Key;
          e.dataTransfer.setData("text/plain", w.Key);
          e.dataTransfer.effectAllowed = "move";
        };
        row.ondragover = (e) => {
          if (dragged) e.preventDefault();
        };
        row.ondrop = (e) => {
          if (!dragged) return;
          e.preventDefault();
          reorder(
            a.Widgets.findIndex((x) => x.Key === dragged),
            i,
          );
          dragged = "";
        };
        row.ondragend = () => (dragged = "");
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
