import type { Personal } from "./autofill-data";
import { forgetAccount, type Offer, type LoginMemory } from "./login-offers";
import { existsSync } from "node:fs";
import type { WebContents } from "electron";
import { web } from "./navigation";
import { record } from "./profile-data";
import type { SecretClipboard } from "./secret-clipboard";
import { connection, type Shield } from "./shield";
import { detect, language, translator, type Language } from "./translate";
import type { PageTranslation } from "./translate";
import { basename } from "node:path";
import { readFile, rm, stat } from "node:fs/promises";
import { passwordFile, type Login } from "./password-csv";
import {
  fillLogin,
  generatedPassword,
  loginOrigin,
  readBackup,
  type Vault,
} from "./vault";

export type Shot = {
  image: string;
  x: number;
  y: number;
  width: number;
  height: number;
};
// What the tools need from a window. No access to its other tabs or profile.
export interface ToolHost {
  readonly win: {
    readonly id: number;
    isDestroyed(): boolean;
    readonly webContents: { focus(): void };
  };
  readonly tabs: {
    readonly active: {
      id: number;
      error: string;
      translation?: Pick<PageTranslation, "translated" | "begin" | "restore">;
    };
    readonly current?: WebContents;
    covered: boolean;
    layout(): void;
  };
  readonly ctx: {
    readonly incognito: boolean;
    readonly shield: Shield;
    readonly profile?: { logins: LoginMemory; schedule(): void };
  };
  // A question, an editor or sleep has the window already.
  readonly occupied: boolean;
  makeRoom(): void;
  capture(): Promise<Shot | undefined>;
  rememberLanguage(to: Language): void;
  // This password is in the vault: the browser does not offer to save it.
  rememberLogin(origin: string, login: string): void;
  // The user chooses a file to read or a place for a new one.
  pickFile(kind: "passwords" | "copy"): Promise<string | undefined>;
  placeCopy(): Promise<string | undefined>;
  send(topic: string, data?: unknown): void;
}
type Tool = {
  name: string;
  tab: number;
  url?: string;
  selection: string;
  // Waits for the master password.
  saving?: Offer;
  resumed?: boolean;
  // Files chosen by the user while this tool is open.
  copy?: string;
  imported?: string;
};
const largest = 20 * 1024 * 1024;
const failures: Record<string, string> = {
  confirm: "Проверьте мастер-пароль",
  duplicate: "Такой логин уже сохранён для этого сайта",
  zip: "Это архив. Распакуйте его и выберите файл с паролями из него.",
  text: "Это не файл с паролями",
  format: "В файле нет столбцов с адресом, логином и паролем",
  capacity: "В хранилище не осталось места",
};
const names = ["sleep", "vault", "translate", "shield"];
const isLanguage = (value: unknown): value is Language =>
  value === "ru" || value === "en";

// One tool at a time above the page: sleep, passwords, translation, protection.
export class ToolDesk {
  private tool?: Tool;
  constructor(
    private readonly host: ToolHost,
    private readonly vault: Vault,
    private readonly file: string,
    private readonly secrets: Pick<SecretClipboard, "copy">,
    private readonly engine: Pick<typeof translator, "translate"> = translator,
  ) {}
  get name() {
    return this.tool?.name;
  }
  // The page under the tool must stay the one it was opened for.
  sync() {
    const { active, current } = this.host.tabs;
    if (
      this.tool &&
      (this.tool.tab !== active.id || this.tool.url !== current?.getURL())
    )
      this.close();
  }
  close() {
    if (!this.tool) return;
    if (
      this.tool.name === "vault" &&
      (this.host.ctx.incognito || !this.vault.canFill(this.host.win.id))
    )
      this.vault.lock(this.host.win.id);
    this.tool = undefined;
    this.host.send("toolDismiss");
    this.host.tabs.covered = false;
    this.host.tabs.layout();
  }
  // The user agreed to keep the password of a sign-in.
  save(login: Offer) {
    return this.open("vault", "", login);
  }
  async open(name: unknown, selection: unknown = "", saving?: Offer) {
    this.close();
    const { host } = this;
    if (
      typeof name !== "string" ||
      !names.includes(name) ||
      typeof selection !== "string" ||
      host.occupied
    )
      return;
    const { active: t, current: w } = host.tabs;
    if (name === "translate" && (!w || t.error || !web(w.getURL()))) return;
    host.makeRoom();
    const tool = (this.tool = {
      name,
      tab: t.id,
      url: w?.getURL(),
      selection: selection.slice(0, 12000),
      saving,
    });
    const shot = await host.capture();
    if (this.tool !== tool || host.win.isDestroyed()) return;
    if (host.occupied) return this.close();
    host.tabs.covered = true;
    host.tabs.layout();
    host.win.webContents.focus();
    host.send("toolOpen", {
      name,
      shot,
      created: existsSync(this.file),
      origin: loginOrigin(tool.url ?? ""),
      site: !t.error && w ? connection(w.getURL()) : undefined,
      counts: host.ctx.shield.counts,
      translated: t.translation?.translated,
      selected: !!tool.selection,
      saving: saving && {
        origin: saving.origin,
        login: saving.login,
        ...(saving.profile ? { contact: true } : {}),
      },
    });
    if (
      name === "vault" &&
      this.vault.canFill(host.win.id) &&
      !host.ctx.incognito
    )
      await this.vaultCommand("resume", null);
    if (name === "translate" && w) {
      const from = tool.selection
        ? language(tool.selection)
        : await detect(w).catch(() => "");
      if (this.tool === tool) host.send("detected", from);
    }
  }
  async vaultCommand(action: unknown, value: unknown) {
    const { host, vault, tool } = this,
      id = host.win.id;
    if (tool?.name !== "vault") return;
    if (action === "lock") return vault.lock(id);
    try {
      if (!(await this.vaultStep(action, value, tool))) return;
      if (this.tool !== tool || !vault.open(id)) return;
      const here = loginOrigin(tool.url ?? "");
      if (!host.ctx.incognito)
        host.send("vaultOptions", {
          ...vault.options(id),
          resumed: tool.resumed,
          never: host.ctx.profile?.logins.never ?? [],
        });
      host.send(
        "vaultList",
        vault.list(id).filter((e) => !host.ctx.incognito || e.origin === here),
      );
      await this.keep(tool);
    } catch (e) {
      // The reason may contain what was typed. Only a fixed text leaves here.
      if (this.tool === tool)
        host.send(
          "vaultMessage",
          action === "fill"
            ? "Нет подходящей формы входа с тем же источником"
            : action === "unlock"
              ? "Неверный мастер-пароль или повреждённое хранилище"
              : ((e instanceof Error && failures[e.message]) ??
                (action === "restore"
                  ? "Неверный мастер-пароль копии или повреждённый файл"
                  : "Проверьте данные и доступ к хранилищу")),
        );
    }
  }
  // The password of the sign-in goes in right after the vault opens.
  private async keep(tool: Tool) {
    const { host, vault } = this,
      { saving } = tool;
    if (!saving) return;
    if (host.ctx.incognito) throw Error("private");
    if (saving.profile) {
      await vault.configure(host.win.id, "profile", { ...saving.profile });
      tool.saving = undefined;
      host.send("vaultOptions", {
        ...vault.options(host.win.id),
        resumed: tool.resumed,
        never: host.ctx.profile?.logins.never ?? [],
      });
      host.send("vaultMessage", "Профиль сохранён");
      return;
    }
    await vault.add(host.win.id, [saving], true);
    tool.saving = undefined;
    host.rememberLogin(saving.origin, saving.login);
    host.send("vaultList", vault.list(host.win.id));
    host.send("vaultMessage", "Пароль сохранён");
  }
  private async take(
    items: Login[],
    details: Record<string, unknown>,
    profiles: Personal[] = [],
  ) {
    const { host, vault } = this;
    const result = await vault.add(host.win.id, items, false, profiles);
    for (const { origin, login } of items) host.rememberLogin(origin, login);
    host.send("vaultImported", { ...result, ...details });
    return true;
  }
  // True when the list has to be shown again.
  private async vaultStep(action: unknown, value: unknown, tool: Tool) {
    const { host, vault } = this,
      id = host.win.id,
      secret = host.ctx.incognito;
    if (
      (action === "show" || action === "copy") &&
      (tool.resumed || vault.canFill(id))
    ) {
      if (
        secret ||
        !record(value) ||
        typeof value.master !== "string" ||
        !(await vault.verify(id, value.master))
      )
        throw Error("confirm");
      if (this.tool !== tool) return false;
      value = value.id;
    }
    switch (action) {
      case "resume":
        tool.resumed = !secret && vault.canFill(id);
        return tool.resumed;
      case "preferences":
      case "profile":
      case "removeProfile":
        if (secret || !record(value)) throw Error("private");
        await vault.configure(id, action, value);
        return true;
      case "allowSaving": {
        if (secret || !vault.open(id) || !host.ctx.profile)
          throw Error("locked");
        const { logins } = host.ctx.profile;
        logins.never = logins.never.filter((o) => o !== value);
        host.ctx.profile.schedule();
        return true;
      }
      case "show":
        if (secret) throw Error("private");
        host.send("vaultReveal", {
          id: value,
          secret: vault.entry(id, String(value)).secret,
        });
        return false;
      case "copyLogin":
        if (secret) throw Error("private");
        await this.secrets.copy(vault.entry(id, String(value)).login);
        host.send("vaultMessage", "Логин скопирован на 30 секунд");
        return false;
      case "unlock":
        await vault.unlock(id, String(value), false);
        tool.resumed = false;
        return true;
      case "create":
        if (secret) return false;
        await vault.unlock(id, String(value), true);
        return true;
      case "save":
      case "delete":
        if (secret || !record(value)) throw Error("private");
        const prior = value.id ? vault.entry(id, String(value.id)) : undefined;
        await vault.update(id, value, action === "delete");
        if (prior && host.ctx.profile) {
          forgetAccount(host.ctx.profile.logins, prior.origin, prior.login);
          host.ctx.profile.schedule();
        }
        if (
          action === "save" &&
          typeof value.origin === "string" &&
          typeof value.login === "string"
        )
          host.rememberLogin(loginOrigin(value.origin), value.login);
        return true;
      case "import": {
        if (secret || !vault.open(id)) throw Error("private");
        const file = await host.pickFile("passwords");
        if (!file || this.tool !== tool) return false;
        if ((await stat(file)).size > largest) throw Error("text");
        const { items, skipped } = passwordFile.read(await readFile(file));
        tool.imported = file;
        return this.take(items, { skipped, file: basename(file) });
      }
      case "forget":
        // The file of the import only, after the user asked for it.
        if (!tool.imported) return false;
        await rm(tool.imported);
        tool.imported = undefined;
        host.send("vaultMessage", "Файл с паролями удалён");
        return false;
      case "backup": {
        if (secret || !vault.open(id)) throw Error("private");
        const target = await host.placeCopy();
        if (!target) return false;
        await vault.copyTo(target);
        host.send(
          "vaultMessage",
          "Копия сохранена. Она открывается вашим мастер-паролем.",
        );
        return false;
      }
      case "pickCopy":
        if (secret || !vault.open(id)) throw Error("private");
        tool.copy = await host.pickFile("copy");
        if (tool.copy && this.tool === tool)
          host.send("vaultCopy", basename(tool.copy));
        return false;
      case "restore":
        if (secret || !tool.copy) throw Error("private");
        const backup = await readBackup(tool.copy, String(value));
        if (this.tool !== tool) return false;
        return this.take(backup.data, { skipped: 0 }, backup.profiles);
      case "generate":
        if (vault.open(id) && !secret)
          host.send(
            "generated",
            generatedPassword(vault.options(id).generator),
          );
        return false;
      case "copy":
        if (secret) throw Error("private");
        await this.secrets.copy(vault.entry(id, String(value)).secret);
        host.send("vaultMessage", "Пароль скопирован на 30 секунд");
        return false;
      case "fill": {
        const entry = vault.entry(id, String(value));
        const page = host.tabs.current;
        if (
          !page ||
          page.getURL() !== tool.url ||
          !(await fillLogin(page, entry))
        )
          throw Error("form");
        host.rememberLogin(entry.origin, entry.login);
        if (this.tool === tool) this.close();
      }
    }
    return false;
  }
  async translateCommand(action: unknown, options: unknown) {
    const { host, tool } = this,
      { translation } = host.tabs.active;
    if (
      tool?.name !== "translate" ||
      !translation ||
      tool.url !== host.tabs.current?.getURL()
    )
      return;
    try {
      if (action === "restore") {
        await translation.restore();
        if (this.tool === tool) this.close();
        return;
      }
      const { from, to } = record(options) ? options : {};
      if (action !== "run" || !isLanguage(from) || !isLanguage(to)) return;
      if (from === to) throw Error("pair");
      host.rememberLanguage(to);
      if (tool.selection) {
        const [text] = await this.engine.translate([tool.selection], from, to);
        if (this.tool === tool) host.send("translationText", text);
        return;
      }
      await translation.begin(from, to);
      if (this.tool === tool) {
        this.close();
        host.send("notice", "HLS Translate · Перевод страницы…");
      }
    } catch {
      if (this.tool === tool) host.send("translationStatus", "error");
    }
  }
}
