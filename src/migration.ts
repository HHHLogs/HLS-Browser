import type { Link } from "./library";
import type { BrowserImport, Found } from "./other-browsers";
import type { ForeignTab } from "./snss";

export type MigrationState = {
  // Browsers of this computer, once the user has asked to look for them.
  found?: Found[];
  // What has just happened: a phrase of the interface and a number for it.
  message?: string;
  count?: number;
};
export interface MigrationHost {
  // Both return how many entries were new.
  openTabs(tabs: ForeignTab[]): number;
  addBookmarks(links: Link[]): number;
  report(state: MigrationState): void;
}
// Moves tabs and bookmarks from another browser on the user's request.
export interface Migrating {
  find(): Promise<void>;
  take(what: unknown, id: unknown): Promise<void>;
}

const failures: Record<string, string> = {
  busy: "Закройте тот браузер полностью и нажмите ещё раз",
  missing: "Переносить нечего",
};

export class Migration implements Migrating {
  constructor(
    private readonly browsers: BrowserImport,
    private readonly host: MigrationHost,
  ) {}
  async find() {
    const found = await this.browsers.find();
    this.host.report({
      found,
      ...(found.length
        ? {}
        : { message: "Яндекс Браузер, Chrome и Edge не найдены" }),
    });
  }
  async take(what: unknown, id: unknown) {
    if (typeof id !== "string" || (what !== "tabs" && what !== "bookmarks"))
      return;
    try {
      const count =
        what === "tabs"
          ? this.host.openTabs(await this.browsers.tabs(id))
          : this.host.addBookmarks(await this.browsers.bookmarks(id));
      this.host.report(
        count
          ? {
              message:
                what === "tabs"
                  ? "Перенесено вкладок:"
                  : "Перенесено закладок:",
              count,
            }
          : { message: "Всё это у вас уже есть" },
      );
    } catch (error) {
      this.host.report({
        message:
          failures[(error as Error).message] ??
          "Не удалось прочитать данные того браузера",
      });
    }
  }
}
