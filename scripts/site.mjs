// Generate both the GitHub Pages distribution (chunked for Git's file size
// limit) and a single-file distribution for ordinary static hosting.
import {
  readFile,
  readdir,
  rm,
  writeFile,
  copyFile,
  mkdir,
  open,
  rename,
} from "node:fs/promises";
import { verifyRelease } from "./authenticode.mjs";
import { createHash, sign } from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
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
verifyRelease(source);
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function renderLog(markdown) {
  // Draft entries must never appear under the last published version.
  markdown = markdown.replace(/^## В разработке\r?\n[\s\S]*?(?=^## )/m, "");
  const releases = [];
  let article, group;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("# ")) continue;
    const match = line.match(/^## (.+) · (\d{4}-\d{2}-\d{2})$/);
    if (match) {
      const [, version, date] = match;
      if (
        (article && article.date < date) ||
        releases.some((r) => r.date === date && r.version === escape(version))
      )
        throw Error("Expected distinct releases in reverse date order");
      const label = new Date(date)
        .toLocaleDateString("ru-RU", {
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })
        .replace(/\s*г\.$/, "");
      const slug = version.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      article = { date, version: escape(version), label, slug, groups: [] };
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
  // One card and one navigation entry per day. Keep the release sequence
  // inside the card, including anchors used by previous same-day releases.
  const days = new Map();
  for (const release of releases) {
    if (!days.has(release.date)) days.set(release.date, []);
    days.get(release.date).push(release);
  }
  const dates = [...days]
    .map(([date, items]) => `<a href="#v-${date}">${items[0].label}</a>`)
    .join("\n");
  const entries = [...days]
    .map(
      ([date, items]) => `<article id="v-${date}">
    <time datetime="${date}">${items[0].label}</time>
    ${items
      .map(
        (r) => `<section id="v-${date}-${r.slug}">
      <h2>${r.version}${r === releases[0] ? "<span>Текущая сборка</span>" : ""}</h2>
      ${r.groups.map((g) => `<h3>${g.title}</h3><ul>${g.notes.map((n) => `<li>${n}</li>`).join("")}</ul>`).join("\n")}
    </section>`,
      )
      .join("\n")}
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
// Only signed manifests are accepted by installed copies. Never bundle a signing key.
const feed = join(pages, "update.json");
if (process.env.HLS_UPDATE_KEY) {
  const payload = JSON.stringify({
    target: "win32-x64",
    version: pkg.version,
    size: bytes,
    sha256,
  });
  const signature = sign(
    null,
    Buffer.from(payload),
    await readFile(process.env.HLS_UPDATE_KEY),
  ).toString("base64");
  const manifest = Buffer.from(JSON.stringify({ payload, signature }) + "\n");
  require("../dist/updates.js").readManifest(manifest);
  await writeFile(feed, manifest);
} else {
  await rm(feed, { force: true });
  console.warn(
    "Unsigned site preview only: set HLS_UPDATE_KEY before publishing.",
  );
}
for (const name of await readdir(pages)) {
  if (
    /^build-[a-f0-9]{12}\.part\d+$/.test(name) &&
    !name.startsWith("build-" + build + ".")
  )
    await rm(join(pages, name));
}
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
