function transferProgress({ count, progress, paused }) {
  const b = $("#download-progress");
  b.hidden = !count;
  if (!count) return;
  const percent = progress === null ? "" : Math.floor(progress * 100) + "%";
  const label = [tr(paused ? "Пауза" : "Загрузки") + " · " + count, percent]
    .filter(Boolean)
    .join(" · ");
  if (b.dataset.tip !== label) b.title = label;
  paintIcon(b, paused ? "pause" : "download");
  let meter = b.querySelector("progress");
  if (!meter) {
    meter = el("progress");
    b.append(meter);
    meter.setAttribute("aria-label", tr("Загрузки"));
  }
  if (progress !== null) meter.value = progress;
  else meter.removeAttribute("value");
}
function transferSize(bytes) {
  const n = Math.max(0, bytes || 0);
  const power = Math.min(4, Math.max(0, Math.floor(Math.log2(n || 1) / 10)));
  return (
    (n / 1024 ** power).toLocaleString(document.documentElement.lang, {
      maximumFractionDigits: power ? 1 : 0,
    }) +
    " " +
    tr(["Б", "КБ", "МБ", "ГБ", "ТБ"][power])
  );
}
function transfer(t, container) {
  const status = {
    progressing: tr("Загрузка"),
    paused: tr("Пауза"),
    completed: tr("Скачано"),
    cancelled: tr("Отменено"),
    interrupted: tr("Прервано"),
  };
  const running = ["progressing", "paused"].includes(t.status);
  const meta = [
    status[t.status],
    transferSize(t.received) +
      (t.total > 0 ? " / " + transferSize(t.total) : ""),
  ];
  const known = t.total > 0;
  if (running && known)
    meta.push(Math.min(100, Math.trunc((100 * t.received) / t.total)) + "%");
  if (t.status === "progressing" && t.speed > 0) {
    meta.push(transferSize(t.speed) + tr("/с"));
    if (known && t.received < t.total) {
      const seconds = Math.ceil((t.total - t.received) / t.speed);
      meta.push(
        "~" +
          (seconds >= 60
            ? Math.ceil(seconds / 60) + " " + tr("мин")
            : seconds + " " + tr("сек")),
      );
    }
  }
  const r = container || row();
  if (r.dataset.status !== t.status) {
    const info = el("div", null, "transfer-info");
    info.append(el("strong", t.name), el("small", null, "transfer-stats"));
    if (running) {
      const meter = el("progress");
      meter.setAttribute("aria-label", t.name);
      info.append(meter);
    }
    const source = [
      t.host,
      t.started
        ? new Date(t.started).toLocaleString(document.documentElement.lang)
        : "",
    ]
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
  r.querySelector(".transfer-stats").textContent = meta.join(" · ");
  if (running && known)
    r.querySelector("progress").value = Math.min(1, t.received / t.total);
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
  function draw() {
    const remaining = new Map(
      [...card.children].map((node) => [node.dataset.transfer, node]),
    );
    const search = input.value.trim().toLowerCase();
    let index = 0;
    for (const t of items) {
      if (search && ![t.name, t.host].join(" ").toLowerCase().includes(search))
        continue;
      const child = transfer(t, remaining.get(t.id));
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
  section.refreshTransfers = (list) => {
    items = list;
    draw();
  };
  input.oninput = draw;
  section.append(tools, input, card);
  draw();
  return section;
}
