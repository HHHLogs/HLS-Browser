import { existsSync } from "node:fs";
import type { WebContents } from "electron";
import { web } from "./navigation";
import { record } from "./profile-data";
import type { SecretClipboard } from "./secret-clipboard";
import { connection, type Shield } from "./shield";
import { detect, language, translator, type Language } from "./translate";
import type { PageTranslation } from "./translate";
import { fillLogin, generatedPassword, loginOrigin, type Vault } from "./vault";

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
  readonly ctx: { readonly incognito: boolean; readonly shield: Shield };
  // A question, an editor or sleep has the window already.
  readonly occupied: boolean;
  makeRoom(): void;
  capture(): Promise<Shot | undefined>;
  rememberLanguage(to: Language): void;
  send(topic: string, data?: unknown): void;
}
type Tool = { name: string; tab: number; url?: string; selection: string };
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
    if (this.tool.name === "vault") this.vault.lock(this.host.win.id);
    this.tool = undefined;
    this.host.send("toolDismiss");
    this.host.tabs.covered = false;
    this.host.tabs.layout();
  }
  async open(name: unknown, selection: unknown = "") {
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
    });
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
      host.send(
        "vaultList",
        vault.list(id).filter((e) => !host.ctx.incognito || e.origin === here),
      );
    } catch {
      // The reason may contain what was typed. Only a fixed text leaves here.
      if (this.tool === tool)
        host.send(
          "vaultMessage",
          action === "fill"
            ? "Нет подходящей формы входа с тем же источником"
            : action === "unlock"
              ? "Неверный мастер-пароль или повреждённое хранилище"
              : "Проверьте данные и доступ к хранилищу",
        );
    }
  }
  // True when the list has to be shown again.
  private async vaultStep(action: unknown, value: unknown, tool: Tool) {
    const { host, vault } = this,
      id = host.win.id,
      secret = host.ctx.incognito;
    switch (action) {
      case "unlock":
        await vault.unlock(id, String(value), false);
        return true;
      case "create":
        if (secret) return false;
        await vault.unlock(id, String(value), true);
        return true;
      case "save":
      case "delete":
        if (secret || !record(value)) throw Error("private");
        await vault.update(id, value, action === "delete");
        return true;
      case "generate":
        if (vault.open(id) && !secret)
          host.send("generated", generatedPassword());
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
