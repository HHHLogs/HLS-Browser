const { listen, act } = window.transferPanel;
const list = document.querySelector("main");
const closeButton = document.querySelector("#close");
const all = document.querySelector("#all");
all.onclick = () => act("all");
closeButton.onclick = () => act("close");
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") act("close");
  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    const buttons = [...document.querySelectorAll("button:not([hidden])")];
    const current = buttons.indexOf(document.activeElement);
    const next =
      e.key === "ArrowDown"
        ? current + 1
        : current < 0
          ? buttons.length - 1
          : current - 1;
    buttons[(next + buttons.length) % buttons.length].focus();
  }
});
document.documentElement.addEventListener("mouseenter", () => act("enter"));
document.documentElement.addEventListener("mouseleave", () => act("leave"));
const actions = {
  pause: ["Пауза", "pause"],
  resume: ["Продолжить", "play"],
  cancel: ["Отменить", "x"],
  show: ["В папке", "folder"],
  remove: ["Убрать", "x"],
};
function paint(row, t) {
  const running = t.status === "progressing",
    paused = t.status === "paused";
  if (
    !running &&
    !paused &&
    row.dataset.status === t.status &&
    row.lang === document.documentElement.lang
  )
    return;
  if (
    row.dataset.status !== t.status ||
    row.lang !== document.documentElement.lang
  ) {
    row.lang = document.documentElement.lang;
    row.dataset.status = t.status;
    row.querySelector("bdi").textContent = t.name;
    row.querySelector("bdi").title = t.name;
    row.querySelector("progress").ariaLabel = t.name;
    const keys =
      running || paused
        ? [paused ? "resume" : "pause", "cancel"]
        : [t.status === "completed" ? "show" : null, "remove"];
    row.querySelectorAll("button").forEach((b, i) => {
      const key = keys[i];
      b.hidden = !key;
      if (!key) return;
      const [label, glyph] = actions[key];
      b.title = tr(label);
      b.ariaLabel = tr(label) + " · " + t.name;
      b.dataset.download = key;
      b.querySelector("use").setAttribute(
        "href",
        "generated/icons.svg#" + glyph,
      );
      b.onclick = () => act(key, t.id);
    });
  }
  const known = t.total > 0;
  const meter = row.querySelector("progress");
  if (t.status === "completed") meter.value = 1;
  else if (known) meter.value = Math.min(1, t.received / t.total);
  else if (!running) meter.value = 0;
  else meter.removeAttribute("value");
  row.querySelector(".bytes").textContent =
    transferSize(t.received) + (known ? " / " + transferSize(t.total) : "");
  row.querySelector(".percent").textContent = known
    ? Math.floor(meter.value * 100) + "%"
    : "";
  row.querySelector(".speed").textContent =
    running && t.speed > 0 ? transferSize(t.speed) + tr("/с") : t.host || "";
  row.querySelector(".eta").textContent = running
    ? transferETA(t)
    : tr(transferStates[t.status]);
}
listen(({ rows, language, theme, turbo, accent, font }) => {
  const root = document.documentElement;
  if (root.dataset.theme !== theme || root.lang !== language) {
    root.lang = language;
    root.dataset.theme = theme;
    document.querySelector("#title").textContent = tr("Загрузки");
    closeButton.title = closeButton.ariaLabel = tr("Закрыть");
    all.querySelector("span").textContent = tr("Все загрузки");
  }
  if (root.dataset.font !== font) root.dataset.font = font;
  if (root.style.getPropertyValue("--tone") !== accent) {
    root.style.setProperty("--tone", accent);
    root.toggleAttribute("data-tinted", accent !== "#39aaff");
  }
  root.toggleAttribute("data-turbo", turbo);
  const previous = new Map(
    Array.from(list.children, (row) => [row.dataset.id, row]),
  );
  rows.forEach((t, index) => {
    const row =
      previous.get(t.id) ||
      document
        .querySelector("template")
        .content.firstElementChild.cloneNode(true);
    previous.delete(t.id);
    row.dataset.id = t.id;
    paint(row, t);
    if (list.children[index] !== row)
      list.insertBefore(row, list.children[index] || null);
  });
  for (const row of previous.values()) row.remove();
});
