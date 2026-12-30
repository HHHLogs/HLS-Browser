import { signWindows } from "./authenticode.mjs";
import { buildId } from "./sign-package.mjs";
import { uninstallList } from "./uninstall-list.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
const dir = "release/HLS Browser-win32-x64";
await writeFile("release/uninstall-files.nsh", await uninstallList(dir));
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const define = process.platform === "win32" ? "/D" : "-D";
const result = spawnSync(
  "makensis",
  [
    define + "HLSVERSION=" + version,
    define + "HLSBUILD=" + buildId("."),
    "scripts/installer.nsi",
  ],
  {
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
if (result.status === 0) signWindows("release/HLS-Browser-Setup-x64.exe");
