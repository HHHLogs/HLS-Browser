// The browser process owns the download, including when this tab is closed.
function updateLabel(info) {
  const status = {
    idle: "Обновления HLS Browser",
    checking: "Проверяем обновления…",
    current: "Установлена последняя версия",
    checkFailed: "Не удалось проверить обновления",
    available: "Доступно обновление",
    downloading: "Загрузка обновления",
    downloadFailed: "Не удалось скачать или проверить установщик",
    ready: "Обновление готово к установке",
    verifying: "Проверяем установщик…",
    installFailed: "Не удалось запустить установщик",
  };
  return tr(status[info.phase]) + (info.version ? " · " + info.version : "");
}
function updateRows(setting) {
  const status = el("span");
  status.setAttribute("role", "status");
  const action = el("button"),
    line = row(status, action);
  line.classList.add("update-row");
  line.syncUpdate = (info) => {
    const { phase, percent, size } = info;
    const [label, command] =
      {
        idle: ["Проверить обновления", "updateCheck"],
        current: ["Проверить снова", "updateCheck"],
        checkFailed: ["Повторить", "updateCheck"],
        available: ["Скачать", "updateDownload"],
        downloading: ["Отменить загрузку", "updateCancel"],
        downloadFailed: ["Скачать заново", "updateDownload"],
        ready: ["Установить", "updateInstall"],
        installFailed: ["Повторить установку", "updateInstall"],
      }[phase] || [];
    const suffix =
      phase === "downloading"
        ? " · " + percent + "%"
        : phase === "available"
          ? " · " + Math.ceil(size / 1048576) + " " + tr("МиБ")
          : "";
    status.textContent = updateLabel(info) + suffix;
    if (phase === "downloading") {
      const bar = el("progress");
      bar.max = 100;
      bar.value = percent;
      bar.ariaLabel = tr("Загрузка обновления");
      status.append(bar);
    }
    action.hidden = !command;
    action.textContent = label ? tr(label) : "";
    action.onclick = command ? () => send(command) : null;
  };
  line.syncUpdate(state.update);
  return [
    line,
    setting(
      tr("Скачивать и устанавливать обновления автоматически"),
      "checkUpdates",
    ),
    row(button(tr("История изменений"), () => send("updateChanges"))),
  ];
}
function updateIndicator() {
  const badge = $("#update-badge");
  const info = state.update;
  badge.hidden = !info?.version || state.welcomeStep !== null;
  if (badge.hidden) return;
  badge.ariaLabel = badge.title = updateLabel(info);
  const text =
    info.phase === "downloading"
      ? info.percent + "%"
      : tr(
          ["ready", "installFailed"].includes(info.phase)
            ? "Установить"
            : "Обновление",
        );
  const label = badge.querySelector("span");
  if (label.textContent !== text) label.textContent = text;
}
