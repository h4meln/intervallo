import { $, boot, api, action, appearance, afterNavigation } from "./core.js";
boot((data) => {
  const a = structuredClone(data.appearance);
  const choices = $("#icona-sala");
  choices.querySelector('input[value="' + a.RoomIcon + '"]').checked = true;
  choices.onchange = (event) => {
    a.RoomIcon = event.target.value;
    appearance(a);
  };
  $("#room").value = a.Room;
  $("#room").oninput = (e) => {
    a.Room = e.target.value;
    appearance(a);
  };
  for (const key of ["Theme", "Accent", "Density"]) {
    const name = key.toLowerCase();
    for (const input of document.querySelectorAll(
      'input[name="' + name + '"]',
    )) {
      input.checked = input.value === a[key];
      input.onchange = () => {
        a[key] = input.value;
        appearance(a);
      };
    }
  }
  $("#appearance").onsubmit = (e) => {
    e.preventDefault();
    action(e.submitter, async () => {
      await api("studio/appearance", a);
      afterNavigation("Personalizzazione salvata.");
      location.assign("/");
    });
  };
});
