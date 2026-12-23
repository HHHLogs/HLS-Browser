// The security panel. The main process collects the facts, this file explains
// them. It never promises more than was checked.
let securityReport;
const verdicts = {
  plain: [
    "bad",
    "Соединение не защищено",
    "Данные идут открытым текстом. Их могут прочитать и изменить в сети. Не вводите здесь пароли и данные карт.",
  ],
  error: [
    "bad",
    "Страница не открыта",
    "Браузер остановил соединение. Обойти эту проверку нельзя: ошибка сертификата может означать перехват.",
  ],
  unknown: [
    "note",
    "Соединение по HTTPS",
    "Подробности сертификата появятся после обновления страницы.",
  ],
  public: [
    "good",
    "Соединение зашифровано",
    "Адрес сайта подтверждён общепризнанным центром сертификации. Это не говорит о честности самого сайта.",
  ],
  russian: [
    "good",
    "Соединение зашифровано, сертификат Минцифры",
    "Адрес сайта подтверждён российским центром, который установлен в Windows. Отпечаток корневого сертификата совпадает с настоящим.",
  ],
  local: [
    "note",
    "Сертификат выдан центром с этого компьютера",
    "Так работают антивирусы, рабочие сети и программы для разработки, но так же выглядит перехват. Если вы не узнаёте название центра, не вводите пароли.",
  ],
};
const lives = {
  valid: ["good", "Действует"],
  soon: ["note", "Скоро истекает"],
  expired: ["bad", "Срок истёк"],
  future: ["bad", "Ещё не действует"],
};
function securityPanel() {
  const section = el("section", null, "security");
  section.append(el("h1", tr("Центр безопасности")));
  const report = securityReport;
  if (!report) {
    section.append(el("p", tr("Проверяю…")));
    return section;
  }
  const date = (time) =>
    new Intl.DateTimeFormat(state.settings.language === "en" ? "en-GB" : "ru", {
      day: "numeric",
      month: "long",
      year: "numeric",
    })
      .format(time)
      .replace(/\s*г\.$/, "");
  const badge = (kind, text) => el("span", tr(text), "security-badge " + kind);
  const fact = (name, value) => {
    const line = el("div", null, "security-fact");
    line.append(el("span", tr(name)), el("b", value));
    return line;
  };
  const certificate = (c, note) => {
    const box = el("details", null, "security-cert"),
      head = el("summary"),
      [kind, label] = lives[c.state];
    const title = el("div");
    title.append(
      el("strong", c.name || tr("Без имени")),
      el("small", tr("до") + " " + date(c.to)),
    );
    head.append(title, badge(note?.[0] ?? kind, note?.[1] ?? label));
    const print = el("div", null, "security-print");
    const copy = button("", () => send("copyFingerprint", c.sha256));
    copy.append(icon("copy"));
    copy.title = copy.ariaLabel = tr("Копировать отпечаток");
    print.append(el("code", c.sha256), copy);
    box.append(
      head,
      fact("Кем выдан", c.issuer || "—"),
      fact("Действует", date(c.from) + " – " + date(c.to)),
      fact("Подпись", c.signature || "—"),
      fact("Ключ", c.key || "—"),
      el("small", tr("Отпечаток SHA-256")),
      print,
    );
    return box;
  };
  const card = (title, ...nodes) => {
    const box = el("div", null, "card");
    box.append(...nodes);
    section.append(el("h2", title), box);
  };

  const site = report.site;
  if (site) {
    const [kind, title, text] = verdicts[site.verdict];
    const head = el("div", null, "security-verdict " + kind);
    head.append(el("strong", tr(title)));
    if (site.explain) head.append(el("p", site.explain));
    // Only certificate failures have a chain, and only they mean interception.
    if (!site.error || site.chain.length) head.append(el("p", tr(text)));
    if (site.error) head.append(el("small", site.error));
    const nodes = [head];
    if (site.root && ["public", "russian", "local"].includes(site.verdict))
      nodes.push(fact("Корневой центр", site.root));
    if (site.transport)
      nodes.push(
        fact("Версия шифрования", site.transport.protocol || "—"),
        fact(
          "Шифр",
          [site.transport.cipher, site.transport.keyExchange]
            .filter(Boolean)
            .join(" · ") || "—",
        ),
      );
    nodes.push(
      fact("Остановлено запросов рекламы и слежки", String(report.stopped)),
    );
    if (site.protectable) {
      const field = el("input");
      field.type = "checkbox";
      field.id = "protect-site";
      field.checked = site.guarded;
      field.ariaLabel = tr("Защищать этот сайт");
      field.onchange = () => send("protectSite", site.host, field.checked);
      const label = el("div");
      label.append(
        el("strong", tr("Защищать этот сайт")),
        el(
          "small",
          tr(
            "Для банков, брокеров и почты: только HTTPS, остановка при подмене сертификата, сообщение о смене центра.",
          ),
        ),
      );
      nodes.push(row(label, field));
    }
    card(site.host, ...nodes);
    if (site.chain.length) {
      const roles = {
        site: "Сертификат сайта",
        intermediate: "Промежуточный центр",
        root: "Корневой центр",
      };
      const list = [];
      for (const c of site.chain)
        list.push(
          el("small", tr(roles[c.role]), "security-role"),
          certificate(c),
        );
      card(tr("Цепочка сертификатов"), ...list);
    }
  }

  const { russian, added, total } = report.store;
  const windows = [];
  if (added.length)
    windows.push(
      el("small", tr("Новые корневые сертификаты"), "security-role"),
      ...added.map((c) => certificate(c, ["note", "Новый"])),
    );
  windows.push(el("small", tr("Сертификаты Минцифры"), "security-role"));
  if (russian.length)
    windows.push(
      ...russian.map((c) =>
        certificate(c, c.genuine ? undefined : ["bad", "Подделка имени"]),
      ),
    );
  else
    windows.push(
      el(
        "p",
        tr(
          report.checked
            ? "Не установлены. Сайты с такими сертификатами браузер не откроет."
            : "Проверка ещё не выполнялась.",
        ),
      ),
    );
  if (report.checked)
    windows.push(fact("Всего корневых сертификатов", String(total)));
  windows.push(
    row(
      button(tr("Проверить сейчас"), () => send("authorities")),
      button(tr("Инструкция на Госуслугах"), () =>
        send("openLink", "https://www.gosuslugi.ru/crt"),
      ),
    ),
  );
  card(tr("Сертификаты Windows"), ...windows);
  section.append(
    el(
      "small",
      tr(
        "Проверяются подписи, сроки и имя сайта. Отзыв сертификата через интернет не проверяется. Полной защиты от перехвата не даёт ни один браузер.",
      ),
      "security-limits",
    ),
  );
  return section;
}
