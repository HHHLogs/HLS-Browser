// A single normalized timeline drives the glass, its rim and the buttons.
// Reversing changes the destination without restarting any of the tracks.
function createIsland(send) {
  const root = document.querySelector("#island");
  const rail = root.querySelector("#rail");
  const path = root.querySelector("#drop");
  const toggle = root.querySelector("#collapse");
  const logo = document.querySelector(".logo");
  const chevron = toggle.querySelector("span");

  const smallDevice =
    navigator.hardwareConcurrency <= 2 || navigator.deviceMemory <= 2;
  const duration = 600;
  const main = document.querySelector("main");
  let height = root.clientHeight;
  const center = root.clientWidth / 2;
  let progress, target, frame, lastTime, inset;
  let buttons = [];
  const smooth = (from, to, x) => {
    const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
    return t * t * (3 - 2 * t);
  };

  function outline(p) {
    // First inflate the crown, then draw out the waist behind a round tip.
    const inflate = Math.sin(Math.PI * smooth(0, 0.3, p));
    const stretch = smooth(0.16, 0.74, p);
    const join = smooth(0.37, 0.72, p);
    const neck = Math.sin(Math.PI * smooth(0.16, 0.64, p));
    const settle = smooth(0.7, 1, p);
    const spring = Math.sin(2 * Math.PI * settle) * (1 - settle) ** 1.5;
    const radius = 20 + 4 * join + 2 * inflate;
    const cap = 16 + 4 * join + 2 * inflate;
    const shoulder = 23;
    const bottom =
      shoulder + cap + (height - 9 - shoulder - cap) * stretch + 12 * spring;
    const tip = cap + 6 * join + 3 * neck;
    const bulb = bottom - tip;
    const waist = shoulder + (bulb - shoulder) * 0.37;
    const narrow = radius - 14 * neck;
    const foot = radius - 3 * neck - 2 * spring;
    // Mirrored cubic curves share tangents at the neck and both poles.
    const c = center;
    const k = 0.55228475;
    return `M${c},${shoulder - cap}
      C${c + radius * k},${shoulder - cap} ${c + radius},${shoulder - cap * k} ${c + radius},${shoulder}
      C${c + radius},${shoulder + (waist - shoulder) * 0.6} ${c + narrow},${waist - (waist - shoulder) * 0.3} ${c + narrow},${waist}
      C${c + narrow},${waist + (bulb - waist) * 0.45} ${c + foot},${bulb - (bulb - waist) * 0.45} ${c + foot},${bulb}
      C${c + foot},${bulb + tip * k} ${c + foot * k},${bottom} ${c},${bottom}
      C${c - foot * k},${bottom} ${c - foot},${bulb + tip * k} ${c - foot},${bulb}
      C${c - foot},${bulb - (bulb - waist) * 0.45} ${c - narrow},${waist + (bulb - waist) * 0.45} ${c - narrow},${waist}
      C${c - narrow},${waist - (waist - shoulder) * 0.3} ${c - radius},${shoulder + (waist - shoulder) * 0.6} ${c - radius},${shoulder}
      C${c - radius},${shoulder - cap * k} ${c - radius * k},${shoulder - cap} ${c},${shoulder - cap}Z`;
  }

  function draw() {
    const p = progress;
    path.setAttribute("d", outline(p));
    chevron.style.transform = "rotate(" + 180 * smooth(0.1, 0.8, p) + "deg)";
    for (const [index, button] of buttons.entries()) {
      const start = 0.49 + index * 0.047;
      const amount = smooth(start, start + 0.175, p);
      button.inert = amount < 0.7;
      button.style.opacity = String(amount);
      button.style.transform =
        amount === 1
          ? ""
          : `translateY(${(amount - 1) * 12}px) scale(${0.82 + 0.18 * amount})`;
    }
    rail.inert = !target;
    // Only the beginning of the track changes the native guest bounds.
    const width = Math.round(center * 2 * smooth(0, 0.27, p));
    if (width !== inset) {
      inset = width;
      main.style.setProperty("--island-inset", width + "px");
      send("islandWidth", width);
    }
    root.dataset.phase =
      p === target
        ? target
          ? "open"
          : "closed"
        : target
          ? "opening"
          : "closing";
  }

  function tick(now) {
    const delta = Math.max(0, now - lastTime) / duration;
    lastTime = Math.max(now, lastTime);
    progress = target
      ? Math.min(1, progress + delta)
      : Math.max(0, progress - delta);
    draw();
    frame = progress === target ? undefined : requestAnimationFrame(tick);
  }
  function finish() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    progress = target;
    draw();
  }
  function setExpanded(expanded) {
    toggle.title = tr(expanded ? "Свернуть панель" : "Развернуть панель");
    const next = Number(expanded);
    const visible = Array.from(rail.querySelectorAll("button:not([hidden])"));
    const changed = visible.length !== buttons.length;
    buttons = visible;
    if (changed)
      root.style.setProperty(
        "--island-height",
        64 + buttons.length * 43 + "px",
      );
    if (next === target) {
      if (changed) draw();
      return;
    }
    target = next;

    for (const control of [toggle])
      control.setAttribute("aria-expanded", String(expanded));
    if (!expanded && rail.contains(document.activeElement)) toggle.focus();
    if (progress === undefined || effects.instant || document.hidden)
      return finish();
    lastTime = performance.now();
    draw();
    if (frame === undefined) frame = requestAnimationFrame(tick);
  }
  function preferences() {
    root.classList.toggle("simple", smallDevice || effects.instant);
    if (effects.instant && target !== undefined) finish();
  }
  preferences();
  effects.addEventListener("change", preferences);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && frame !== undefined) finish();
  });
  new ResizeObserver(([entry]) => {
    height = entry.contentRect.height;
    if (progress !== undefined) draw();
  }).observe(root);
  logo.onclick = () => pixelSwitch.toggle();
  toggle.onclick = () => send("toggleIsland");
  return { setExpanded, finish };
}
