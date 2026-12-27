import { $ } from "./core.js";

// A single offscreen decoder follows the latest pointer position independently of playback.
export function previewFrames(url, length, stamp) {
  const scrub = $("#scene-scrub"),
    bubble = $("#hover-frame");
  let target = null;
  const interval = 1 / 30;
  const reader = frameReader(url, paint);
  function paint() {
    if (target === null) return;
    const frame = reader.nearest(target);
    const canvas = bubble.querySelector("canvas");
    bubble.dataset.frameTime = frame ? String(frame.time) : "";
    canvas.hidden = !frame || Math.abs(frame.time - target) > 0.5;
    if (!canvas.hidden) {
      canvas.width = frame.canvas.width;
      canvas.height = frame.canvas.height;
      canvas.getContext("2d").drawImage(frame.canvas, 0, 0);
    }
    bubble.querySelector("span").textContent = stamp(target);
    bubble.hidden = false;
  }
  scrub.onpointermove = (e) => {
    const rect = scrub.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    target = Math.max(
      0,
      Math.min(
        length - 0.001,
        Math.round(
          (Number(scrub.min) +
            (x / rect.width) * (Number(scrub.max) - Number(scrub.min))) /
            interval,
        ) * interval,
      ),
    );
    reader.request(target);
    bubble.style.left =
      Math.max(
        0,
        Math.min(rect.width - bubble.offsetWidth, x - bubble.offsetWidth / 2),
      ) + "px";
  };
  scrub.onpointerleave = () => {
    target = null;
    reader.request(null);
    bubble.hidden = true;
  };
  return {
    nearest: reader.nearest,
    wake: reader.wake,
    hide: () => scrub.onpointerleave(),
    close() {
      scrub.onpointermove = scrub.onpointerleave = null;
      reader.close();
    },
  };
}

export function frameReader(url, paint, width = 224, preload = "auto") {
  const decoder = document.createElement("video");
  decoder.muted = true;
  decoder.playsInline = true;
  decoder.preload = preload;
  const cache = new Map();
  let target = null,
    active = null,
    timer = 0,
    closed = false,
    failed = false;
  function nearest(t) {
    let best;
    for (const frame of cache.values())
      if (!best || Math.abs(frame.time - t) < Math.abs(best.time - t))
        best = frame;
    return best;
  }
  function wake() {
    if (
      closed ||
      failed ||
      timer ||
      active !== null ||
      target === null ||
      cache.has(target)
    )
      return;
    timer = setTimeout(() => {
      timer = 0;
      work();
    }, 45);
  }
  function work() {
    if (target === null || closed || cache.has(target)) return;
    active = target;
    if (!decoder.getAttribute("src")) decoder.src = url;
    else seek();
  }
  function seek() {
    if (active === null || closed) return;
    if (Number.isFinite(decoder.duration) && active >= decoder.duration) {
      if (target === active) target = null;
      active = null;
      wake();
      return;
    }
    if (
      Math.abs(decoder.currentTime - active) < 0.001 &&
      decoder.readyState >= 2
    )
      capture();
    else decoder.currentTime = active;
  }
  function capture() {
    if (
      closed ||
      active === null ||
      decoder.seeking ||
      decoder.readyState < 2 ||
      !decoder.videoWidth ||
      Math.abs(decoder.currentTime - active) > 0.01
    )
      return;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.max(
      1,
      Math.min(
        400,
        Math.round((width * decoder.videoHeight) / decoder.videoWidth),
      ),
    );
    canvas
      .getContext("2d")
      .drawImage(decoder, 0, 0, canvas.width, canvas.height);
    cache.set(active, { time: decoder.currentTime, canvas });
    if (cache.size > 96) cache.delete(cache.keys().next().value);
    active = null;
    paint();
    wake();
  }
  decoder.onloadedmetadata = seek;
  decoder.onseeked = decoder.onloadeddata = capture;
  decoder.onerror = () => {
    failed = true;
    active = null;
  };
  return {
    nearest,
    wake,
    request(time) {
      target = time;
      if (target === null || closed) return;
      paint();
      wake();
    },
    close() {
      closed = true;
      clearTimeout(timer);
      decoder.onerror =
        decoder.onseeked =
        decoder.onloadeddata =
        decoder.onloadedmetadata =
          null;
      decoder.removeAttribute("src");
      decoder.load();
      cache.clear();
    },
  };
}
