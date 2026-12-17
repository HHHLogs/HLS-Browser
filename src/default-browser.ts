import { app, shell } from "electron";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

// Only called from the explicit default-browser button.
export async function requestDefaultBrowser() {
  if (process.platform === "win32") {
    await shell.openExternal(
      "ms-settings:defaultapps?registeredAppUser=HLSBrowser",
    );
    return "settings";
  }
  if (process.platform === "linux") {
    const directory = path.join(
      process.env.XDG_DATA_HOME || path.join(homedir(), ".local/share"),
      "applications",
    );
    const args = app.isPackaged
      ? [process.execPath]
      : [process.execPath, app.getAppPath()];
    const command = args
      .map(
        (arg) =>
          '"' + arg.replaceAll("%", "%%").replace(/["`$\\]/g, "\\\\$&") + '"',
      )
      .join(" ");
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, "hls-browser.desktop"),
      [
        "[Desktop Entry]",
        "Type=Application",
        "Name=HLS Browser",
        "Exec=" + command + " -- %u",
        "Terminal=false",
        "Categories=Network;WebBrowser;",
        "MimeType=x-scheme-handler/http;x-scheme-handler/https;",
        "",
      ].join("\n"),
    );
    const options = { timeout: 10000 };
    await execute(
      "xdg-settings",
      ["set", "default-web-browser", "hls-browser.desktop"],
      options,
    );
    const { stdout } = await execute(
      "xdg-settings",
      ["check", "default-web-browser", "hls-browser.desktop"],
      options,
    );
    return stdout.trim() === "yes" ? "registered" : "failed";
  }
  if (process.platform === "darwin" && app.isPackaged) {
    await shell.openExternal(
      "x-apple.systempreferences:com.apple.Desktop-Settings.extension",
    );
    return "settings";
  }
  return "failed";
}
