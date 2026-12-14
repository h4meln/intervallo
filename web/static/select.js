// The native select remains the form value and the fallback if scripting is unavailable.
let listID = 0;
const installed = new WeakMap();
let openMenu;

function install(select) {
  if (select.multiple || select.size > 1 || installed.has(select)) return;
  const name =
    select.getAttribute("aria-label") ||
    select.labels?.[0]?.firstChild?.textContent.trim() ||
    "Selezione";
  const box = document.createElement("span");
  box.className = "select-box";
  const button = document.createElement("button"),
    list = document.createElement("span");
  button.type = "button";
  button.className = "select-trigger";
  button.setAttribute("role", "combobox");
  button.setAttribute("aria-haspopup", "listbox");
  list.id = "select-menu-" + ++listID;
  list.className = "select-menu";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", name);
  button.setAttribute("aria-controls", list.id);
  box.append(button, list);
  select.after(box);
  select.hidden = true;
  let index = 0;
  const options = () => Array.from(select.options);
  function close() {
    list.hidden = true;
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-activedescendant");
    if (openMenu?.box === box) openMenu = null;
  }
  function sync() {
    const value = select.selectedOptions[0]?.textContent || "Scegli";
    button.textContent = value;
    button.setAttribute("aria-label", name + " · " + value);
    const disabled = select.disabled || !select.length;
    if (button.disabled !== disabled) button.disabled = disabled;
  }
  function highlight(i) {
    if (i < 0 || !list.children[i]) return;
    index = i;
    for (const [j, opt] of [...list.children].entries())
      opt.classList.toggle("highlight", j === i);
    button.setAttribute("aria-activedescendant", list.children[i].id);
    list.children[i].scrollIntoView({ block: "nearest" });
  }
  function choose(i) {
    if (select.options[i]?.disabled) return;
    select.selectedIndex = i;
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
    sync();
    close();
    button.focus();
  }
  function open() {
    openMenu?.close();
    openMenu = { box, close };
    list.replaceChildren(
      ...options().map((option, i) => {
        const row = document.createElement("span");
        row.id = list.id + "-" + i;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(option.selected));
        row.setAttribute("aria-disabled", String(option.disabled));
        row.textContent = option.textContent;
        row.onmousedown = (e) => e.preventDefault();
        row.onclick = (e) => {
          e.preventDefault();
          e.stopPropagation();
          choose(i);
        };
        return row;
      }),
    );
    box.classList.toggle(
      "upward",
      innerHeight - button.getBoundingClientRect().bottom <
        Math.min(230, select.length * 42 + 12) &&
        button.getBoundingClientRect().top > 230,
    );
    list.hidden = false;
    button.setAttribute("aria-expanded", "true");
    highlight(Math.max(0, select.selectedIndex));
  }
  button.onclick = (e) => {
    e.preventDefault();
    list.hidden ? open() : close();
  };
  button.onblur = close;
  button.onkeydown = (e) => {
    if (e.key === "Escape" && !list.hidden) {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (!list.hidden && ["Enter", " "].includes(e.key)) {
      e.preventDefault();
      choose(index);
      return;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      if (list.hidden) {
        open();
        return;
      }
      const enabled = options()
        .map((o, i) => (o.disabled ? -1 : i))
        .filter((i) => i >= 0);
      if (e.key === "Home") highlight(enabled[0]);
      else if (e.key === "End") highlight(enabled.at(-1));
      else
        highlight(
          enabled[
            Math.max(
              0,
              Math.min(
                enabled.length - 1,
                enabled.indexOf(index) + (e.key === "ArrowDown" ? 1 : -1),
              ),
            )
          ],
        );
    } else if (
      e.key.length === 1 &&
      e.key.trim() &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      const found = options().findIndex(
        (o) =>
          !o.disabled &&
          o.textContent
            .toLocaleLowerCase()
            .startsWith(e.key.toLocaleLowerCase()),
      );
      if (found >= 0) {
        e.preventDefault();
        if (list.hidden) choose(found);
        else highlight(found);
      }
    }
  };
  select.addEventListener("input", sync);
  select.addEventListener("change", sync);
  installed.set(select, sync);
  close();
  sync();
}

export function enhanceSelects() {
  document.querySelectorAll("select").forEach(install);
  document.addEventListener("pointerdown", (e) => {
    if (openMenu && !openMenu.box.contains(e.target)) openMenu.close();
  });
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.target instanceof HTMLSelectElement)
        installed.get(record.target)?.();
      for (const node of record.addedNodes) {
        if (node instanceof HTMLSelectElement) install(node);
        else if (node.nodeType === 1)
          node.querySelectorAll("select").forEach(install);
      }
    }
  }).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });
}
