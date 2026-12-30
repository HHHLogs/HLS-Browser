function createDrawer(send) {
  const host = el("aside"),
    body = el("div", null, "drawer-content"),
    close = button("", () => select(""));
  host.id = "drawer";
  host.hidden = true;
  close.append(icon("x"));
  close.title = tr("Закрыть");
  close.className = "drawer-close";
  host.append(body, close);
  document.body.append(host);
  const controls = [...document.querySelectorAll("#rail button:not(#home)")];
  let key = "",
    requested = "",
    p = 0,
    frame,
    last,
    origin = 100,
    lastWidth = 0,
    shownPage = "";
  for (const b of controls) {
    b.dataset.panel =
      b.id === "overview"
        ? "overview"
        : b.dataset.action === "menu"
          ? "extensions"
          : b.dataset.action;
    b.onclick = () => select(b.dataset.panel);
    b.setAttribute("aria-controls", "drawer");
  }
  function select(name) {
    requested = requested === name ? "" : name;
    send("panel", requested);
  }
  function bounds() {
    const r = host.getBoundingClientRect();
    const width = Math.round(r.right + 5);
    if (width !== lastWidth) {
      lastWidth = width;
      send("panelWidth", width);
    }
  }
  function paint() {
    if (p === 1 && (state?.pixel || key.startsWith("smart"))) {
      host.style.clipPath = "";
      host.style.setProperty("--appear", 1);
      return;
    }
    const u = p * p * (3 - 2 * p),
      swell = Math.sin(p * Math.PI);
    const w = host.offsetWidth,
      h = host.offsetHeight;
    const x = 12 + (w - 12) * u,
      y = origin + (h / 2 - origin) * u;
    const half = 14 + (h / 2 - 14) * u;
    const top = y - half,
      bottom = y + half;
    const r = Math.min(x / 2, half, 23 + 90 * swell);
    const middle = origin;
    const left = 20 * u;
    // Cubic waist rooted in the selected icon, with a rounded expanding tip.
    const neck = Math.min(17, (bottom - top) / 3);
    host.style.clipPath =
      "path('M0 " +
      (middle - neck) +
      " Q" +
      left +
      " " +
      middle +
      " " +
      left +
      " " +
      (top + r) +
      " Q" +
      left +
      " " +
      top +
      " " +
      (left + r) +
      " " +
      top +
      " H" +
      (x - r) +
      " Q" +
      x +
      " " +
      top +
      " " +
      x +
      " " +
      (top + r) +
      " V" +
      (bottom - r) +
      " Q" +
      x +
      " " +
      bottom +
      " " +
      (x - r) +
      " " +
      bottom +
      " H" +
      (left + r) +
      " Q" +
      left +
      " " +
      bottom +
      " " +
      left +
      " " +
      (bottom - r) +
      " Q" +
      left +
      " " +
      middle +
      " 0 " +
      (middle + neck) +
      " Z')";
    host.style.setProperty(
      "--appear",
      Math.min(1, Math.max(0, (p - 0.58) / 0.42)),
    );
    document.querySelector(".island-glass").style.transform = swell
      ? "scaleX(" + (1 + swell * 0.12) + ")"
      : "";
    if (!p && !key) {
      host.hidden = true;
      body.replaceChildren();
      lastWidth = 0;
      send("panelWidth", 0);
    }
  }
  function tick(now) {
    frame = 0;
    const target = key ? 1 : 0;
    const delta =
      effects.instant ||
      state.pixel ||
      pixelSwitch.flight ||
      host.classList.contains("smart-host")
        ? 1
        : Math.max(0, now - last) / 470;
    last = now;
    p = target ? Math.min(1, p + delta) : Math.max(0, p - delta);
    paint();
    if (p !== target) frame = requestAnimationFrame(tick);
  }
  function updateOrigin() {
    const anchor =
      controls.find((b) => b.dataset.panel === key) ||
      document.querySelector("#rail [data-action=settings]");
    if (!anchor) return;
    const pos = anchor.getBoundingClientRect();
    origin = Math.min(
      host.offsetHeight - 34,
      Math.max(34, pos.y + pos.height / 2 - host.offsetTop),
    );
  }
  function render(data) {
    const changed = data.key !== key;
    const oldKey = key;
    key = requested = data.key;
    $("#smart-connect").ariaExpanded = String(key.startsWith("smart"));
    if (changed) monitorConnect(key);
    editLayout(key === "studio");
    if (key) {
      host.hidden = false;
      host.dataset.open = key;
      host.classList.toggle("smart-host", key.startsWith("smart"));
      host.classList.toggle(
        "studio",
        key === "studio" ||
          key === "themes" ||
          key === "connect" ||
          key === "security" ||
          key.startsWith("smart"),
      );
      bounds();
      updateOrigin();
      const scroll = body.scrollTop;
      const filter = body.querySelector(".filter");
      const focused = filter && document.activeElement === filter;
      const section =
        key === "settings"
          ? settings(data.items, changed ? null : body)
          : key === "smart"
            ? smartPanel()
            : key === "smartDetails" || key === "connect"
              ? connectPanel()
              : key === "security"
                ? securityPanel()
                : key === "themes"
                  ? themeControls()
                  : key === "studio"
                    ? studioControls()
                    : key === "extensions"
                      ? extensions()
                      : key === "overview"
                        ? overview(
                            data.items,
                            changed ? "" : body.querySelector(".filter")?.value,
                          )
                        : library(key, data.items, changed ? null : body);
      body.replaceChildren(section);
      if (!changed && filter && section.querySelector(".filter")) {
        const input = section.querySelector(".filter");
        if (focused) {
          input.focus({ preventScroll: true });
          input.setSelectionRange(filter.selectionStart, filter.selectionEnd);
        }
      }
      body.scrollTop = changed ? 0 : scroll;
      if (changed) {
        if (key.startsWith("smart"))
          effects.play(section, [
            { opacity: 0, translate: "0 -6px" },
            { opacity: 1, translate: "0 0" },
          ]);
        else if (p > 0.6)
          effects.play(section, [
            { opacity: 0, translate: "-8px 0" },
            { opacity: 1, translate: "0 0" },
          ]);
        close.title = tr("Закрыть");
        if (!host.contains(document.activeElement))
          close.focus({ preventScroll: true });
      }
    } else {
      delete host.dataset.open;
      if (host.contains(document.activeElement)) {
        const target = oldKey.startsWith("smart")
          ? $("#smart-connect")
          : oldKey === "studio"
            ? $("#studio")
            : controls.find((b) => b.ariaExpanded === "true");
        target?.focus({ preventScroll: true });
      }
    }
    for (const b of controls) {
      b.setAttribute("aria-expanded", String(key === b.dataset.panel));
      b.classList.toggle("chosen", key === b.dataset.panel);
    }
    $("#home").classList.toggle(
      "chosen",
      !key && current?.page === "home" && !current?.url,
    );
    if (changed) {
      last = performance.now();
      cancelAnimationFrame(frame);
      tick(last);
    }
  }
  function overview({ others, closed }, query = "") {
    const section = el("section"),
      input = el("input", null, "filter"),
      found = el("div");
    input.type = "search";
    input.placeholder = input.ariaLabel = tr("Поиск по вкладкам");
    input.value = query;
    const open = (title, run, ...rest) => {
      const choose = button(
        title,
        () => {
          select("");
          run();
        },
        "truncate",
      );
      return [choose, row(choose, ...rest)];
    };
    const list = () => {
      found.replaceChildren();
      const group = (heading, tabs, draw) => {
        const matches = findTabs(tabs, input.value);
        if (!matches.length) return;
        if (heading) found.append(el("h2", tr(heading)));
        found.append(...matches.map(draw));
      };
      group("", state.tabs, (t) => {
        const [choose, line] = open(
          t.title,
          () => send("select", t.id),
          button("×", () => send("close", t.id)),
        );
        if (t.id === state.active) choose.prepend(icon("check"));
        if (t.group) choose.append(el("small", t.group, "in-folder"));
        return line;
      });
      group(
        "В других окнах",
        others,
        (t) => open(t.title, () => send("showTab", t.window, t.id))[1],
      );
      group(
        "Недавно закрытые",
        closed,
        (t) => open(t.title, () => send("reopen", t.id))[1],
      );
      if (!found.children.length)
        found.append(el("p", tr("Ничего не найдено")));
    };
    input.oninput = list;
    input.onkeydown = (e) => {
      if (e.key === "Enter") found.querySelector("button")?.click();
      if (e.key === "Escape") select("");
    };
    list();
    section.append(el("h1", tr("Все вкладки")), input, found);
    return section;
  }
  function extensions() {
    const section = el("section");
    section.append(el("h1", tr("Инструменты браузера")));
    for (const [id, name] of [
      ["adblock", "AdBlock"],
      ["turboMode", tr("Турбо")],
    ]) {
      const field = el("input");
      field.type = "checkbox";
      field.checked = state.settings[id];
      field.ariaLabel = name;
      field.onchange = () => send("setting", id, field.checked);
      section.append(row(el("span", name), field));
    }
    section.append(el("h2", tr("Расширения")));
    section.append(...extensionRows());
    return section;
  }
  new ResizeObserver(() => {
    if (key) {
      bounds();
      updateOrigin();
      paint();
    }
  }).observe(host);
  effects.addEventListener("change", () => {
    if (frame && effects.instant) {
      cancelAnimationFrame(frame);
      tick(performance.now());
    }
  });
  host.addEventListener("click", (e) => {
    if (e.target.closest(".visit")) select("");
  });
  return {
    get key() {
      return key;
    },
    render,
    select,
    focusFilter() {
      body.querySelector(".filter")?.focus();
    },
    security() {
      if (key !== "security") return;
      const scroll = body.scrollTop;
      body.replaceChildren(securityPanel());
      body.scrollTop = scroll;
    },
    sync(s, tabsChanged) {
      // Closed tabs and other windows are known only to the main process.
      if (key === "overview" && tabsChanged) send("panel", "overview");
      if (key === "settings") syncNightSettings(s.settings, body);
      // The open panel follows the active page.
      const page = s.tabs.find((t) => t.id === s.active);
      const now = [page?.id, page?.url, page?.error, page?.loading].join(" ");
      if (key === "security" && now !== shownPage && !page?.loading)
        send("securityRefresh");
      shownPage = now;
    },
  };
}
