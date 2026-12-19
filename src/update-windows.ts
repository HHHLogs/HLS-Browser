import { app } from "electron";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { Updates, type UpdateState } from "./updates";

export function createUpdater(onChange: (state: UpdateState) => void) {
  if (!app.isPackaged || process.platform !== "win32" || process.arch !== "x64")
    return;
  return new Updates(
    app.getVersion(),
    join(app.getPath("userData"), "updates"),
    onChange,
  );
}

export async function startInstaller(file: string) {
  // NSIS waits for this process to release its files before showing the wizard.
  const child = spawn(file, ["/HLSPID=" + process.pid], {
    detached: true,
    stdio: "ignore",
    shell: false,
  });
  await once(child, "spawn");
  child.unref();
  app.quit();
}
