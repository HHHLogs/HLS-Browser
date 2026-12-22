function tr(text) {
  return document.documentElement.lang === "en" && Object.hasOwn(english, text)
    ? english[text]
    : text;
}
function optionLabel(key, value) {
  if (key === "language" || key === "translationTarget")
    return value === "ru" ? "Русский" : "English";
  if (key === "theme") return tr(value === "light" ? "Светлая" : "Тёмная");
  return tr(value) + (key === "zoom" ? "%" : "");
}
// Record the authored shell labels once. Never translate text supplied by sites.
const shellLabels = [];
for (const node of document.querySelectorAll(
  "[title],[aria-label],[placeholder]",
)) {
  for (const key of ["title", "aria-label", "placeholder"]) {
    const value = node.getAttribute(key);
    if (value) shellLabels.push(() => node.setAttribute(key, tr(value)));
  }
}
for (const node of document.querySelectorAll(
  "#private,#shortcut h2,#shortcut label,#shortcut button",
)) {
  const text = node.firstChild;
  const source = text.textContent.trim();
  shellLabels.push(() => (text.textContent = tr(source)));
}
function localize(language) {
  if (document.documentElement.lang === language) return;
  document.documentElement.lang = language;
  for (const apply of shellLabels) apply();
  document.querySelector("#engine").replaceChildren();
}
