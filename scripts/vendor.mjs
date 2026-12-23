// The filter engine is one ready file without dependencies. It is copied next
// to the program, so the package needs no node_modules.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
const from = "node_modules/@ghostery/adblocker/";
await mkdir("dist/vendor", { recursive: true });
await copyFile(from + "dist/adblocker.umd.min.js", "dist/vendor/adblocker.js");
await copyFile(from + "LICENSE", "dist/vendor/adblocker-LICENSE.txt");
const { version } = JSON.parse(await readFile(from + "package.json", "utf8"));
await writeFile(
  "dist/vendor/NOTICE.txt",
  "@ghostery/adblocker " +
    version +
    " · MPL-2.0 · https://github.com/ghostery/adblocker · unchanged file dist/adblocker.umd.min.js",
);
