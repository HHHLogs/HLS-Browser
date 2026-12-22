const root = document.documentElement;
const effects = new EventTarget();
const tr = (text) => (root.lang === "en" ? (english[text] ?? text) : text);
const buttons = [...document.querySelectorAll("#rail button")];
for (const b of buttons) {
  b.dataset.label = b.title;
  b.onclick = () => railBridge.pick(b.dataset.action || b.id);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  use.setAttribute("href", "#" + b.dataset.icon);
  svg.append(use);
  b.append(svg);
}
let floating;
railBridge.listen((config) => {
  root.lang = config.language;
  root.dataset.theme = config.theme;
  root.style.setProperty("--tone", config.accent);
  root.toggleAttribute("data-tinted", config.accent !== "#39aaff");
  root.toggleAttribute("data-turbo", config.turbo);
  root.style.setProperty("--offset", -config.offset + "px");
  root.style.setProperty("--full-height", config.height + "px");
  document.querySelector("#home").hidden = !config.home;
  for (const b of buttons) b.title = tr(b.dataset.label);
  const instant =
    matchMedia("(prefers-reduced-motion: reduce)").matches || config.turbo;
  if (effects.instant !== instant) {
    effects.instant = instant;
    effects.dispatchEvent(new Event("change"));
  }
  floating ??= createIsland(() => {});
  floating.setExpanded(!config.collapsed);
  if (effects.instant) floating.finish();
});
