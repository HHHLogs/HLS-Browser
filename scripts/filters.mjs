// Advertising and tracking rules shipped with the program. "--update" takes
// fresh ones from their authors; review the difference before a commit.
// Between releases the browser refreshes them itself, see src/list-updates.ts.
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { fresh } from "./fresh.mjs";
const { compile, Rules } = createRequire(import.meta.url)("../dist/filters.js");
const { lists } = createRequire(import.meta.url)("../dist/list-sources.js");
const { closesVital } = createRequire(import.meta.url)(
  "../dist/list-updates.js",
);

const folder = "assets/filters/";
const record = folder + "digests.json";
const digest = (data) => createHash("sha256").update(data).digest("hex");
const rules = Object.entries(lists).filter(([, list]) => list.kind === "rules");
if (process.argv[2] === "--update") {
  const digests = {};
  for (const [name, { url }] of rules) {
    const reply = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!reply.ok) throw Error("Cannot fetch " + name);
    const data = Buffer.from(await reply.arrayBuffer());
    digests[name] = digest(data);
    await writeFile(folder + name + ".gz", gzipSync(data, { level: 9 }));
  }
  await writeFile(record, JSON.stringify(digests, null, 2) + "\n");
}
const digests = JSON.parse(await readFile(record, "utf8"));
const text = async (name) => {
  const data = gunzipSync(await readFile(folder + name + ".gz"), {
    maxOutputLength: 10_000_000,
  });
  if (digest(data) !== digests[name]) throw Error("Changed list: " + name);
  return data.toString();
};
const targets = [...new Set(rules.map(([, list]) => list.target))];
const built = await fresh(
  "node_modules/.hls-filters",
  [
    "scripts/filters.mjs",
    "dist/filters.js",
    "dist/list-sources.js",
    "dist/list-updates.js",
    "dist/vendor/adblocker.js",
    record,
    ...rules.map(([name]) => folder + name + ".gz"),
  ],
  targets.map((target) => "dist/shield/" + target + ".bin"),
  async () => {
    for (const target of targets) {
      const names = rules.filter(([, list]) => list.target === target);
      const bytes = compile(await Promise.all(names.map(([n]) => text(n))));
      if (closesVital(new Rules(bytes)))
        throw Error("The list closes an important site: " + target);
      await writeFile("dist/shield/" + target + ".bin", bytes);
    }
  },
);
await copyFile(folder + "NOTICE.txt", "dist/shield/FILTERS-NOTICE.txt");
console.log(built ? "Filters compiled" : "Filters are up to date");
