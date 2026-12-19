// Only the trusted shell emits network hints. Chromium online is a link hint,
// not evidence that any specific service is reachable.
for (const name of ["online", "offline"])
  window.addEventListener(name, () => send("networkSignal", name));
let linkType = navigator.connection?.type;
navigator.connection?.addEventListener("change", () => {
  if (navigator.connection.type === linkType) return;
  linkType = navigator.connection.type;
  send("networkSignal", "change");
});

function connectRows(setting) {
  const card = el("div", null, "connect");
  const picker = state.incognito ? null : providerPicker();
  const status = el("strong"),
    policy = el("small");
  const title = el("div");
  title.setAttribute("role", "status");
  title.append(status, policy);
  const test = button("", () => send("connectCheck"), "connect-check");
  const notes = el(
    "small",
    tr(
      "Проверка отправляет запросы DNS и HTTPS к YouTube и Telegram Web без cookies. Время HTTPS измеряется до ответа сервера.",
    ),
  );
  const boxes = el("div", null, "connect-services");
  const samples = el("div", null, "connect-samples");
  const inspect = button(
    tr("Снять показатели"),
    () => send("serviceSamples"),
    "connect-read",
  );
  const ms = (n) => n + " " + tr("мс");
  const reason = (key) =>
    tr(
      {
        proxy: "Ошибка прокси",
        offline: "Нет сети",
        blocked: "Запрос заблокирован",
        tls: "Ошибка TLS",
        dns: "Ошибка DNS",
        changed: "Сеть сменилась",
        transport: "Обрыв соединения",
        timeout: "Тайм-аут",
        other: "Ошибка запроса",
      }[key],
    );
  function line(parent, label, value) {
    const pair = el("div", null, "connect-metric");
    pair.append(el("span", tr(label)), el("b", value));
    parent.append(pair);
  }
  const serviceName = (key) => (key === "youtube" ? "YouTube" : "Telegram Web");
  card.syncNetwork = (info) => {
    picker?.sync(info);
    const { busy, online, secureDns, dnsProvider, results, checkedAt } = info;
    const values = Object.values(results);
    status.textContent = tr(
      !online
        ? "Нет сети"
        : info.event === "restored"
          ? "Сеть восстановлена"
          : info.event === "resume"
            ? "Выход из сна"
            : info.event === "change"
              ? "Сеть сменилась"
              : "Сеть подключена",
    );
    status.dataset.online = String(online);
    const dnsState = busy
      ? "Проверка…"
      : !values.length
        ? "Нет замеров"
        : values.every((x) => !x.dns.error)
          ? "DNS отвечает"
          : values.some((x) => !x.dns.error)
            ? "Часть имён недоступна"
            : "Нет ответа DNS";
    policy.textContent =
      (secureDns ? "DoH · " + dnsProvider : tr("Защищённый DNS выключен")) +
      " · " +
      tr(dnsState) +
      (checkedAt ? " · " + new Date(checkedAt).toLocaleTimeString() : "");
    test.disabled = busy;
    test.textContent = tr(busy ? "Проверка…" : "Проверить сеть");
    boxes.replaceChildren();
    for (const key of ["youtube", "telegram"]) {
      const result = results[key];
      const box = el("div");
      box.append(el("strong", serviceName(key)));
      for (const field of ["dns", "https"]) {
        const r = result?.[field];
        line(
          box,
          field.toUpperCase(),
          !r
            ? "—"
            : r.error
              ? reason(r.error)
              : field === "dns"
                ? ms(r.ms)
                : (r.status ? "HTTP " + r.status : tr("Редирект")) +
                  " · " +
                  ms(r.ms),
        );
      }
      boxes.append(box);
    }
  };
  card.syncSamples = (rows) => {
    samples.replaceChildren();
    if (!rows.length)
      samples.append(
        el(
          "small",
          tr("Нет загруженных вкладок YouTube или Telegram Web в этом окне."),
        ),
      );
    for (const s of rows) {
      const block = el("div");
      block.append(
        el(
          "strong",
          serviceName(s.service) + " · " + s.seconds + " " + tr("сек."),
        ),
      );
      for (const [name, value] of [
        ["Соединение", s.connectionMs],
        ["TLS", s.tlsMs],
        ["Первый байт", s.headersMs],
        ["Загрузка страницы", s.loadMs],
      ]) {
        line(block, name, value == null ? "—" : ms(value));
      }
      line(
        block,
        "Сетевые ошибки",
        s.errors + (s.issue ? " · " + reason(s.issue) : ""),
      );
      line(
        block,
        "Ошибки сервиса",
        s.httpErrors + (s.lastStatus ? " · HTTP " + s.lastStatus : ""),
      );
      if (s.waiting || s.recoveredMs != null)
        line(
          block,
          "Ответ после сбоя",
          s.waiting ? tr("Ожидание") : ms(s.recoveredMs),
        );
      if (s.service === "telegram") {
        line(
          block,
          "WebSocket · открытия / ошибки",
          s.wsOpened || s.wsErrors ? s.wsOpened + " / " + s.wsErrors : "—",
        );
        if (s.wsRecoveryMs != null)
          line(block, "WebSocket после сбоя", ms(s.wsRecoveryMs));
        block.append(
          el(
            "small",
            tr(
              "Видны только события Chromium. Состояние чата и открытого сокета неизвестно.",
            ),
          ),
        );
      } else {
        line(
          block,
          "Разрешение видео",
          s.width ? s.width + " × " + s.height : "—",
        );
        line(
          block,
          "До воспроизведения",
          s.firstMs == null ? "—" : ms(s.firstMs),
        );
        line(
          block,
          "Остановки / буферизация",
          s.stops == null ? "—" : s.stops + " / " + ms(s.stallMs),
        );
        if (s.stallsPerMinute != null)
          line(block, "Остановок за минуту", s.stallsPerMinute);
        line(
          block,
          "Пропущено / всего кадров",
          s.frames == null ? "—" : s.dropped + " / " + s.frames,
        );
        line(
          block,
          "Загрузка фрагментов",
          s.mbps == null ? "—" : s.mbps + " " + tr("Мбит/с"),
        );
        if (s.mediaError)
          block.append(
            el(
              "small",
              tr(
                {
                  2: "Ошибка загрузки видео",
                  3: "Ошибка декодирования",
                  4: "Источник или кодек недоступен",
                }[s.mediaError] || "Воспроизведение прервано",
              ),
            ),
          );
        if (s.frames > 100 && s.dropped / s.frames > 0.05)
          block.append(
            el(
              "small",
              tr(
                "Пропускается более 5% кадров. Проверьте нагрузку на устройство.",
              ),
            ),
          );
      }
      samples.append(block);
    }
  };
  card.append(row(title, test));
  if (!state.incognito) {
    const dns = setting(tr("Защищённый DNS"), "secureDns");
    dns.firstChild.append(
      el(
        "small",
        tr(
          "Для всех окон HLS, включая приватные. Только DoH, без перехода на обычный DNS. При недоступности провайдера сайты могут не открыться.",
        ),
      ),
    );
    card.append(dns, picker);
  } else
    card.append(
      row(
        el("small", tr("DNS настраивается в обычном окне для всего браузера.")),
      ),
    );
  const recover = setting(tr("Восстанавливать соединение"), "autoRecover");
  recover.firstChild.append(
    el(
      "small",
      tr(
        "До двух повторов при временной ошибке открытия страницы. Без повторной отправки форм.",
      ),
    ),
  );
  card.append(
    recover,
    boxes,
    notes,
    row(el("strong", tr("Открытые вкладки")), inspect),
    samples,
    el(
      "small",
      tr(
        "По одной вкладке каждого сервиса. Прочерк означает, что Chromium не предоставил замер, например при повторном использовании соединения.",
      ),
    ),
  );
  card.syncNetwork(state.connect);
  return [card];
}

function connectPanel() {
  const section = el("section", null, "connect-panel");
  section.append(el("h1", "HLS Connect"), ...connectRows(settingRow));
  return section;
}

function providerPicker() {
  const host = el("div", null, "provider-picker");
  const label = el("span", tr("Провайдер DNS"));
  const select = el("select");
  select.id = "setting-dnsProvider";
  select.ariaLabel = label.textContent;
  select.onchange = () => send("setting", "dnsProvider", select.value);
  const action = button(
    "",
    () => send("dnsCheckAll", state.connect.checks?.running ? "stop" : "start"),
    "dns-check",
  );
  const summary = el("span");
  summary.setAttribute("role", "status");
  const detail = el(
    "small",
    tr(
      "Тест отправит только имя example.com всем провайдерам. Выбор DNS останется за вами.",
    ),
  );
  host.append(row(label, select), row(summary, action), detail);
  let lastMenu = "";
  host.sync = (info) => {
    if (!info.groups || !info.checks) return;
    const { timings, running } = info.checks;
    const names = info.groups.flatMap((g) => g.names);
    const tested = Object.keys(timings).length;
    const available = names
      .filter((n) => Number.isFinite(timings[n]))
      .sort((a, b) => timings[a] - timings[b]);
    summary.textContent = running
      ? tr("Проверено") + " · " + tested + " / " + names.length
      : tested
        ? tr("Ответили") + " · " + available.length + " / " + tested
        : tr("Сравнить задержку");
    action.textContent = running
      ? tr("Остановить")
      : tr("Проверить все") + " (" + names.length + ")";
    // Avoid rebuilding an open native selector as each response arrives.
    const menu = running ? "" : JSON.stringify(timings);
    if (lastMenu !== menu || !select.length) {
      select.replaceChildren();
      const group = (title, entries, showTimes) => {
        if (!entries.length) return;
        const block = el("optgroup");
        block.label = tr(title);
        for (const name of entries) {
          const time = showTimes ? " · " + timings[name] + " " + tr("мс") : "";
          block.append(new Option(name + time, name));
        }
        select.append(block);
      };
      if (!running) group("Ответили быстрее", available, true);
      for (const item of info.groups)
        group(
          item.label,
          item.names.filter((n) => running || !Object.hasOwn(timings, n)),
        );
      if (!running)
        group(
          "Нет подтверждённого ответа",
          names.filter((n) => timings[n] === null),
        );
      lastMenu = menu;
    }
    select.value = info.dnsProvider;
    detail.textContent =
      running || !tested
        ? tr(
            "Тест отправит только имя example.com всем провайдерам. Выбор DNS останется за вами.",
          )
        : available.length
          ? tr("Быстрее всех") +
            " · " +
            available[0] +
            " · " +
            timings[available[0]] +
            " " +
            tr("мс") +
            ". " +
            tr("Выберите провайдера в списке.")
          : tr(
              "Нет подтверждённых ответов. Проверьте подключение и доступность DNS в вашей сети.",
            );
  };
  return host;
}
