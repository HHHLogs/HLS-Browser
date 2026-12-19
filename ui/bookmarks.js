function bookmarkEditor({ original, count, folders }) {
  const box = el("dialog"),
    form = el("form");
  box.id = "bookmark-editor";
  box.setAttribute("aria-labelledby", "bookmark-title");
  const heading = el(
    "h2",
    tr(
      count
        ? "Сохранить вкладки в папку"
        : original
          ? "Изменить закладку"
          : "Добавить закладку",
    ),
  );
  heading.id = "bookmark-title";
  form.append(heading);
  const field = (key, label, max) => {
    const holder = el("label", tr(label)),
      input = el("input");
    input.name = key;
    input.maxLength = max;
    input.value = original?.[key] || "";
    input.autocomplete = "off";
    holder.append(input);
    form.append(holder);
    return input;
  };
  let title;
  if (count) {
    form.append(el("p", tr("Новых закладок") + " · " + count, "batch-count"));
  } else {
    title = field("title", "Название", 300);
    const address = field("url", "Адрес сайта", 8192);
    address.required = true;
    address.placeholder = "https://example.org/";
    address.spellcheck = false;
  }
  const folder = field("folder", "Папка", 60);
  folder.required = !!count;
  folder.placeholder = tr(
    count ? "Укажите название папки" : "Без папки или название новой папки",
  );
  const list = el("datalist");
  list.id = "folder-names";
  for (const name of folders) list.append(new Option(name, name));
  folder.setAttribute("list", list.id);
  const problem = el("p");
  problem.setAttribute("role", "alert");
  const tools = el("div", null, "tools");
  function action(label, key) {
    const b = button(tr(label), () => send(key));
    b.type = "button";
    tools.append(b);
  }
  if (original) action("Удалить", "deleteBookmark");
  action("Отмена", "cancelBookmark");
  const accept = el("button", tr("Сохранить"), "primary");
  accept.type = "submit";
  tools.append(accept);
  form.append(list, problem, tools);
  form.onsubmit = (e) => {
    e.preventDefault();
    send("saveBookmark", Object.fromEntries(new FormData(form)));
  };
  box.oncancel = (e) => {
    e.preventDefault();
    send("cancelBookmark");
  };
  box.append(form);
  document.body.append(box);
  box.showModal();
  (title || folder).focus();
  title?.select();
}

function bookmarkStrip(items) {
  const bar = $("#bookmarks-bar"),
    list = el("div", null, "bookmark-scroll");
  const manager = button(tr("Все закладки"), () => send("bookmarks"));
  manager.prepend(icon("bookmark"));
  manager.title = tr("Закладки") + " (Ctrl+Shift+O)";
  const offset = bar.firstChild?.scrollLeft || 0;
  list.onwheel = (e) => {
    if (e.deltaY) {
      e.preventDefault();
      list.scrollLeft += e.deltaY;
    }
  };
  for (const item of items) {
    const { folder, title, url } = item;
    const b = button("", (e) => {
      if (folder) send("folderMenu", folder);
      else
        send(
          e.ctrlKey || e.metaKey
            ? "openBackground"
            : e.shiftKey
              ? "openWindow"
              : "go",
          url,
        );
    });
    const glyph = folder ? icon("folder") : siteIcon({ url, title, id: "bar" });
    b.append(glyph, el("span", folder || title, "truncate"));
    b.title = folder || title + " · " + url;
    if (folder) b.setAttribute("aria-haspopup", "menu");
    else {
      b.onauxclick = (e) => {
        if (e.button === 1) send("openBackground", url);
      };
      b.oncontextmenu = (e) => {
        e.preventDefault();
        send("bookmarkMenu", url);
      };
    }
    list.append(b);
  }
  if (!items.length)
    list.append(el("small", tr("Сохраняйте страницы с помощью Ctrl+D")));
  bar.replaceChildren(list, manager);
  list.scrollLeft = offset;
}

function library(page, items, previous) {
  if (page === "downloads") return downloads(items, previous);
  const section = el("section"),
    card = el("div", null, "card"),
    tools = el("div", null, "tools"),
    filters = el("div", null, "library-filters");
  const bookmarks = page === "bookmarks";
  tools.append(
    el("h1", { history: tr("История"), bookmarks: tr("Закладки") }[page]),
  );
  if (page === "history" && items.length)
    tools.append(
      button(tr("Очистить историю"), () => send("clear", "history")),
    );
  if (bookmarks) {
    const add = button(
      tr("Добавить закладку"),
      () => send("editBookmark"),
      "new-bookmark",
    );
    add.prepend(icon("bookmark-plus"));
    tools.append(add);
  }
  const input = el("input", null, "filter");
  input.type = "search";
  input.placeholder = tr("Поиск по списку");
  input.setAttribute("aria-label", input.placeholder);
  const old = previous?.querySelector(".filter");
  input.value = old?.value || "";
  filters.append(input);
  const folder = el("select", null, "bookmark-folders");
  const openFolder = iconButton(
    "arrow-up-right",
    "Открыть все в новых вкладках",
    () => send("openFolder", folder.value),
  );
  if (bookmarks) {
    folder.setAttribute("aria-label", tr("Папка"));
    folder.add(new Option(tr("Все папки"), ""));
    for (const name of [
      ...new Set(items.map((l) => l.folder).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b)))
      folder.add(new Option(name, name));
    folder.value = previous?.querySelector(".bookmark-folders")?.value || "";
    if (folder.selectedIndex < 0) folder.selectedIndex = 0;
    folder.onchange = draw;
    if (folder.length > 1) filters.append(folder, openFolder);
  }
  function draw() {
    const fragment = document.createDocumentFragment();
    const search = input.value.trim().toLowerCase();
    openFolder.hidden = !folder.value;
    for (const l of items) {
      if (folder.value && l.folder !== folder.value) continue;
      if (![l.title, l.url, l.folder].join(" ").toLowerCase().includes(search))
        continue;
      const open = button(
        l.title,
        (e) =>
          send(
            e.ctrlKey || e.metaKey
              ? "openBackground"
              : e.shiftKey
                ? "openWindow"
                : "openLink",
            l.url,
          ),
        "truncate visit",
      );
      open.ariaLabel = l.title + " · " + l.url;
      open.title = l.url;
      open.onauxclick = (e) => {
        if (e.button === 1) send("openBackground", l.url);
      };
      if (bookmarks)
        open.oncontextmenu = (e) => {
          e.preventDefault();
          send("bookmarkMenu", l.url);
        };
      open.append(
        el(
          "small",
          [
            l.folder,
            l.time
              ? new Date(l.time).toLocaleString(document.documentElement.lang)
              : "",
            new URL(l.url).hostname,
          ]
            .filter(Boolean)
            .join(" · "),
          "truncate",
        ),
      );
      open.prepend(siteIcon(l));
      const entry = row(open);
      if (bookmarks)
        entry.append(
          iconButton("pencil", "Изменить закладку", () =>
            send("editBookmark", l.url),
          ),
        );
      entry.append(
        iconButton("copy", "Копировать ссылку", () => send("copyUrl", l.url)),
        iconButton("trash-2", "Удалить", () => send("remove", page, l.url)),
      );
      fragment.append(entry);
    }
    if (!fragment.childElementCount)
      fragment.append(row(el("span", tr("Нет записей"))));
    card.replaceChildren(fragment);
  }
  input.oninput = draw;
  section.append(tools, filters, card);
  draw();
  return section;
}
