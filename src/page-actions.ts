import {
  app,
  clipboard,
  dialog,
  Menu,
  type BrowserWindow,
  type WebContents,
  type ContextMenuParams,
  type MenuItemConstructorOptions,
} from "electron";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { engines, web } from "./navigation";
import type { Profile } from "./settings";
import { safeFilename } from "./filenames";

export type PageAction = "print" | "savePage" | "pdf";
export async function exportPage(
  win: BrowserWindow,
  w: WebContents,
  profile: Profile,
  action: PageAction,
) {
  const url = web(w.getURL());
  if (!url || w.isCrashed()) return;
  if (action === "print") {
    await new Promise<void>((resolve, reject) =>
      w.print({ silent: false }, (ok, reason) => {
        if (!ok && !/cancel/i.test(reason)) reject(Error(reason));
        else resolve();
      }),
    );
    return;
  }
  const pdf = action === "pdf",
    ext = pdf ? "pdf" : "mhtml";
  const defaultPath = path.join(
    profile.settings.directory || app.getPath("downloads"),
    safeFilename(w.getTitle() || new URL(url).hostname) + "." + ext,
  );
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: profile.translate(pdf ? "Сохранить как PDF" : "Сохранить страницу"),
    defaultPath,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    properties: ["showOverwriteConfirmation"],
  });
  if (canceled || !filePath) return;
  if (w.isDestroyed() || w.getURL() !== url) throw Error("Page changed");
  if (path.extname(filePath).toLowerCase() !== "." + ext)
    throw Error("Unsupported file extension");
  if (pdf) {
    const buffer = await w.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
    });
    if (w.isDestroyed() || w.getURL() !== url) throw Error("Page changed");
    await writeFile(filePath, buffer);
  } else await w.savePage(filePath, "MHTML");
  return true;
}

export function pageMenu(
  win: BrowserWindow,
  w: WebContents,
  p: ContextMenuParams,
  profile: Profile,
  run: (action: string, value?: string) => void,
) {
  const tr = (s: string) => profile.translate(s);
  const menu: MenuItemConstructorOptions[] = [];
  const divider = () => {
    if (menu.length) menu.push({ type: "separator" });
  };
  const add = (name: string, click: () => void, enabled = true) =>
    menu.push({
      label: tr(name),
      enabled,
      click: () => {
        if (!w.isDestroyed()) click();
      },
    });
  const link = web(p.linkURL);
  if (link) {
    add("Открыть в новой вкладке", () => run("openLink", link));
    add("Открыть в фоновой вкладке", () => run("openBackground", link));
    add("Открыть в новом окне", () => run("openWindow", link));
    add("Открыть в приватном окне", () => run("openPrivate", link));
    add("Копировать ссылку", () => clipboard.writeText(link));
    add("Скачать по ссылке", () => w.downloadURL(link));
  }
  if (p.mediaType === "image" || p.mediaType === "canvas") {
    divider();
    const src = web(p.srcURL);
    if (src) {
      add("Открыть изображение в новой вкладке", () => run("openLink", src));
      add("Скачать изображение", () => w.downloadURL(src));
      add("Копировать адрес изображения", () => clipboard.writeText(src));
    }
    add(
      "Копировать изображение",
      () => w.copyImageAt(p.x, p.y),
      p.hasImageContents,
    );
  }
  const edit = p.editFlags;
  if (p.isEditable) {
    divider();
    add("Отменить ввод", () => w.undo(), edit.canUndo);
    add("Повторить ввод", () => w.redo(), edit.canRedo);
    add("Вырезать", () => w.cut(), edit.canCut);
    add("Копировать", () => w.copy(), edit.canCopy);
    add("Вставить", () => w.paste(), edit.canPaste);
    add(
      "Вставить без форматирования",
      () => w.pasteAndMatchStyle(),
      edit.canPaste,
    );
  }
  const query = p.selectionText.trim().slice(0, 2048).toWellFormed();
  if (query && !p.isEditable) {
    divider();
    add("Копировать", () => w.copy());
    const engine = profile.settings.engine;
    add(
      tr("Искать в") +
        " " +
        tr(engine) +
        " · " +
        query.slice(0, 48).replace(/\s+/g, " ").replaceAll("&", "&&"),
      () => run("openLink", engines[engine] + encodeURIComponent(query)),
    );
  }
  if (!p.isEditable && !menu.length) {
    add("Назад", () => run("back"), w.navigationHistory.canGoBack());
    add("Вперёд", () => run("forward"), w.navigationHistory.canGoForward());
    add("Обновить", () => run("reload"));
    divider();
    add("Копировать адрес страницы", () => clipboard.writeText(w.getURL()));
    add("Сохранить страницу", () => run("savePage"));
    add("Сохранить как PDF", () => run("pdf"));
    add("Печать", () => run("print"));
  }
  if (!link || p.isEditable)
    add("Выделить всё", () => w.selectAll(), edit.canSelectAll);
  Menu.buildFromTemplate(menu).popup({ window: win });
}
