import { frameReader } from "./preview-frames.js";

// The sheet belongs to one projection. Never resolve a peer's path on this PC.
export function cabinPictures(root) {
  const film = root.querySelector(".live canvas");
  const preview = root.querySelector(".destination canvas");
  const strip = root.querySelector(".frames canvas");
  const count = 12, width = 192, height = 108;
  let request, reader, sheet, url, length, position, target, hidden;
  const localScreen = location.hostname === "127.0.0.1";
  let lastLive = -Infinity, liveSheetPending = false;
  function paintStrip() {
    if (!sheet) return;
    const rect = strip.getBoundingClientRect();
    if (!rect.height || !rect.width) return;
    // Keep the frame proportions even on a narrow phone. Sample across the
    // full film rather than squeezing twelve pictures into a single row.
    const n = Math.min(count, Math.max(4, Math.round(rect.width / rect.height * 0.73)));
    strip.width = Math.round(rect.width*2);
    strip.height = Math.round(rect.height*2);
    const cell = strip.width/n, scale = Math.max(cell/width, strip.height/height);
    const w = (cell-3)/scale, h = strip.height/scale;
    const ctx = strip.getContext("2d");
    for (let i=0; i<n; i++) {
      const col = Math.round(i*(count-1)/(n-1));
      ctx.drawImage(sheet, col*width+(width-w)/2,(height-h)/2,w,h,
        Math.round(i*cell),0,Math.round(cell)-3,strip.height);
    }
  }
  new ResizeObserver(paintStrip).observe(strip);
  function clear(canvas) {
    canvas.getContext("2d").clearRect(0,0,canvas.width,canvas.height);
  }
  function monitor(canvas, ms) {
    if (hidden || ms == null || !length) {
      clear(canvas);
      return;
    }
    const frame = reader?.nearest(ms/1000);
    const tolerance = canvas === film && !sheet ? 5 : 0.08;
    const exact = frame && Math.abs(frame.time - ms/1000) <= tolerance;
    const source = exact ? frame.canvas : sheet;
    const index = Math.max(0, Math.min(count-1, Math.floor(ms * count / length)));
    const from = exact ? 0 : index * width;
    const w = exact ? source.width : width;
    const h = exact ? source.height : height;
    const key = !source ? "" : exact ? "frame-"+frame.time : "sample-"+index;
    if (key === canvas.dataset.image) return;
    canvas.dataset.image = key;
    clear(canvas);
    if (!source) return;
    canvas.width = 480;
    canvas.height = 270;
    const scale = Math.max(canvas.width/w, canvas.height/h);
    canvas.getContext("2d").drawImage(source, from,0,w,h,
      (canvas.width-w*scale)/2,(canvas.height-h*scale)/2,w*scale,h*scale);
  }
  function paint() {
    monitor(film,position);
    monitor(preview,target);
  }
  function load(live, coordinated) {
    request?.abort();
    reader?.close();
    reader = sheet = url = null;
    position = target = null;
    lastLive = -Infinity;
    for (const canvas of [film,preview,strip]) {
      delete canvas.dataset.image;
      clear(canvas);
    }
    strip.parentElement.classList.add("plain");
    if (!live) return;
    length = live.DurationMS;
    if (!coordinated && live.project.Film) {
      url = "/api/studio/clip?path="+encodeURIComponent(live.project.Film);
    }
    liveSheetPending = !!live.Reel;
    if (!liveSheetPending) return;
    request = new AbortController();
    const {signal} = request;
    const args = new URLSearchParams({room:live.RoomID,session:live.SessionID});
    fetch("/api/studio/reel?"+args,{signal,cache:"no-store"})
      .then(async response => {
        if (!response.ok || signal.aborted) return;
        const src = URL.createObjectURL(await response.blob());
        try {
          const image = new Image();
          image.src = src;
          await image.decode();
          if (signal.aborted || image.naturalWidth !== width*count || image.naturalHeight !== height) return;
          sheet = image;
          paintStrip();
          strip.parentElement.classList.remove("plain");
          paint();
        } finally {
          URL.revokeObjectURL(src);
        }
      }).catch(() => {}).finally(() => { if (!signal.aborted) liveSheetPending = false; }); // The graduated ruler works without an image.
  }
  function draw(ms, to, masked) {
    if (hidden !== !!masked || position === null) delete film.dataset.image;
    if (to == null) {
      delete preview.dataset.image;
      if (target != null && (sheet || !localScreen)) {
        reader?.close();
        reader = null;
      }
    }
    hidden = !!masked;
    position = ms;
    target = to;
    // Do not continuously stream a feature film to a phone. Decode precise
    // destinations on demand, leaving room status and commands independent.
    if (url && !hidden && (to != null || (localScreen && !sheet && !liveSheetPending && Math.abs(ms-lastLive) >= 5000))) {
      reader ??= frameReader(url,paint,448, "metadata");
      if (to == null) lastLive = ms;
      reader.request((to ?? ms)/1000);
    } else {
      reader?.request(null);
      paint();
    }
  }
  return {load,draw};
}
