// A coordinate of 1 pins the far edge of a widget to the far edge of the
// available surface. CSS percentages keep it inside after a resize or DPI change.
function placeWidget(node, [x, y]) {
  node.style.left = x * 100 + "%";
  node.style.top = y * 100 + "%";
  node.style.translate = -x * 100 + "% " + -y * 100 + "%";
}
function arrangeHome(stage, grid, positions) {
  stage.classList.add("positioned");
  for (const [i, node] of [...grid.children].entries()) {
    const id = node.dataset.module;
    const fallback = {
      logo: [0.5, 0.08],
      search: [0.5, 0.49],
      links: [0.5, 0.65],
    }[id] ?? [i % 2, Math.min(1, Math.floor(i / 2) * 0.26)];
    placeWidget(node, positions[id] ?? fallback);
  }
}
function startPlacement() {
  const stage = $(".start");
  if (!stage || stage.classList.contains("placing")) return;
  drawer.select("");
  editLayout(false);
  const grid = stage.querySelector(".modules");
  const coords = { ...homeData.config.positions };
  const blocks = [...grid.children];
  const starts = blocks.map((block) => block.getBoundingClientRect());
  const clamp = (n) => Math.min(1, Math.max(0, n));
  stage.classList.add("placing", "positioned");
  const area = grid.getBoundingClientRect();
  const actions = el("div", null, "placement-tools");
  function finish(save) {
    if (!stage.isConnected) return;
    stage.classList.remove("placing", "positioned");
    actions.remove();
    for (const block of blocks) {
      block.onpointerdown =
        block.onpointermove =
        block.onpointerup =
        block.onlostpointercapture =
        block.onkeydown =
          null;
      block.removeAttribute("tabindex");
      block.style.left = block.style.top = block.style.translate = "";
    }
    const result = save ? coords : homeData.config.positions;
    if (Object.keys(result).length) arrangeHome(stage, grid, result);
    if (save) editHome("positions", coords);
  }
  const save = button(tr("Готово"), () => finish(true), "primary");
  actions.append(
    icon("grip-vertical"),
    el("span", tr("Перетащите виджеты")),
    button(tr("Отмена"), () => finish(false)),
    save,
  );
  stage.append(actions);
  for (const [index, block] of blocks.entries()) {
    const id = block.dataset.module,
      r = starts[index];
    const set = (x, y) => {
      coords[id] = [clamp(x), clamp(y)];
      placeWidget(block, coords[id]);
    };
    const point = coords[id];
    if (point) set(...point);
    else
      set(
        (r.left + r.width / 2 - area.left - block.offsetWidth / 2) /
          Math.max(1, area.width - block.offsetWidth),
        (r.top + r.height / 2 - area.top - block.offsetHeight / 2) /
          Math.max(1, area.height - block.offsetHeight),
      );
    let drag;
    block.tabIndex = 0;
    block.onkeydown = (e) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        finish(e.key === "Enter");
        return;
      }
      const delta = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      }[e.key];
      if (!delta) return;
      e.preventDefault();
      const amount = e.shiftKey ? 20 : 4;
      set(
        coords[id][0] +
          (amount * delta[0]) /
            Math.max(1, grid.clientWidth - block.offsetWidth),
        coords[id][1] +
          (amount * delta[1]) /
            Math.max(1, grid.clientHeight - block.offsetHeight),
      );
    };
    block.onpointerdown = (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      block.focus({ preventScroll: true });
      block.setPointerCapture(e.pointerId);
      const bounds = block.getBoundingClientRect(),
        box = grid.getBoundingClientRect();
      drag = {
        dx: e.clientX - bounds.left + box.left,
        dy: e.clientY - bounds.top + box.top,
        w: Math.max(1, box.width - bounds.width),
        h: Math.max(1, box.height - bounds.height),
      };
      block.classList.add("moving");
    };
    block.onpointermove = (e) => {
      if (drag && block.hasPointerCapture(e.pointerId))
        set((e.clientX - drag.dx) / drag.w, (e.clientY - drag.dy) / drag.h);
    };
    block.onlostpointercapture = () => {
      drag = null;
      block.classList.remove("moving");
    };
  }
  save.focus({ preventScroll: true });
}
