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
    status.dataset.online = String(online && info.enabled);
    if (!info.enabled) status.textContent = tr("Отключено");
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
    test.disabled = busy || !info.enabled || info.checks?.running;
    inspect.disabled = !info.enabled;
    if (backup) {
      backup.value = info.dnsBackup;
      backup.disabled = !secureDns || info.trial;
      for (const entry of backup.options)
        entry.disabled = entry.value === dnsProvider;
    }
    const history = info.profiles;
    reset.disabled = !history.length;
    profileInfo.textContent = history
      .map(
        (x) =>
          (x.provider || tr("Обычный DNS")) +
          " · " +
          routeLabel(x) +
          " · " +
          new Date(x.checkedAt).toLocaleString() +
          " · DNS " +
          ms(x.latencyMs) +
          " · " +
          x.successes +
          " / " +
          x.failures,
      )
      .join("\n");
    summary.textContent = [
      smartPhase(info),
      smartReason(info),
      routeLabel(info),
      tr("Другой доверенный маршрут не настроен."),
    ]
      .filter(Boolean)
      .join(" · ");
    if (!info.enabled) samples.replaceChildren();
    for (const key of ["smartAuto", "autoRecover", "videoDiagnostics"]) {
      const input = card.querySelector("#setting-" + key);
      if (input) input.disabled = !info.enabled;
    }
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
      line(block, "Текущий замер", new Date(s.measuredAt).toLocaleTimeString());
      line(block, "Протокол", s.protocol || "—");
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
        line(block, "Видеопоток", streamLabel(s));
        if (s.player) {
          line(
            block,
            "Буфер / readyState",
            s.ahead + " " + tr("сек.") + " / " + s.ready,
          );
          line(
            block,
            "Воспроизведение",
            Math.round(s.activeMs / 1000) + " " + tr("сек."),
          );
          if (s.codec) line(block, "Кодек", s.codec);
          if (s.cpu != null)
            line(block, "CPU процесса", s.cpu.toFixed(1) + "%");
          if (s.latestMbps != null)
            line(
              block,
              "Последний фрагмент",
              s.latestMbps + " " + tr("Мбит/с"),
            );
          if (s.stalling && s.ahead < 1)
            block.append(
              el(
                "small",
                tr("Буфер пуст. Проверьте сеть и ответы медиасервера."),
              ),
            );
        }
        if (s.mediaBlocked)
          block.append(
            el(
              "small",
              tr(
                "AdBlock заблокировал медиазапрос. Возможен конфликт фильтрации.",
              ),
            ),
          );
        if (s.mediaFailed) line(block, "Ошибки медиазапросов", s.mediaFailed);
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
  const summary = el("small"),
    profileInfo = el("small");
  profileInfo.style.whiteSpace = "pre-line";
  const reset = button(
    tr("Сбросить"),
    () => send("resetNetwork"),
    "reset-profiles",
  );
  let backup;
  card.append(
    row(title, test),
    summary,
    setting("HLS Connect", "connectEnabled"),
    setting("Smart Auto", "smartAuto"),
    el(
      "small",
      tr(
        "Smart Auto проверяет DNS и HTTPS YouTube и Telegram Web без cookies.",
      ),
    ),
    setting(tr("Измерять видео YouTube"), "videoDiagnostics"),
    el(
      "small",
      tr(
        "Только во время просмотра. Замеры остаются в памяти вкладки. Turbo отключает измерение скорости.",
      ),
    ),
  );
  if (!state.incognito) {
    const dns = setting(tr("Защищённый DNS"), "secureDns");
    dns.firstChild.append(
      el(
        "small",
        tr(
          state.connect.dnsChosen
            ? "Для всех окон HLS, включая приватные. Только DoH, без перехода на обычный DNS. При недоступности провайдера сайты могут не открыться."
            : "Включается сам, когда провайдер DNS отвечает. Если ни один не отвечает, HLS предупредит и перейдёт на обычный DNS. Ваш выбор здесь отключит эту автоматику.",
        ),
      ),
    );
    backup = el("select");
    backup.ariaLabel = tr("Резервный DNS");
    backup.id = "setting-dnsBackup";
    backup.add(new Option(tr("Не использовать"), ""));
    for (const group of state.connect.groups ?? [])
      for (const name of group.names) backup.add(new Option(name, name));
    backup.onchange = () => send("setting", "dnsBackup", backup.value);
    card.append(
      dns,
      picker,
      row(el("span", backup.ariaLabel), backup),
      el(
        "small",
        tr(
          "При сбое DNS Smart Auto может поменять основной и резервный DoH местами во всех окнах после проверки. Без перехода на обычный DNS.",
        ),
      ),
      row(el("span", tr("Профили · успехи / ошибки")), reset),
      profileInfo,
    );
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
    action.disabled = info.busy || !info.enabled;
    select.disabled = info.trial;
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

// The quick panel samples only the current workspace, never an external URL.
let sampleTimer,
  monitoring = false;
function monitorConnect(key) {
  if (key !== undefined) monitoring = key === "smart";
  clearInterval(sampleTimer);
  sampleTimer = undefined;
  if (
    effects.deep ||
    effects.background ||
    !monitoring ||
    document.hidden ||
    !state?.connect.enabled
  )
    return;
  send("serviceSamples");
  if (!state.settings.turboMode)
    sampleTimer = setInterval(() => {
      send("serviceSamples");
      $("#drawer .connect")?.syncNetwork(state.connect);
    }, 5000);
}
document.addEventListener("visibilitychange", () => monitorConnect());
function smartIndicator(info) {
  const button = $("#smart-connect");
  button.ariaBusy = String(info.busy);
  button.dataset.disabled = String(!info.enabled);
  if (
    monitoring &&
    (info.enabled !== button.lastEnabled ||
      state.settings.turboMode !== button.lastTurbo ||
      state.active !== button.lastActive ||
      info.video !== button.lastVideo)
  ) {
    $("#drawer[data-open=smart] .connect")?.syncSamples([]);
    monitorConnect();
  }
  button.lastActive = state.active;
  button.lastVideo = info.video;
  button.lastEnabled = info.enabled;
  button.lastTurbo = state.settings.turboMode;
}
function smartPhase(i) {
  if (!i.enabled) return tr("Отключено");
  if (!i.online) return tr("Нет подключения");
  if (
    i.reason === "stale" ||
    (i.checkedAt && Date.now() - i.checkedAt > 600000 && !i.busy)
  )
    return tr("Данные устарели");
  return tr(
    {
      Disabled: "Не проверено",
      Idle: "Ожидание",
      Diagnosing: "Проверяется",
      Evaluating: "Оценка соединения",
      Connected: "DNS и HTTPS отвечают",
      Degraded: "Нестабильное соединение",
      Recovering: "Проверка резерва",
      Limited: "Ограниченная доступность",
      Error: "Ошибка диагностики",
    }[i.phase],
  );
}
function smartReason(i) {
  return tr(
    {
      dns: "Ошибка DNS",
      proxy: "Ошибка прокси",
      tls: "Ошибка TLS",
      blocked: "Запрос заблокирован",
      timeout: "Тайм-аут",
      transport: "Обрыв соединения",
      reverted: "Резерв не прошёл проверку. Возвращён прежний DNS.",
      noBackup: "Резервный DNS не подтвердил стабильность.",
      switched: "Проверенный резервный DNS применён во всех окнах.",
      partial: "Проверьте ответы HTTPS в настройках.",
    }[i.reason] || "",
  );
}
function routeLabel(i) {
  return tr(
    {
      direct: "Напрямую",
      configured: "Сетевые настройки ОС",
      mixed: "Зависит от сервиса",
      unknown: "Не определено",
    }[i.route],
  );
}
function streamLabel(s) {
  if (!s || s.documentStatus >= 400) return tr("Не проверено");
  if (s.mediaError === 3) return tr("Ошибка декодирования");
  if (s.mediaError === 4) return tr("Источник или кодек недоступен");
  if (
    s.loadMs &&
    (s.mediaError === 2 ||
      (s.mediaFailed > 0 && !s.mediaDelivered && !s.ready) ||
      (!s.paused && s.waitingMs >= 10000 && !s.ready))
  )
    return tr("Страница доступна, видеопоток недоступен");
  if (!s.player) return tr("Не проверено");
  if (s.waitingMs > 0 && !s.paused && !s.stalling)
    return tr("Плеер ожидает данные");
  if (
    s.stalling ||
    s.mediaError ||
    (s.frames > 100 && s.dropped / s.frames > 0.05)
  )
    return tr("Нестабильное соединение или декодирование");
  if (
    s.playing &&
    s.activeMs >= 30000 &&
    !s.stops &&
    s.frames > 0 &&
    s.dropped / s.frames <= 0.05 &&
    s.ready >= 3 &&
    s.ahead > 0 &&
    !s.waiting
  )
    return tr("Стабильное воспроизведение");
  if (s.playing && s.ready >= 2) return tr("Видеопоток доступен");
  if (s.ready >= 2) return tr("Медиаданные получены");
  return tr("Плеер загружен");
}
function smartPanel() {
  const section = el("section", null, "smart-panel"),
    card = el("div", null, "connect");
  const title = el("h1", "HLS Connect");
  const toggle = el("input");
  toggle.type = "checkbox";
  toggle.role = "switch";
  toggle.ariaLabel = "Smart Auto";
  toggle.id = "smart-auto";
  toggle.onchange = () => send("setting", "smartAuto", toggle.checked);
  const auto = el("label", null, "smart-switch");
  const name = el("strong", "Smart Auto");
  const phase = el("span");
  phase.role = "status";
  name.append(phase);
  auto.append(name, toggle);
  const list = el("dl"),
    fields = {};
  for (const [key, label] of Object.entries({
    dns: "Защищённый DNS",
    route: "Подключение",
    youtube: "YouTube",
    stream: "Видеопоток",
    telegram: "Telegram Web",
    time: "Проверка",
  })) {
    fields[key] = el("dd");
    list.append(el("dt", tr(label)), fields[key]);
  }
  const note = el("small"),
    actions = el("div", null, "smart-actions");
  const check = button(
    tr("Проверить сеть"),
    () => {
      send("connectCheck");
      send("serviceSamples");
    },
    "connect-check",
  );
  actions.append(
    check,
    button(
      tr("Настройки"),
      () => drawer.select("smartDetails"),
      "smart-details",
    ),
  );
  let samples = [];
  card.syncSamples = (rows) => {
    samples = rows;
    card.syncNetwork(state.connect);
  };
  card.syncNetwork = (i) => {
    toggle.checked = i.auto && i.enabled;
    toggle.disabled = !i.enabled;
    phase.textContent = smartPhase(i);
    check.disabled = i.busy || !i.enabled || i.checks?.running;
    check.textContent = tr(
      i.busy
        ? "Проверяется"
        : i.checkedAt
          ? "Проверить снова"
          : "Проверить сеть",
    );
    fields.dns.textContent = i.secureDns
      ? i.dnsProvider +
        " · " +
        tr(
          i.busy
            ? "Проверяется"
            : !i.checkedAt
              ? "Не проверено"
              : Object.values(i.results).every((r) => !r.dns.error)
                ? "DNS отвечает"
                : "Ошибка DNS",
        )
      : tr("Отключено");
    fields.route.textContent = routeLabel(i);
    fields.time.textContent = i.checkedAt
      ? new Date(i.checkedAt).toLocaleTimeString()
      : tr("Не проверено");
    const sample = (id) =>
      samples.find(
        (s) => s.service === id && Date.now() - s.measuredAt < 15000,
      );
    for (const id of ["youtube", "telegram"]) {
      const r = i.results[id]?.https,
        s = sample(id);
      fields[id].textContent = !i.enabled
        ? tr("Отключено")
        : !i.online
          ? tr("Нет подключения")
          : i.busy
            ? tr("Проверяется")
            : s?.waiting
              ? tr("Нестабильное соединение")
              : s?.documentStatus >= 400
                ? tr("Ограниченная доступность")
                : s?.loadMs
                  ? tr("Страница доступна")
                  : !r
                    ? tr("Не проверено")
                    : r.error || !r.status || r.status >= 300
                      ? tr("Ограниченная доступность")
                      : "HTTPS · " + r.status + " · " + r.ms + " " + tr("мс");
    }
    fields.stream.textContent =
      i.enabled && i.video
        ? streamLabel(sample("youtube"))
        : tr("Не проверено");
    note.textContent = !i.enabled
      ? tr("Включите диагностику в настройках.")
      : smartReason(i) ||
        tr(
          "Smart Auto проверяет DNS и HTTPS YouTube и Telegram Web без cookies.",
        );
  };
  card.append(auto, list, note, actions);
  section.append(title, card);
  card.syncNetwork(state.connect);
  return section;
}
