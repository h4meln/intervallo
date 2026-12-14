import { $, boot, action, active, demo } from "./core.js";
boot((data) => {
  const b = $("#demo-guide");
  b.disabled = active(data.state);
  b.onclick = () => action(b, demo);
});
