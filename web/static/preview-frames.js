import { $, duration, icon } from "./core.js";

// One secondary decoder services the five timeline samples and the hover preview.
// During playback or a drag, only previously decoded frames are painted.
export function previewFrames(url, length, jump, busy, stamp) {
  const strip = $("#filmstrip"),
    scrub = $("#scene-scrub"),
    bubble = $("#hover-frame");
  const ctx = bubble.querySelector("canvas").getContext("2d");
  const decoder = document.createElement("video");
  decoder.muted = true;
  decoder.preload = "metadata";
  const samples = [0.035, 0.25, 0.5, 0.75, 0.965].map((f) => ({
    time: f * length,
    still: null,
  }));
  const cache = new Map();
  let active,
    hover,
    target,
    timer,
    closed = false,
    failed = false;

  function nearest(t) {
    let best;
    for (const f of [...samples.map((s) => s.still), ...cache.values()]) {
      if (f && (!best || Math.abs(f.time - t) < Math.abs(best.time - t)))
        best = f;
    }
    return best;
  }
  function showBubble() {
    if (hover == null || closed) return;
    const frame = nearest(hover);
    if (!frame) return;
    ctx.drawImage(frame.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
    bubble.querySelector("span").textContent = stamp(frame.time);
    bubble.hidden = false;
  }
  function schedule(delay = 0) {
    clearTimeout(timer);
    if (!closed && !failed) timer = setTimeout(work, delay);
  }
  function capture() {
    if (
      !active ||
      decoder.seeking ||
      decoder.readyState < 2 ||
      !decoder.videoWidth
    )
      return;
    const request = active;
    active = null;
    const canvas = document.createElement("canvas");
    canvas.width = 224;
    canvas.height = Math.max(
      1,
      Math.min(
        400,
        Math.round((224 * decoder.videoHeight) / decoder.videoWidth),
      ),
    );
    canvas
      .getContext("2d")
      .drawImage(decoder, 0, 0, canvas.width, canvas.height);
    const frame = { time: decoder.currentTime, canvas };
    if (request.sample) {
      request.sample.still = frame;
      request.sample.button.prepend(canvas);
    } else {
      cache.set(request.time, frame);
      if (cache.size > 20) cache.delete(cache.keys().next().value);
    }
    showBubble();
    schedule(35);
  }
  function work() {
    if (closed || failed || active || busy()) return;
    const next = samples.find((s) => !s.still);
    if (target != null && !cache.has(target)) active = { time: target };
    else if (next) active = { time: next.time, sample: next };
    else return;
    if (!decoder.getAttribute("src")) {
      decoder.src = url;
      return;
    }
    seek();
  }
  function seek() {
    if (!active || closed) return;
    if (
      Math.abs(decoder.currentTime - active.time) < 0.001 &&
      decoder.readyState >= 2
    )
      capture();
    else decoder.currentTime = active.time;
  }
  for (const sample of samples) {
    const b = document.createElement("button"),
      time = document.createElement("span");
    b.type = "button";
    b.title = "Vai a " + stamp(sample.time);
    time.innerHTML = icon("target") + duration(Math.floor(sample.time));
    b.append(time);
    b.onclick = () => jump(sample.time);
    strip.append(b);
    sample.button = b;
  }
  decoder.onloadedmetadata = seek;
  decoder.onseeked = capture;
  decoder.onloadeddata = () => {
    if (active && Math.abs(decoder.currentTime - active.time) < 0.001)
      capture();
  };
  decoder.onerror = () => {
    failed = true;
    active = null;
  };
  scrub.onpointermove = (e) => {
    const rect = scrub.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (e.clientX - rect.left) / rect.width),
    );
    hover = ratio * length;
    // Bucket hover samples to reuse a nearby frame when the mouse moves by a pixel.
    const bucket = Math.max(0.08, Math.min(1, length / 500));
    target = Math.max(
      0.001,
      Math.min(length - 0.001, Math.round(hover / bucket) * bucket),
    );
    bubble.style.left =
      Math.max(0, Math.min(rect.width - 112, ratio * rect.width - 56)) + "px";
    showBubble();
    schedule(100);
  };
  scrub.onpointerleave = () => {
    hover = target = null;
    bubble.hidden = true;
    schedule(80);
  };
  schedule(120);
  return {
    nearest,
    wake: () => schedule(80),
    close: () => {
      closed = true;
      clearTimeout(timer);
      scrub.onpointermove = scrub.onpointerleave = null;
      decoder.onloadedmetadata =
        decoder.onloadeddata =
        decoder.onseeked =
        decoder.onerror =
          null;
      decoder.removeAttribute("src");
      decoder.load();
      cache.clear();
    },
  };
}
