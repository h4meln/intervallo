import { $, api, icon, modal, imageURL } from "./core.js";
import { pickFile, designCard } from "./media.js";
import { stepper } from "./controls.js";
export async function preview(img, file) {
  try {
    const url = await imageURL(file);
    if (!img.isConnected) {
      URL.revokeObjectURL(url);
      return;
    }
    img.onload = img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  } catch {
    img.alt = "Anteprima non disponibile";
  }
}
async function chooseCountdown(initial = 10) {
  const d = modal(
    "Crea il conto alla rovescia",
    `<div class="leader-preview"><div class="leader-still" aria-hidden="true"><b></b></div><video muted playsinline preload="none" hidden></video></div><form id="leader-form"><div class="leader-duration"><div><h3>Da quale numero parti?</h3><p>Un secondo per numero, fino a 1. Il video può essere riutilizzato nelle tue proiezioni.</p></div><div id="leader-length" class="time-fields"></div></div><p role="status" id="leader-status"></p><div class="form-footer"><button class="button" type="button" id="leader-play">${icon("play")}Anteprima</button><button class="button primary">${icon("check")}Usa conto alla rovescia</button></div></form>`,
  );
  let seconds = initial,
    result = null;
  const video = d.querySelector("video"),
    status = $("#leader-status");
  const still = d.querySelector(".leader-still");
  function resetDial() {
    still.querySelector("b").textContent = String(seconds);
    still.hidden = false;
    video.hidden = true;
  }
  video.onended = resetDial;
  resetDial();
  $("#leader-length").append(
    stepper(
      "Durata del conto alla rovescia",
      seconds,
      1,
      60,
      "Secondi",
      (n) => {
        seconds = n;
        resetDial();
        video.pause();
        video.removeAttribute("src");
        video.load();
        status.textContent = "";
      },
    ),
  );
  function file() {
    return "studio/Conto alla rovescia " + seconds + " s.mp4";
  }
  $("#leader-play").onclick = async () => {
    video.src = "/api/studio/clip?path=" + encodeURIComponent(file());
    try {
      await video.play();
      still.hidden = true;
      video.hidden = false;
      status.textContent = "";
    } catch (error) {
      if (error.name === "AbortError") return;
      resetDial();
      status.textContent = "Anteprima video non disponibile in questo browser.";
    }
  };
  $("#leader-form").onsubmit = (e) => {
    e.preventDefault();
    result = file();
    d.close();
  };
  await new Promise((resolve) =>
    d.addEventListener("close", resolve, { once: true }),
  );
  video.pause();
  video.removeAttribute("src");
  video.load();
  return result;
}
export async function addSource({
  current,
  room,
  last,
  source: choice,
  kind: filter,
  acceptFolder = false,
} = {}) {
  let kind = "image",
    file,
    settings;
  if (choice === "countdown") {
    kind = "video";
    file = await chooseCountdown(
      Number(current?.File?.match(/Conto alla rovescia (\d+) s/)?.[1]) || 10,
    );
    if (!file) return null;
  } else if (typeof choice === "string" && choice.startsWith("studio/")) {
    file = choice;
    if (file.endsWith(".mp4")) kind = "video";
  } else if (choice === "design" || typeof choice === "object") {
    const result = await designCard(
      last ? "Closing" : "Opening",
      typeof choice === "object" ? choice : current?.Design,
      room,
    );
    if (!result) return null;
    file = result.entry.Path;
    settings = result.design;
  } else {
    const entry = await pickFile(
      filter || "media",
      acceptFolder ? "Scegli un file o una cartella" : filter === "image" ? "Scegli un’immagine" : filter === "video" ? "Scegli un video" : "Scegli un file",
      acceptFolder,
    );
    if (!entry) return null;
    if (entry.Kind === "folder") return entry;
    kind = entry.Kind;
    file = entry.Path;
  }
  await api("assets", { Action: "include", File: file, Design: settings });
  return { File: file, Kind: kind, Design: settings, Available: true };
}
