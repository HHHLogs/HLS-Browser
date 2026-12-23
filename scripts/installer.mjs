import { signWindows } from "./authenticode.mjs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
const dir = "release/HLS Browser-win32-x64";
// Delete only files in the shipped distribution when uninstalling.
const files = await readdir(dir, { recursive: true, withFileTypes: true });
const entries = files.map((f) => {
  const relative = (f.parentPath + "/" + f.name)
    .replaceAll("\\", "/")
    .slice(dir.length + 1)
    .replaceAll("/", "\\");
  return (
    (f.isDirectory() ? "RMDir" : "Delete") + ' "$INSTDIR\\' + relative + '"'
  );
});
await writeFile(
  "release/uninstall-files.nsh",
  entries
    .sort()
    .reverse()
    .sort(
      (a, b) => Number(a.startsWith("RMDir")) - Number(b.startsWith("RMDir")),
    )
    .join("\n"),
);
const { version } = JSON.parse(await readFile("package.json", "utf8"));
const result = spawnSync(
  "makensis",
  [
    (process.platform === "win32" ? "/D" : "-D") + "HLSVERSION=" + version,
    "scripts/installer.nsi",
  ],
  {
    stdio: "inherit",
  },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
if (result.status === 0) signWindows("release/HLS-Browser-Setup-x64.exe");
