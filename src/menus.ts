import type { Link } from "./library";
import type { Tabs } from "./tabs";
import type { Context } from "./sessions";
import { web } from "./navigation";
import { exemptions, permissions } from "./permissions";
import type { MenuItem } from "./menu";

type Host = {
  readonly menus: { open(items: MenuItem[]): void };
  tabs: Tabs;
  readonly ctx: Context;
  readonly inPixel: boolean;
  readonly tr: (s: string) => string;
  run: (action: string, a?: unknown, b?: unknown) => void;
  send: (topic: string, data?: unknown) => void;
};
// What each menu contains. MenuHost draws it and calls the chosen action back.
export class BrowserMenus {
  constructor(private host: Host) {}
  bookmarkMenu(link: Link) {
    const commands = [
      ["Открыть в новой вкладке", "openLink"],
      ["Открыть в фоновой вкладке", "openBackground"],
      ["Открыть в новом окне", "openWindow"],
      ["Открыть в приватном окне", "openPrivate"],
      ["Копировать ссылку", "copyUrl"],
      ["Изменить закладку", "editBookmark"],
    ];
    this.host.menus.open(
      commands.map(([label, action]) => ({
        label: this.host.tr(label),
        click: () => this.host.run(action, link.url),
      })),
    );
  }
  folderMenu(folder: string) {
    const links = this.host.ctx.profile.bookmarks.filter(
      (l) => l.folder === folder,
    );
    if (!links.length) return;
    const items: MenuItem[] = links.slice(0, 100).map((link) => ({
      label: link.title.slice(0, 90),
      click: () => this.host.run("go", link.url),
    }));
    items.push(
      { type: "separator" },
      {
        label:
          this.host.tr("Открыть все в новых вкладках") +
          " (" +
          links.length +
          ")",
        click: () => this.host.run("openFolder", folder),
      },
      {
        label: this.host.tr("Все закладки"),
        click: () => this.host.run("bookmarks"),
      },
    );
    this.host.menus.open(items);
  }
  menu() {
    const items = [
      ["new", "Новая вкладка", "Ctrl+T"],
      ...(!this.host.inPixel ? [["window", "Новое окно", "Ctrl+N"]] : []),
      ["private", "Приватное окно", "Ctrl+Shift+N"],
      ["reopen", "Открыть закрытую вкладку", "Ctrl+Shift+T"],
      ...(this.host.tabs.recentlyClosed().length
        ? [["recent", "Недавно закрытые", ""]]
        : []),
      ["history", "История", "Ctrl+H"],
      ["bookmarks", "Закладки", "Ctrl+Shift+O"],
      ...(this.host.tabs.items.some((v) => v.url && !v.error)
        ? [["bookmarkAll", "Сохранить вкладки в папку", "Ctrl+Shift+D"]]
        : []),
      [
        "bookmarkBar",
        this.host.ctx.profile.settings.bookmarkBar
          ? "Скрыть панель закладок"
          : "Показать панель закладок",
        "Ctrl+Shift+B",
      ],
      ["downloads", "Загрузки", "Ctrl+J"],
      ...(this.host.tabs.current || this.host.tabs.active.page !== "home"
        ? [["find", "Найти на странице", "Ctrl+F"]]
        : []),
      ...(this.host.tabs.current && !this.host.tabs.active.error
        ? [
            ["savePage", "Сохранить страницу", "Ctrl+S"],
            ["pdf", "Сохранить как PDF", "Ctrl+Shift+P"],
            ["print", "Печать", "Ctrl+P"],
          ]
        : []),
      ...(!this.host.ctx.incognito
        ? [["addonSettings", "Расширения", ""]]
        : []),
      ["connectSettings", "HLS Connect", ""],
      ["settings", "Настройки", "Ctrl+,"],
    ];
    if (!this.host.tabs.current) {
      this.host.send(
        "nightMenu",
        items.map(([action, label, shortcut]) => [
          this.host.tr(label),
          action,
          shortcut,
        ]),
      );
      return;
    }
    const list: MenuItem[] = items.map(([action, label, accelerator]) => ({
      label: this.host.tr(label),
      accelerator: accelerator || undefined,
      enabled: action !== "find" || !this.host.tabs.active.error,
      click: () => this.host.run(action),
    }));
    if (!this.host.tabs.active.error)
      list.splice(
        list.findIndex((i) => i.accelerator === "Ctrl+F"),
        0,
        {
          label:
            this.host.tr("Масштаб") + " · " + this.host.tabs.state().zoom + "%",
          submenu: ["Увеличить", "Уменьшить", "Сбросить"].map((label, i) => ({
            label: this.host.tr(label),
            click: () => this.host.run(["in", "out", "reset"][i]),
          })),
        },
        this.siteMenu(),
      );
    this.host.menus.open(list);
  }
  siteItems(origin: string): MenuItem[] {
    const ctx = this.host.ctx;
    const p = ctx.profile;
    const secure = origin.startsWith("https:");
    const options: MenuItem[] = [...permissions, ...exemptions].map(
      (key, i) => ({
        type: "checkbox",
        enabled: secure,
        label: this.host.tr(
          [
            "Уведомления",
            "Камера и микрофон",
            "Геолокация",
            "Доступ к программам на этом компьютере",
            "Разрешить рекламу и счётчики",
            "Показывать настоящие приметы компьютера",
          ][i],
        ),
        checked: secure && !!p.grants[origin]?.includes(key),
        click: () => {
          if (
            !secure ||
            this.host.ctx !== ctx ||
            this.host.tabs.active.error ||
            this.host.tabs.current?.isLoadingMainFrame() ||
            URL.parse(this.host.tabs.current?.getURL() || "")?.origin !== origin
          )
            return;
          const list = new Set(p.grants[origin] ?? []);
          if (!list.delete(key)) list.add(key);
          if (list.size) p.grants[origin] = [...list];
          else delete p.grants[origin];
          this.host.ctx.update("settings");
          this.host.send(
            "notice",
            "Обновите страницу для применения разрешений",
          );
        },
      }),
    );
    const { blocked, stopped } = this.host.tabs.active;
    return [
      { label: origin, enabled: false },
      {
        label: this.host.tr(secure ? "Соединение по HTTPS" : "Не защищено"),
        enabled: false,
      },
      {
        label:
          this.host.tr("Остановлено запросов рекламы и слежки") +
          ": " +
          (stopped ?? 0),
        enabled: false,
      },
      { type: "separator" },
      ...(secure
        ? [
            {
              label: this.host.tr("Центр безопасности"),
              click: () => this.host.run("certificate", origin),
            },
          ]
        : []),
      ...(blocked
        ? [
            {
              label:
                this.host.tr("Открыть заблокированную вкладку") +
                ": " +
                new URL(blocked).host,
              click: () => this.host.run("openBlocked", blocked),
            },
          ]
        : []),
      ...options,
      {
        label: this.host.tr("Сбросить разрешения"),
        enabled: !!p.grants[origin]?.length,
        click: () => this.host.run("revoke", origin),
      },
      { type: "separator" },
      {
        label: this.host.tr("Удалить данные этого сайта"),
        click: () => this.host.run("clearSite", origin),
      },
      {
        label: this.host.tr("Конфиденциальность и безопасность"),
        click: () => this.host.run("privacy"),
      },
    ];
  }
  siteMenu(): MenuItem {
    const url = web(this.host.tabs.current?.getURL() || "");
    const enabled =
      !!url &&
      !this.host.tabs.current?.isLoadingMainFrame() &&
      url === this.host.tabs.active.url &&
      !this.host.tabs.active.error;
    return {
      label: this.host.tr("Информация о сайте"),
      enabled,
      submenu: enabled ? this.siteItems(new URL(url).origin) : [],
    };
  }
  tab(x: Tabs, tab: Tabs["items"][number]) {
    this.host.menus.open([
      ...(tab.view && tab !== x.active && !tab.error
        ? [
            {
              label: this.host.tr(
                tab.sleep?.frozen ? "Разбудить вкладку" : "Усыпить вкладку",
              ),
              glyph: "moon",
              click: () => this.host.run("tabSleep", tab.id),
            },
          ]
        : []),
      {
        label: this.host.tr(tab.pinned ? "Открепить" : "Закрепить"),
        click: () => this.host.run("pin", tab.id),
      },
      {
        label: this.host.tr(tab.muted ? "Включить звук" : "Выключить звук"),
        click: () => this.host.run("mute", tab.id),
      },
      {
        label: this.host.tr("Группа"),
        submenu: [...new Set(x.items.map((i) => i.group).filter(Boolean))]
          .map((group) => ({
            label: group,
            click: () => this.host.run("group", tab.id, group),
          }))
          .concat([
            {
              label: this.host.tr("Новая группа"),
              click: () =>
                this.host.run(
                  "group",
                  tab.id,
                  this.host.tr("Группа") +
                    " " +
                    tab.id.toString().replace("-", ""),
                ),
            },
            {
              label: this.host.tr("Без группы"),
              click: () => this.host.run("group", tab.id, ""),
            },
          ]),
      },
      {
        label: this.host.tr("Дублировать"),
        click: () => this.host.run("duplicate", tab.id),
      },
      {
        label: this.host.tr("Копировать адрес страницы"),
        enabled: !!web(tab.url),
        click: () => this.host.run("copyTab", tab.id),
      },
      {
        label: this.host.tr("Закрыть вкладки справа"),
        enabled: x.candidates(tab, "right").length > 0,
        click: () => this.host.run("right", tab.id),
      },
      {
        label: this.host.tr("Закрыть остальные"),
        enabled: x.candidates(tab, "others").length > 0,
        click: () => this.host.run("others", tab.id),
      },
      { label: this.host.tr("Закрыть вкладку"), click: () => x.close(tab) },
    ]);
  }
}
