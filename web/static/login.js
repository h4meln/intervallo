import { $, api, action, notice } from "./core.js";
document.body.classList.add("auth-page");
window.chrome?.webview?.postMessage("regia-pronta");

function enter() {
  const next = new URL(
    sessionStorage.getItem("studio-return") || "/diretta",
    location.origin,
  );
  sessionStorage.removeItem("studio-return");
  location.replace(
    next.origin === location.origin && next.pathname !== "/accesso"
      ? next
      : "/diretta",
  );
}

api("access")
  .then((access) => {
    if (access.paired) enter();
  })
  .catch((error) => notice(error.message, true));
$("#login").onsubmit = (e) => {
  e.preventDefault();
  action(e.submitter, async () => {
    await api(
      "pair",
      {},
      { headers: { "X-Pin": $("#pin").value.trim().toUpperCase() } },
    );
    sessionStorage.removeItem("intervallo-pin");
    enter();
  });
};
