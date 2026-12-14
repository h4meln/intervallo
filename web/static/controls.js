import { icon } from "./core.js";

export function stepper(name, value, min, max, unit, onInput) {
  const box = document.createElement("div");
  box.className = "unit-stepper";
  const caption = document.createElement("span");
  caption.textContent = unit;
  const control = document.createElement("div");
  const input = document.createElement("input");
  Object.assign(input, {
    type: "number",
    required: true,
    min,
    max,
    step: 1,
    value,
  });
  input.setAttribute("aria-label", name);
  input.inputMode = "numeric";
  input.style.width = String(max).length + 0.4 + "ch";
  const adjust = (label, sign) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "round-control";
    b.innerHTML = icon(sign > 0 ? "plus" : "minus");
    b.setAttribute("aria-label", label + " · " + name);
    b.onclick = () => {
      input.value = Math.max(
        min,
        Math.min(max, (Number(input.value) || 0) + sign),
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    return b;
  };
  const less = adjust("Diminuisci", -1),
    more = adjust("Aumenta", 1);
  function update() {
    less.disabled = input.value !== "" && Number(input.value) <= min;
    more.disabled = input.value !== "" && Number(input.value) >= max;
  }
  input.oninput = () => {
    update();
    if (input.validity.valid) onInput(Number(input.value));
  };
  control.append(less, input, more);
  box.append(caption, control);
  update();
  return box;
}

export function timeFields(parent, total, hours, name, onChange) {
  const parts = hours
    ? [
        ["Ore", Math.floor(total / 3600), 24],
        ["Min", Math.floor(total / 60) % 60, 59],
      ]
    : [["Min", Math.floor(total / 60), 1440]];
  parts.push(["Sec", total % 60, 59]);
  parent.replaceChildren(
    ...parts.map(([unit, value, max]) =>
      stepper(name + " in " + unit.toLowerCase(), value, 0, max, unit, () => {
        const fields = [...parent.querySelectorAll("input")];
        if (fields.every((i) => i.validity.valid))
          onChange(fields.reduce((sum, i) => sum * 60 + Number(i.value), 0));
      }),
    ),
  );
}
