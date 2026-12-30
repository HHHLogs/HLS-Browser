import type { Prompt } from "./copy-desk";
import type { FolderList } from "./folders";
import type { MenuItem } from "./menu";

export type FolderTab = { id: number; group: string; pinned: boolean };
// What the desk needs to know about the tabs of a window.
export interface FolderTabs<T extends FolderTab> {
  readonly items: readonly T[];
  readonly active: T;
  readonly folder: string;
  readonly folders: Pick<FolderList, "names" | "has">;
  select(tab: T): void;
  open(folder: string): void;
  organize(tab: T, action: "group", folder: string): void;
  addFolder(name: unknown, tab?: T): string;
  renameFolder(from: string, to: unknown): string;
  moveFolder(name: string, target: string): void;
  dissolveFolder(name: string): void;
  emptyFolder(name: string): void;
  removeFolder(name: string): void;
}
export interface FolderHost<T extends FolderTab> {
  // The space on the screen: Pixel has its own tabs.
  tabs(): FolderTabs<T>;
  readonly tr: (text: string) => string;
  // Nothing when the user has changed their mind.
  prompt(question: Prompt): Promise<string[] | undefined>;
  ask(message: string, confirm: string): Promise<boolean>;
  menu(items: MenuItem[]): void;
  // How a tab looks in a list.
  row(tab: T): MenuItem;
}
// The commands and the menus of tab folders.
export interface FolderTalk<T extends FolderTab> {
  // Tells whether the command was one of its own.
  run(action: string, a?: unknown, b?: unknown): Promise<boolean>;
  // Where a tab can be moved to.
  choices(tab: T): MenuItem[];
}

export class FolderDesk<T extends FolderTab> implements FolderTalk<T> {
  constructor(private readonly host: FolderHost<T>) {}
  async run(action: string, a?: unknown, b?: unknown) {
    const { tr, menu } = this.host,
      tabs = this.host.tabs();
    const known = (name: unknown): name is string =>
      typeof name === "string" && tabs.folders.has(name);
    switch (action) {
      case "groupNew":
        await this.create(a);
        return true;
      case "groupChoose": {
        const tab = tabs.items.find((t) => t.id === a);
        if (tab) menu(this.choices(tab));
        return true;
      }
      case "groupList":
        menu(this.list());
        return true;
      case "overview":
        menu(this.overview());
        return true;
      case "groupOpen":
        if (a === "" || known(a)) tabs.open(a);
        return true;
      case "groupActions":
        if (a === "") menu([this.creation()]);
        else if (known(a)) menu(this.actions(a));
        return true;
      case "groupMove":
        if (known(a) && known(b)) tabs.moveFolder(a, b);
        return true;
      case "groupDissolve":
        if (known(a)) tabs.dissolveFolder(a);
        return true;
      case "groupRename":
        if (known(a)) await this.rename(a);
        return true;
      case "groupEmpty":
        if (
          known(a) &&
          (await this.agreed(
            tr("Закрыть вкладки папки"),
            a,
            this.count(a, false),
            1,
            "Закрыть",
          ))
        )
          tabs.emptyFolder(a);
        return true;
      case "groupDelete":
        if (
          known(a) &&
          (await this.agreed(
            tr("Удалить папку"),
            a,
            this.count(a),
            0,
            "Удалить",
            tr("и закрыть её вкладки"),
          ))
        )
          tabs.removeFolder(a);
        return true;
    }
    return false;
  }
  choices(tab: T): MenuItem[] {
    const { tr } = this.host,
      tabs = this.host.tabs();
    const others = tabs.folders.names.filter((name) => name !== tab.group);
    return [
      ...others.map((name) => ({
        label: name,
        glyph: "folder",
        click: () => tabs.organize(tab, "group", name),
      })),
      ...(others.length ? [{ type: "separator" as const }] : []),
      this.creation(tab),
      ...(tab.group
        ? [
            {
              label: tr("Убрать из папки"),
              glyph: "folder-minus",
              click: () => tabs.organize(tab, "group", ""),
            },
          ]
        : []),
    ];
  }
  private count(folder: string, pinned = true) {
    return this.host
      .tabs()
      .items.filter((t) => t.group === folder && (pinned || !t.pinned)).length;
  }
  // A question only when more tabs than usual would be closed.
  private agreed(
    what: string,
    name: string,
    count: number,
    silent: number,
    confirm: string,
    more = "",
  ) {
    if (count <= silent) return true;
    const question = [what, "«" + name + "»", more].filter(Boolean).join(" ");
    return this.host.ask(question + ": " + count + "?", confirm);
  }
  private async create(id: unknown) {
    const { tr, prompt } = this.host,
      tabs = this.host.tabs();
    const typed = await prompt({
      message: "Новая папка для вкладок",
      note: "Например: Работа, Биржа, Видео. Вкладки папки видны, пока она открыта, и не мешают остальным.",
      fields: [{ label: "Название папки", text: true }],
      confirm: "Создать",
    });
    // The tab could be closed while the user was typing.
    if (typed)
      tabs.addFolder(
        typed[0].trim() || tr("Новая папка"),
        tabs.items.find((t) => t.id === id),
      );
  }
  private async rename(name: string) {
    const tabs = this.host.tabs();
    const typed = await this.host.prompt({
      message: "Как назвать папку?",
      fields: [{ label: "Название папки", text: true, value: name }],
      confirm: "Сохранить",
    });
    if (typed) tabs.renameFolder(name, typed[0]);
  }
  private creation(tab?: T): MenuItem {
    return {
      label: this.host.tr("Новая папка") + "…",
      glyph: "folder-plus",
      click: () => void this.create(tab?.id),
    };
  }
  private actions(name: string): MenuItem[] {
    const { tr } = this.host;
    const run = (action: string) => () => void this.run(action, name);
    return [
      {
        label: tr("Переименовать папку") + "…",
        glyph: "pencil",
        click: run("groupRename"),
      },
      {
        label: tr("Закрыть вкладки папки"),
        glyph: "x",
        enabled: this.count(name, false) > 0,
        click: run("groupEmpty"),
      },
      {
        label: tr("Убрать папку, вкладки оставить"),
        glyph: "folder-minus",
        click: run("groupDissolve"),
      },
      {
        label: tr("Удалить папку с вкладками"),
        glyph: "trash-2",
        click: run("groupDelete"),
      },
      { type: "separator" },
      this.creation(),
    ];
  }
  private list(): MenuItem[] {
    const { tr } = this.host,
      tabs = this.host.tabs();
    return [
      ...["", ...tabs.folders.names].map((name) => ({
        label: (name || tr("Без папки")) + " · " + this.count(name),
        type: "radio" as const,
        checked: tabs.folder === name,
        click: () => tabs.open(name),
      })),
      { type: "separator" },
      this.creation(),
    ];
  }
  private overview(): MenuItem[] {
    const { tr, row } = this.host,
      tabs = this.host.tabs();
    const { names } = tabs.folders;
    const rows = (folder: string) =>
      tabs.items
        .filter((t) => t.group === folder)
        .map((t) => ({
          ...row(t),
          type: "radio" as const,
          checked: t === tabs.active,
          click: () => tabs.select(t),
        }));
    if (!names.length) return rows("");
    return ["", ...names]
      .filter((name) => name || this.count(""))
      .flatMap((name, i) => [
        ...(i ? [{ type: "separator" as const }] : []),
        { label: name || tr("Без папки"), enabled: false },
        ...rows(name),
      ]);
  }
}
