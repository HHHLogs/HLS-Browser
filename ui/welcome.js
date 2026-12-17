function createWelcome(send) {
  const dialog = document.querySelector("#welcome");
  const center = dialog.querySelector(".welcome-center");
  const panel = dialog.querySelector(".welcome-panel");
  const progress = dialog.querySelector(".welcome-progress");
  const steps = Array.from({ length: 7 }, () => el("span"));
  progress.append(...steps);
  const engines = {
    Google: "google-icon",
    Яндекс: "yandex-ru",
    Bing: "bing",
    DuckDuckGo: "duckduckgo",
  };
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let step = null,
    language,
    settings,
    leaving = false,
    busy = false;
  dialog.oncancel = (e) => {
    e.preventDefault();
    if (step > 0) move("back");
  };

  function move(action) {
    if (leaving || busy) return;
    busy = true;
    send("welcome", action, step);
  }
  function action(label, command, primary = false) {
    const control = button(
      tr(label),
      () => move(command),
      primary ? "welcome-primary" : "welcome-secondary",
    );
    control.dataset.move = command;
    if (command === "back") control.prepend(icon("arrow-left"));
    if (primary) control.append(icon("arrow-right"));
    return control;
  }
  function heading(text) {
    const h = el("h1", tr(text));
    h.id = "welcome-title";
    h.tabIndex = -1;
    return h;
  }
  function brand() {
    const image = el("img", null, "welcome-mark");
    image.src = "generated/app.png";
    image.alt = "";
    return image;
  }
  function hero(done) {
    const h = heading(
      done ? "Всё готово. Добро пожаловать в" : "Добро пожаловать в",
    );
    h.append(" ", el("strong", "HLS Browser"));
    panel.append(
      brand(),
      h,
      done
        ? action("Начать пользоваться", "finish", true)
        : action("Начать", "next", true),
    );
    if (!done) panel.append(action("Пропустить настройку", "skip"));
  }
  function preview(theme) {
    const pane = el("div", null, "mini-browser");
    pane.dataset.variant = theme;
    pane.setAttribute("aria-hidden", "true");
    const top = el("div");
    top.append(el("i"), el("b"), el("i"));
    const view = el("div", null, "mini-view");
    const mark = el("img");
    mark.src = "generated/wordmark.png";
    mark.alt = "";
    view.append(mark, el("span"), el("i"));
    pane.append(top, view);
    return pane;
  }
  function choices(key, values) {
    const grid = el("div", null, "welcome-options options-" + key);
    for (const value of values) {
      const item = button(
        "",
        () => send("setting", key, value),
        "welcome-option",
      );
      item.dataset.key = key;
      item.dataset.value = value;
      if (key === "engine") {
        const image = el("img");
        image.src = "generated/" + engines[value] + ".svg";
        image.alt = "";
        item.append(image);
      }
      if (key === "theme") item.append(preview(value));
      if (key === "language") item.append(el("b", value.toUpperCase()));
      item.append(el("span", optionLabel(key, value)), icon("check"));
      grid.append(item);
    }
    return grid;
  }
  function privacy() {
    const list = el("div", null, "welcome-privacy");
    for (const [key, label, description, glyph] of [
      [
        "saveHistory",
        "Сохранять историю",
        "Записывать посещённые адреса в историю. Открытые вкладки сохраняются отдельно.",
        "clock",
      ],
      [
        "adblock",
        "Блокировать рекламу",
        "Ограничить запросы к известным рекламным доменам.",
        "shield-check",
      ],
      [
        "turbo",
        "Предварительное подключение",
        "Подключаться к сайту при наведении на ярлык до нажатия.",
        "zap",
      ],
    ]) {
      const entry = button("", () => send("setting", key, !settings[key]));
      entry.setAttribute("role", "switch");
      entry.dataset.key = key;
      const text = el("div");
      text.append(el("strong", tr(label)), el("span", tr(description)));
      entry.append(icon(glyph), text, el("i"));
      list.append(entry);
    }
    return list;
  }
  function content() {
    switch (step) {
      case 1:
        panel.append(
          heading("Выберите язык"),
          choices("language", ["ru", "en"]),
        );
        break;
      case 2:
        panel.append(
          heading("Выберите поисковую систему"),
          el("p", tr("Для адресной строки и поиска на главной странице.")),
          choices("engine", Object.keys(engines)),
        );
        break;
      case 3:
        panel.append(
          heading("Выберите оформление"),
          choices("theme", ["light", "dark"]),
        );
        break;
      case 4:
        panel.append(heading("Конфиденциальность"), privacy());
        break;
      case 5: {
        panel.append(
          brand(),
          heading("Браузер по умолчанию"),
          el("p", tr("Открывать ссылки из других приложений в HLS Browser.")),
        );
        const set = button(
          tr("Установить по умолчанию"),
          () => {
            set.disabled = true;
            send("defaultBrowser");
          },
          "welcome-primary",
        );
        set.id = "make-default";
        set.append(icon("arrow-up-right"));
        const later = action("Позже", "next");
        later.id = "later";
        panel.append(set, later);
        break;
      }
    }
    const nav = el("div", null, "welcome-nav");
    nav.append(action("Назад", "back"));
    if (step !== 5) nav.append(action("Далее", "next", true));
    panel.append(nav);
  }
  function result(topic, value) {
    if (!dialog.open || leaving) return;
    let message =
      "Не удалось сохранить настройки. Проверьте доступ к профилю и повторите попытку.";
    if (topic === "defaultResult") {
      if (step !== 5) return;
      const set = panel.querySelector("#make-default");
      if (!set.disabled) return;
      set.disabled = false;
      message = {
        settings: "Выберите HLS Browser в настройках системы.",
        registered: "Система подтвердила выбор HLS Browser.",
        failed:
          "Не удалось изменить настройки системы. Вы можете сделать это позже.",
      }[value];
      if (value !== "failed") {
        set.hidden = true;
        panel
          .querySelector("#later")
          .replaceWith(action("Далее", "next", true));
      }
    }
    busy = false;
    panel.querySelector("[role=status]").textContent = tr(message);
  }
  async function leave() {
    leaving = true;
    dialog.classList.add("leaving");
    if (!reduced.matches)
      await Promise.allSettled(
        dialog.getAnimations({ subtree: true }).map((a) => a.finished),
      );
    dialog.close();
    send("welcomeClosed");
    dialog.classList.remove("leaving");
    leaving = false;
    busy = false;
    if (!reduced.matches) {
      for (const node of document.querySelectorAll(
        "body > header, body > nav,#island,.start .search,.start .links",
      )) {
        node.animate(
          [
            { opacity: 0, translate: "0 6px" },
            { opacity: 1, translate: "0 0" },
          ],
          { duration: 280, easing: "ease-out" },
        );
      }
    }
  }
  function render(state) {
    settings = state.settings;
    const next = state.welcomeStep;
    if (next === null) {
      if (dialog.open && !leaving) {
        step = null;
        void leave();
      }
      return;
    }
    const max = dialog.querySelector("[data-action=max]");
    paintIcon(max, state.max ? "copy" : "square");
    max.title = tr(state.max ? "Восстановить" : "Развернуть");
    const changed = step !== next;
    if (changed || language !== settings.language) {
      step = next;
      language = settings.language;
      busy = false;
      const focused = document.activeElement?.dataset.value;
      const isHero = step === 0 || step === 6;
      dialog.dataset.step = step;
      panel.classList.toggle("hero", isHero);
      panel.replaceChildren();
      if (isHero) {
        hero(step === 6);
        if (step === 6) panel.append(action("Назад", "back"));
      } else content();
      const status = el("p");
      status.setAttribute("role", "status");
      panel.append(status);
      steps.forEach((node, index) => {
        node.className =
          index === step ? "current" : index < step ? "complete" : "";
      });
      progress.setAttribute("aria-label", tr("Шаг"));
      progress.setAttribute("aria-valuenow", step + 1);
      if (!dialog.open) {
        dialog.showModal();
      }
      center.scrollTop = 0;
      const focus =
        !changed && focused
          ? panel.querySelector('[data-value="' + focused + '"]')
          : panel.querySelector("h1");
      focus?.focus({ preventScroll: true });
      if (changed && !reduced.matches && !isHero)
        panel.animate(
          [
            { opacity: 0, transform: "translateY(10px) scale(.99)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 240, easing: "ease-out" },
        );
    }
    for (const node of panel.querySelectorAll("[data-key]")) {
      const { key, value } = node.dataset;
      if (value !== undefined)
        node.setAttribute("aria-pressed", String(settings[key] === value));
      else node.setAttribute("aria-checked", String(settings[key]));
    }
  }
  return { render, result };
}
