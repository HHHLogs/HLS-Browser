function paintSuggestions(panel, data, pick) {
  const { rows, token, language, engine, selected } = data;
  const source = {
    history: "История",
    bookmarks: "Закладки",
    shortcuts: "Ярлык",
    visit: "Перейти",
    search: "Поиск",
  };
  const icons = {
    history: "clock",
    bookmarks: "bookmark",
    shortcuts: "arrow-up-right",
    visit: "globe",
    search: "search",
  };
  const label = (key) => (language === "en" ? english[key] || key : key);
  if (panel.dataset.sequence !== String(token)) {
    panel.dataset.sequence = token;
    panel.replaceChildren(
      ...rows.map((entry, index) => {
        const row = document.createElement("div");
        row.role = "option";
        row.id = "choice-" + index;
        const ns = "http://www.w3.org/2000/svg";
        const glyph = document.createElementNS(ns, "svg");
        const use = document.createElementNS(ns, "use");
        use.setAttribute("href", "generated/icons.svg#" + icons[entry.source]);
        glyph.append(use);
        const body = document.createElement("span");
        const name = document.createElement("bdi");
        name.textContent = entry.title;
        body.append(name);
        if (entry.url && entry.source !== "visit") {
          const detail = document.createElement("small");
          detail.dir = "ltr";
          detail.textContent = entry.url;
          body.append(detail);
        }
        const kind = document.createElement("span");
        kind.textContent =
          label(source[entry.source]) +
          (entry.source === "search" ? " · " + label(engine) : "");
        row.append(glyph, body, kind);
        row.onmousedown = (e) => e.preventDefault();
        row.onclick = (e) =>
          pick(token, index, e.ctrlKey || e.metaKey || e.altKey);
        row.onauxclick = (e) => {
          if (e.button === 1) pick(token, index, true);
        };
        return row;
      }),
    );
  }
  for (const [i, row] of Array.from(panel.children).entries())
    row.ariaSelected = String(selected === i);
}
if (window.addressList) {
  window.addressList.listen((data) => {
    document.documentElement.dataset.theme = data.theme;
    document.documentElement.lang = data.language;
    paintSuggestions(
      document.querySelector("#suggestions"),
      data,
      window.addressList.pick,
    );
  });
}
