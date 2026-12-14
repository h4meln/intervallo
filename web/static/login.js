import { $, api, action } from "./core.js";
document.body.classList.add("auth-page");
window.chrome?.webview?.postMessage("regia-pronta");
$("#login").onsubmit = (e) => {
  e.preventDefault();
  action(e.submitter, async () => {
    sessionStorage.setItem(
      "intervallo-pin",
      $("#pin").value.trim().toUpperCase(),
    );
    await api("status");
    const next = sessionStorage.getItem("studio-return") || "/";
    sessionStorage.removeItem("studio-return");
    location.replace(
      next.startsWith("/") && !next.startsWith("//") ? next : "/",
    );
  });
};
