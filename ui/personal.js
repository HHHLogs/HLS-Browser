const scenery = [
  ["auto", "HLS", "#39aaff"],
  ["morning", "Рассвет", "#6096ff"],
  ["jade", "Изумруд", "#18db99"],
  ["iris", "Ирис", "#a482ff"],
  ["amber", "Янтарь", "#ffa338"],
  ["rose", "Роза", "#ff5588"],
];
function applyPersonal(s) {
  const root = document.documentElement;
  const { accent, tabStyle, searchStyle, font } = s.settings;
  root.toggleAttribute("data-personal", !s.pixel && s.welcomeStep === null);
  root.toggleAttribute("data-tinted", accent !== "#39aaff");
  root.style.setProperty("--tone", accent);
  root.dataset.tabs = tabStyle;
  root.dataset.searchStyle = searchStyle;
  root.dataset.font = font;
}
function themeControls() {
  const section = el("section", null, "themes");
  const set = (key, value) => send("appearance", key, value);
  const { settings: s, wallpaper } = state;
  section.append(el("h1", tr("Темы")));
  if (s.nightModeEnabled)
    section.append(
      el("small", tr("Цвета и фон появятся после выхода из Night Mode.")),
    );
  const gallery = el("div", null, "scenes");
  for (const [key, name, accent] of scenery) {
    const card = button("", () => set("preset", { wallpaper: key, accent }));
    card.dataset.scene = key;
    card.ariaPressed = String(wallpaper === key);
    const photo = el("img");
    photo.src =
      "generated/" + (key === "auto" ? "landscape" : key) + "-small.webp";
    photo.alt = "";
    photo.decoding = "async";
    card.append(photo, el("span", tr(name)));
    if (wallpaper === key) card.append(icon("check"));
    gallery.append(card);
  }
  section.append(gallery);
  const picker = el("input");
  picker.type = "color";
  picker.value = s.accent;
  picker.ariaLabel = tr("Свой цвет");
  picker.oninput = () => {
    const root = document.documentElement;
    root.toggleAttribute("data-tinted", true);
    root.style.setProperty("--tone", picker.value);
  };
  picker.onchange = () => set("accent", picker.value);
  const swatches = el("div", null, "swatches");
  for (const [, title, hex] of scenery) {
    const chip = button("", () => set("accent", hex));
    chip.title = tr(title);
    chip.style.backgroundColor = hex;
    chip.ariaPressed = String(s.accent === hex);
    swatches.append(chip);
  }
  swatches.append(picker);
  section.append(el("h2", tr("Цвет интерфейса")), swatches);
  function choice(label, key, options) {
    const select = el("select");
    select.ariaLabel = tr(label);
    select.dataset.choice = key;
    for (const [v, name] of Object.entries(options))
      select.add(new Option(tr(name), v));
    select.value = key === "wallpaper" ? wallpaper : s[key];
    select.onchange = () => set(key, select.value);
    return row(el("span", tr(label)), select);
  }
  section.append(
    choice("Фон", "wallpaper", {
      auto: "Фон HLS",
      landscape: "Горы",
      ...Object.fromEntries(scenery.slice(1).map(([k, label]) => [k, label])),
      ...(getImage() ? { custom: "Свой фон" } : {}),
    }),
    choice("Вкладки", "tabStyle", {
      standard: "Стандартные",
      pill: "Капсулы",
      square: "Прямые",
      line: "Линия",
    }),
    choice("Строка поиска", "searchStyle", {
      round: "Овальная",
      soft: "Скруглённая",
      square: "Прямая",
      line: "Линия",
    }),
    choice("Шрифт", "font", {
      system: "Системный",
      humanist: "Гуманистический",
      serif: "С засечками",
      mono: "Моноширинный",
    }),
    button(tr("Сбросить оформление"), () => set("reset"), "reset-look"),
  );
  return section;
}
