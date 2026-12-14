import { $, boot, api, action, appearance } from "./core.js";
boot((data) => {
  const a = structuredClone(data.appearance);
  const choices = $("#icona-sala");
  choices.querySelector('input[value="' + a.RoomIcon + '"]').checked = true;
  choices.onchange = (event) => {
    a.RoomIcon = event.target.value;
    appearance(a);
  };
  for (const key of ["Room", "Theme", "Accent", "Density"]) {
    const field = $("#" + key.toLowerCase());
    field.value = a[key];
    field.oninput = () => {
      a[key] = field.value;
      appearance(a);
    };
  }
  $("#appearance").onsubmit = (e) => {
    e.preventDefault();
    action(e.submitter, async () => {
      await api("studio/appearance", a);
      location.assign("/");
    });
  };
});
