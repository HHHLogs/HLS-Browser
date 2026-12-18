const $ = (s) => document.querySelector(s);
const { send, listen } = window.hls;
$("#tabs").onwheel = (e) => {
  if (e.deltaY) {
    e.preventDefault();
    $("#tabs").scrollLeft += e.deltaY;
  }
};
const main = $("main");
let state, current, drag, noticeTimer;
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, fn, cls) {
  const node = el("button", text, cls);
  node.onclick = fn;
  return node;
}
for (const b of document.querySelectorAll("[data-action]"))
  b.onclick = () => send(b.dataset.action);
const engine = $("#engine");
engine.onchange = () => send("setting", "engine", engine.value);
$("#bookmark").onclick = () =>
  send(current.url && !current.error ? "bookmark" : "bookmarks");
const island = createIsland(send);
const welcome = createWelcome(send);
const ambient = new AmbientController();
const pixelSwitch = new PixelTransition();
const pixels = new PixelEffects();
$("#turbo").onclick = () =>
  send("setting", "turboMode", !state.settings.turboMode);
const drawer = createDrawer(send);
function popup(e, items) {
  e.preventDefault();
  const panel = $("#popup");
  panel.replaceChildren();
  for (const [title, run, hint] of items) {
    const option = button(title, () => {
      panel.hidePopover();
      run();
    });
    if (hint) option.append(el("small", hint));
    panel.append(option);
  }
  panel.showPopover();
  panel.style.left =
    Math.min(e.clientX, innerWidth - panel.offsetWidth - 5) + "px";
  panel.style.top =
    Math.min(e.clientY, innerHeight - panel.offsetHeight - 5) + "px";
  panel.onkeydown = (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const next =
      e.key === "ArrowUp"
        ? e.target.previousElementSibling || panel.lastElementChild
        : e.target.nextElementSibling || panel.firstElementChild;
    next.focus();
  };
  panel.firstElementChild.focus();
}
setInterval(() => {
  if ($("#ram") && !document.hidden) send("memory");
}, 5000);
function accessories(s, t) {
  if (!engine.length)
    for (const name of s.engines) engine.add(new Option(tr(name), name));
  engine.value = s.settings.engine;
  $("#provider").textContent = engine.value.slice(0, 1);
  $("#provider").dataset.engine = engine.value;
  for (const node of document.querySelectorAll("#rail button"))
    node.classList.toggle(
      "chosen",
      drawer.key
        ? drawer.key === node.dataset.panel
        : !t.url && t.page === node.dataset.action,
    );
  $("#magnify").hidden = !!t.url;
  $("#bookmark").classList.toggle("marked", s.marked);
  $("#bookmark").title = t.url ? tr("Закладка (Ctrl+D)") : tr("Закладки");
  document.body.classList.toggle("landing", !t.url && t.page === "home");
}

const url = $("#url");
$("#address").onsubmit = (e) => {
  e.preventDefault();
  url.blur();
  send("go", url.value);
};
url.onfocus = () => url.select();
url.onblur = () => {
  if (current)
    setTimeout(() => {
      if (document.activeElement !== url) url.value = current.url;
    }, 0);
};
url.onkeydown = (e) => {
  if (e.key === "Escape") {
    url.value = current.url;
    url.blur();
  }
};
const needle = $("#needle");
needle.oninput = () => {
  $("#matches").textContent = "";
  send("text", needle.value, 0);
};
$("#find").onsubmit = (e) => {
  e.preventDefault();
  send("text", needle.value, 1);
};
$("#previous").onclick = () => send("text", needle.value, -1);
$("#cancel").onclick = () => $("dialog").close();
$("#shortcut").onsubmit = (e) => {
  e.preventDefault();
  const v = new FormData(e.target);
  send("shortcut", v.get("site").trim(), v.get("label").trim());
  $("dialog").close();
};
function tabs(s, changed) {
  if (drag) return;
  const bar = $("#tabs");
  const before = pixelSwitch.flight ? null : tabMotion.capture(bar);
  const nodes = s.tabs.map((t) => {
    const tab = el(
      "div",
      null,
      "tab" +
        (t.id === s.active ? " active" : "") +
        (t.loading ? " loading" : ""),
    );
    tab.setAttribute("role", "tab");
    tab.dataset.tabId = t.id;
    tab.setAttribute("aria-selected", String(t.id === s.active));
    tab.title = t.title;
    if (changed && t.id === s.active) tab.classList.add("selected-now");
    tab.draggable = true;
    tab.ondragstart = (e) => {
      drag = t.id;
      e.dataTransfer.setData("text/plain", String(t.id));
    };
    tab.ondragover = (e) => {
      if (!drag) return;
      e.preventDefault();
      const source = bar.querySelector('[data-tab-id="' + drag + '"]');
      if (
        !source ||
        source === tab ||
        s.tabs.find((item) => item.id === drag)?.pinned !== t.pinned
      )
        return;
      const old = tabMotion.capture(bar);
      const right = source.offsetLeft < tab.offsetLeft;
      const r = tab.getBoundingClientRect();
      if (e.clientX > r.x + r.width / 2 !== right) return;
      tab[right ? "after" : "before"](source);
      tabMotion.play(bar, old);
    };
    tab.ondrop = (e) => {
      e.preventDefault();
      if (drag) {
        const index = Array.from(bar.children).findIndex(
          (node) => Number(node.dataset.tabId) === drag,
        );
        send("move", drag, drag === t.id ? s.tabs[index]?.id : t.id);
      }
      drag = null;
    };
    tab.ondragend = () => {
      if (!drag) return;
      drag = null;
      tabs(state, false);
    };
    tab.onclick = () => send("select", t.id);
    tab.onauxclick = (e) => {
      if (e.button === 1) send("close", t.id);
    };
    tab.oncontextmenu = (e) => {
      e.preventDefault();
      if (current.url) return send("tabMenu", t.id);
      popup(e, [
        [tr(t.pinned ? "Открепить" : "Закрепить"), () => send("pin", t.id)],
        [
          tr(t.muted ? "Включить звук" : "Выключить звук"),
          () => send("mute", t.id),
        ],
        [tr("Группа") + "…", () => editGroup(t)],
        [tr("Дублировать"), () => send("duplicate", t.id)],
        [tr("Закрыть остальные"), () => send("others", t.id)],
        [tr("Закрыть вкладку"), () => send("close", t.id)],
      ]);
    };
    const close = button("×", (e) => {
      e.stopPropagation();
      send("close", t.id);
    });
    close.title = tr("Закрыть вкладку");
    const glyph = t.url
      ? siteIcon(t)
      : icon(
          {
            home: "globe",
            settings: "settings",
            downloads: "download",
            bookmarks: "bookmark",
            history: "clock",
          }[t.page],
        );
    glyph.classList.add("tabicon");
    if (s.pixel && !t.url && t.page === "home") {
      const badge = el("img", null, "tabicon");
      badge.alt = "";
      badge.src = "generated/pixel-brand.png";
      tab.append(badge);
    } else tab.append(glyph);
    if (t.pinned) tab.append(icon("pin"));
    if (t.muted) tab.append(icon("volume-x"));
    if (t.group) {
      const tag = el("b", t.group, "group-tag");
      tag.title = t.group;
      tab.append(tag);
    }
    tab.append(el("span", t.title), close);
    return tab;
  });
  bar.replaceChildren(...nodes);
  tabMotion.play(bar, before);
  if (changed)
    bar.querySelector(".active")?.scrollIntoView({ inline: "nearest" });
}
function selectVisibleTab(id) {
  const bar = $("#tabs");
  const before = pixelSwitch.flight ? null : tabMotion.capture(bar);
  const active = bar.querySelector(".active");
  active?.classList.remove("active", "selected-now");
  active?.setAttribute("aria-selected", "false");
  const next = bar.querySelector('[data-tab-id="' + id + '"]');
  next.classList.add("active", "selected-now");
  next.setAttribute("aria-selected", "true");
  next.scrollIntoView({ inline: "nearest" });
  tabMotion.play(bar, before);
}
function render(s) {
  localize(s.settings.language);
  document.body.classList.remove("booting");
  const t = s.tabs.find((v) => v.id === s.active);
  const switched = current?.id !== t.id;
  const update =
    switched ||
    !!current?.url !== !!t.url ||
    current?.page !== t.page ||
    current?.error !== t.error;
  const tabsChanged =
    !state ||
    state.tabs.length !== s.tabs.length ||
    s.tabs.some((tab, i) => {
      const old = state.tabs[i];
      return (
        old.id !== tab.id ||
        old.pinned !== tab.pinned ||
        old.group !== tab.group ||
        old.muted !== tab.muted ||
        old.title !== tab.title ||
        old.url !== tab.url ||
        old.loading !== tab.loading ||
        old.page !== tab.page
      );
    });
  const spaceChanged = state?.pixel !== s.pixel;
  if (state && spaceChanged) {
    drag = null;
    homeDrafts[Number(state.pixel)] = {
      query: $(".search input")?.value || "",
      scroll: $(".modules")?.scrollTop || 0,
    };
    drawer.render({ key: "" });
    if (!state.pixel) island.finish();
    main.replaceChildren();
    homeData = undefined;
  }
  state = s;
  if (spaceChanged) {
    $(".logo img").src = s.pixel
      ? "generated/pixel-brand.png"
      : "generated/app.png";
    $("#island").inert = s.pixel;
  }
  current = t;
  document.documentElement.toggleAttribute("data-software", s.softwareGraphics);
  effects.setTurbo(s.settings.turboMode);
  $("#turbo").ariaPressed = String(s.settings.turboMode);
  $("#turbo").title = tr(
    s.settings.turboMode ? "Отключить Turbo Mode" : "Включить Turbo Mode",
  );
  applyTheme(
    s.settings,
    s.welcomeStep !== null,
    !!t.url && !t.error,
    s.softwareGraphics,
  );
  accessories(s, t);
  if (tabsChanged) tabs(s, switched);
  else if (switched && !drag) selectVisibleTab(t.id);
  if (
    (update && t.url) ||
    (!document.hasFocus() && document.activeElement === url)
  )
    url.blur();
  if (update) {
    clearTimeout(clockTimer);
    if (drawer.key === "studio" && (t.url || t.page !== "home"))
      drawer.select("");
    $("dialog").close();
    $("#popup").hidePopover();
  }
  if (update || document.activeElement !== url) url.value = t.url;
  $("#private").hidden = !s.incognito;
  $("#addons").hidden = !s.extensions.some((e) => e.popup);
  $("#home").hidden = !s.settings.home;
  if (!s.pixel) island.setExpanded(!s.settings.collapsed);
  welcome.render(s);
  drawer.sync(s);
  ambient.sync();
  pixels.sync();
  $("#max").title = s.max ? tr("Восстановить") : tr("Развернуть");
  paintIcon($("#max"), s.max ? "copy" : "square");
  $("#back").disabled = !s.back;
  $("#forward").disabled = !s.forward;
  $("#reload").disabled = !t.url;
  paintIcon($("#reload"), t.loading ? "x" : "rotate-cw");
  $("#reload").title = t.loading ? tr("Остановить") : tr("Обновить");
  $("#scheme").textContent = t.url
    ? t.url.startsWith("https:")
      ? "HTTPS"
      : tr("Не защищено")
    : "";
  $("#scheme").classList.toggle("warn", t.url.startsWith("http:"));
  $("#zoom").hidden = !t.url || s.zoom === 100;
  $("#zoom").textContent = s.zoom + "%";

  $("#bookmark").textContent = s.marked ? "★" : "☆";
  $("#find").hidden = !s.finding;
  if (!s.finding) {
    needle.value = "";
    $("#matches").textContent = "";
  }
  if (update) {
    if (!t.url && t.page === "home" && $(".start")) {
      if ($(".search input")) $(".search input").value = "";
      if ($(".links")) $(".links").scrollTop = 0;
      renderClock();
      return;
    }
    main.replaceChildren();
    main.scrollTop = 0;
    if (t.error) {
      const section = el("section");
      section.append(
        el("h1", tr("Не удалось открыть страницу")),
        el("p", t.error),
        button(tr("Повторить"), () => send("reload"), "primary"),
      );
      main.append(section);
    } else if (!t.url && !pixelSwitch.pending) send("ready");
  }
}
const siteIcons = {
  "youtube.com": "youtube",
  "t.me": "telegram",
  "telegram.org": "telegram",
  "roblox.com": "roblox",
  "chess.com": "game",
};
let savedIcons = {};
function siteIcon(link) {
  const image = savedIcons[new URL(link.url).origin];
  if (image) {
    const img = el("img", null, "site");
    img.src = image;
    img.alt = "";
    img.onerror = () => img.replaceWith(icon("globe"));
    return img;
  }
  const kind =
    siteIcons[new URL(link.url).hostname.replace(/^(www|web)\./, "")];
  if (!kind)
    return link.id
      ? icon("globe")
      : el("b", link.title.slice(0, 1).toUpperCase());
  if (kind === "game") return icon("gamepad-2");
  return el("i", null, "site " + kind);
}
function home(items) {
  const section = el("section", null, "start");
  const heading = el("h1");
  const mark = el("img");
  mark.src = state.pixel ? "generated/pixel-hls.png" : "generated/wordmark.png";
  mark.alt = "HLS";
  heading.append(mark);
  const form = el("form", null, "search"),
    input = el("input");
  input.placeholder = tr("Поиск в интернете");
  input.setAttribute("aria-label", input.placeholder);
  input.autocomplete = "off";
  const submit = el("button");
  submit.title = tr("Найти");
  submit.append(icon("search"));
  form.append(submit, input);
  form.onsubmit = (e) => {
    e.preventDefault();
    if (input.value.trim()) send("go", input.value);
    else input.focus();
  };
  const links = el("div", null, "links");
  for (const [index, link] of items.entries()) {
    const tile = el("div", null, "tile");
    const background = () => send("background", link.url);
    const open = button("", (e) =>
      e?.ctrlKey || e?.metaKey ? background() : send("go", link.url),
    );
    open.onauxclick = (e) => {
      if (e.button === 1) background();
    };
    open.title =
      (link.url === "https://www.chess.com/" ? tr(link.title) : link.title) +
      " · " +
      link.url;
    open.append(siteIcon(link));
    let timer;
    open.onpointerenter = () => {
      if (state.settings.turbo)
        timer = setTimeout(() => send("warm", link.url), 140);
    };
    open.onpointerleave = () => clearTimeout(timer);
    const remove = button(
      "×",
      () => send("remove", "shortcuts", link.url),
      "remove",
    );
    remove.title = tr("Удалить ярлык");
    tile.oncontextmenu = (e) =>
      popup(e, [
        [tr("Открыть"), open.onclick],
        [tr("Открыть в фоновой вкладке"), background],
        ...(index > 0
          ? [
              [
                tr("Переместить влево"),
                () => editHome("reorder", [index, index - 1]),
              ],
            ]
          : []),
        ...(index < items.length - 1
          ? [
              [
                tr("Переместить вправо"),
                () => editHome("reorder", [index, index + 1]),
              ],
            ]
          : []),
        [tr("Удалить ярлык"), remove.onclick],
      ]);
    reorderable(tile, "hls-shortcut", index, (from, to) =>
      editHome("reorder", [Number(from), to]),
    );
    tile.append(open, remove);
    links.append(tile);
  }
  const add = button("", () => {
    $("#shortcut").reset();
    $("dialog").showModal();
  });
  add.title = tr("Добавить ярлык");
  add.append(icon("plus"));
  const tile = el("div", null, "tile");
  tile.append(add);
  links.append(tile);
  composeHome(section, { logo: heading, search: form, links });
  if (state.incognito)
    section.append(
      el(
        "p",
        tr(
          "Приватное окно · История не ведётся. Скачанные файлы останутся на диске.",
        ),
      ),
    );
  const footer = el("footer");
  const ram = el("div", null, "ram");
  const label = el("span", "RAM …");
  label.id = "ram";
  const meter = el("progress");
  meter.max = 100;
  const detail = el("div");
  detail.append(label, meter);
  ram.append(icon("cpu"), detail);
  ram.title = tr(
    "Память процессов браузера относительно оперативной памяти компьютера",
  );
  footer.append(ram);
  for (const [key, title, glyph, tip] of [
    [
      "adblock",
      "AdBlock",
      "shield-check",
      tr("Блокировать запросы к основным рекламным доменам"),
    ],
    ...(state.pixel ? [["turboMode", tr("Турбо"), "zap", "Turbo Mode"]] : []),
  ]) {
    const action = button(title, () =>
      send("setting", key, !state.settings[key]),
    );
    action.prepend(icon(glyph));
    action.setAttribute("aria-pressed", String(state.settings[key]));
    action.title = tip;
    action.id = key;
    footer.append(action);
  }
  const studio = iconButton(
    "sliders-horizontal",
    "Настроить главный экран",
    () => drawer.select("studio"),
  );
  studio.id = "studio";
  footer.append(studio);
  section.append(footer);
  send("memory");
  return section;
}
function row(...nodes) {
  const r = el("div", null, "row");
  r.append(...nodes);
  return r;
}
function extensionRows() {
  if (state.incognito)
    return [row(el("span", tr("Расширения недоступны в приватном окне")))];
  const action = (name, label, id) => {
    const b = button(tr(label), () => send("addon", name, id));
    b.dataset.addon = name;
    return b;
  };
  const rows = [
    row(
      el("span", tr("Распакованное расширение Manifest V3")),
      action("install", "Добавить из папки"),
    ),
  ];
  rows.push(
    row(
      el(
        "small",
        tr(
          "После изменения расширений обновите открытые сайты. Поддерживается часть API Chrome.",
        ),
      ),
    ),
  );
  for (const e of state.extensions) {
    const title = el("div", e.name + " · " + e.version);
    const status = el(
      "small",
      tr(e.failed ? "Ошибка загрузки" : e.enabled ? "Включено" : "Отключено"),
    );
    title.append(el("br"), status);
    const r = row(title);
    if (e.popup) r.append(action("popup", "Открыть", e.folder));
    if (e.options) r.append(action("options", "Параметры", e.folder));
    r.append(
      e.enabled
        ? action("disable", "Отключить", e.folder)
        : action("enable", "Включить", e.folder),
      action("remove", "Удалить", e.folder),
    );
    rows.push(r);
  }
  return rows;
}
function settings(grants) {
  const section = el("section", null, "settings-page");
  section.append(el("h1", tr("Настройки")));
  const group = (title, ...rows) => {
    const card = el("div", null, "card");
    card.append(...rows);
    section.append(el("h2", title), card);
  };
  const setting = (label, key, options) => {
    const input = el(options ? "select" : "input");
    if (options) {
      for (const v of options) input.add(new Option(optionLabel(key, v), v));
      input.value = state.settings[key];
    } else {
      input.type = "checkbox";
      input.checked = state.settings[key];
    }
    input.setAttribute("aria-label", label);
    input.id = "setting-" + key;
    input.onchange = () =>
      send(
        "setting",
        key,
        options
          ? key === "zoom"
            ? Number(input.value)
            : input.value
          : input.checked,
      );
    return row(el("span", label), input);
  };
  group(
    tr("Основные"),
    setting(tr("Язык интерфейса"), "language", ["ru", "en"]),
    setting(tr("Показывать кнопку «Главная»"), "home"),
    ...(!state.incognito && !state.pixel
      ? [
          row(
            el("span", tr("Мастер настройки")),
            button(
              tr("Запустить заново"),
              () => send("welcome", "restart"),
              "restart-welcome",
            ),
          ),
        ]
      : []),
  );
  group(
    tr("Поисковая система"),
    setting(tr("Поиск по умолчанию"), "engine", state.engines),
  );
  group(
    tr("При запуске"),
    setting(tr("Восстанавливать окна и вкладки"), "restore"),
  );
  const privacy = [
    ...(!state.incognito
      ? [setting(tr("Сохранять историю"), "saveHistory")]
      : []),
    setting(tr("Блокировать рекламу"), "adblock"),
    setting(tr("Предварительное подключение"), "turbo"),
    row(
      el("span", tr("Данные браузера")),
      ...["history", "cookies", "cache"].map((key, i) =>
        button(
          [tr("Очистить историю"), tr("Удалить cookies"), tr("Очистить кеш")][
            i
          ],
          () => send("clear", key),
        ),
      ),
    ),
    row(
      el(
        "span",
        tr(
          "Разрешения запрещены по умолчанию. Управляйте ими через меню HTTPS-сайта. После отзыва перезагрузите сайт.",
        ),
      ),
    ),
  ];
  for (const [origin, keys] of Object.entries(grants))
    privacy.push(
      row(
        el("span", origin + " · " + keys.join(", ")),
        button(tr("Отозвать"), () => send("revoke", origin)),
      ),
    );
  group(tr("Конфиденциальность и безопасность"), ...privacy);
  group(
    tr("Загрузки"),
    setting(tr("Спрашивать, куда сохранить файл"), "ask"),
    row(
      el("span", state.directory),
      button(tr("Выбрать папку"), () => send("directory")),
    ),
  );
  group(
    tr("Внешний вид"),
    ...(!state.pixel
      ? [setting(tr("Оформление"), "theme", ["dark", "light"])]
      : []),
    setting("Turbo Mode", "turboMode"),
    setting(tr("Компактные списки"), "compact"),
    setting(
      tr("Масштаб при загрузке страницы"),
      "zoom",
      [75, 90, 100, 110, 125, 150],
    ),
  );
  if (state.pixel) {
    group(tr("Пиксельные эффекты"), ...pixelOptions());
  } else nightModeSettings(group, state.settings, send, section);
  group(tr("Расширения"), ...extensionRows());
  group(
    tr("О браузере"),
    row(
      el(
        "span",
        "HLS Browser " + state.version + " · Chromium " + state.chromium,
      ),
    ),
  );
  return section;
}
function transfer(t) {
  const status = {
    progressing: tr("Загрузка"),
    paused: tr("Пауза"),
    completed: tr("Скачано"),
    cancelled: tr("Отменено"),
    interrupted: tr("Прервано"),
  };
  const info = el("div", t.name);
  const size = (n) => (n / 1024).toFixed(1) + tr(" КБ");
  info.append(
    el(
      "small",
      status[t.status] +
        " · " +
        size(t.received) +
        (t.total > 0 ? " / " + size(t.total) : ""),
    ),
  );
  const act = (title, key) => button(title, () => send("download", t.id, key));
  if (["progressing", "paused"].includes(t.status))
    return row(
      info,
      t.status === "paused"
        ? act(tr("Продолжить"), "resume")
        : act(tr("Пауза"), "pause"),
      act(tr("Отменить"), "cancel"),
    );
  const r = row(info);
  if (t.status === "completed") r.append(act(tr("В папке"), "show"));
  r.append(act(tr("Убрать"), "remove"));
  return r;
}
function library(page, items) {
  const section = el("section"),
    card = el("div", null, "card");
  const tools = el("div", null, "tools");
  tools.append(
    el(
      "h1",
      {
        history: tr("История"),
        bookmarks: tr("Закладки"),
        downloads: tr("Загрузки"),
      }[page],
    ),
  );
  if (page === "history" && items.length)
    tools.append(
      button(tr("Очистить историю"), () => send("clear", "history")),
    );
  section.append(tools);
  const input = el("input", null, "filter");
  input.placeholder = tr("Поиск по списку");
  function draw() {
    card.replaceChildren();
    for (const l of items) {
      if (page === "downloads") {
        card.append(transfer(l));
        continue;
      }
      if (
        !(l.title + " " + l.url)
          .toLowerCase()
          .includes(input.value.toLowerCase())
      )
        continue;
      const open = button(l.title, () => send("openLink", l.url), "truncate");
      open.append(
        el(
          "small",
          (l.time
            ? new Date(l.time).toLocaleString(document.documentElement.lang) +
              " · "
            : "") + new URL(l.url).hostname,
          "truncate",
        ),
      );
      open.classList.add("visit");
      open.prepend(siteIcon(l));
      card.append(
        row(
          open,
          button(tr("Удалить"), () => send("remove", page, l.url)),
        ),
      );
    }
    if (!card.childElementCount)
      card.append(row(el("span", tr("Нет записей"))));
  }
  if (page !== "downloads") {
    section.append(input);
    input.oninput = draw;
  }
  section.append(card);
  draw();
  return section;
}
const homeDrafts = {};
listen((topic, data) => {
  if (topic === "scrollAddons")
    main
      .querySelector("[data-addon=install]")
      ?.scrollIntoView({ block: "center" });
  if (topic === "switched") pixelSwitch.committed();

  if (topic === "notes" && homeData) {
    homeData.config.notes = data;
    const notes = main.querySelector("textarea");
    if (notes && notes !== document.activeElement) notes.value = data;
  }
  if (topic === "state") render(data);
  if (topic === "panelData") drawer.render(data);
  if (topic === "dialog") hlsDialog(data);
  if (topic === "nightMenu") {
    if (state.pixel) {
      data.push([tr("Все вкладки"), "overview", ""]);
      if ($(".start"))
        data.push([tr("Настроить главный экран"), "customize", ""]);
      else data.push([tr("Главная"), "home", "Alt+Home"]);
    }

    const menu =
      document.activeElement?.dataset.action === "menu"
        ? document.activeElement
        : $("nav [data-action=menu]");
    const r = menu.getBoundingClientRect();
    popup(
      new MouseEvent("click", { clientX: r.right, clientY: r.bottom }),
      data.map(([title, action, hint]) => [
        title,
        () => (action === "customize" ? drawer.select("studio") : send(action)),
        hint,
      ]),
    );
  }
  if (topic === "welcomeError" || topic === "defaultResult")
    welcome.result(topic, data);
  if (topic === "island" && !state.pixel) island.setExpanded(data);
  if (topic === "memory" && $("#ram")) {
    $("#ram").textContent = "RAM " + (data.used / 1024).toFixed(1) + tr(" ГБ");
    $(".ram progress").value = (100 * data.used) / data.total;
  }
  if (topic === "escape") {
    url.value = current.url;
    url.blur();
    $("dialog").close();
  }
  if (topic === "focus") {
    url.focus();
    url.select();
  }
  if (topic === "find") {
    needle.focus();
    needle.select();
  }
  if (topic === "matches") $("#matches").textContent = data;
  if (topic === "notice") {
    const out = $("output");
    out.textContent = data;
    out.hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (out.hidden = true), 3200);
  }
  if (topic === "data" && data.page === current?.page && !current.url) {
    savedIcons = data.icons || {};
    const { page, items } = data;
    const scroll = main.scrollTop;
    if (data.home) homeData = data.home;
    const existing = new Set(
      [...main.querySelectorAll("[data-module]")].map(
        (node) => node.dataset.module,
      ),
    );
    const field = main.querySelector("input:focus,textarea:focus");
    const selector = field?.matches("textarea")
      ? "textarea"
      : field?.closest(".search")
        ? ".search input"
        : field?.closest(".home-card")
          ? ".home-card form input"
          : ".filter";
    const draft = field?.value;
    const oldGrid = main.querySelector(".modules")?.scrollTop;
    main.replaceChildren(
      page === "home"
        ? home(items)
        : page === "settings"
          ? settings(items)
          : library(page, items),
    );
    if (page === "home") {
      if (drawer.key === "studio")
        drawer.render({ key: "studio", icons: savedIcons });
      editLayout(drawer.key === "studio");
      renderClock();
      pixels.sync();
      const key = Number(state.pixel),
        draftHome = homeDrafts[key];
      if (draftHome) {
        if ($(".search input")) $(".search input").value = draftHome.query;
        $(".modules").scrollTop = draftHome.scroll;
        delete homeDrafts[key];
      }
      if (oldGrid) main.querySelector(".modules").scrollTop = oldGrid;
      if (
        !state.pixel &&
        !pixelSwitch.flight &&
        state.settings.ambient &&
        state.welcomeStep === null
      ) {
        for (const node of main.querySelectorAll("[data-module]"))
          if (!existing.has(node.dataset.module))
            effects.play(
              node,
              [
                { opacity: 0.35, translate: "0 5px" },
                { opacity: 1, translate: "0 0" },
              ],
              220,
            );
      }
    }
    if (field && selector !== ".home-card form input") {
      const replacement = main.querySelector(selector);
      if (replacement) {
        replacement.value = draft;
        if (selector === ".filter") replacement.oninput();
        replacement.focus({ preventScroll: true });
      }
    }
    main.scrollTop = scroll;
  }
});
send("ready");
installTooltips();
