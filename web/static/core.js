import { createToasts } from "./toasts.js";
import { manualStep, stepLabel, playsOnce } from "./plan.js";
import { picture } from "./branding.js";
import { enhanceSelects } from "./select.js";

export const $ = (selector) => document.querySelector(selector);
export const all = (selector) => [...document.querySelectorAll(selector)];
export const baseName = (key) =>
  (key || "").split("/").filter(Boolean).pop() || "";
export const esc = (text) =>
  String(text ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
export const fileName = (name) =>
  '<file-name title="' +
  esc(name) +
  '"><span>' +
  esc(name) +
  "</span></file-name>";
const nameSizes = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const element = target.closest("file-name");
    if (!element?.firstElementChild) continue;
    const distance = Math.max(
      0,
      element.firstElementChild.offsetWidth - element.clientWidth,
    );
    element.style.setProperty("--travel", -distance + "px");
    element.style.setProperty("--sweep", 4 + distance / 25 + "s");
    element.toggleAttribute("overflowing", distance > 1);
    if (distance > 1 && !element.closest("a,button")) element.tabIndex = 0;
    else element.removeAttribute("tabindex");
  }
});
customElements.define(
  "file-name",
  class extends HTMLElement {
    connectedCallback() {
      nameSizes.observe(this);
      if (this.firstElementChild) nameSizes.observe(this.firstElementChild);
    }
    disconnectedCallback() {
      nameSizes.unobserve(this);
      if (this.firstElementChild) nameSizes.unobserve(this.firstElementChild);
    }
  },
);
export const icon = (name) =>
  '<svg class="icon" aria-hidden="true"><use href="/static/icons.svg#' +
  name +
  '"></use></svg>';
export const duration = (sec) => {
  const value = Math.max(0, Number(sec) || 0);
  const parts = [Math.floor(value / 60) % 60, value % 60].map((n) =>
    String(n).padStart(2, "0"),
  );
  if (value >= 3600) parts.unshift(String(Math.floor(value / 3600)));
  return parts.join(":");
};
export const defaultProject = () => ({
  ID: "",
  Name: "",
  Film: "",
  Cut: 60,
  Opening: "studio/Intervallo.jpg",
  Closing: "studio/Ripresa.jpg",
  Loop: "",
  OpeningSeconds: 5,
  LoopSeconds: 300,
  ResumeSeconds: 0,
  Cards: {},
});
export const active = (state) =>
  !["idle", "done", "error"].includes(state.Phase);
export const pin = () => sessionStorage.getItem("intervallo-pin") || "";
export const widgetNames = {
  show: "Proiezione selezionata",
  sequence: "Sequenza",
  connection: "Collegamento remoto",
};
export const phases = {
  idle: "Pronto",
  lead: "Prima del film",
  outro: "Dopo il film",
  segment: "Intervallo",
  holding: "In attesa della ripresa",
  first: "Prima parte",
  opening: "Cartello di apertura",
  loop: "Intervallo",
  closing: "Cartello di ripresa",
  second: "Seconda parte",
  done: "Proiezione terminata",
  error: "Proiezione interrotta",
};
const feedback = createToasts(icon);
export const { toast, dismissToast, fieldError, afterNavigation } = feedback;
export function notice(text, error = false) {
  toast(text, { type: error ? "error" : "success" });
}
class ConnectionError extends Error {}

export async function api(path, body, options = {}) {
  const init = { cache: "no-store", ...options, headers: { "X-Pin": pin(), ...options.headers } };
  if (body !== undefined) {
    init.method = "POST";
    Object.assign(init.headers, {
      "Content-Type": "application/json",
      "X-Intervallo": "1",
    });
    init.body = JSON.stringify(body);
  }
  if (
    !init.signal &&
    (path === "status" || path === "access") &&
    typeof AbortSignal.timeout === "function"
  )
    init.signal = AbortSignal.timeout(10000);
  let response;
  try {
    response = await fetch("/api/" + path, init);
  } catch (e) {
    if (options.signal?.aborted) throw e;
    throw new ConnectionError(
      "Regia non raggiungibile. Verifica che Intervallo sia aperto sul PC di proiezione e che i dispositivi siano collegati alla stessa rete.",
    );
  }
  if (response.status === 401 && location.pathname !== "/accesso") {
    sessionStorage.setItem(
      "studio-return",
      location.pathname + location.search,
    );
    location.replace("/accesso");
  }
  const value = await response
    .json()
    .catch(() => ({ error: "Il server non ha completato la richiesta." }));
  if (!response.ok)
    throw Object.assign(new Error(value.error || "Richiesta non riuscita."), {
      report: value,
    });
  return value;
}
export async function action(button, work) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    await work();
  } catch (e) {
    notice(e.message, true);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}
export function appearance(a) {
  if (!a) return;
  for (const key of ["Theme", "Accent", "Density"])
    document.documentElement.dataset[key.toLowerCase()] = a[key];
  const src = "/static/sale/" + a.RoomIcon + ".png";
  for (const el of all("[data-room-icon]")) {
    if (el.getAttribute("src") !== src) el.src = src;
  }
  const favicon = $('link[rel="icon"]');
  if (favicon.getAttribute("href") !== src) favicon.href = src;
  all("[data-room]").forEach((el) => (el.textContent = a.Room));
}
export function markNav() {
  const key = document.body.dataset.nav;
  const item = $('#navigation [data-nav="' + key + '"]');
  item?.setAttribute("aria-current", "page");
  const menu = $("#menu"),
    veil = $("#veil");
  function toggle(on) {
    document.body.classList.toggle("nav-open", on);
    menu.setAttribute("aria-expanded", on);
    veil.hidden = !on;
    $(".surface").inert = on;
    if (on)
      $(
        document.body.classList.contains("remote-room")
          ? '#navigation [data-nav="rooms"]'
          : "#navigation a",
      ).focus();
    else menu.focus();
  }
  matchMedia("(max-width:760px)").addEventListener("change", () => {
    if (document.body.classList.contains("nav-open")) toggle(false);
  });
  $("#sidebar").addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || !document.body.classList.contains("nav-open"))
      return;
    const links = all("#sidebar a").filter(
      (link) => link.getClientRects().length,
    );
    const edge = e.shiftKey ? links[0] : links.at(-1);
    if (document.activeElement === edge) {
      e.preventDefault();
      (e.shiftKey ? links.at(-1) : links[0]).focus();
    }
  });
  menu.onclick = () => toggle(!document.body.classList.contains("nav-open"));
  veil.onclick = () => toggle(false);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.body.classList.contains("nav-open"))
      toggle(false);
  });
}
export let stationAccess = null;
export async function boot(render) {
  markNav();
  await connect(render);
}
async function initialState() {
  for (const delay of [0, 500, 1300, 2500]) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      return await Promise.all([api("access"), api("status")]);
    } catch (e) {
      if (!(e instanceof ConnectionError) || delay === 2500) throw e;
      toast("Collegamento alla regia in corso…", {glyph:"network"});
    }
  }
}
async function connect(render) {
  try {
    const [access, data] = await initialState();
    notice("");
    appearance(data.appearance);
    stationAccess = access;
    if (!access.local && access.paired)
      setInterval(() => api("access").catch(() => {}), 24 * 60 * 60 * 1000);
    try {
      localStorage.setItem(
        "studio-appearance",
        JSON.stringify({
          theme: data.appearance.Theme,
          accent: data.appearance.Accent,
          density: data.appearance.Density,
        }),
      );
    } catch {}
    feedback.showPending();
    if (data.recovery) toast(data.recovery, {type:"warning", key:"recovery", timeout:0});
    $("#side-role").textContent = access.local
      ? "PC di proiezione"
      : "Dispositivo associato";
    if (access.local) {
      document.addEventListener("keydown", async (e) => {
        const cmd = { F8: "pause", F9: "play", F10: "black" }[e.key];
        if (
          !cmd ||
          e.repeat ||
          e.altKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.target.closest(
            "input,textarea,select,[contenteditable=true],dialog",
          ) ||
          location.search.includes("room=")
        )
          return;
        e.preventDefault();
        try {
          const { live: s } = await api("status");
          if (s.Protected && !s.Finishing) await api("control", commandFor(s, cmd));
        } catch (e) {
          notice(e.message, true);
        }
      });
    }
    await render(data, access);
    enhanceSelects();
    const ready = () => window.chrome?.webview?.postMessage("regia-pronta");
    ready();
    if (access.local) {
      if (document.body.dataset.view !== "rooms") monitorInvites();
      import("./updates.js")
        .then(({ monitorUpdates }) => monitorUpdates(api, toast, dismissToast))
        .catch(() => {});
    }
    window.addEventListener("pageshow", (event) => {
      if (event.persisted) ready();
    });
  } catch (e) {
    dismissToast();
    toast(e.message, {
      type:"error", key:"startup", timeout:0,
      label:e instanceof ConnectionError ? "Ricollega regia" : "Riprova",
      run:() => location.reload(),
    });
  }
}
// The local operator can review an invitation from any page. The projection
// and paired browsers never poll this loopback-only endpoint.
function monitorInvites() {
  let key = "", busy = false;
  async function check() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const {request} = await api("rooms/incoming", undefined, {signal:AbortSignal.timeout(3000)});
      const next = request ? "room-invite-" + request.ID : "";
      if (next === key) return;
      if (key) dismissToast(key);
      key = next;
      if (request) toast(request.Name + " chiede di collegarsi\n" +
        (request.Role === "control" ? "Visualizzazione e comandi" : "Solo visualizzazione"), {
          key, glyph:"network", label:"Vedi richiesta", href:"/sale", timeout:0,
        });
    } catch {
      // The room connection indicators already handle unreachable servers.
    } finally {busy = false;}
  }
  check();
  setInterval(check, 2000);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("pageshow", e => {
    if (!e.persisted) return;
    if (key) dismissToast(key);
    key = "";
    check();
  });
}
export function modal(title, html) {
  const dialog = $("#dialog");
  dialog.classList.remove("confirmation");
  dialog.removeAttribute("aria-describedby");
  $("#dialog-title").textContent = title;
  $("#dialog-body").innerHTML = html;
  $("#dismiss").disabled = false;
  $("#dismiss").onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
  return dialog;
}
const draftKey = "studio-draft";
export function storeDraft(draft) {
  const text = JSON.stringify(draft);
  sessionStorage.setItem(draftKey, text);
  try {
    localStorage.setItem(draftKey, text);
    localStorage.setItem(draftKey + ":" + (draft.p.ID || draft.id), text);
  } catch {}
}
export function freshDraft(p, base = "") {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const id = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
  storeDraft({ id, p: structuredClone(p), base, length: 0 });
}
export function readDraft(id) {
  try {
    if (id) return JSON.parse(localStorage.getItem(draftKey + ":" + id));
    return JSON.parse(
      sessionStorage.getItem(draftKey) || localStorage.getItem(draftKey),
    );
  } catch {
    return null;
  }
}
export function finishDraft(draft) {
  sessionStorage.removeItem(draftKey);
  try {
    localStorage.removeItem(draftKey + ":" + (draft.p.ID || draft.id));
    const saved = JSON.parse(localStorage.getItem(draftKey));
    if (saved?.id === draft.id) localStorage.removeItem(draftKey);
  } catch {}
}
export function forgetProjectDraft(projectID) {
  for (const storage of ["sessionStorage", "localStorage"]) {
    try {
      const saved = JSON.parse(window[storage].getItem(draftKey));
      window[storage].removeItem(draftKey + ":" + projectID);
      if (saved?.p?.ID === projectID) window[storage].removeItem(draftKey);
    } catch {}
  }
}
export function precise(ms) {
  return (
    duration(Math.floor(ms / 1000)) +
    (ms % 1000 ? "," + String(ms % 1000).padStart(3, "0") : "")
  );
}
export const cutMS = (p) => p.Cut * 1000 + (p.CutMillis || 0);
export const timedBreak = (p) => !["none", "manual"].includes(p.BreakMode);
export function intervalDuration(p) {
  if (p.BreakMode === "none") return 0;
  return p.Sequence
    ? p.Sequence.reduce((sum, s, i) => {
        const last = i === p.Sequence.length - 1;
        return (
          sum +
          (manualStep(p, s, last)
            ? (s.MinWait || 0) +
              (playsOnce(p, s, last) ? s.NaturalSeconds || s.Seconds : 0)
            : s.Seconds)
        );
      }, 0)
    : p.OpeningSeconds + p.LoopSeconds + p.ResumeSeconds;
}
export function runList(p, phase = "", index = -1, handle) {
  const steps = [
    [
      "first",
      "film",
      "Prima parte",
      baseName(p.Film),
      timedBreak(p) ? "fino a " + precise(cutMS(p)) : "Su comando",
    ],
    [
      "opening",
      "image",
      "Cartello di apertura",
      baseName(p.Opening),
      duration(p.OpeningSeconds),
    ],
    [
      "loop",
      p.Loop ? "film" : "clock",
      "Pausa",
      p.Loop ? baseName(p.Loop) : "Resta il cartello di apertura",
      duration(p.LoopSeconds),
    ],
    [
      "closing",
      "image",
      "Cartello di ripresa",
      baseName(p.Closing),
      p.ResumeSeconds ? duration(p.ResumeSeconds) : "Al comando",
    ],
    [
      "second",
      "play",
      "Seconda parte",
      "Ripresa del film",
      timedBreak(p)
        ? "da " + precise(p.ResumeAtMS ?? cutMS(p))
        : "Dallo stacco",
    ],
  ];
  if (Array.isArray(p.Sequence)) {
    const rows = p.Sequence.map((s, i) => [
      "item-" + i,
      s.Kind === "video" ? "film" : "image",
      s.File?.startsWith("studio/Conto alla rovescia")
        ? "Conto alla rovescia"
        : s.Kind === "video"
          ? "Video in loop"
          : "Cartello",
      baseName(s.File),
      stepLabel(p, s, i === p.Sequence.length - 1, duration),
    ]);
    steps.splice(1, 3, ...rows);
    if (phase === "segment" || phase === "holding") phase = "item-" + index;
  }
  if (p.BreakMode === "none") {
    steps.splice(1);
    steps[0][2] = "Film intero";
    steps[0][4] = "Senza pausa";
  }
  const before = (p.LeadIn || []).map((s, i) => [
    "lead-" + i,
    s.Kind === "video" ? "film" : "image",
    s.Kind === "video" ? "Video prima del film" : "Cartello prima del film",
    baseName(s.File),
    stepLabel(p, s, false, duration),
  ]);
  const after = (p.LeadOut || []).map((s, i) => [
    "outro-" + i,
    s.Kind === "video" ? "film" : "image",
    s.Kind === "video" ? "Video dopo il film" : "Cartello dopo il film",
    baseName(s.File),
    stepLabel(p, s, false, duration),
  ]);
  if (phase === "lead" || phase === "outro") phase += "-" + index;
  return (
    '<ol class="rundown' +
    (handle ? " sortable" : "") +
    '">' +
    [...before, ...steps, ...after]
      .map(([key, glyph, title, file, time]) => {
        const media = key.startsWith("item-") || key.startsWith("lead-") || key.startsWith("outro-");
        const order = handle && (media || key === "first" || key === "second") ? " data-order" : "";
        const grip = handle
          ? media
            ? handle(file || title)
            : '<span aria-hidden="true"></span>'
          : "";
        return (
          '<li class="' +
          (phase === key ? "current" : "") +
          '"' +
          order +
          (handle && media ? " data-segment" : "") +
          ">" +
          grip +
          '<span class="tile-icon">' +
          icon(glyph) +
          "</span><div><strong>" +
          title +
          "</strong><small>" +
          fileName(file) +
          '</small></div><span class="duration">' +
          time +
          "</span></li>"
        );
      })
      .join("") +
    "</ol>"
  );
}
export async function demo() {
  await api("studio/demo", {});
  location.assign("/diretta");
}
export function watch(refresh) {
  let pending = false, offline = false;
  const tick = async () => {
    if (pending || document.hidden) return;
    pending = true;
    try {
      const data = await api("status");
      appearance(data.appearance);
      refresh(data);
      if (offline) {
        offline = false;
        dismissToast("connection");
      }
    } catch (e) {
      if (!offline) toast(e.message, {key:"connection", type:"error", glyph:"unlink", timeout:0});
      offline = true;
    } finally {
      pending = false;
    }
  };
  let timer = setInterval(tick, 850);
  window.addEventListener("pagehide", () => clearInterval(timer));
  window.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    clearInterval(timer);
    timer = setInterval(tick, 850);
    tick();
  });
}
export async function imageURL(path) {
  const r = await fetch("/api/studio/image?path=" + encodeURIComponent(path), {
    headers: { "X-Pin": pin() },
  });
  if (!r.ok) throw new Error("Anteprima non disponibile.");
  return URL.createObjectURL(await r.blob());
}
export async function confirmAction(
  title,
  text,
  label,
  symbol,
  { project, cancelLabel = "Annulla" } = {},
) {
  const subject = project
    ? `<div class="confirm-project" id="confirm-project">
    <span class="confirm-cover" aria-hidden="true"></span>
    <div><strong>${esc(project.Name)}</strong><small>${fileName(baseName(project.Film))}</small></div>
  </div>`
    : "";
  const d = modal(
    title,
    `${subject}<p id="confirm-message">${esc(text)}</p>
    <div class="confirm-actions">
      <button type="button" class="button" id="no">${icon("back")}${esc(cancelLabel)}</button>
      <button type="button" class="button" id="yes">${icon(symbol)}${esc(label)}</button>
    </div>`,
  );
  d.classList.add("confirmation");
  d.setAttribute(
    "aria-describedby",
    project ? "confirm-project confirm-message" : "confirm-message",
  );
  $("#dialog-title").insertAdjacentHTML(
    "afterbegin",
    '<span class="confirm-emblem">' + icon(symbol) + "</span>",
  );
  if (project) picture(d.querySelector(".confirm-cover"), project.Cover);
  $("#no").focus({ preventScroll: true });
  return new Promise((resolve) => {
    let confirmed = false;
    $("#no").onclick = () => d.close();
    $("#yes").onclick = () => {
      confirmed = true;
      d.close();
    };
    d.addEventListener("close", () => resolve(confirmed), { once: true });
  });
}
export function commandFor(s, Command) {
  return {
    Command,
    CommandID: Array.from(crypto.getRandomValues(new Uint32Array(4)), (x) =>
      x.toString(16),
    ).join("-"),
    Version: s.Version,
    RoomID: s.RoomID,
    SessionID: s.SessionID,
    Phase: s.state.Phase,
    SegmentIndex: s.state.SegmentIndex,
    Revision: s.Revision,
    ProjectID: s.project.ID,
    Expires: s.Timestamp + 15000,
  };
}
