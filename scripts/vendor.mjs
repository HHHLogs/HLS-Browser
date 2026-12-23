// The filter engine with its small libraries becomes one file next to the
// program. Their texts are not changed, only put together.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { bundle } from "./bundle.mjs";

const { text, files } = await bundle(
  resolve("node_modules/@ghostery/adblocker/dist/adblocker.umd.min.js"),
);
// The nearest package.json with a name: inner ones only tell the file format.
const home = async (file) => {
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    const about = join(folder, "package.json");
    if (!existsSync(about)) continue;
    const { name, version, license } = JSON.parse(await readFile(about));
    if (name) return { name, version, license, folder };
  }
};
const libraries = new Map();
for (const file of files) {
  const library = await home(file);
  libraries.set(library.name, library);
}
const all = [...libraries.values()];
// Most of them share one licence text.
const licenses = new Map();
for (const { name, folder } of all) {
  const license = (await readFile(join(folder, "LICENSE"), "utf8")).trim();
  licenses.set(license, [...(licenses.get(license) ?? []), name]);
}
await mkdir("dist/vendor", { recursive: true });
await writeFile("dist/vendor/adblocker.js", text);
await writeFile(
  "dist/vendor/adblocker-LICENSE.txt",
  [...licenses].map(([t, names]) => names.join(", ") + "\n\n" + t).join("\n\n"),
);
await writeFile(
  "dist/vendor/NOTICE.txt",
  "adblocker.js consists of unchanged files of these libraries:\n" +
    all
      .map(
        ({ name, version, license }) =>
          `${name} ${version} · ${license} · https://www.npmjs.com/package/${name}/v/${version}\n`,
      )
      .join(""),
);
