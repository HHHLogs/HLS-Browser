const $ = (s) => document.querySelector(s);
const { send, listen } = window.hls;
$("#tabs").onwheel = (e) => {
  if (e.deltaY) {
    e.preventDefault();
    $("#tabs").scrollLeft += e.deltaY;
  }
};
new ResizeObserver(() => {
  if (!drag)
    $("#tabs .active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}).observe($("#tabs"));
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
function hideOfferPassword() {
  const mask = $("#offer-mask");
  delete mask.dataset.revealed;
  mask.replaceChildren("••••••", icon("eye"));
  mask.title = tr("Показать пароль");
}
$("#offer-mask").onclick = () =>
  $("#offer-mask").dataset.revealed ? hideOfferPassword() : send("offerReveal");
$("#offer-mask").onblur = hideOfferPassword;
$("#offer-mask").onpointerleave = hideOfferPassword;
window.addEventListener("blur", hideOfferPassword);
const downloadButton = $("#download-toggle");
downloadButton.onclick = () =>
  send("downloadToggle", downloadButton.getBoundingClientRect().right);
document.addEventListener(
  "pointerdown",
  (e) => {
    if (
      !downloadButton.contains(e.target) &&
      downloadButton.ariaExpanded === "true"
    )
      send("downloadClose");
  },
  true,
);
const engine = $("#engine");
engine.onchange = () => send("setting", "engine", engine.value);
$("#bookmark").onclick = () =>
  send(current.url && !current.error ? "bookmark" : "bookmarks");
const island = createIsland(send);
const welcome = createWelcome(send);
const folderBar = new FolderBar();
const ambient = new AmbientController();
const pixelSwitch = new PixelTransition();
const pixels = new PixelEffects();
$("#turbo").onclick = () =>
  send("setting", "turboMode", !state.settings.turboMode);
const drawer = createDrawer(send);
$("#smart-connect").onclick = () =>
  drawer.select(drawer.key === "smartDetails" ? "" : "smart");
document.addEventListener(
  "pointerdown",
  (e) => {
    if (
      drawer.key === "smart" &&
      !e.target.closest("#drawer,#smart-connect,#popup,dialog")
    )
      drawer.select("");
  },
  true,
);
const popupPanel = $("#popup");
let popupToken;
function showMenu(rows, point, choose, token) {
  if (popupPanel.matches(":popover-open")) popupPanel.hidePopover();
  const owner = document.activeElement;
  const range =
    typeof owner?.selectionStart === "number"
      ? [owner.selectionStart, owner.selectionEnd]
      : null;
  const modal = document.querySelector("dialog[open]");
  if (modal) modal.append(popupPanel);
  popupToken = token;
  popupPanel.onbeforetoggle = (e) => {
    if (e.newState !== "closed") return;
    if (popupToken !== undefined) send("menuChoice", popupToken, -1);
    popupToken = undefined;
    popupPanel.onbeforetoggle = null;
    popupPanel.onkeydown = null;
    popupPanel.replaceChildren();
    if (modal) document.body.append(popupPanel);
    send("shellMenu", false);
  };
  renderHlsMenu(
    popupPanel,
    rows,
    (index) => {
      popupToken = undefined;
      popupPanel.hidePopover();
      if (owner?.isConnected) {
        owner.focus({ preventScroll: true });
        if (range) owner.setSelectionRange(...range);
      }
      choose(index);
    },
    () => {
      if (!popupPanel.matches(":popover-open")) popupPanel.showPopover();
      const w = popupPanel.offsetWidth,
        h = popupPanel.offsetHeight;
      popupPanel.style.left =
        Math.max(
          6,
          Math.min(innerWidth - w - 6, point.x - (point.right ? w : 0)),
        ) + "px";
      popupPanel.style.top =
        Math.max(6, Math.min(innerHeight - h - 6, point.y)) + "px";
    },
  );
  send("shellMenu", true);
}
// Editable group and folder names keep free text and use the same menu inside a modal.
function nameOptions(input, names) {
  if (!names.length) return;
  const field = el("span", null, "name-options");
  input.replaceWith(field);
  const open = () => {
    const r = input.getBoundingClientRect();
    const rows = names.map((label, index) => ({ label, index }));
    showMenu(rows, { x: r.left, y: r.bottom + 3 }, (i) => {
      if (i >= 0) input.value = names[i];
      input.focus();
    });
  };
  const list = button("", open);
  list.type = "button";
  list.setAttribute("aria-haspopup", "menu");
  list.ariaLabel = input.placeholder;
  list.append(icon("chevron-down"));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      open();
    }
  });
  field.append(input, list);
}
function popup(e, items) {
  e.preventDefault();
  const rows = items.map(([label, , accelerator], index) => ({
    label,
    index,
    accelerator,
  }));
  showMenu(rows, { x: e.clientX, y: e.clientY, right: e.alignRight }, (i) =>
    items[i]?.[1](),
  );
}
function hideMenu() {
  if (popupPanel.matches(":popover-open")) popupPanel.hidePopover();
}
document.addEventListener(
  "beforetoggle",
  (e) => {
    if (e.target.matches("dialog:not(#welcome)"))
      send("shellDialog", e.newState === "open");
    if (e.target.matches("select")) send("shellMenu", e.newState === "open");
  },
  true,
);
window.addEventListener("resize", hideMenu);
window.addEventListener("blur", hideMenu);
document.addEventListener(
  "contextmenu",
  (e) => {
    if (!e.target.closest("#popup"))
      send("menuAnchor", { x: e.clientX, y: e.clientY });
  },
  true,
);
function anchor(node) {
  const r = node.getBoundingClientRect(),
    right = r.right > innerWidth / 2;
  send("menuAnchor", { x: right ? r.right : r.left, y: r.bottom + 4, right });
}
document.addEventListener(
  "click",
  (e) => {
    const node = e.target.closest("button");
    if (
      node &&
      !node.closest("#popup") &&
      node.matches(
        "[data-action=menu],#hls-tools,#addons,#scheme,#bookmarks-bar button,#folder-more,#tabs-all",
      )
    )
      anchor(node);
  },
  true,
);
function enginePicker(e) {
  if (!current?.url || current.error) return;
  e.preventDefault();
  anchor(engine);
  send("engineMenu");
}
engine.addEventListener("pointerdown", (e) => {
  if (!e.button) enginePicker(e);
});
engine.addEventListener("keydown", (e) => {
  if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) enginePicker(e);
});
let ramTick;
function ramMonitor() {
  clearInterval(ramTick);
  if ($("#ram") && !effects.deep && !effects.background && !document.hidden)
    ramTick = setInterval(() => {
      if ($("#ram")) send("memory");
    }, 5000);
}
document.addEventListener("visibilitychange", ramMonitor);
ramMonitor();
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
  $("#bookmark").title = t.url
    ? tr(s.marked ? "Изменить закладку" : "Закладка (Ctrl+D)")
    : tr("Закладки");
  $("#bookmarks-bar").hidden = !s.settings.bookmarkBar;
  document.body.classList.toggle("landing", !t.url && t.page === "home");
}

const url = $("#url");
const addressBox = setupOmnibox(url);
for (const direction of ["back", "forward"]) {
  const control = $("#" + direction);
  control.oncontextmenu = (e) => {
    e.preventDefault();
    send("trail", direction);
  };
}
const needle = $("#needle");
needle.oninput = () => {
  $("#matches").textContent = "";
  send("text", needle.value, 0);
};
$("#find").onsubmit = (e) => {
  e.preventDefault();
  send("text", needle.value, 1);
};
needle.onkeydown = (e) => {
  if (e.key === "Enter" && e.shiftKey) {
    e.preventDefault();
    send("text", needle.value, -1);
  }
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
  if (drag && s.tabs.some((t) => t.id === drag)) return;
  drag = null;
  const bar = $("#tabs");
  const before = pixelSwitch.flight ? null : tabMotion.capture(bar);
  const shown = shownTabs(s.tabs, s.folder);
  const nodes = shown.map((t) => {
    const tab = el(
      "div",
      null,
      "tab" +
        (t.id === s.active ? " active" : "") +
        (t.loading ? " loading" : ""),
    );
    tab.setAttribute("role", "tab");
    tab.dataset.tabId = t.id;
    tab.tabIndex = t.id === s.active ? 0 : -1;
    tab.onkeydown = (e) => {
      if (e.target !== tab) return;
      const i = shown.indexOf(t);
      const neighbor = {
        ArrowLeft: (i + shown.length - 1) % shown.length,
        ArrowRight: (i + 1) % shown.length,
        Home: 0,
        End: shown.length - 1,
      }[e.key];
      if (neighbor !== undefined) {
        e.preventDefault();
        bar.children[neighbor]?.focus();
        send("select", shown[neighbor].id);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        send("select", t.id);
      } else if (e.key === "Delete") {
        e.preventDefault();
        send("close", t.id);
      }
    };
    tab.setAttribute("aria-selected", String(t.id === s.active));
    tab.title = t.title;
    if (changed && t.id === s.active) tab.classList.add("selected-now");
    if (t.sleeping) {
      tab.classList.add("sleeping");
      tab.title += " · " + tr("Вкладка выгружена");
    }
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
        shown.find((item) => item.id === drag)?.pinned !== t.pinned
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
        send("move", drag, drag === t.id ? shown[index]?.id : t.id);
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
      if (current.url && !current.error) return send("tabMenu", t.id);
      popup(e, [
        ...(t.loaded && t.id !== s.active && !t.error
          ? [
              [
                tr(t.sleeping ? "Разбудить вкладку" : "Усыпить вкладку"),
                () => send("tabSleep", t.id),
              ],
            ]
          : []),
        [tr(t.pinned ? "Открепить" : "Закрепить"), () => send("pin", t.id)],
        [
          tr(t.muted ? "Включить звук" : "Выключить звук"),
          () => send("mute", t.id),
        ],
        [tr("Папка") + "…", () => send("groupChoose", t.id)],
        [tr("Дублировать"), () => send("duplicate", t.id)],
        ...(t.url
          ? [[tr("Копировать адрес страницы"), () => send("copyTab", t.id)]]
          : []),
        ...(shown.slice(shown.indexOf(t) + 1).some((other) => !other.pinned)
          ? [[tr("Закрыть вкладки справа"), () => send("right", t.id)]]
          : []),
        ...(shown.some((other) => other.id !== t.id && !other.pinned)
          ? [[tr("Закрыть остальные"), () => send("others", t.id)]]
          : []),
        [tr("Закрыть вкладку"), () => send("close", t.id)],
      ]);
    };
    const close = button("×", (e) => {
      e.stopPropagation();
      send("close", t.id);
    });
    close.title = tr("Закрыть вкладку");
    const glyph = t.url
      ? siteIcon({ ...t, icon: "tab" + t.id })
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
    if (t.sleeping) {
      tab.classList.add("sleeping");
      const badge = icon("moon");
      badge.classList.add("sleep-badge");
      tab.append(badge);
      tab.title = tr("Вкладка спит") + " · " + tab.title;
    }
    if (t.pinned) tab.append(icon("pin"));
    if (t.muted || t.audible) {
      const sound = button(
        "",
        (e) => {
          e.stopPropagation();
          send("mute", t.id);
        },
        "sound-toggle",
      );
      sound.title = tr(t.muted ? "Включить звук" : "Выключить звук");
      sound.append(icon(t.muted ? "volume-x" : "volume-2"));
      tab.append(sound);
    }
    tab.append(el("span", t.title), close);
    return tab;
  });
  const focused = bar.contains(document.activeElement),
    place = bar.scrollLeft;
  bar.replaceChildren(...nodes);
  bar.scrollLeft = place;
  if (focused) bar.querySelector(".active")?.focus({ preventScroll: true });
  tabMotion.play(bar, before);
  if (changed)
    bar.querySelector(".active")?.scrollIntoView({ inline: "nearest" });
  folderBar.edges();
}
function selectVisibleTab(id) {
  const bar = $("#tabs");
  const before = pixelSwitch.flight ? null : tabMotion.capture(bar);
  const active = bar.querySelector(".active");
  active?.classList.remove("active", "selected-now");
  active?.setAttribute("aria-selected", "false");
  if (active) active.tabIndex = -1;
  const next = bar.querySelector('[data-tab-id="' + id + '"]');
  if (!next) return tabs(state, true);
  next.classList.add("active", "selected-now");
  next.setAttribute("aria-selected", "true");
  next.tabIndex = 0;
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
    state.folder !== s.folder ||
    state.tabs.length !== s.tabs.length ||
    s.tabs.some((tab, i) => {
      const old = state.tabs[i];
      return (
        old.id !== tab.id ||
        old.sleeping !== tab.sleeping ||
        old.loaded !== tab.loaded ||
        old.pinned !== tab.pinned ||
        old.group !== tab.group ||
        old.muted !== tab.muted ||
        old.audible !== tab.audible ||
        old.title !== tab.title ||
        old.url !== tab.url ||
        old.loading !== tab.loading ||
        old.sleeping !== tab.sleeping ||
        old.page !== tab.page
      );
    });
  const spaceChanged = state?.pixel !== s.pixel;
  if (
    state &&
    (state.tabs.length !== s.tabs.length ||
      switched ||
      spaceChanged ||
      state.settings.nightModeEnabled !== s.settings.nightModeEnabled ||
      state.settings.theme !== s.settings.theme ||
      s.settings.turboMode !== state.settings.turboMode)
  )
    hideMenu();
  if (state && spaceChanged) {
    drag = null;
    if (state.pixel) {
      $("#hls-tip")?.replaceChildren();
      delete homeDrafts[1];
      $("#shortcut").reset();
      $("#bookmarks-bar").replaceChildren();
      $("#popup").replaceChildren();
      $("output").hidden = true;
      $("output").textContent = "";
      clearTimeout(clockTimer);
      homeData = undefined;
    } else
      homeDrafts[0] = {
        query: $(".search input")?.value || "",
        scroll: $(".modules")?.scrollTop || 0,
      };
    drawer.render({ key: "" });
    if (!state.pixel) island.finish();
    main.replaceChildren();
    homeData = undefined;
  }
  state = s;
  smartIndicator(s.connect);
  updateIndicator();
  applyPersonal(s);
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
  folderBar.render(s);
  if (tabsChanged) tabs(s, switched);
  else if (switched && !drag) selectVisibleTab(t.id);
  if (
    (update && t.url) ||
    (!document.hasFocus() && document.activeElement === url)
  )
    url.blur();
  if (update || !s.settings.suggest) addressBox.hide();
  if (update) {
    clearTimeout(clockTimer);
    if (drawer.key === "studio" && (t.url || t.page !== "home"))
      drawer.select("");
    $("dialog").close();
    hideMenu();
  }
  if (
    update ||
    (document.activeElement !== url && !popupPanel.matches(":popover-open"))
  )
    url.value = t.url;
  $("#private").hidden = !s.incognito;
  $("#addons").hidden = !s.extensions.some((e) => e.popup);
  $("#home").hidden = !s.settings.home;
  if (!s.pixel) island.setExpanded(!s.settings.collapsed);
  welcome.render(s);
  drawer.sync(s, tabsChanged || switched);
  ambient.sync();
  pixels.sync();
  $("#max").title = s.max ? tr("Восстановить") : tr("Развернуть");
  paintIcon($("#max"), s.max ? "copy" : "square");
  $("#back").disabled = !s.back;
  $("#forward").disabled = !s.forward;
  $("#reload").disabled = !t.url;
  paintIcon($("#reload"), t.loading ? "x" : "rotate-cw");
  $("#reload").title = t.loading ? tr("Остановить") : tr("Обновить");
  $("#scheme").hidden = !t.url;
  $("#scheme").disabled = !!(t.error || t.loading);
  $("#scheme").textContent = t.connection;
  $("#scheme").classList.toggle("warn", !!t.error || t.url.startsWith("http:"));
  $("#scheme").classList.toggle("failed", !!t.error);
  $("#zoom").hidden = !t.url || s.zoom === s.settings.zoom;
  $("#zoom").textContent = s.zoom + "%";

  $("#bookmark").textContent = s.marked ? "★" : "☆";
  $("#offer").hidden = !s.offer;
  hideOfferPassword();
  $("#offer-icon").replaceChildren();
  if (s.offer) {
    $("#offer-icon").append(siteIcon({ url: s.offer.origin, id: "site" }));
    $("#offer-mask").hidden = !!s.offer.contact;
    $("#offer span").textContent =
      tr(
        s.offer.contact
          ? "Сохранить контактные данные?"
          : s.offer.update
            ? "Обновить сохранённый пароль?"
            : "Сохранить пароль в HLS Vault?",
      ) +
      " " +
      new URL(s.offer.origin).host +
      " · " +
      s.offer.login;
    for (const [action, label] of Object.entries({
      offerSave: s.offer.update ? "Обновить" : "Сохранить",
      offerLater: "Не сейчас",
      offerNever: "Никогда для этого сайта",
    }))
      $("#offer [data-action=" + action + "]").textContent = tr(label);
  }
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
    ramMonitor();
    main.scrollTop = 0;
    if (t.error) {
      const section = el("section", null, "page-error");
      section.setAttribute("role", "alert");
      const blocked = t.error.startsWith("HLS Shield ·");
      section.append(
        icon(blocked ? "shield-alert" : "wifi"),
        el(
          "h1",
          tr(blocked ? "Сайт заблокирован" : "Не удалось открыть страницу"),
        ),
        ...(t.explain ? [el("p", t.explain)] : []),
        el("p", t.error, t.explain ? "muted" : undefined),
        blocked
          ? button(tr("На главную"), () => send("home"), "primary")
          : button(tr("Повторить"), () => send("reload"), "primary"),
        ...(/ERR_CERT_/.test(t.error)
          ? [
              button(tr("Открыть центр безопасности"), () =>
                send("authorities"),
              ),
            ]
          : []),
      );
      if (/ERR_(NAME_NOT_RESOLVED|DNS_)/.test(t.error) && s.connect.secureDns)
        section.append(
          el(
            "p",
            tr(
              "Имена сайтов HLS узнаёт через зашифрованный DNS. Страница входа Wi‑Fi или сайт внутри офиса могут быть известны только обычному. Тогда имена сайтов увидит ваш провайдер — до перезапуска браузера.",
            ),
          ),
          button(tr("Попробовать обычный DNS"), () => send("systemDns")),
        );
      if (t.plain)
        section.append(
          button(tr("Открыть без шифрования"), () => send("openPlain", t.url)),
        );
      if (t.danger)
        section.append(
          el(
            "p",
            tr(
              "Такие сайты крадут пароли и деньги или заражают компьютер. Если вы уверены, что это ошибка списка, сайт можно открыть до закрытия браузера.",
            ),
          ),
          button(tr("Открыть всё равно"), () => send("openDangerous", t.url)),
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
// A tab has the icon of its page. Everything else shows the one of the site.
function siteIcon(link) {
  const node = siteGlyph(link);
  node.dataset.siteOrigin = new URL(link.url).origin;
  if (link.icon) node.dataset.siteTab = link.icon;
  return node;
}
// Patch only the glyph. The tab strip, home widgets and library retain focus
// and scroll positions when a favicon finishes loading in the background.
function applyIcons(origin) {
  for (const node of document.querySelectorAll("[data-site-origin]")) {
    const { siteOrigin: host, siteTab: own } = node.dataset;
    if (origin && origin !== host && origin !== own) continue;
    if (!savedIcons[own] && !savedIcons[host] && node.tagName !== "IMG")
      continue;
    const glyph = siteIcon({ url: host, id: "site", icon: own });
    if (node.classList.contains("tabicon")) glyph.classList.add("tabicon");
    node.replaceWith(glyph);
  }
}
function siteGlyph(link) {
  const image = savedIcons[link.icon] ?? savedIcons[new URL(link.url).origin];
  if (image) {
    const img = el("img", null, "site");
    img.src = image;
    img.alt = "";
    img.onload = () => markTone(img);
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
  const mode = homeData.config.heading;
  if (mode === "logo") heading.append(mark);
  else {
    heading.classList.add("hero-value");
    if (mode === "date") heading.classList.add("hero-date");
  }
  heading.tabIndex = 0;
  heading.role = "button";
  heading.title = tr("Логотип, время или дата");
  heading.onclick = () => {
    if (!section.matches(".placing,.editing"))
      editHome("heading", { logo: "time", time: "date", date: "logo" }[mode]);
  };
  heading.onkeydown = (e) => {
    if (["Enter", " "].includes(e.key)) {
      e.preventDefault();
      heading.click();
    }
  };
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
        timer = setTimeout(() => {
          if (open.isConnected) send("warm", link.url);
        }, 140);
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
  if (!effects.background && !effects.deep && !document.hidden) send("memory");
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
      tr(
        e.failed
          ? "Расширение не загружено. Проверьте файлы или переустановите из доверенного источника."
          : e.enabled
            ? "Включено"
            : "Отключено",
      ),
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
function settingRow(label, key, options) {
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
        ? ["zoom", "historyDays"].includes(key)
          ? Number(input.value)
          : input.value
        : input.checked,
    );
  return row(el("span", label), input);
}
function explained(line, text) {
  line.querySelector("span").append(el("small", tr(text)));
  return line;
}
function listsRow() {
  const { phase, time } = state.lists;
  const text = {
    checking: tr("Списки обновляются…"),
    failed: tr("Не удалось обновить списки. Работают прежние."),
    idle: time
      ? tr("Списки обновлены") +
        " " +
        new Date(time).toLocaleString(state.settings.language)
      : tr("Списки из этой версии браузера"),
  }[phase];
  const refresh = button(tr("Обновить сейчас"), () => send("refreshLists"));
  refresh.disabled = phase === "checking";
  const info = el("span", text);
  info.append(
    el(
      "small",
      tr(
        "Списки загружаются у их авторов: easylist.to, easylist-downloads.adblockplus.org, malware-filter.gitlab.io. Адреса ваших сайтов туда не отправляются.",
      ),
    ),
  );
  const line = row(info, refresh);
  line.id = "lists-row";
  return line;
}
function withHint(title, hint) {
  const info = el("span", tr(title));
  info.append(el("small", tr(hint)));
  return info;
}
let moved = {};
// Tabs, bookmarks and passwords of another browser.
function moveRows() {
  const card = el("div");
  card.id = "move-rows";
  const line = (title, hint, ...buttons) => {
    const info = el("span", title);
    if (hint) info.append(el("small", hint));
    card.append(row(info, ...buttons));
  };
  line(
    tr("Вкладки и закладки"),
    tr(
      "Яндекс Браузер, Chrome и Edge. HLS прочитает их на этом компьютере и никуда не отправит. Перед переносом закройте тот браузер.",
    ),
    button(tr("Найти браузеры"), () => send("moveFind")),
  );
  for (const { id, browser, profile } of moved.found ?? [])
    line(
      tr(browser) + " · " + profile,
      "",
      button(tr("Вкладки"), () => send("moveTake", "tabs", id)),
      button(tr("Закладки"), () => send("moveTake", "bookmarks", id)),
    );
  if (moved.message) {
    const note = row(
      el("strong", tr(moved.message) + (moved.count ? " " + moved.count : "")),
    );
    note.role = "status";
    card.append(note);
  }
  line(
    tr("Пароли"),
    tr(
      "В Яндекс Браузере откройте Настройки → Пароли и данные, в меню выберите «Экспортировать пароли» и сохраните текстовый файл. Затем откройте HLS Vault и нажмите «Импорт паролей из файла».",
    ),
    button(tr("Открыть HLS Vault"), () => send("tool", "vault")),
  );
  return card;
}
function settings(grants, previous) {
  const section = el("section", null, "settings-page");
  section.append(el("h1", tr("Настройки")));
  const query = el("input", null, "filter settings-filter");
  query.type = "search";
  query.placeholder = tr("Поиск по настройкам");
  query.ariaLabel = query.placeholder;
  query.value = previous?.querySelector(".settings-filter")?.value || "";
  const empty = el("p", tr("Нет записей"));
  const groups = [];
  section.append(query, empty);
  query.oninput = () => {
    const terms = query.value.trim().toLowerCase().split(/\s+/);
    let found = false;
    for (const { heading, card, text } of groups) {
      const match = terms.every((term) => text.includes(term));
      heading.hidden = card.hidden = !match;
      if (match) found = true;
    }
    empty.hidden = found;
  };
  const group = (title, ...rows) => {
    const card = el("div", null, "card"),
      heading = el("h2", title);
    card.append(...rows);
    groups.push({
      heading,
      card,
      text: [title, ...rows.map((r) => r.textContent)].join(" ").toLowerCase(),
    });
    section.append(heading, card);
  };
  const setting = settingRow;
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
  if (!state.incognito) group(tr("Перенос из другого браузера"), moveRows());
  if (!state.incognito)
    group(
      tr("Копия профиля"),
      row(
        withHint(
          "Сохранить всё в один файл",
          "Закладки, вкладки, история, настройки и хранилище паролей. Файл закрыт вашим паролем и откроется на любом компьютере.",
        ),
        button(tr("Сохранить"), () => send("copySave")),
      ),
      row(
        withHint(
          "Восстановить из копии",
          "Если Windows переустановлена или сброшен её пароль, данные браузера вернёт только такая копия.",
        ),
        button(tr("Восстановить"), () => send("copyRestore")),
      ),
    );
  group(
    tr("Поисковая система"),
    setting(tr("Поиск по умолчанию"), "engine", state.engines),
    setting(tr("Локальные подсказки в адресной строке"), "suggest"),
  );
  group(
    tr("При запуске"),
    setting(tr("Восстанавливать окна и вкладки"), "restore"),
    ...(!state.incognito
      ? [
          setting(tr("При закрытии оставлять браузер в трее"), "closeToTray"),
          row(
            el(
              "small",
              tr(
                "Последнее обычное окно скрывается. Для полного выхода нажмите правой кнопкой на значок HLS в трее и выберите «Выйти из HLS Browser».",
              ),
            ),
          ),
        ]
      : []),
    row(
      el(
        "small",
        tr(
          "Адреса открытых вкладок сохраняются отдельно. При отключённой истории адреса с параметрами или фрагментом не восстанавливаются.",
        ),
      ),
    ),
  );
  if (!state.incognito)
    group(
      tr("Память"),
      setting(tr("Persistence · Усыплять вкладки в фоне"), "persistence"),
      row(
        el(
          "small",
          tr(
            "В трее, при сворачивании или блокировке экрана вкладки остаются в памяти. Музыка, загрузки и сайты из исключений Smart Sleep продолжают работать.",
          ),
        ),
      ),
      setting(tr("Выгружать неактивные вкладки через 30 минут"), "sleepTabs"),
      row(
        el(
          "small",
          tr(
            "При возврате страница загрузится заново. Состояние сайта может быть потеряно.",
          ),
        ),
      ),
    );
  group(
    tr("Инструменты HLS"),
    row(
      el("span", "Smart Sleep"),
      button(tr("Настроить"), () => send("tool", "sleep")),
    ),
    row(
      el("span", "HLS Vault"),
      button(tr("Открыть"), () => send("tool", "vault")),
    ),
    row(
      el("span", "HLS Shield"),
      button(tr("Защита"), () => send("tool", "shield")),
    ),
    setting(tr("Язык перевода"), "translationTarget", ["ru", "en"]),
  );
  group(
    "HLS Deep Sleep",
    setting(tr("Усыплять все вкладки во всех окнах"), "deepSleepAll"),
    row(
      el("span", tr("Глубокий сон")),
      button(tr("Усыпить браузер"), () => send("deepSleep")),
    ),
  );
  group("HLS Connect", ...connectRows(setting));
  group(
    tr("Сертификаты и безопасность"),
    row(
      el("span", tr("Соединение, защита сайта и сертификаты Windows")),
      button(tr("Открыть центр безопасности"), () => send("authorities")),
    ),
    row(
      el("span", tr("Журнал ошибок. Адресов сайтов и паролей в нём нет.")),
      button(tr("Открыть папку"), () => send("openLogs")),
    ),
    row(
      button(tr("Инструкция на Госуслугах"), () =>
        send("openLink", "https://www.gosuslugi.ru/crt"),
      ),
    ),
  );
  const privacy = [
    ...(!state.incognito
      ? [setting(tr("Сохранять историю"), "saveHistory")]
      : []),
    setting(tr("Открывать сайты только с шифрованием (HTTPS)"), "httpsFirst"),
    explained(
      setting(tr("Скрывать приметы компьютера от сайтов"), "disguise"),
      "Сайты видят обычный компьютер вместо вашей видеокарты, экрана, процессора и памяти. Если банк или программа на сайте просит лишние подтверждения, отключите это для одного сайта в меню слева от адреса.",
    ),
    setting(tr("Блокировать рекламу"), "adblock"),
    setting(tr("Блокировать счётчики и слежку"), "blockTrackers"),
    setting(tr("Не передавать cookie посторонним сайтам"), "blockCookies"),
    row(
      el(
        "small",
        tr(
          "Мошеннические сайты и доступ сайтов к программам на этом компьютере закрыты всегда. Если сайт работает неправильно, ослабьте защиту для него в меню сайта.",
        ),
      ),
    ),
    ...(!state.incognito
      ? [
          setting(
            tr("Обновлять списки рекламы и опасных сайтов раз в день"),
            "updateLists",
          ),
          listsRow(),
          explained(
            setting(tr("Хранить историю"), "historyDays", [0, 90, 30, 7, 1]),
            "История, закладки и открытые вкладки хранятся на диске в зашифрованном виде. Прочитать их может только ваша учётная запись Windows.",
          ),
          setting(
            tr("Предлагать сохранять пароли в HLS Vault"),
            "savePasswords",
          ),
          setting(
            tr("Удалять историю и список загрузок при закрытии браузера"),
            "exitHistory",
          ),
          explained(
            setting(
              tr("Удалять cookie и данные сайтов при закрытии браузера"),
              "exitSites",
            ),
            "После каждого запуска на сайты придётся входить заново.",
          ),
        ]
      : []),
    setting(tr("Предварительное подключение"), "turbo"),
    row(
      el("span", tr("Данные браузера")),
      ...["history", "cookies", "cache"].map((key, i) =>
        button(
          [
            tr("Очистить историю"),
            tr("Удалить cookies и данные сайтов"),
            tr("Очистить кеш"),
          ][i],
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
        el(
          "span",
          origin +
            " · " +
            keys
              .map((k) =>
                tr(
                  {
                    notifications: "Уведомления",
                    media: "Камера и микрофон",
                    geolocation: "Геолокация",
                    localPrograms: "Доступ к программам на этом компьютере",
                    unshielded: "Разрешить рекламу и счётчики",
                    undisguised: "Показывать настоящие приметы компьютера",
                  }[k] || k,
                ),
              )
              .join(", "),
        ),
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
    setting(tr("Панель закладок"), "bookmarkBar"),
    setting(
      tr("Масштаб при загрузке страницы"),
      "zoom",
      [75, 90, 100, 110, 125, 150],
    ),
  );
  const zooms = Object.entries(state.siteZoom);
  if (zooms.length)
    group(
      tr("Масштаб сайтов"),
      ...zooms.map(([origin, percent]) =>
        row(
          el("span", origin + " · " + percent + "%"),
          button(tr("Сбросить"), () => send("forgetZoom", origin)),
        ),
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
    ...(state.update ? updateRows(setting) : []),
  );
  query.oninput();
  return section;
}
const homeDrafts = {};
listen((topic, data) => {
  if (topic === "background") {
    effects.background = data;
    document.documentElement.toggleAttribute("data-resting", data);
    effects.notify();
    renderClock();
    monitorConnect();
    ramMonitor();
    return;
  }
  if (topic === "transferDelta") {
    for (const view of document.querySelectorAll(".downloads-page"))
      view.progress(data);
    return;
  }
  if (topic === "offerSecret" && data && !$("#offer").hidden) {
    const mask = $("#offer-mask");
    mask.dataset.revealed = "true";
    mask.replaceChildren(data, icon("eye-off"));
    mask.title = tr("Скрыть пароль");
    setTimeout(hideOfferPassword, 5000);
    return;
  }
  if (featureEvent(topic, data)) return;
  addressBox.receive(topic, data);
  if (topic === "scrollConnect") {
    const filter = main.querySelector(".settings-filter");
    if (filter) {
      filter.value = "";
      filter.oninput();
    }
    const card = main.querySelector(".connect");
    card
      ?.closest(".card")
      ?.previousElementSibling?.scrollIntoView({ block: "start" });
    card?.querySelector(".connect-check")?.focus({ preventScroll: true });
  }
  if (topic === "connectionState" && state) {
    state.connect = data;
    smartIndicator(data);
    for (const card of document.querySelectorAll(".connect"))
      card.syncNetwork(data);
  }
  if (topic === "serviceSamples")
    for (const card of document.querySelectorAll(".connect"))
      card.syncSamples(data);
  if (topic === "railClick" && !state?.pixel) {
    const target = [...document.querySelectorAll("#rail button")].find(
      (b) => (b.dataset.action || b.id) === data,
    );
    target?.click();
  }
  if (topic === "listStatus" && state) {
    state.lists = data;
    $("#lists-row")?.replaceWith(listsRow());
  }
  if (topic === "moveState" && state) {
    moved = { ...data, found: data.found ?? moved.found };
    $("#move-rows")?.replaceWith(moveRows());
  }
  if (topic === "updateStatus" && state?.update) {
    state.update = data;
    updateIndicator();
    for (const line of document.querySelectorAll(".update-row"))
      line.syncUpdate(data);
  }
  if (topic === "scrollUpdate") {
    const query = main.querySelector(".settings-filter");
    if (query) {
      query.value = "";
      query.oninput();
    }
    const line = main.querySelector(".update-row");
    line?.scrollIntoView({ block: "center" });
    line?.querySelector("button")?.focus({ preventScroll: true });
  }
  if (topic === "icons") {
    savedIcons = data;
    applyIcons();
  }
  if (topic === "icon") {
    if (data.image) savedIcons[data.origin] = data.image;
    else delete savedIcons[data.origin];
    applyIcons(data.origin);
  }
  if (topic === "paintIcon")
    void smallIcon(data.image).then((image) =>
      send("iconPainted", data.id, image),
    );
  if (topic === "fullscreen") {
    const strip = $("#fullscreen-strip");
    strip.hidden = !data;
    strip.querySelector("span").textContent = data;
    strip.querySelector("button").textContent =
      tr("Выйти из полноэкранного режима") + " · Esc";
  }
  if (topic === "downloadFocus" && !downloadButton.hidden)
    downloadButton.focus({ preventScroll: true });
  if (topic === "downloadOpen") downloadButton.ariaExpanded = String(data);
  if (topic === "transferProgress") transferProgress(data);
  if (topic === "transfers")
    for (const view of document.querySelectorAll(".downloads-page"))
      view.refreshTransfers(data);
  if (topic === "bookmarkStrip") bookmarkStrip(data);
  if (topic === "bookmarkEditor") bookmarkEditor(data);
  if (topic === "bookmarkError") {
    const box = $("#bookmark-editor");
    if (box) box.querySelector("[role=alert]").textContent = tr(data);
  }
  if (topic === "closeBookmark") {
    const box = $("#bookmark-editor");
    box?.close();
    box?.remove();
  }
  if (topic === "focusFilter") {
    const field =
      $("#drawer[data-open] .filter") || main.querySelector(".filter");
    field?.focus();
    field?.select();
  }
  if (topic === "scrollPrivacy" || topic === "scrollAddons") {
    const query = main.querySelector(".settings-filter");
    if (query) {
      query.value = "";
      query.oninput();
    }
  }
  if (topic === "scrollPrivacy") {
    const option = main.querySelector("#setting-adblock");
    option?.closest(".card")?.scrollIntoView({ block: "center" });
    option?.focus({ preventScroll: true });
  }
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
  if (topic === "focusFilter") drawer.focusFilter();
  if (topic === "security") {
    securityReport = data;
    drawer.security();
  }
  if (topic === "dialog") hlsDialog(data);
  if (topic === "dialogClose") closeDialog();
  if (topic === "menuModel")
    showMenu(
      data.rows,
      data.position,
      (index) => send("menuChoice", data.token, index),
      data.token,
    );
  if (topic === "menuDismiss" && popupToken === data) hideMenu();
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
      {
        preventDefault() {},
        clientX: r.right,
        clientY: r.bottom + 4,
        alignRight: true,
      },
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
    const filter = main.querySelector(".filter:focus");
    if (filter) {
      if (filter.value) {
        filter.value = "";
        filter.oninput();
      } else filter.blur();
      return;
    }
    url.value = current.url;
    url.blur();
    $("dialog").close();
  }
  if (topic === "focus") {
    addressBox.hide();
    url.focus();
    url.select();
  }
  if (topic === "repeatFind") send("text", needle.value, data);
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
    const { page, items } = data;
    const scroll = main.scrollTop;
    if (data.home) homeData = data.home;
    const existing = new Set(
      [...main.querySelectorAll("[data-module]")].map(
        (node) => node.dataset.module,
      ),
    );
    const field = main.querySelector("input:focus,textarea:focus,select:focus");
    const selector = field?.id
      ? "#" + CSS.escape(field.id)
      : field?.matches("textarea")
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
          ? settings(items, main)
          : library(page, items, main),
    );
    ramMonitor();
    if (page === "home") {
      if (drawer.key === "studio") drawer.render({ key: "studio" });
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
        // Setting controls have just been rendered from the current profile.
        // Never put their value (e.g. "on") into the list's search field.
        if (!field.id && !field.matches("select")) replacement.value = draft;
        replacement.focus({ preventScroll: true });
        if (field.selectionStart != null && replacement.selectionStart != null)
          replacement.setSelectionRange(
            field.selectionStart,
            field.selectionEnd,
          );
      }
    }
    main.scrollTop = scroll;
  }
});
send("ready");
installTooltips();
