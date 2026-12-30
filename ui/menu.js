// Both the internal popover and the small native guest overlay render the
// same rows. Labels (including site titles) are always text, never HTML.
function renderHlsMenu(panel, rows, pick, layout) {
  const stack = [];
  panel.removeAttribute("data-keyboard");
  panel.onpointermove = () => panel.removeAttribute("data-keyboard");
  const glyph = (name) => {
    const ns = "http://www.w3.org/2000/svg",
      svg = document.createElementNS(ns, "svg"),
      use = document.createElementNS(ns, "use");
    use.setAttribute("href", "generated/icons.svg#" + name);
    svg.setAttribute("aria-hidden", "true");
    svg.append(use);
    return svg;
  };
  function draw(entries, selected) {
    const nodes = [];
    panel.replaceChildren();
    const back = () => {
      const parent = stack.pop();
      if (parent) draw(parent.rows, parent.index);
      else pick(-1);
    };
    const add = (row, action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.disabled = row.enabled === false;
      button.dataset.index = row.index;
      button.setAttribute(
        "role",
        row.type ? "menuitem" + row.type : "menuitem",
      );
      if (row.type) button.setAttribute("aria-checked", String(!!row.checked));
      if (row.image?.startsWith("data:image/")) {
        const image = document.createElement("img");
        image.alt = "";
        image.src = row.image;
        image.onload = () => markTone(image);
        image.onerror = () => image.replaceWith(glyph("globe"));
        button.append(image);
      } else if (row.glyph) button.append(glyph(row.glyph));
      const label = document.createElement("span");
      label.textContent = row.label;
      button.append(label);
      if (row.checked) button.append(glyph("check"));
      if (row.submenu) {
        button.setAttribute("aria-haspopup", "menu");
        button.append(glyph("chevron-right"));
      }
      if (row.accelerator) {
        const hint = document.createElement("small");
        hint.textContent = row.accelerator;
        button.append(hint);
      }
      button.onclick = action;
      panel.append(button);
      if (!button.disabled) nodes.push(button);
    };
    if (stack.length)
      add({ label: stack.at(-1).label, glyph: "arrow-left", index: -1 }, back);
    for (const row of entries) {
      if (row.type === "separator") {
        panel.append(document.createElement("hr"));
        continue;
      }
      add(row, () => {
        if (row.submenu) {
          stack.push({ rows: entries, index: row.index, label: row.label });
          draw(row.submenu);
        } else pick(row.index);
      });
    }
    panel.onkeydown = (e) => {
      const i = nodes.indexOf(document.activeElement);
      const key = e.key;
      panel.setAttribute("data-keyboard", "");
      if (key === "Enter" || key === " ") {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) nodes[i]?.click();
        return;
      }
      if (
        [
          "Escape",
          "ArrowLeft",
          "ArrowRight",
          "Home",
          "End",
          "Tab",
          "ArrowDown",
          "ArrowUp",
        ].includes(key)
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (key === "Escape" || key === "ArrowLeft") return back();
        if (key === "ArrowRight") {
          if (nodes[i]?.hasAttribute("aria-haspopup")) nodes[i].click();
          return;
        }
        const delta =
          key === "ArrowUp" || (key === "Tab" && e.shiftKey) ? -1 : 1;
        nodes[
          key === "Home"
            ? 0
            : key === "End"
              ? nodes.length - 1
              : (i + delta + nodes.length) % nodes.length
        ]?.focus();
      }
    };
    panel.toggleAttribute(
      "data-compact",
      entries.every(
        (row) =>
          !row.accelerator && !row.image && (row.label?.length ?? 0) <= 23,
      ) && !stack.length,
    );
    panel.scrollTop = 0;
    layout();
    const focus =
      nodes.find((n) => n.dataset.index === String(selected)) ||
      nodes.find((n) => n.ariaChecked === "true") ||
      nodes[0];
    if (!focus) {
      panel.tabIndex = -1;
      panel.focus({ preventScroll: true });
    }
    focus?.focus({ preventScroll: true });
    focus?.scrollIntoView({ block: "nearest" });
  }
  draw(rows);
}

if (window.menuLayer) {
  const panel = document.querySelector("#popup"),
    root = document.documentElement;
  function hide() {
    panel.hidePopover();
    panel.replaceChildren();
    panel.onkeydown = null;
  }
  window.menuLayer.listen((data) => {
    hide();
    root.dataset.theme = data.theme;
    root.lang = data.language;
    root.toggleAttribute("data-turbo", data.turbo);
    root.toggleAttribute("data-personal", data.theme !== "pixel");
    root.toggleAttribute("data-tinted", data.accent !== "#39aaff");
    root.style.setProperty("--tone", data.accent);
    root.dataset.font = data.font;
    renderHlsMenu(
      panel,
      data.rows,
      (index) => window.menuLayer.pick(data.token, index),
      () => {
        if (!panel.matches(":popover-open")) panel.showPopover();
        window.menuLayer.size(
          data.token,
          panel.offsetWidth,
          panel.scrollHeight + 2,
        );
      },
    );
  }, hide);
}
