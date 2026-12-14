import { icon, esc } from "./core.js";

export function grip(label) {
  return (
    '<button type="button" class="drag-grip" title="Trascina oppure usa le frecce su e giù" aria-label="Sposta ' +
    esc(label) +
    '">' +
    icon("grip") +
    "</button>"
  );
}

// Capture on the list so a finger can leave its original handle before dropping.
export function reorderList(list, rowSelector, move) {
  let drag, frame;
  const rows = () => [...list.querySelectorAll(rowSelector)];
  function target() {
    const row = document.elementFromPoint(drag.x, drag.y)?.closest(rowSelector);
    if (!row || !list.contains(row)) return;
    drag.over?.classList.remove("drop-target");
    drag.over = row;
    if (row !== drag.row) row.classList.add("drop-target");
  }
  function scroll() {
    if (!drag || !list.isConnected) return;
    const edge = 56;
    const delta = drag.y < edge ? -9 : drag.y > innerHeight - edge ? 9 : 0;
    if (delta) {
      window.scrollBy(0, delta);
      target();
    }
    frame = requestAnimationFrame(scroll);
  }
  function finish(commit) {
    if (!drag) return;
    const { row, over, id } = drag,
      items = rows();
    const from = items.indexOf(row),
      to = items.indexOf(over);
    drag = null;
    cancelAnimationFrame(frame);
    row.classList.remove("drag-source");
    over?.classList.remove("drop-target");
    if (list.hasPointerCapture(id)) list.releasePointerCapture(id);
    if (commit && from >= 0 && to >= 0 && from !== to) move(from, to);
  }
  list.onpointerdown = (e) => {
    const handle = e.target.closest(".drag-grip");
    if (!handle || handle.disabled || drag || e.button !== 0) return;
    const row = handle.closest(rowSelector);
    if (!row) return;
    e.preventDefault();
    handle.focus({ preventScroll: true });
    drag = { row, over: row, id: e.pointerId, x: e.clientX, y: e.clientY };
    list.setPointerCapture(e.pointerId);
    row.classList.add("drag-source");
    scroll();
  };
  list.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    target();
  };
  list.onpointerup = (e) => {
    if (drag?.id === e.pointerId) finish(true);
  };
  list.onlostpointercapture = list.onpointercancel = (e) => {
    if (drag?.id === e.pointerId) finish(false);
  };
  list.onkeydown = (e) => {
    if (e.key === "Escape") {
      finish(false);
      return;
    }
    if (
      !e.target.closest(".drag-grip") ||
      !["ArrowUp", "ArrowDown"].includes(e.key)
    )
      return;
    e.preventDefault();
    const items = rows(),
      from = items.indexOf(e.target.closest(rowSelector));
    const to = from + (e.key === "ArrowUp" ? -1 : 1);
    if (from >= 0 && items[to]) move(from, to);
  };
}
