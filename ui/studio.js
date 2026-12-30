const moduleLabels = {
  logo: "Логотип HLS",
  search: "Поиск",
  links: "Быстрый доступ",
  bookmarks: "Закладки",
  recent: "Недавние сайты",
  clock: "Часы",
  calendar: "Календарь",
  notes: "Заметки",
  tasks: "Задачи",
};
let homeData, clockTimer, privateImage;
const editHome = (key, value) => send("studio", key, value);
const toggleValue = (items, value) =>
  items.includes(value)
    ? items.filter((x) => x !== value)
    : items.concat(value);
function iconButton(glyph, label, run) {
  const node = button("", run);
  node.title = tr(label);
  node.append(icon(glyph));
  return node;
}
function moveModule(from, to) {
  const list = homeData.config.layout.slice();
  if (from === to || !list.includes(from) || !list.includes(to)) return;
  const index = list.indexOf(to);
  list.splice(list.indexOf(from), 1);
  list.splice(index, 0, from);
  editHome("layout", list);
}
function reorderable(node, type, id, move) {
  node.draggable = true;
  node.ondragstart = (e) => {
    e.stopPropagation();
    e.dataTransfer.setData(type, String(id));
  };
  node.ondragover = (e) => {
    if (!e.dataTransfer.types.includes(type)) return;
    e.stopPropagation();
    e.preventDefault();
    node.classList.add("over");
  };
  node.ondragleave = () => node.classList.remove("over");
  node.ondrop = (e) => {
    node.classList.remove("over");
    const from = e.dataTransfer.getData(type);
    if (!from) return;
    e.preventDefault();
    e.stopPropagation();
    if (from !== String(id)) move(from, id);
  };
}
function renderClock() {
  clearTimeout(clockTimer);
  if (effects.deep || effects.background || document.hidden) return;
  const clock = document.querySelector(".home-clock");
  const calendar = document.querySelector(".home-calendar");
  const hero = document.querySelector(".hero-value");
  if (!clock && !calendar && !hero) return;
  const date = new Date();
  const lang = document.documentElement.lang;
  if (clock || hero) {
    const time = date.toLocaleTimeString(lang, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: !homeData.config.format24,
    });
    if (clock) clock.textContent = time;
    if (hero)
      hero.textContent =
        homeData.config.heading === "time"
          ? time
          : date.toLocaleDateString(lang, {
              weekday: "long",
              day: "numeric",
              month: "long",
            });
  }
  if (calendar) {
    const year = date.getFullYear(),
      month = date.getMonth();
    calendar.replaceChildren(
      el(
        "strong",
        date.toLocaleDateString(lang, { year: "numeric", month: "long" }),
      ),
    );
    const grid = el("div");
    const first = new Date(year, month, 1);
    for (let i = 1; i <= 7; i++)
      grid.append(
        el(
          "small",
          new Date(2024, 0, i).toLocaleDateString(lang, { weekday: "short" }),
        ),
      );
    for (let i = 0; i < (first.getDay() + 6) % 7; i++) grid.append(el("span"));
    for (let day = 1; day <= new Date(year, month + 1, 0).getDate(); day++)
      grid.append(el("span", day, day === date.getDate() ? "today" : ""));
    calendar.append(grid);
  }
  clockTimer = setTimeout(renderClock, 60000 - (Date.now() % 60000));
}
document.addEventListener("visibilitychange", renderClock);
function homeCard(id, cfg) {
  const card = el("div", null, "home-card");
  card.append(el("h2", tr(moduleLabels[id])));
  if (id === "clock" || id === "calendar")
    card.append(el("div", null, "home-" + id));
  if (id === "recent" || id === "bookmarks") {
    const items =
      id === "recent"
        ? homeData.recent
        : homeData.bookmarks.filter((b) => cfg.pins.includes(b.url));
    for (const link of items) {
      const open = button("", () => send("go", link.url), "home-link");
      open.append(siteIcon(link), el("span", link.title, "truncate"));
      card.append(open);
    }
    if (!items.length) card.append(el("small", tr("Нет записей")));
  }
  if (id === "notes") {
    const notes = el("textarea");
    notes.value = cfg.notes;
    notes.ariaLabel = tr("Заметки");
    notes.maxLength = 16000;
    notes.oninput = () => {
      cfg.notes = notes.value;
      editHome("notes", notes.value);
    };
    card.append(notes);
  }
  if (id === "tasks") {
    const form = el("form"),
      field = el("input");
    field.placeholder = tr("Новая задача");
    field.maxLength = 240;
    form.append(
      field,
      iconButton("plus", "Добавить", () => {}),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      if (field.value.trim() && cfg.tasks.length < 200)
        editHome(
          "tasks",
          cfg.tasks.concat({ label: field.value.trim(), done: false }),
        );
    };
    if (cfg.tasks.length < 200) card.append(form);
    for (const [index, task] of cfg.tasks.entries()) {
      const entry = el("div", null, "task");
      const label = el("label"),
        check = el("input");
      check.type = "checkbox";
      check.checked = task.done;
      check.onchange = () => {
        task.done = check.checked;
        editHome("tasks", cfg.tasks);
      };
      label.append(check, task.label);
      entry.append(
        label,
        iconButton("x", "Удалить", () =>
          editHome(
            "tasks",
            cfg.tasks.filter((_, i) => i !== index),
          ),
        ),
      );
      card.append(entry);
    }
  }
  return card;
}
function composeHome(section, nodes) {
  const cfg = homeData.config;
  const grid = el("div", null, "modules");
  const ids = cfg.layout.filter((id) => !cfg.hidden.includes(id));
  section.classList.toggle(
    "custom",
    ids.join() !== "logo,search,links" ||
      ids.some((id) => !cfg.wide.includes(id)),
  );
  for (const id of ids) {
    const block = nodes[id] || homeCard(id, cfg);
    block.dataset.module = id;
    block.classList.toggle("wide", cfg.wide.includes(id));
    grid.append(block);
  }
  section.append(grid);
  if (Object.keys(cfg.positions).length)
    arrangeHome(section, grid, cfg.positions);
  setWallpaper(cfg);
  return grid;
}
function editLayout(editing) {
  const start = document.querySelector(".start");
  if (!start) return;
  start.classList.toggle("editing", editing);
  for (const block of start.querySelectorAll("[data-module]")) {
    if (editing)
      reorderable(block, "hls-module", block.dataset.module, moveModule);
    else {
      block.draggable = false;
      block.ondragstart =
        block.ondragover =
        block.ondragleave =
        block.ondrop =
          null;
    }
  }
}
function getImage() {
  return state.incognito ? privateImage : localStorage.getItem("hls-wallpaper");
}
function setWallpaper(cfg) {
  const root = document.documentElement;
  const choice = cfg.wallpaper;
  const asset =
    choice === "custom"
      ? getImage()
      : ["jade", "iris", "rose", "amber"].includes(choice)
        ? "generated/" + choice + ".webp"
        : ["morning", "landscape"].includes(choice)
          ? choice + ".png"
          : null;
  root.toggleAttribute(
    "data-scenic",
    ["jade", "iris", "rose", "amber"].includes(choice),
  );
  if (asset)
    root.style.setProperty("--custom-wallpaper", 'url("' + asset + '")');
  else root.style.removeProperty("--custom-wallpaper");
  for (const key of ["blur", "dim", "opacity"]) preview(key, cfg[key]);
}
function preview(key, value) {
  document.documentElement.style.setProperty(
    "--home-" + key,
    key === "blur" ? value + "px" : String(value / 100),
  );
}
async function uploadImage(file) {
  if (!file) return;
  try {
    if (
      file.size > 20 * 1024 * 1024 ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.type)
    )
      throw Error();
    const image = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / image.width, 1440 / image.height);
    const canvas = document.createElement("canvas");
    canvas.width = image.width * scale;
    canvas.height = image.height * scale;
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    image.close();
    const data = canvas.toDataURL("image/webp", 0.86);
    if (state.incognito) privateImage = data;
    else localStorage.setItem("hls-wallpaper", data);
    editHome("wallpaper", "custom");
  } catch {
    send("wallpaperError");
  }
}
function studioControls() {
  const cfg = homeData.config;
  const section = el("section", null, "studio-controls");
  section.append(
    el("h1", "Home Studio"),
    el("small", tr("Перетаскивайте модули или меняйте порядок стрелками.")),
  );
  const tools = el("div", null, "studio-actions");
  const place = button(tr("Расставить мышью"), startPlacement, "move-widgets");
  place.disabled = !cfg.layout.some((k) => !cfg.hidden.includes(k));
  tools.append(place);
  if (Object.keys(cfg.positions).length)
    tools.append(
      button(tr("Вернуть сетку"), () => editHome("positions", {}), "use-grid"),
    );
  section.append(tools);
  const hero = el("select");
  hero.ariaLabel = tr("Заголовок");
  for (const [id, label] of [
    ["logo", "Логотип HLS"],
    ["time", "Время"],
    ["date", "Дата"],
  ])
    hero.add(new Option(tr(label), id));
  hero.value = cfg.heading;
  hero.onchange = () => editHome("heading", hero.value);
  if (cfg.layout.includes("logo"))
    section.append(row(el("span", tr("Заголовок")), hero));
  for (const id of [
    ...cfg.layout,
    ...Object.keys(moduleLabels).filter((id) => !cfg.layout.includes(id)),
  ]) {
    const i = cfg.layout.indexOf(id);
    const item = row(el("span", tr(moduleLabels[id])));
    if (i < 0)
      item.append(
        iconButton("plus", "Добавить", () => {
          editHome(
            "hidden",
            cfg.hidden.filter((v) => v !== id),
          );
          editHome("layout", cfg.layout.concat(id));
        }),
      );
    else {
      const up = iconButton("arrow-up", "Выше", () =>
        moveModule(id, cfg.layout[i - 1]),
      );
      const down = iconButton("arrow-down", "Ниже", () =>
        moveModule(id, cfg.layout[i + 1]),
      );
      up.disabled = i === 0;
      down.disabled = i === cfg.layout.length - 1;
      item.append(
        up,
        down,
        iconButton(
          cfg.wide.includes(id) ? "minimize-2" : "maximize-2",
          "Изменить ширину",
          () => editHome("wide", toggleValue(cfg.wide, id)),
        ),
        iconButton(
          cfg.hidden.includes(id) ? "eye-off" : "eye",
          "Показать или скрыть",
          () => editHome("hidden", toggleValue(cfg.hidden, id)),
        ),
        iconButton("x", "Убрать", () =>
          editHome(
            "layout",
            cfg.layout.filter((k) => k !== id),
          ),
        ),
      );
      reorderable(item, "hls-module", id, moveModule);
    }
    item.dataset.name = id;
    section.append(item);
  }
  function checkbox(label, checked, fn) {
    const input = el("input");
    input.type = "checkbox";
    input.checked = checked;
    input.ariaLabel = label;
    input.onchange = () => fn(input.checked);
    section.append(row(el("span", label, "truncate"), input));
  }
  if (cfg.layout.includes("clock") || cfg.heading === "time")
    checkbox(tr("24-часовой формат"), cfg.format24, (v) =>
      editHome("format24", v),
    );
  if (cfg.layout.includes("bookmarks")) {
    section.append(el("h2", tr("Закладки")));
    for (const link of homeData.bookmarks)
      checkbox(link.title, cfg.pins.includes(link.url), () =>
        editHome("pins", toggleValue(cfg.pins, link.url)),
      );
    if (!homeData.bookmarks.length)
      section.append(el("small", tr("Нет записей")));
  }
  section.append(el("h2", tr("Оформление")));
  if (!state.pixel) {
    const wallpaper = el("select");
    wallpaper.ariaLabel = tr("Фон");
    for (const [value, title] of Object.entries({
      auto: "Фон HLS",
      landscape: "Горы",
      morning: "Рассвет",
      jade: "Изумруд",
      iris: "Ирис",
      amber: "Янтарь",
      rose: "Роза",
      ...(getImage() ? { custom: "Свой фон" } : {}),
    }))
      wallpaper.add(new Option(tr(title), value));
    wallpaper.value = cfg.wallpaper;
    wallpaper.onchange = () => editHome("wallpaper", wallpaper.value);
    const file = el("input");
    file.type = "file";
    file.hidden = true;
    file.accept = "image/jpeg,image/png,image/webp";
    file.onchange = () => uploadImage(file.files[0]);
    section.append(
      row(
        wallpaper,
        button(tr("Выбрать файл"), () => file.click()),
        file,
      ),
    );
    if (getImage())
      section.append(
        button(tr("Удалить свой фон"), () => {
          if (state.incognito) privateImage = null;
          else localStorage.removeItem("hls-wallpaper");
          editHome("wallpaper", "auto");
        }),
      );
  } else section.append(...pixelOptions());
  for (const [key, title, max] of [
    ["blur", "Размытие", 20],
    ["dim", "Затемнение", 85],
    ["opacity", "Непрозрачность карточек", 100],
  ]) {
    const input = el("input");
    if (state.pixel && key === "blur") continue;
    input.type = "range";
    input.min = 0;
    input.max = max;
    input.value = cfg[key];
    input.ariaLabel = tr(title);
    input.oninput = () => preview(key, input.value);
    input.onchange = () => editHome(key, Number(input.value));
    section.append(row(el("span", tr(title)), input));
  }
  if (!state.pixel)
    for (const [key, label] of [
      ["trail", "Звёздный след"],
      ["ambient", "Фоновые анимации"],
    ])
      checkbox(tr(label), state.settings[key], (v) => send("setting", key, v));
  section.append(
    button(tr("Восстановить композицию"), () => editHome("reset"), "primary"),
  );
  return section;
}
