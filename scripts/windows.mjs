import { signWindows } from "./authenticode.mjs";
import { harden } from "./harden.mjs";
import { packager } from "@electron/packager";
import { createHash } from "node:crypto";
import { access } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(import.meta.url);
const workerModules = [
  "storage-worker",
  "profile-data",
  "library",
  "privacy",
  "navigation",
  "permissions",
  "list-worker",
  "filters",
  "sealed",
];
const electronVersion = require("electron/package.json").version;
const electronZipDir = process.env.HLS_ELECTRON_ZIPS;
if (electronZipDir) {
  const file = "electron-v" + electronVersion + "-win32-x64.zip";
  const hash = createHash("sha256");
  for await (const data of createReadStream(path.join(electronZipDir, file)))
    hash.update(data);
  if (hash.digest("hex") !== require("electron/checksums.json")[file])
    throw Error("Electron checksum mismatch");
}
console.log(
  await packager({
    dir: ".",
    name: "HLS Browser",
    platform: "win32",
    arch: "x64",
    icon: path.resolve("ui/generated/app.ico"),
    win32metadata: {
      CompanyName: "HLS",
      ProductName: "HLS Browser",
      FileDescription: "HLS Browser",
    },
    electronVersion,
    electronZipDir,
    out: "release",
    overwrite: true,
    // Worker threads require a filesystem entry point and its local dependencies.
    asar: {
      unpack: "**/dist/{" + workerModules.join(",") + "}.js",
      unpackDir: "dist/{lingua,vendor}",
    },
    prune: false,
    ignore: /^\/(?!dist(?:\/|$)|ui(?:\/|$)|package\.json$)/,
  }),
);

for (const name of workerModules)
  await access(
    path.resolve(
      "release/HLS Browser-win32-x64/resources/app.asar.unpacked/dist",
      name + ".js",
    ),
  );
const program = path.resolve("release/HLS Browser-win32-x64/HLS Browser.exe");
await harden(program);
signWindows(program);
