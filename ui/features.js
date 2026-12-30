// All privileged tools are native shell dialogs. The site is never given a
// bridge, and its temporarily hidden view retains its document and session.
let feature;
function featureEvent(topic, data) {
  if (topic === "deepPhase") {
    deepScreen(data);
    return true;
  }
  if (topic === "toolDismiss") {
    feature?.dismiss();
    feature = null;
    return true;
  }
  if (topic === "toolOpen") {
    feature?.dismiss();
    feature = featurePanel(data);
    return true;
  }
  if (topic === "translationStatus" && !feature) {
    if (data === "error") send("translationError");
    return true;
  }
  return feature?.receive(topic, data);
}
function featurePanel(info) {
  const { name, site, origin } = info;
  const dlg = el("dialog"),
    body = el("div", null, "tool-body"),
    message = el("p", null, "tool-message");
  let backdrop;
  if (info.shot) {
    backdrop = el("img", null, "guest-backdrop");
    backdrop.alt = "";
    backdrop.src = info.shot.image;
    for (const k of ["x", "y", "width", "height"])
      backdrop.style[k === "x" ? "left" : k === "y" ? "top" : k] =
        100 * info.shot[k] + "%";
    document.body.append(backdrop);
  }
  const [symbol, title] = {
    vault: ["lock-keyhole", "HLS Vault"],
    sleep: ["moon", "Smart Sleep"],
    translate: ["languages", "HLS Translate"],
    shield: ["shield-check", "HLS Shield"],
  }[name];
  dlg.id = "feature";
  dlg.dataset.tool = name;
  dlg.ariaLabel = title;
  const top = el("div", null, "tool-head");
  const close = () => send("toolClose");
  const dismiss = () => {
    dlg.close();
    dlg.remove();
    backdrop?.remove();
  };
  const action = (label, run, cls = "") => {
    const b = button(tr(label), run, cls);
    b.type = "button";
    return b;
  };
  const small = (glyph, label, run) => {
    const b = action("", run);
    b.title = tr(label);
    b.ariaLabel = tr(label);
    b.append(icon(glyph));
    return b;
  };
  top.append(icon(symbol), el("h2", title), small("x", "Закрыть", close));
  message.role = "status";
  dlg.append(top, body, message);
  document.body.append(dlg);
  dlg.oncancel = (e) => {
    e.preventDefault();
    close();
  };
  dlg.onpointerdown = (e) => {
    const b = dlg.getBoundingClientRect();
    if (
      e.target === dlg &&
      (e.clientX < b.left ||
        e.clientX > b.right ||
        e.clientY < b.top ||
        e.clientY > b.bottom)
    )
      close();
  };
  function field(label, type = "text", value = "") {
    const node = el("input");
    node.type = type;
    node.autocomplete = "off";
    node.ariaLabel = tr(label);
    node.placeholder = tr(label);
    node.value = value;
    return node;
  }
  function note(label) {
    return el("p", tr(label), "tool-note");
  }
  function group(...children) {
    const g = el("div", null, "tool-group");
    g.append(...children);
    return g;
  }
  function pref(label, key) {
    return settingRow(tr(label), key);
  }
  function setting(label, control) {
    const r = el("div", null, "tool-setting");
    r.append(el("span", tr(label)), control);
    return r;
  }
  function select(label, values, value) {
    const s = el("select");
    s.ariaLabel = tr(label);
    for (const [id, text] of values) s.add(new Option(tr(text), id));
    s.value = value;
    return s;
  }
  function sites(label, key) {
    const holder = el("div", null, "site-list"),
      input = field("example.org");
    const list = el("div", null, "host-tags");
    let hosts = state.settings[key].split(",").filter(Boolean);
    function draw() {
      list.replaceChildren();
      for (const host of hosts) {
        const tag = button(host, () => {
          hosts = hosts.filter((h) => h !== host);
          save();
        });
        tag.title = tr("Удалить") + " · " + host;
        tag.append(icon("x"));
        list.append(tag);
      }
    }
    function save() {
      send("setting", key, hosts.join(","));
      draw();
    }
    function add() {
      const value = input.value.trim();
      const u = URL.parse(value.includes("://") ? value : "https://" + value);
      if (
        !u ||
        !["http:", "https:"].includes(u.protocol) ||
        !u.hostname ||
        u.username ||
        u.password ||
        hosts.length >= 100
      ) {
        message.textContent = tr("Проверьте адрес сайта");
        return;
      }
      if (!hosts.includes(u.hostname)) hosts.push(u.hostname);
      message.textContent = "";
      input.value = "";
      save();
    }
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        add();
      }
    };
    holder.append(
      el("strong", tr(label)),
      group(input, small("plus", "Добавить", add)),
      list,
    );
    draw();
    return holder;
  }
  let auth,
    pass,
    from,
    to,
    submit,
    selection,
    entries = [];
  function lock() {
    body.replaceChildren();
    message.textContent = "";
    entries = [];
    options = revealed = null;
    pass = null;
    if (state.incognito && !info.created) {
      body.append(note("Создайте хранилище в обычном окне"));
      return;
    }
    const form = el("form");
    auth = field("Мастер-пароль", "password");
    auth.required = true;
    auth.minLength = 12;
    auth.maxLength = 512;
    const check = field("Повторите мастер-пароль", "password");
    form.append(
      note(
        info.created
          ? "Локальное хранилище · блокировка через 3 минуты"
          : "Не менее 12 символов. Без мастер-пароля данные не восстановить.",
      ),
      ...(info.saving
        ? [
            note(
              tr(
                info.saving.contact
                  ? "Сохранить контактные данные"
                  : "После входа будет сохранён пароль:",
              ) +
                " " +
                info.saving.origin +
                " · " +
                info.saving.login,
            ),
          ]
        : []),
      auth,
    );
    if (!info.created) form.append(check);
    const ok = action(
      info.created ? "Разблокировать" : "Создать хранилище",
      null,
      "primary",
    );
    ok.type = "submit";
    form.append(ok);
    form.onsubmit = (e) => {
      e.preventDefault();
      message.textContent = "";
      if (!info.created && check.value !== auth.value) {
        message.textContent = tr("Пароли не совпадают");
        return;
      }
      send("vault", info.created ? "unlock" : "create", auth.value);
      auth.value = check.value = "";
    };
    body.append(form);
    auth.focus();
  }
  function editor(item) {
    body.replaceChildren();
    message.textContent = "";
    const form = el("form"),
      host = field("Источник HTTPS", "url", item?.origin || origin),
      login = field("Логин", "text", item?.login || "");
    host.required = login.required = true;
    host.readOnly = !!item;
    pass = field(
      item ? "Оставьте пустым, чтобы сохранить пароль" : "Пароль",
      "password",
    );
    pass.required = !item;
    pass.maxLength = 4096;
    login.maxLength = 320;
    const save = action("Сохранить", null, "primary");
    save.type = "submit";
    form.append(
      host,
      login,
      group(
        pass,
        small("eye", "Показать или скрыть пароль", () => {
          pass.type = pass.type === "password" ? "text" : "password";
        }),
      ),
      action("Создать надёжный пароль", () => send("vault", "generate")),
      group(action("Отмена", list), save),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      send("vault", "save", {
        id: item?.id,
        login: login.value,
        origin: host.value,
        secret: pass.value,
      });
      pass.value = "";
    };
    body.append(form);
    login.focus();
  }
  let imported;
  // What came from a file. The file itself is open to anyone on the disk.
  function summary() {
    const { added, same, different, skipped, file } = imported;
    imported = undefined;
    const box = el("div", null, "vault-imported");
    box.append(
      el("strong", tr("Добавлено записей:") + " " + added),
      ...[
        ["Уже были в хранилище:", same],
        ["Оставлен прежний пароль, в файле другой:", different],
        ["Пропущено (не сайты или нет пароля):", skipped],
      ]
        .filter(([, count]) => count)
        .map(([label, count]) => note(tr(label) + " " + count)),
    );
    if (file)
      box.append(
        note(
          "Пароли в этом файле может прочитать кто угодно. Удалите его, если он больше не нужен.",
        ),
        action("Удалить файл безвозвратно", (event) => {
          event.currentTarget.remove();
          send("vault", "forget");
        }),
      );
    return box;
  }
  function restore(name) {
    body.replaceChildren();
    message.textContent = "";
    const form = el("form"),
      master = field("Мастер-пароль этой копии", "password");
    master.required = true;
    const ok = action("Восстановить", null, "primary");
    ok.type = "submit";
    form.append(note(name), master, group(action("Отмена", list), ok));
    form.onsubmit = (e) => {
      e.preventDefault();
      send("vault", "restore", master.value);
      master.value = "";
    };
    body.append(form);
    master.focus();
  }
  let options, revealed;
  const labels = {
    first: "Имя",
    last: "Фамилия",
    email: "Электронная почта",
    phone: "Телефон",
    country: "Страна",
    city: "Город",
    address: "Адрес",
    postal: "Почтовый индекс",
  };
  function profileEditor(item = {}) {
    body.replaceChildren();
    const form = el("form");
    const inputs = {};
    for (const [key, label] of Object.entries(labels)) {
      const node = field(
        label,
        key === "email" ? "email" : key === "phone" ? "tel" : "text",
        item[key] || "",
      );
      node.maxLength = 320;
      inputs[key] = node;
      form.append(node);
    }
    const save = action("Сохранить", null, "primary");
    save.type = "submit";
    form.append(group(action("Отмена", autofill), save));
    form.onsubmit = (e) => {
      e.preventDefault();
      const profile = { id: item.id };
      for (const [key, node] of Object.entries(inputs))
        profile[key] = node.value.trim();
      send("vault", "profile", profile);
    };
    body.append(el("strong", "HLS Autofill"), form);
    inputs.first.focus();
  }
  function autofill() {
    message.textContent = "";
    body.replaceChildren(
      group(action("Назад", list), el("strong", "HLS Autofill")),
    );
    const form = el("form");
    const checks = {};
    function toggle(key, label, value) {
      const checkbox = field(label, "checkbox");
      checkbox.checked = value;
      checks[key] = checkbox;
      form.append(setting(label, checkbox));
    }
    toggle(
      "autofill",
      "Предлагать заполнение при выборе поля",
      options.autofill,
    );
    form.append(
      note(
        "После закрытия панели Vault доступен в этом окне до 3 минут бездействия. На странице входа с одним аккаунтом нажатие на поле заполнит форму.",
      ),
    );
    toggle("contacts", "Предлагать контакты и их сохранение", options.contacts);
    const length = field("Длина пароля", "number", options.generator.length);
    length.min = 12;
    length.max = 128;
    length.required = true;
    form.append(
      el("strong", tr("Генератор паролей")),
      setting("Длина пароля", length),
    );
    const groups = {
      lower: "Строчные буквы",
      upper: "Заглавные буквы",
      digits: "Цифры",
      symbols: "Спецсимволы",
    };
    for (const [key, label] of Object.entries(groups))
      toggle(key, label, options.generator[key]);
    const save = action("Сохранить настройки", null, "primary");
    save.type = "submit";
    form.append(save);
    form.onsubmit = (e) => {
      e.preventDefault();
      const generator = { length: length.valueAsNumber };
      for (const key of Object.keys(groups))
        generator[key] = checks[key].checked;
      if (!Object.keys(groups).some((k) => generator[k])) {
        message.textContent = tr("Выберите набор символов");
        return;
      }
      send("vault", "preferences", {
        generator,
        autofill: checks.autofill.checked,
        contacts: checks.contacts.checked,
      });
    };
    body.append(
      form,
      el("strong", tr("Профили")),
      action("Добавить профиль", () => profileEditor()),
    );
    for (const profile of options.profiles) {
      const row = el("div", null, "vault-entry");
      const summary = Object.keys(labels)
        .map((k) => profile[k])
        .filter(Boolean)
        .join(" · ");
      row.append(
        el("div", summary),
        group(
          small("pencil", "Изменить", () => profileEditor(profile)),
          small("trash-2", "Удалить", () => {
            row.replaceChildren(
              el("span", summary),
              action("Отмена", autofill),
              action("Удалить профиль", () =>
                send("vault", "removeProfile", { id: profile.id }),
              ),
            );
          }),
        ),
      );
      body.append(row);
    }
    if (options.never.length)
      body.append(el("strong", tr("Сохранение отключено")));
    for (const origin of options.never) {
      const row = el("div", null, "vault-entry");
      row.append(
        el("span", origin),
        action("Разрешить", () => send("vault", "allowSaving", origin)),
      );
      body.append(row);
    }
    checks.autofill.focus();
  }
  function list() {
    message.textContent = "";
    body.replaceChildren();
    pass = null;
    const query = field("Поиск по сайтам и логинам", "search"),
      results = el("div", null, "vault-results");
    const bar = group(
      query,
      small("lock-keyhole", "Заблокировать", () => send("vault", "lock")),
    );
    body.append(bar);
    if (state.incognito)
      body.append(
        note("Приватное окно · только заполнение для текущего сайта"),
      );
    else
      body.append(
        group(
          action("Добавить запись", () => editor(), "primary"),
          action("HLS Autofill", autofill),
        ),
        group(
          action("Импорт паролей из файла", () => send("vault", "import")),
          action("Сохранить копию", () => send("vault", "backup")),
          action("Восстановить из копии", () => send("vault", "pickCopy")),
        ),
      );
    if (imported) body.append(summary());
    body.append(results);
    function authorize(actionName, item, ops) {
      if (!options?.autofill && !options?.resumed)
        return send("vault", actionName, item.id);
      const form = el("form"),
        master = field("Мастер-пароль", "password");
      master.required = true;
      const confirm = action("Подтвердить", null, "primary");
      confirm.type = "submit";
      form.append(master, group(action("Отмена", filter), confirm));
      form.onsubmit = (e) => {
        e.preventDefault();
        send("vault", actionName, { id: item.id, master: master.value });
        master.value = "";
        ops.replaceChildren(...original);
      };
      const original = Array.from(ops.children);
      ops.replaceChildren(form);
      master.focus();
    }
    function filter() {
      revealed = null;
      results.replaceChildren();
      for (const item of entries) {
        if (
          !(item.origin + " " + item.login)
            .toLowerCase()
            .includes(query.value.toLowerCase())
        )
          continue;
        const r = el("div", null, "vault-entry"),
          head = el("div");
        head.append(
          group(
            siteIcon({ url: item.origin, id: "site" }),
            el("strong", item.origin),
          ),
          el("div", item.login),
        );
        const mask = el("div", "••••••••", "vault-mask");
        head.append(mask);
        if (item.reused) head.append(note("Повторяющийся пароль"));
        const ops = group();
        if (item.origin === origin)
          ops.append(
            action(
              "Заполнить",
              () => send("vault", "fill", item.id),
              "primary",
            ),
          );
        if (!state.incognito)
          ops.append(
            small("eye", "Показать пароль", () => {
              const wasOpen =
                revealed?.node === mask && mask.textContent !== "••••••••";
              if (revealed) revealed.node.textContent = "••••••••";
              revealed = null;
              if (!wasOpen) {
                revealed = { node: mask, id: item.id };
                authorize("show", item, ops);
              }
            }),
            small("copy", "Копировать логин", () =>
              send("vault", "copyLogin", item.id),
            ),
            small("key-round", "Копировать пароль", () =>
              authorize("copy", item, ops),
            ),
            small("pencil", "Изменить", () => editor(item)),
            small("trash-2", "Удалить", () => {
              ops.replaceChildren(
                action("Отмена", filter),
                action(
                  "Удалить запись",
                  () => send("vault", "delete", { id: item.id }),
                  "primary",
                ),
              );
            }),
          );
        r.append(head, ops);
        results.append(r);
      }
      if (!results.childElementCount) results.append(note("Нет записей"));
    }
    query.oninput = filter;
    filter();
    query.focus();
  }
  function translation() {
    const langs = [
      ["ru", "Русский"],
      ["en", "English"],
    ];
    from = select("Исходный язык", [["", "Определение…"], ...langs], "");
    to = select("Язык перевода", langs, state.settings.translationTarget);
    submit = action(
      info.selected ? "Перевести" : "Перевести страницу",
      () => {
        message.textContent = tr("Загрузка локальной модели и перевод…");
        submit.disabled = true;
        send("translate", "run", { from: from.value, to: to.value });
      },
      "primary",
    );
    submit.disabled = true;
    from.onchange = () => {
      if (from.value === to.value) to.value = from.value === "ru" ? "en" : "ru";
      submit.disabled = !from.value;
    };
    to.onchange = () => {
      if (to.value === from.value) from.value = to.value === "ru" ? "en" : "ru";
      send("setting", "translationTarget", to.value);
    };
    body.append(group(from, icon("arrow-right"), to));
    const controls = group(submit);
    if (info.translated)
      controls.append(
        action("Вернуть оригинал", () => send("translate", "restore")),
      );
    body.append(controls);
    selection = el("div", null, "translation-result");
    selection.role = "status";
    body.append(selection);
    body.append(
      note("На устройстве · модели Mozilla, 69 МиБ в составе браузера"),
    );
    const options = el("details");
    options.append(el("summary", tr("Автоперевод")));
    const chosen = new Set(
      state.settings.translateLanguages.split(",").filter(Boolean),
    );
    for (const [id, name] of langs) {
      const check = field(name, "checkbox");
      check.checked = chosen.has(id);
      check.onchange = () => {
        if (check.checked) chosen.add(id);
        else chosen.delete(id);
        send("setting", "translateLanguages", [...chosen].join(","));
      };
      options.append(row(el("span", tr(name)), check));
    }
    options.append(sites("Сайты для автоперевода", "translateSites"));
    body.append(options);
  }
  if (name === "sleep") {
    const delay = select(
      "Переход в сон",
      [5, 10, 15, 30, 60].map((n) => [String(n), n + " " + tr("мин")]),
      String(state.settings.sleepMinutes),
    );
    delay.onchange = () => send("setting", "sleepMinutes", Number(delay.value));
    body.append(
      pref("Усыплять неактивные вкладки", "smartSleep"),
      setting("Переход в сон", delay),
      note(
        "Страницы остаются в памяти. Воспроизведение, незавершённые операции и заполненные формы защищены.",
      ),
      sites("Исключения и их поддомены", "sleepExcept"),
    );
  }
  if (name === "shield") {
    if (site) {
      body.append(
        el("strong", site.origin),
        note(
          site.https
            ? "HTTPS · соединение зашифровано. Проверяйте адрес."
            : "HTTP · соединение не зашифровано",
        ),
      );
      if (site.suspicious)
        body.append(
          note("HLS Shield · Смешение алфавитов в адресе. Проверьте домен."),
        );
    }
    body.append(
      pref("AdBlock", "adblock"),
      pref("Блокировать трекеры", "blockTrackers"),
      pref("Не передавать cookie посторонним сайтам", "blockCookies"),
      note("Заблокировано в этом сеансе"),
    );
    const stats = el("div", null, "shield-stats");
    for (const [key, label] of Object.entries({
      ads: "Реклама",
      tracking: "Трекеры",
      phishing: "Фишинг",
      ransomware: "Вредоносные программы",
      downloads: "Опасные загрузки",
    }))
      stats.append(setting(label, el("strong", info.counts[key])));
    body.append(
      stats,
      note(
        "EasyList, RU AdList, EasyPrivacy, The Block List Project, malware-filter",
      ),
    );
    if (site)
      body.append(
        action("Разрешения сайта", () => {
          close();
          anchor($("#scheme"));
          send("siteInfo");
        }),
      );
    body.append(
      action("Центр безопасности", () => {
        close();
        send("authorities");
      }),
    );
  }
  if (name === "vault") lock();
  if (name === "translate") translation();
  dlg.showModal();
  (body.querySelector("input,select") || top.querySelector("button"))?.focus();
  return {
    dismiss,
    receive(topic, data) {
      if (topic === "vaultLocked" && name === "vault") lock();
      else if (topic === "vaultOptions") options = data;
      else if (
        topic === "vaultReveal" &&
        revealed?.id === data.id &&
        revealed.node.isConnected
      ) {
        const target = revealed;
        target.node.textContent = data.secret;
        setTimeout(() => {
          if (revealed === target) {
            target.node.textContent = "••••••••";
            revealed = null;
          }
        }, 10000);
      } else if (topic === "vaultMessage") message.textContent = tr(data);
      else if (topic === "vaultImported") imported = data;
      else if (topic === "vaultCopy") restore(data);
      else if (topic === "vaultList") {
        info.created = true;
        info.saving = null;
        entries = data;
        list();
      } else if (topic === "generated" && pass) {
        pass.value = data;
        pass.type = "text";
      } else if (topic === "detected" && from) {
        if (!from.value) {
          from.options[0].textContent = tr("Выберите язык");
          from.value = data;
          from.onchange();
        }
      } else if (topic === "translationText" && selection) {
        selection.textContent = data;
        message.textContent = "";
        submit.disabled = false;
      } else if (topic === "translationStatus" && submit && data === "error") {
        message.textContent = tr("Не удалось перевести текст");
        submit.disabled = false;
      } else return false;
      return true;
    },
  };
}

let sleepingScreen;
function deepScreen({ phase, shot, shell }) {
  if (phase === "Awake") {
    sleepingScreen?.remove();
    sleepingScreen = null;
    document.documentElement.removeAttribute("data-deep");
    effects.deep = false;
    effects.notify();
    renderClock();
    monitorConnect();
    ramMonitor();
    return;
  }
  if (!sleepingScreen) {
    hideMenu();
    effects.deep = true;
    effects.notify();
    renderClock();
    monitorConnect();
    ramMonitor();
    document.documentElement.setAttribute("data-deep", "");
    sleepingScreen = sleepSurface(shot, shell);
  }
  sleepingScreen.animate(phase);
}
function sleepSurface(shot, shell) {
  const dlg = el("dialog"),
    visual = el("div", null, "sleep-scene"),
    blur = el("div", null, "sleep-blur");
  dlg.id = "deep";
  dlg.ariaLabel = "HLS Deep Sleep";
  const panel = el("div", null, "sleep-content"),
    bed = el("div", null, "sleep-bed");
  bed.append(icon("bed-double"));
  for (let i = 0; i < 3; i++) bed.append(el("b", "Z"));
  const wake = button(tr("Разбудить"), () => send("wake"), "primary");
  panel.append(bed, el("h2", tr("Браузер во сне")), wake);
  const mark = el("img", null, "sleep-logo"),
    drop = el("i", null, "sleep-drop"),
    ring = el("i", null, "sleep-wave"),
    controls = el("div", null, "sleep-window");
  mark.src = state.pixel ? "generated/pixel-brand.png" : "generated/app.png";
  mark.alt = "";
  for (const key of ["min", "max", "quit"]) {
    const original = $("header [data-action=" + key + "]");
    const node = original.cloneNode(true);
    node.removeAttribute("id");
    node.onclick = () => send(key);
    controls.append(node);
  }
  function background(src, bounds) {
    if (!src) return;
    const img = el("img");
    img.alt = "";
    img.src = src;
    if (bounds)
      for (const k of ["x", "y", "width", "height"])
        img.style[k === "x" ? "left" : k === "y" ? "top" : k] =
          100 * bounds[k] + "%";
    visual.append(img);
  }
  background(shell);
  background(shot?.image, shot);
  blur.append(visual.cloneNode(true));
  dlg.append(visual, blur, ring, panel, mark, drop, controls);
  dlg.oncancel = (e) => e.preventDefault();
  document.body.append(dlg);
  dlg.showModal();
  wake.focus();
  let frame;
  const portion = (time, start, end) =>
    Math.min(1, Math.max(0, (time - start) / (end - start)));
  function animate(phase) {
    cancelAnimationFrame(frame);
    dlg.dataset.phase = phase;
    wake.disabled = phase !== "Sleeping";
    if (!wake.disabled) wake.focus();
    const instant = effects.turbo || effects.media.matches || document.hidden;
    if (phase === "Sleeping" || instant) {
      panel.style.opacity = blur.style.opacity = "1";
      panel.style.transform = "none";
      blur.style.maskImage = "";
      bed.querySelectorAll("b").forEach((z) => (z.style.opacity = "1"));
      if (phase !== "Sleeping") send("sleepAck", phase);
      return;
    }
    const start = performance.now(),
      enter = phase === "FallingAsleep";
    const draw = (now) => {
      const t = now - start;
      if (enter) {
        const a = portion(t, 0, 520);
        blur.style.opacity = String(a);
        panel.style.opacity = String(portion(t, 120, 560));
        panel.style.transform = "translateY(" + (1 - a) * 12 + "px)";
        bed.querySelectorAll("b").forEach((z, i) => {
          const k = portion(t, 260 + i * 110, 530 + i * 110);
          z.style.opacity = k;
          z.style.translate = "0 " + (1 - k) * 10 + "px";
        });
      } else {
        const fly = 1 - (1 - portion(t, 0, 770)) ** 3,
          fall = portion(t, 780, 1330) ** 2,
          spread = 1 - (1 - portion(t, 1330, 2370)) ** 2;
        const rise = Math.min(154, innerHeight * 0.24);
        panel.style.opacity = String(1 - portion(t, 80, 560));
        mark.style.opacity = String(
          portion(t, 0, 240) * (1 - portion(t, 1050, 1470)),
        );
        mark.style.transform =
          "translate(-50%,calc(-50% - " +
          (58 + (rise - 58) * fly) +
          "px)) scale(" +
          (0.3 + 0.7 * fly) +
          ")";
        drop.style.opacity = String(
          portion(t, 680, 860) * (1 - portion(t, 1330, 1390)),
        );
        drop.style.transform =
          "translate(-50%,calc(-50% - " +
          (rise - 20) * (1 - fall) +
          "px)) rotate(-45deg)";
        const radius = Math.hypot(innerWidth, innerHeight) * 0.5 * spread;
        if (spread > 0) {
          blur.style.maskImage =
            "radial-gradient(circle at center,transparent " +
            Math.max(0, radius - 12) +
            "px,#000 " +
            (radius + 6) +
            "px)";
          ring.style.width = ring.style.height = radius * 2 + "px";
          ring.style.opacity = String(0.94 * (1 - spread));
        }
      }
      if (t < (enter ? 790 : 2390)) frame = requestAnimationFrame(draw);
      else send("sleepAck", phase);
    };
    draw(start);
  }
  return {
    animate,
    remove() {
      cancelAnimationFrame(frame);
      dlg.close();
      dlg.remove();
    },
  };
}
