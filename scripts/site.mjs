// Generate both the GitHub Pages distribution (chunked for Git's file size
// limit) and a single-file distribution for ordinary static hosting.
import {
  readFile,
  writeFile,
  copyFile,
  mkdir,
  open,
  rename,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const text = (file) => readFile(join(root, file), "utf8");
const revision = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const repo = "https://github.com/HHHLogs/HLS-Browser";
const filename = "HLS-Browser-Setup-x64.exe";
const source = join(root, "release", filename);
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function renderLog(markdown) {
  const releases = [];
  let article, group;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("# ")) continue;
    const match = line.match(/^## (.+) · (\d{4}-\d{2}-\d{2})$/);
    if (match) {
      const [, version, date] = match;
      if (article && article.date <= date)
        throw Error("Expected one date per entry in reverse order");
      const label = new Date(date)
        .toLocaleDateString("ru-RU", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })
        .replace(/\s*г\.$/, "");
      article = { version: escape(version), date, label, groups: [] };
      releases.push(article);
      group = null;
    } else if (article && line.startsWith("### ")) {
      group = { title: escape(line.slice(4)), notes: [] };
      article.groups.push(group);
    } else if (group && line.startsWith("- "))
      group.notes.push(escape(line.slice(2)));
    else throw Error("Unsupported changelog line: " + line);
  }
  if (
    !releases.length ||
    releases.some(
      (r) => !r.groups.length || r.groups.some((g) => !g.notes.length),
    )
  )
    throw Error("Incomplete changelog");
  const dates = releases
    .map((r) => `<a href="#v-${r.date}">${r.label}</a>`)
    .join("\n");
  const entries = releases
    .map(
      (r, i) => `<article id="v-${r.date}">
 <time datetime="${r.date}">${r.label}</time>
 <h2>${r.version}${i === 0 ? "<span>Текущая сборка</span>" : ""}</h2>
 ${r.groups.map((g) => `<h3>${g.title}</h3><ul>${g.notes.map((n) => `<li>${n}</li>`).join("")}</ul>`).join("\n")}
 </article>`,
    )
    .join("\n");
  return { dates, entries, version: releases[0].version };
}

const log = renderLog(await text("CHANGELOG.md"));
const pkg = JSON.parse(await text("package.json"));
if (log.version.toLowerCase().replace(" ", "-") !== pkg.version)
  throw Error("Changelog version mismatch");
const pages = join(root, "release", "pages");
const site = join(root, "release", "site");
for (const dir of [pages, site]) await mkdir(dir, { recursive: true });
const file = await open(source);
const hash = createHash("sha256");
const buffer = Buffer.alloc(32 * 1024 ** 2);
let bytes = 0,
  parts = 0;
try {
  const size = (await file.stat()).size;
  if (!size) throw Error("Empty installer");
  while (bytes < size) {
    const { bytesRead } = await file.read(buffer, 0, buffer.length, null);
    if (!bytesRead) throw Error("Unexpected end of installer");
    const chunk = buffer.subarray(0, bytesRead);
    hash.update(chunk);
    await writeFile(join(pages, `part-${parts++}.tmp`), chunk);
    bytes += bytesRead;
  }
} finally {
  await file.close();
}
const sha256 = hash.digest("hex");
const build = sha256.slice(0, 12);
for (let i = 0; i < parts; i++)
  await rename(
    join(pages, `part-${i}.tmp`),
    join(pages, `build-${build}.part${String(i).padStart(2, "0")}`),
  );
await copyFile(source, join(site, filename));
await copyFile(join(root, "site", "download.js"), join(pages, "download.js"));
await writeFile(join(pages, ".nojekyll"), "");
for (const dir of [site, pages]) {
  const download =
    dir === site
      ? `<a class="action" href="${filename}" download>Скачать установщик ↓</a>`
      : `<button class="action" data-parts="${parts}" data-filename="${filename}" data-sha256="${sha256}">Скачать установщик ↓</button><script defer src="download.js?v=${build}"></script>`;
  const data = {
    ...log,
    revision,
    repo,
    build,
    download,
    size: Math.round(bytes / 1048576),
  };
  for (const name of ["index.html", "changelog.html"]) {
    const html = (await text("site/" + name)).replace(
      /{{(\w+)}}/g,
      (_, key) => {
        if (!Object.hasOwn(data, key))
          throw Error("Unknown template field " + key);
        return data[key];
      },
    );
    await writeFile(join(dir, name), html);
  }
  await copyFile(join(root, "site/style.css"), join(dir, "style.css"));
  await copyFile(join(root, "ui/generated/app.png"), join(dir, "app.png"));
  await copyFile(join(root, "ui/landscape.png"), join(dir, "landscape.png"));
  await writeFile(join(dir, "SHA256.txt"), sha256 + "  " + filename + "\n");
}
console.log(log.version, revision, parts, sha256);
