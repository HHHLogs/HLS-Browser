function transferProgress({ count, progress, paused, recent, timing }) {
  const b = $("#download-toggle"),
    bar = $("#download-progress");
  b.hidden = !count && !recent;
  bar.hidden = !count;
  if (!count && bar.firstChild) bar.replaceChildren();
  if (b.hidden) return;
  const percent = progress === null ? "" : Math.floor(progress * 100) + "%";
  const label = count
    ? [
        tr(paused ? "Пауза" : "Загрузки") + " · " + count,
        percent,
        timing && !paused && timing.speed > 0 ? transferETA(timing) : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : tr("Загрузки") + " (Ctrl+J)";
  if (b.dataset.tip !== label) b.title = label;
  if (b.ariaLabel !== label) b.ariaLabel = label;
  paintIcon($("#download-glyph"), paused ? "pause" : "download");
  if (!count) return;
  let meter = bar.firstElementChild;
  if (!meter) {
    meter = el("progress");
    bar.append(meter);
  }
  meter.ariaLabel = tr("Загрузки");
  if (progress !== null) meter.value = progress;
  else meter.removeAttribute("value");
}
const sizeFormats = new Map();
function transferSize(bytes) {
  const n = Math.max(0, bytes || 0);
  const power = Math.min(4, Math.max(0, Math.floor(Math.log2(n || 1) / 10)));
  const language = document.documentElement.lang;
  if (!sizeFormats.has(language))
    sizeFormats.set(
      language,
      new Intl.NumberFormat(language, { maximumFractionDigits: 1 }),
    );
  const number = power
    ? sizeFormats.get(language).format(n / 1024 ** power)
    : String(Math.floor(n));
  return number + " " + tr(["Б", "КБ", "МБ", "ГБ", "ТБ"][power]);
}
function transferETA(t) {
  if (!(t.total > 0)) return tr("Размер неизвестен");
  if (t.received >= t.total) return tr("Завершение…");
  if (!(t.speed > 0)) return tr("Оценка времени…");
  const seconds = Math.ceil((t.total - t.received) / t.speed);
  const hours = Math.floor(seconds / 3600),
    minutes = Math.floor((seconds % 3600) / 60);
  const parts = [];
  if (hours) parts.push(hours + " " + tr("ч"));
  if (minutes) parts.push(minutes + " " + tr("мин"));
  if (!hours && seconds % 60) parts.push((seconds % 60) + " " + tr("сек"));
  return tr("Осталось") + " ≈ " + parts.join(" ");
}
const dateFormats = new Map();
function transferDate(time) {
  if (!Number.isFinite(time) || Math.abs(time) > 8640000000000000) return "";
  const lang = document.documentElement.lang;
  if (!dateFormats.has(lang))
    dateFormats.set(
      lang,
      new Intl.DateTimeFormat(lang, {
        dateStyle: "short",
        timeStyle: "medium",
      }),
    );
  return dateFormats.get(lang).format(time);
}
const transferStates = {
  progressing: "Загрузка",
  paused: "Пауза",
  completed: "Скачано",
  cancelled: "Отменено",
  interrupted: "Прервано",
};
function transfer(t, container) {
  const running = t.status === "progressing" || t.status === "paused";
  const lang = document.documentElement.lang;
  // An immutable finished row needs no formatting or DOM mutations when
  // another file starts, pauses or finishes.
  if (
    !running &&
    container?.dataset.status === t.status &&
    container.lang === lang
  )
    return container;
  const meta = [
    tr(transferStates[t.status]),
    transferSize(t.received) +
      (t.total > 0 ? " / " + transferSize(t.total) : ""),
  ];
  const known = t.total > 0;
  if (running && known)
    meta.push(Math.min(100, Math.trunc((100 * t.received) / t.total)) + "%");
  if (t.status === "progressing" && t.speed > 0) {
    meta.push(transferSize(t.speed) + tr("/с"));
    meta.push(transferETA(t));
  }
  const r = container || row();
  if (r.dataset.status !== t.status || r.lang !== lang) {
    r.lang = lang;
    const info = el("div", null, "transfer-info");
    info.append(el("strong", t.name), el("small", null, "transfer-stats"));
    if (running) {
      const meter = el("progress");
      meter.setAttribute("aria-label", t.name);
      info.append(meter);
    }
    const source = [t.host, t.started ? transferDate(t.started) : ""]
      .filter(Boolean)
      .join(" · ");
    if (source) info.append(el("small", source, "transfer-source"));
    r.dataset.status = t.status;
    r.dataset.transfer = t.id;
    r.replaceChildren(info);
    const act = (label, key) => {
      const b = button(tr(label), () => send("download", t.id, key));
      b.dataset.download = key;
      r.append(b);
    };
    if (running) {
      if (t.status === "paused") act("Продолжить", "resume");
      else act("Пауза", "pause");
      act("Отменить", "cancel");
    } else {
      if (t.status === "completed") act("В папке", "show");
      act("Убрать", "remove");
    }
  }
  const stats = r.querySelector(".transfer-stats"),
    label = meta.join(" · ");
  if (stats.textContent !== label) stats.textContent = label;
  if (running && known)
    r.querySelector("progress").value = Math.min(1, t.received / t.total);
  else if (running) r.querySelector("progress").removeAttribute("value");
  return r;
}
// Avoid replacing the filter, focused actions or scroll position on every chunk.
function downloads(items, previous) {
  const section = el("section", null, "downloads-page"),
    tools = el("div", null, "tools"),
    card = el("div", null, "card");
  const clear = button(
    tr("Очистить список"),
    () => send("clearDownloads"),
    "clear-downloads",
  );
  tools.append(el("h1", tr("Загрузки")), clear);
  const input = el("input", null, "filter");
  input.type = "search";
  input.placeholder = tr("Поиск по списку");
  input.ariaLabel = input.placeholder;
  input.value = previous?.querySelector(".filter")?.value || "";
  const live = new Map();
  function draw() {
    live.clear();
    const remaining = new Map(
      [...card.children].map((node) => [node.dataset.transfer, node]),
    );
    const search = input.value.trim().toLowerCase();
    let index = 0;
    for (const t of items) {
      const shown =
        !search || [t.name, t.host].join(" ").toLowerCase().includes(search);
      const child = shown ? transfer(t, remaining.get(t.id)) : null;
      if (t.status === "progressing" || t.status === "paused")
        live.set(t.id, { item: t, node: child });
      if (!child) continue;
      remaining.delete(t.id);
      if (child !== card.children[index])
        card.insertBefore(child, card.children[index] || null);
      index++;
    }
    for (const node of remaining.values()) node.remove();
    if (!index) card.append(row(el("span", tr("Нет записей"))));
    clear.disabled = !items.some(
      (t) => !["progressing", "paused"].includes(t.status),
    );
  }
  section.progress = (list) => {
    for (const t of list) {
      const entry = live.get(t.id);
      if (!entry) continue;
      Object.assign(entry.item, t);
      if (entry.node) transfer(t, entry.node);
    }
  };
  section.refreshTransfers = (list) => {
    items = list;
    draw();
  };
  input.oninput = draw;
  section.append(tools, input, card);
  draw();
  return section;
}
