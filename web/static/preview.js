import { $, api, duration, modal, icon } from "./core.js";
import { previewFrames } from "./preview-frames.js";

const stamp = (t) => {
  const ms = Math.max(0, Math.round(t * 1000));
  return (
    duration(Math.floor(ms / 1000)) + "," + String(ms % 1000).padStart(3, "0")
  );
};

export function findScene(project, setCut) {
  const dialog = modal(
    "Trova la scena nel film",
    `
    <div class="scene-deck"><div class="scene-screen"><video id="film-preview" playsinline preload="auto"></video><div id="scrub-still" hidden aria-hidden="true"><canvas></canvas><span></span></div><span id="scene-wait" hidden>Caricamento…</span><output id="scene-time">00:00,000</output></div>
    <div class="scene-transport"><button type="button" class="button" id="scene-play" disabled><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#play"></use></svg>Riproduci</button><div class="scrub-area"><div id="hover-frame" hidden aria-hidden="true"><canvas width="192" height="108"></canvas><span></span></div><input id="scene-scrub" type="range" min="0" max="1" step=".001" value="0" aria-label="Posizione nel film" disabled></div><button type="button" class="button" id="scene-audio" disabled><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#mute"></use></svg>Silenzia</button></div></div>
    <div id="filmstrip" aria-label="Anteprime delle scene"></div><p id="preview-status" class="dialog-status" role="status">Apertura del film…</p>
    <div class="scene-tools"><div class="actions"><button type="button" class="button" id="earlier" disabled><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#rewind"></use></svg>−1 s</button><button type="button" class="button" id="later" disabled><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#forward"></use></svg>+1 s</button><button type="button" class="button" id="midpoint" disabled><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#target"></use></svg>Metà esatta</button></div><button type="button" class="button primary" id="use-frame" disabled><svg class="icon" aria-hidden="true"><use href="/static/icons.svg#check"></use></svg>Usa questo punto</button></div>`,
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
  let current = project.Cut + (project.CutMillis || 0) / 1000,
    length = 0,
    frames;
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
    scrub.value = current;
    scrub.setAttribute("aria-valuetext", value);
    use.disabled = current < 0.001 || current >= length;
    earlier.disabled = !length || current <= 0;
    later.disabled = !length || current >= length - 0.001;
    mid.disabled = !length;
    if (play.dataset.paused !== String(video.paused)) {
      play.dataset.paused = String(video.paused);
      play.innerHTML = video.paused ? icon("play") + "Riproduci" : icon("pause") + "Pausa";
    }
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
    if (!video.seeking && !queued && !dragging && now - lastPaint >= 70) {
      current = video.currentTime;
      sync();
      lastPaint = now;
    }
    frameID = requestAnimationFrame(animate);
  }
  function startPlayback() {
    if (!playable || closed) return;
    video.play().catch((e) => {
      if (!closed && e.name !== "AbortError")
        status.textContent = "Impossibile riprodurre questo film nel browser.";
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
        if (frame && Math.abs(frame.time - current) <= 12) {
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
    continueAfter = false;
    video.pause();
    position(t);
  }
  function ready(seconds) {
    length = seconds;
    scrub.max = length;
    scrub.disabled = false;
    jump(current);
  }
  video.onloadedmetadata = () => {
    if (!(Number.isFinite(video.duration) && video.duration > 0))
      return fallback();
    playable = true;
    ready(video.duration);
    audio.disabled = play.disabled = false;
    status.textContent =
      "Durata " + stamp(length) + " · Scegli una miniatura o scorri il film.";
    frames = previewFrames(
      url,
      length,
      jump,
      () => !video.paused || dragging || video.seeking || !!queued,
      stamp,
    );
  };
  async function fallback() {
    if (closed) return;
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
    current = length;
    sync();
    frames?.wake();
  };
  play.onclick = () => {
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
    audio.innerHTML = video.muted ? icon("volume") + "Attiva audio" : icon("mute") + "Silenzia";
  };
  scrub.onpointerdown = (e) => {
    dragging = true;
    continueAfter = !video.paused;
    video.pause();
    if (scrub.setPointerCapture) scrub.setPointerCapture(e.pointerId);
  };
  scrub.oninput = () => {
    if (!dragging) {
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
        (!video.paused && !queued && !video.seeking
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
