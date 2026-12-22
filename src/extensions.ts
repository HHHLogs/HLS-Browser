import {
  app,
  BrowserWindow,
  dialog,
  type Session,
  type Extension,
} from "electron";
import { webRtcPolicy } from "./startup-policy";
import { extensionDigest } from "./extension-integrity";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  lstat,
  readdir,
  readFile,
  copyFile,
  rm,
} from "node:fs/promises";
import path from "node:path";
import type { Profile } from "./settings";

export type Installed = {
  folder: string;
  digest?: string;
  name: string;
  version: string;
  enabled: boolean;
  id: string;
};
export function validRecord(e: Installed) {
  return (
    e &&
    typeof e.folder === "string" &&
    /^[a-f0-9-]{36}$/.test(e.folder) &&
    (e.digest === undefined ||
      (typeof e.digest === "string" && /^[a-f0-9]{64}$/.test(e.digest))) &&
    typeof e.name === "string" &&
    typeof e.version === "string" &&
    typeof e.enabled === "boolean" &&
    typeof e.id === "string" &&
    /^[a-p]{32}$/.test(e.id)
  );
}

// Import a bounded snapshot. Never execute files directly from a mutable download folder.
async function stage(source: string, dest: string) {
  let remaining = 128 * 1024 * 1024,
    entries = 5000;
  async function visit(from: string, to: string, depth: number) {
    if (from === dest || depth > 32 || --entries < 0) throw Error("limit");
    const stat = await lstat(from);
    if (stat.isDirectory()) {
      await mkdir(to);
      for (const file of await readdir(from)) {
        if ([".git", "_metadata"].includes(file)) continue;
        await visit(path.join(from, file), path.join(to, file), depth + 1);
      }
    } else if (stat.isFile() && (remaining -= stat.size) >= 0)
      await copyFile(from, to);
    else throw Error("unsafe file");
  }
  await visit(source, dest, 0);
}
async function readManifest(source: string) {
  const file = path.join(source, "manifest.json");
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error("manifest");
  const raw = await readFile(file, "utf8");
  const m = JSON.parse(raw.replace(/^\uFEFF/, ""));
  if (
    m.manifest_version !== 3 ||
    typeof m.name !== "string" ||
    !m.name ||
    typeof m.version !== "string"
  )
    throw Error("manifest");
  const grants = [
    ...(m.permissions ?? []),
    ...(m.host_permissions ?? []),
    ...(m.optional_permissions ?? []),
    ...(m.optional_host_permissions ?? []),
    ...(m.content_scripts ?? []).flatMap((c: any) => c.matches ?? []),
  ];
  if (grants.some((p) => typeof p !== "string")) throw Error("permissions");
  return {
    name: m.name,
    version: m.version,
    grants: [...new Set(grants)].join(", "),
    key: m.key,
    raw,
  };
}

function page(ext: Extension, kind: string) {
  const m = ext.manifest;
  const file =
    kind === "popup"
      ? m.action?.default_popup
      : (m.options_ui?.page ?? m.options_page);
  if (typeof file !== "string" || !file) return;
  const url = URL.parse(file, ext.url);
  if (url?.protocol === "chrome-extension:" && url.host === ext.id)
    return url.href;
}
export class ExtensionManager {
  private root = path.join(app.getPath("userData"), "hls-extensions");
  private active = new Map<string, Extension>();
  private windows = new Map<string, BrowserWindow>();
  private busy = false;
  constructor(
    private session: Session,
    private profile: Profile,
  ) {}
  list() {
    return this.profile.addons.map(({ folder, name, version, enabled }) => {
      const ext = this.active.get(folder);
      return {
        folder,
        name,
        version,
        enabled: !!ext,
        failed: enabled && !ext,
        popup: !!ext && !!page(ext, "popup"),
        options: !!ext && !!page(ext, "options"),
      };
    });
  }
  private async load(
    folder: string,
    id?: string,
    expected?: string,
    timeout = 10000,
  ) {
    if (id && !expected)
      throw Error("Reinstall extension to confirm its contents");
    const dir = path.join(this.root, folder);
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Error("Extension timeout"));
      }, timeout);
    });
    const operation = async () => {
      const digest = await extensionDigest(dir, controller.signal);
      if (expected && expected !== digest) throw Error("Extension changed");
      controller.signal.throwIfAborted();
      const ext = await this.session.extensions.loadExtension(dir, {
        allowFileAccess: false,
      });
      if (controller.signal.aborted || (id && ext.id !== id)) {
        if (![...this.active.values()].some((item) => item.id === ext.id))
          this.session.extensions.removeExtension(ext.id);
        throw Error("Extension unavailable");
      }
      this.active.set(folder, ext);
      return { ext, digest };
    };
    try {
      return await Promise.race([operation(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }
  async restore() {
    const end = Date.now() + 10000;
    for (const item of this.profile.addons) {
      if (!item.enabled) continue;
      const remaining = end - Date.now();
      if (remaining <= 0) break;
      try {
        await this.load(item.folder, item.id, item.digest, remaining);
      } catch {
        console.warn("Extension unavailable", item.name);
      }
    }
  }
  private unload(folder: string) {
    for (const kind of ["popup", "options"])
      this.windows.get(folder + kind)?.destroy();
    const ext = this.active.get(folder);
    if (ext) this.session.extensions.removeExtension(ext.id);
    this.active.delete(folder);
  }
  private async open(parent: BrowserWindow, folder: string, kind: string) {
    const ext = this.active.get(folder);
    const url = ext && page(ext, kind);
    if (!url || !ext) return;
    const key = folder + kind,
      old = this.windows.get(key);
    if (old) return old.focus();
    const popup = kind === "popup";
    const win = new BrowserWindow({
      parent,
      width: popup ? 430 : 800,
      height: popup ? 540 : 620,
      autoHideMenuBar: true,
      title: ext.name,
      show: false,
      webPreferences: {
        session: this.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        navigateOnDragDrop: false,
      },
    });
    this.windows.set(key, win);
    win.on("closed", () => this.windows.delete(key));
    win.webContents.setWebRTCIPHandlingPolicy(webRtcPolicy);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => {
      if (!e.url.startsWith(ext.url)) e.preventDefault();
    });
    try {
      await win.loadURL(url);
      if (!win.isDestroyed()) win.show();
    } catch (e) {
      if (!win.isDestroyed()) win.destroy();
      throw e;
    }
  }
  private async install(win: BrowserWindow) {
    const tr = (s: string) => this.profile.translate(s);
    const result = await dialog.showOpenDialog(win, {
      title: tr("Выберите папку с manifest.json"),
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths.length) return false;
    const folder = randomUUID(),
      dir = path.join(this.root, folder);
    await mkdir(this.root, { recursive: true });
    try {
      const m = await readManifest(result.filePaths[0]);
      if (
        this.profile.addons.some((a) => a.name === m.name) ||
        (m.key &&
          this.session.extensions
            .getAllExtensions()
            .some((e) => e.manifest.key === m.key))
      )
        throw Error("duplicate");
      const confirm = await dialog.showMessageBox(win, {
        type: "warning",
        message: tr("Установить расширение?"),
        detail: [
          m.name + " · " + m.version,
          tr("Запрошенные разрешения и сайты"),
          m.grants || "—",
          tr("Устанавливайте расширения только из доверенных источников."),
        ].join("\n"),
        buttons: [tr("Отмена"), tr("Установить")],
        defaultId: 0,
        cancelId: 0,
      });
      if (confirm.response !== 1) return false;
      await stage(result.filePaths[0], dir);
      if ((await readManifest(dir)).raw !== m.raw)
        throw Error("manifest changed");
      const { ext, digest } = await this.load(folder);
      if (this.profile.addons.some((a) => a.id === ext.id)) {
        this.unload(folder);
        throw Error("duplicate");
      }
      this.profile.addons.push({
        folder,
        id: ext.id,
        digest,
        name: ext.name,
        version: ext.version,
        enabled: true,
      });
      return true;
    } finally {
      if (!this.profile.addons.some((a) => a.folder === folder))
        await rm(dir, { recursive: true, force: true });
    }
  }
  async command(win: BrowserWindow, action: string, folder: string) {
    if (this.busy) return;
    this.busy = true;
    try {
      // A refusal changes nothing: saving would only delay the next click.
      if (action === "install") {
        if (!(await this.install(win))) return;
      } else {
        const item = this.profile.addons.find((i) => i.folder === folder);
        if (!item) return;
        if (action === "popup" || action === "options")
          return await this.open(win, folder, action);
        if (action === "enable" && !this.active.has(folder)) {
          await this.load(folder, item.id, item.digest);
          item.enabled = true;
        }
        if (action === "disable") {
          this.unload(folder);
          item.enabled = false;
        }
        if (action === "remove") {
          const tr = (s: string) => this.profile.translate(s);
          const choice = await dialog.showMessageBox(win, {
            message: tr("Удалить расширение?"),
            detail: item.name,
            buttons: [tr("Отмена"), tr("Удалить")],
            cancelId: 0,
            defaultId: 0,
          });
          if (choice.response !== 1) return;
          this.unload(folder);
          await rm(path.join(this.root, folder), {
            recursive: true,
            force: true,
          });
          this.profile.addons.splice(this.profile.addons.indexOf(item), 1);
        }
      }
      await this.profile.flush();
    } finally {
      this.busy = false;
    }
  }
}
