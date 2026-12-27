// The PC checks GitHub once for all tabs. The operator decides when to download.
export function monitorUpdates(api, toast, dismissToast) {
  const panel = document.getElementById("aggiornamenti");
  const check = document.getElementById("check-updates");
  const card = document.getElementById("update-card");
  const note = document.getElementById("update-note");
  const info = document.getElementById("update-info");
  const download = document.getElementById("download-update");
  const notes = document.getElementById("release-notes");
  const hint = info?.textContent;
  let checking = false;

  function visitPanel() {
    panel.scrollIntoView({ block: "center" });
    panel.focus({ preventScroll: true });
  }
  function showToast(version) {
    if (location.hash === "#aggiornamenti" || document.hidden ||
        document.querySelector("dialog[open], #update-toast") ||
        document.body.dataset.view === "live") return;
    const key = "intervallo-update";
    try {
      if (sessionStorage.getItem(key) === version) return;
      sessionStorage.setItem(key, version);
    } catch {}
    toast("Intervallo " + version + " disponibile", {
      type:"update", key:"update", id:"update-toast", timeout:14000,
      label:"Vedi aggiornamento", href:"/postazione#aggiornamenti",
      run:panel ? visitPanel : undefined,
    });
  }
  function display(release) {
    const {Latest, Available, Problem, CheckedAt, Page, Download} = release;
    card.dataset.status = Problem ? "error" : Available ? "new" : "ready";
    card.querySelector("use").setAttribute("href", "/static/icons.svg#" +
      (Problem ? "alert" : Available ? "download" : "check"));
    download.hidden = !Available || !Download;
    notes.hidden = !Available || !Page;
    if (Download) download.href = Download;
    if (Page) notes.href = Page;
    const checked = CheckedAt ? new Date(CheckedAt).toLocaleString("it-IT", {
      hour:"2-digit", minute:"2-digit", second:"2-digit", day:"numeric", month:"short",
    }) : "";
    note.textContent = Problem || (Available
      ? "Disponibile la versione " + Latest
      : "Nessun aggiornamento disponibile");
    info.textContent = Problem ? "La regia continua a funzionare anche offline."
      : Available
        ? Download ? "A proiezione ferma, spegni la regia e avvia il nuovo eseguibile."
          : "L’eseguibile Windows non è ancora disponibile. Riprova più tardi."
        : "Ultima verifica · " + checked + ". " + hint;
  }
  async function refresh(manual) {
    if (checking || (!manual && !panel && document.hidden)) return;
    checking = true;
    if (check) check.disabled = true;
    if (panel && manual) {
      check.setAttribute("aria-busy","true");
      card.dataset.status = "loading";
      card.querySelector("use").setAttribute("href", "/static/icons.svg#update");
      note.textContent = "Controllo su GitHub…";
      download.hidden = notes.hidden = true;
      info.textContent = hint;
    }
    try {
      const {release, quiet} = await api("updates", {manual});
      if (panel) display(release);
      if (manual) {
        dismissToast("update");
        if (release.Problem) toast(release.Problem, {type:"error"});
        else if (release.Available) toast("Intervallo " + release.Latest + " disponibile", {
          type:"update", label:"Vedi aggiornamento", run:visitPanel,
        });
        else toast("Intervallo è aggiornato.", {type:"success"});
      }
      if (!manual && !quiet && release.Available) showToast(release.Latest);
    } catch {
      const problem = "Verifica non riuscita. Riprova tra poco.";
      if (panel) display({Problem:problem});
      if (manual) toast(problem, {type:"error"});
    } finally {
      checking = false;
      if (check) {
        check.disabled = false;
        check.removeAttribute("aria-busy");
      }
    }
  }
  if (check) {
    check.onclick = () => refresh(true);
    if (location.hash === "#aggiornamenti") requestAnimationFrame(visitPanel);
  }
  refresh(false);
  setInterval(() => {
    if (!document.hidden) refresh(false);
  }, 15 * 60 * 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh(false);
  });
}
