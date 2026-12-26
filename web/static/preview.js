import { $, api, duration, modal, icon, baseName, fileName } from "./core.js";
import { previewFrames } from "./preview-frames.js";

const stamp = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  return (
    duration(Math.floor(ms / 1000)) + "," + String(ms % 1000).padStart(3, "0")
  );
};

export function findScene(project, setCut, resume = false) {
  const dialog = modal(
    resume ? "Scegli il punto di ripresa" : "Trova la scena nel film",
    `
    <div class="scene-deck">
      <div class="scene-source">${icon("film")}${fileName(baseName(project.Film))}</div>
      <div class="scene-screen"><video id="film-preview" playsinline preload="auto"></video><div id="scrub-still" hidden aria-hidden="true"><canvas></canvas><span></span></div><span id="scene-wait" hidden>Caricamento…</span><span id="audition-state" hidden>Prova dello stacco</span></div>
      <div class="edit-console">
        <div class="scene-readout"><button type="button" class="scene-play" id="scene-play" aria-label="Riproduci" title="Riproduci (spazio)" disabled>${icon("play")}</button><div class="clock-pair"><button id="time-entry" type="button" aria-label="Vai a un tempo preciso" title="Inserisci un tempo preciso" disabled><output id="scene-time" aria-live="off">00:00,000</output>${icon("edit")}</button><span> / </span><span id="scene-total" aria-label="Durata">—</span></div><button type="button" class="scene-sound" id="scene-audio" aria-label="Silenzia" title="Silenzia" disabled>${icon("volume")}</button></div>
        <form id="time-jump" hidden><label for="jump-value">Vai al tempo <small>hh:mm:ss,mmm</small></label><div><input id="jump-value" aria-describedby="jump-error" autocomplete="off" spellcheck="false"><button aria-label="Vai al tempo inserito" title="Vai">${icon("check")}</button><button type="button" id="cancel-jump" aria-label="Annulla">${icon("close")}</button></div><small id="jump-error" role="status"></small></form>
        <div class="scrub-area"><div id="hover-frame" hidden aria-hidden="true"><canvas width="192" height="108"></canvas><span></span></div><input id="scene-scrub" type="range" min="0" max="1" step=".001" value="0" aria-label="Posizione nel film" disabled></div>
        <div id="scene-ruler" aria-hidden="true"></div>
        <div class="scene-navigation"><div class="scale-choice" role="group" aria-label="Scala temporale"><button type="button" id="full-range" aria-pressed="true" disabled>Film intero</button><button type="button" id="zoom-range" aria-pressed="false" disabled>${icon("target")}Zoom 10 s</button></div><button type="button" id="midpoint" class="scene-mid" disabled>${icon("target")}Metà esatta</button></div>
      </div>
    </div>
    <div class="cut-controls"><div class="fine-position"><span class="cut-label">${resume ? "Regola la ripresa" : "Regola lo stacco"}</span><div class="nudge-group" role="group" aria-label="Sposta il punto di stacco"><button type="button" id="earlier" disabled>−1 s</button><button type="button" id="fine-earlier" disabled>−0,1 s</button><button type="button" id="fine-later" disabled>+0,1 s</button><button type="button" id="later" disabled>+1 s</button></div></div><button type="button" id="audition" class="button" disabled>${icon("test")}Prova gli ultimi 3 s</button></div>
    <p id="preview-status" class="dialog-status" role="status">Apertura del film…</p>
    <div class="scene-commit"><button type="button" class="button primary" id="use-frame" disabled>${icon("check")}${resume ? "Riprendi da qui" : "Usa questo punto"}</button></div>`,
  );
  const video = $("#film-preview"),
    play = $("#scene-play"),
    scrub = $("#scene-scrub"),
    audio = $("#scene-audio");
  const status = $("#preview-status"),
    mid = $("#midpoint"),
    use = $("#use-frame"),
    time = $("#scene-time"),
    wait = $("#scene-wait");
  const earlier = $("#earlier"),
    later = $("#later");
  const url = "/api/studio/clip?path=" + encodeURIComponent(project.Film);
  let current = resume
      ? project.ResumeAtMS / 1000
      : project.Cut + (project.CutMillis || 0) / 1000,
    length = 0,
    frames,
    zoom = false,
    auditionEnd = null;
  let playable = false,
    closed = false,
    dragging = false,
    continueAfter = false,
    queued = null;
  const still = $("#scrub-still"),
    stillCanvas = still.querySelector("canvas");
  let inputFrame,
    lastInput = 0,
    seekTimer,
    frameID,
    waitTimer,
    lastPaint = 0;

  function sync() {
    const value = stamp(current);
    time.textContent = value;
    scrub.setAttribute("aria-valuetext", value);
    const cut = auditionEnd ?? current;
    use.disabled = (!resume && cut < 0.001) || cut >= length;
    earlier.disabled = !length || current <= 0;
    later.disabled = !length || current >= length - 0.001;
    mid.disabled = !length;
    $("#fine-earlier").disabled = earlier.disabled;
    $("#fine-later").disabled = later.disabled;
    $("#audition").disabled = !playable || cut < 0.001;
    if (zoom && (current < Number(scrub.min) || current > Number(scrub.max)))
      setRange();
    scrub.value = current;
    const percent =
      ((current - Number(scrub.min)) /
        (Number(scrub.max) - Number(scrub.min))) *
      100;
    scrub.style.setProperty(
      "--played",
      Math.max(0, Math.min(100, percent || 0)) + "%",
    );
    if (play.dataset.paused !== String(video.paused)) {
      play.dataset.paused = String(video.paused);
      const label = video.paused ? "Riproduci" : "Pausa";
      play.innerHTML = icon(video.paused ? "play" : "pause");
      play.setAttribute("aria-label", label);
      play.title = label + " (spazio)";
    }
  }
  function setRange() {
    const start = zoom ? Math.max(0, Math.min(length - 10, current - 5)) : 0;
    const end = zoom ? Math.min(length, start + 10) : length;
    scrub.min = start;
    scrub.max = end;
    scrub.value = current;
    $("#full-range").setAttribute("aria-pressed", String(!zoom));
    $("#zoom-range").setAttribute("aria-pressed", String(zoom));
    $("#zoom-range").disabled = length <= 10;
    $("#full-range").disabled = !length;
    $("#scene-ruler").replaceChildren(
      ...[0, 0.25, 0.5, 0.75, 1].map((f) => {
        const mark = document.createElement("span");
        mark.textContent = zoom
          ? stamp(start + f * (end - start)).slice(0, -2)
          : duration(Math.floor(start + f * (end - start)));
        return mark;
      }),
    );
    frames?.hide();
  }
  function cancelAudition() {
    auditionEnd = null;
    $("#audition-state").hidden = true;
    $("#audition").setAttribute("aria-pressed", "false");
  }
  function stopAtCut() {
    const at = auditionEnd;
    if (at === null) return;
    cancelAudition();
    jump(at);
  }
  function waitIndicator(on) {
    clearTimeout(waitTimer);
    if (on)
      waitTimer = setTimeout(() => {
        if (!closed) wait.hidden = false;
      }, 250);
    else wait.hidden = true;
  }
  function animate(now) {
    if (closed || video.paused) return;
    if (
      auditionEnd !== null &&
      !video.seeking &&
      !queued &&
      video.currentTime >= auditionEnd
    ) {
      stopAtCut();
      return;
    }
    if (!video.seeking && !queued && !dragging && now - lastPaint >= 55) {
      current = video.currentTime;
      sync();
      lastPaint = now;
    }
    frameID = requestAnimationFrame(animate);
  }
  function startPlayback() {
    if (!playable || closed) return;
    video.play().catch((e) => {
      if (!closed && e.name !== "AbortError") {
        stopAtCut();
        status.textContent = "Impossibile riprodurre questo film nel browser.";
      }
    });
  }
  function flush() {
    clearTimeout(seekTimer);
    if (closed || !playable || video.seeking) return;
    if (!queued) {
      if (!dragging) still.hidden = true;
      if (continueAfter && !dragging) {
        continueAfter = false;
        startPlayback();
      } else frames?.wake();
      return;
    }
    const delay = queued.approx ? 90 - (performance.now() - lastInput) : 0;
    if (delay > 0) {
      seekTimer = setTimeout(flush, delay);
      return;
    }
    const { at, approx } = queued;
    queued = null;
    if (Math.abs(video.currentTime - at) > 0.0005) {
      if (approx && typeof video.fastSeek === "function") video.fastSeek(at);
      else video.currentTime = at;
    }
    if (!video.seeking) flush();
  }
  function position(t, approx = false) {
    current = Math.max(0, Math.min(t, length - 0.001));
    if (playable) queued = { at: current, approx };
    lastInput = performance.now();
    // Render once per display frame and decode only the latest target in that frame.
    if (inputFrame) return;
    inputFrame = requestAnimationFrame(() => {
      inputFrame = 0;
      if (dragging) {
        const frame = frames?.nearest(current);
        if (frame && Math.abs(frame.time - current) <= 0.25) {
          stillCanvas.width = frame.canvas.width;
          stillCanvas.height = frame.canvas.height;
          stillCanvas.getContext("2d").drawImage(frame.canvas, 0, 0);
          still.querySelector("span").textContent =
            "Anteprima · " + stamp(frame.time);
          still.hidden = false;
        } else still.hidden = true;
      }
      sync();
      flush();
    });
  }
  function jump(t) {
    cancelAudition();
    continueAfter = false;
    video.pause();
    position(t);
  }
  function ready(seconds) {
    length = seconds;
    $("#time-entry").disabled = false;
    $("#scene-total").textContent = duration(Math.floor(length));
    setRange();
    scrub.disabled = false;
    jump(current);
  }
  video.onloadedmetadata = () => {
    if (!(Number.isFinite(video.duration) && video.duration > 0))
      return fallback();
    playable = true;
    ready(video.duration);
    audio.disabled = play.disabled = false;
    status.textContent = "";
    frames = previewFrames(url, length, stamp);
  };
  async function fallback() {
    if (closed) return;
    cancelAudition();
    playable = false;
    frames?.close();
    frames = null;
    queued = null;
    continueAfter = false;
    waitIndicator(false);
    still.hidden = true;
    audio.disabled = play.disabled = true;
    status.textContent =
      "Il browser non visualizza questo formato. Puoi scegliere il tempo di stacco e provarlo in sala.";
    try {
      const result = await api(
        "duration?path=" + encodeURIComponent(project.Film),
      );
      if (!closed) ready(result.milliseconds / 1000);
    } catch {
      if (!closed) status.textContent += " Durata non disponibile.";
    }
  }
  video.onerror = fallback;
  video.onseeking = video.onwaiting = () => waitIndicator(true);
  video.onseeked = () => {
    waitIndicator(false);
    flush();
  };
  video.oncanplay = () => waitIndicator(false);
  video.onplaying = () => {
    waitIndicator(false);
    cancelAnimationFrame(frameID);
    frameID = requestAnimationFrame(animate);
    sync();
  };
  video.onpause = () => {
    cancelAnimationFrame(frameID);
    sync();
    frames?.wake();
  };
  video.onended = () => {
    if (auditionEnd !== null) {
      stopAtCut();
      return;
    }
    current = length;
    sync();
    frames?.wake();
  };
  play.onclick = () => {
    if (auditionEnd !== null) {
      stopAtCut();
      return;
    }
    if (!video.paused) {
      current = video.currentTime;
      continueAfter = false;
      video.pause();
      sync();
    } else if (video.seeking || queued) {
      continueAfter = true;
      flush();
    } else startPlayback();
  };
  audio.onclick = () => {
    video.muted = !video.muted;
    audio.innerHTML = icon(video.muted ? "mute" : "volume");
    const label = video.muted ? "Attiva audio" : "Silenzia";
    audio.title = label;
    audio.setAttribute("aria-label", label);
  };
  $("#full-range").onclick = () => {
    zoom = false;
    setRange();
    sync();
  };
  $("#zoom-range").onclick = () => {
    zoom = true;
    setRange();
    sync();
  };
  $("#fine-earlier").onclick = () => jump(current - 0.1);
  $("#fine-later").onclick = () => jump(current + 0.1);
  $("#audition").onclick = () => {
    if (auditionEnd !== null) {
      stopAtCut();
      return;
    }
    const end = current;
    video.pause();
    auditionEnd = end;
    $("#audition-state").hidden = false;
    $("#audition").setAttribute("aria-pressed", "true");
    continueAfter = true;
    position(Math.max(0, end - 3));
  };
  video.onclick = () => {
    if (playable) play.click();
  };
  function keys(e) {
    if (e.target.closest("#time-jump")) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeTimeEntry();
      }
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey || !length) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      jump(current + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 0.1));
    } else if (e.code === "Space" && !e.target.closest("button")) {
      e.preventDefault();
      if (!e.repeat && playable) play.click();
    }
  }
  dialog.addEventListener("keydown", keys);
  const timeForm = $("#time-jump"),
    timeInput = $("#jump-value");
  function closeTimeEntry() {
    timeForm.hidden = true;
    $("#time-entry").focus({ preventScroll: true });
  }
  $("#time-entry").onclick = () => {
    if (auditionEnd !== null) stopAtCut();
    else {
      continueAfter = false;
      video.pause();
    }
    timeInput.value = stamp(current);
    timeInput.removeAttribute("aria-invalid");
    $("#jump-error").textContent = "";
    timeForm.hidden = false;
    timeInput.focus();
    timeInput.select();
  };
  $("#cancel-jump").onclick = closeTimeEntry;
  timeForm.onsubmit = (e) => {
    e.preventDefault();
    const m = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(
      timeInput.value.trim(),
    );
    const at = m
      ? Number(m[1] || 0) * 3600 +
        Number(m[2]) * 60 +
        Number(m[3]) +
        Number("0." + (m[4] || 0))
      : NaN;
    if (!Number.isFinite(at) || (m[1] && Number(m[2]) >= 60) || at >= length) {
      timeInput.setAttribute("aria-invalid", "true");
      $("#jump-error").textContent =
        "Inserisci un tempo del film, per esempio 01:24,500.";
      return;
    }
    jump(at);
    closeTimeEntry();
  };
  scrub.onpointerdown = (e) => {
    cancelAudition();
    dragging = true;
    continueAfter = !video.paused;
    video.pause();
    if (scrub.setPointerCapture) scrub.setPointerCapture(e.pointerId);
  };
  scrub.oninput = () => {
    if (!dragging) {
      cancelAudition();
      continueAfter = false;
      video.pause();
    }
    position(Number(scrub.value), dragging);
  };
  function finishDrag() {
    if (!dragging) return;
    dragging = false;
    position(Number(scrub.value));
    frames?.wake();
  }
  scrub.onpointerup =
    scrub.onpointercancel =
    scrub.onlostpointercapture =
      finishDrag;
  mid.onclick = () => jump(length / 2);
  earlier.onclick = () => jump(current - 1);
  later.onclick = () => jump(current + 1);
  use.onclick = () => {
    setCut(
      Math.round(
        (auditionEnd !== null
          ? auditionEnd
          : !video.paused && !queued && !video.seeking
            ? video.currentTime
            : current) * 1000,
      ),
    );
    dialog.close();
  };
  dialog.addEventListener(
    "close",
    () => {
      closed = true;
      dialog.removeEventListener("keydown", keys);
      clearTimeout(seekTimer);
      clearTimeout(waitTimer);
      cancelAnimationFrame(frameID);
      cancelAnimationFrame(inputFrame);
      frames?.close();
      video.onloadedmetadata =
        video.onerror =
        video.onseeking =
        video.onwaiting =
        video.onseeked =
        video.oncanplay =
        video.onplaying =
        video.onpause =
        video.onended =
          null;
      video.pause();
      video.removeAttribute("src");
      video.load();
    },
    { once: true },
  );
  video.src = url;
}
