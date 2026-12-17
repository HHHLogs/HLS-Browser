const themeTransition = new ThemeTransitionController(
  document.querySelector("#night"),
);
function applyTheme(settings, welcomeOpen, external, software) {
  document.documentElement.toggleAttribute("data-pixel", !!state.pixel);
  document.body.classList.toggle("compact", settings.compact);
  if (state.pixel) {
    themeTransition.finish();
    document.documentElement.dataset.theme = "pixel";
    themeTransition.enabled = undefined;
  } else themeTransition.update(settings, welcomeOpen, external, software);
  syncNightSettings(settings);
}
function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "generated/icons.svg#" + name);
  svg.append(use);
  svg.setAttribute("aria-hidden", "true");
  return svg;
}
function paintIcon(node, name) {
  if (node.dataset.drawn === name) return;
  node.dataset.drawn = name;
  node.replaceChildren(icon(name));
}
for (const target of document.querySelectorAll("[data-icon]"))
  paintIcon(target, target.dataset.icon);
