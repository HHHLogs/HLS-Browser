// Builds release/HLS-Site-server.zip: the download site for a Windows server,
// and HLS-Site-update.zip: the same without the installer, for a server that has it.
// Started from run.bat, the menu item about the site.
import { createHash, verify } from "node:crypto";
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  fields,
  logger,
  powershell,
  run,
  saveForWindows,
  shown,
  zip,
} from "./package-tools.mjs";

/**
 * What the build needs from outside. Tests pass their own.
 * @typedef {object} Tools
 * @property {(args: string[]) => Buffer} git runs Git in the project
 * @property {(from: string, to: string) => void} zip packs the contents of a folder
 * @property {(file: string) => string} publisher who signed the installer, "" when Windows does not trust it
 * @property {(line: string, level?: string) => void} [log]
 *
 * @typedef {object} Release
 * @property {string} version for example 0.1.7-alpha
 * @property {number} size bytes
 * @property {string} sha256
 */

export const domain = "hlsbrowser.site";
export const setupName = "HLS-Browser-Setup-x64.exe";
const branch = "origin/gh-pages";

const numbers = (version) => version.match(/\d+/g).slice(0, 3).map(Number);
/** True when version a is higher than b. */
export function newer(a, b) {
  const [left, right] = [numbers(a), numbers(b)];
  const at = left.findIndex((n, i) => n !== right[i]);
  return at >= 0 && left[at] > right[at];
}

/** Keeps the lines meant for this version and fills in {{fields}}. */
export function fill(template, data) {
  const page = template
    .replace(/<!--since ([\d.]+)-->([^]*?)<!--\/since-->/g, (_, from, text) =>
      newer(from, data.version) ? "" : text,
    )
    .replace(/<!--until ([\d.]+)-->([^]*?)<!--\/until-->/g, (_, to, text) =>
      newer(to, data.version) ? text : "",
    )
    .replace(/<!--(un)?signed-->([^]*?)<!--\/\1signed-->/g, (_, not, text) =>
      Boolean(not) === !data.publisher ? text : "",
    );
  const html = fields(page, data);
  const left = html.match(/<!--\/?(?:since|until|signed|unsigned)[^>]*-->/);
  if (left) throw Error("Незакрытая отметка " + left[0]);
  return html;
}

/** @returns {Release} */
export function readManifest(bytes, key) {
  const { payload, signature } = JSON.parse(bytes);
  if (
    !verify(null, Buffer.from(payload), key, Buffer.from(signature, "base64"))
  )
    throw Error("Подпись опубликованного выпуска неверна, архив не собран.");
  return JSON.parse(payload);
}

const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");

/** The installer built on this computer, or null. @returns {Release|null} */
function localRelease(root) {
  const file = path.join(root, "release", setupName);
  if (!existsSync(file)) return null;
  const program = path.join(
    root,
    "release/HLS Browser-win32-x64/HLS Browser.exe",
  );
  if (existsSync(program) && statSync(file).mtimeMs < statSync(program).mtimeMs)
    throw Error(
      "Установщик в папке release старее самой программы. Соберите его заново или удалите файл " +
        file,
    );
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json")));
  return { version, size: statSync(file).size, sha256: digest(file) };
}

/** The installer kept in parts on the branch of the public site. */
function savePublished(release, target, git) {
  const prefix = "build-" + release.sha256.slice(0, 12) + ".part";
  const parts = git(["ls-tree", "--name-only", branch])
    .toString()
    .split("\n")
    .filter((name) => name.startsWith(prefix))
    .sort();
  writeFileSync(target, "");
  for (const name of parts)
    appendFileSync(target, git(["cat-file", "blob", branch + ":" + name]));
  if (
    statSync(target).size !== release.size ||
    digest(target) !== release.sha256
  )
    throw Error("Опубликованный установщик повреждён, архив не собран.");
}

/** @param {Tools} tools */
export async function pack(root, { git, zip, publisher, log = () => {} }) {
  try {
    git(["fetch", "--quiet", "origin", "gh-pages"]);
  } catch {
    log("Нет связи с GitHub, беру сохранённую копию выпуска.");
  }
  const key = readFileSync(path.join(root, "src/update-key.ts"), "utf8").match(
    /-----BEGIN[^`]+/,
  )[0];
  const published = readManifest(
    git(["cat-file", "blob", branch + ":update.json"]),
    key,
  );
  const built = localRelease(root);
  const useBuilt = built && newer(built.version, published.version);
  const release = useBuilt ? built : published;
  const version = shown(release.version);
  log(
    "Версия " + version + (useBuilt ? ", собрана здесь." : ", опубликована."),
  );

  const site = path.join(root, "release", "server-site");
  const www = path.join(site, "www");
  const build = release.sha256.slice(0, 12);
  rmSync(site, { recursive: true, force: true });
  cpSync(path.join(root, "deploy/site"), www, { recursive: true });
  // A new address for every build: a running download never meets a new file.
  const installer = "download/" + build + "/" + setupName;
  mkdirSync(path.join(www, "download", build), { recursive: true });
  if (useBuilt)
    copyFileSync(
      path.join(root, "release", setupName),
      path.join(www, installer),
    );
  else savePublished(release, path.join(www, installer), git);
  const signer = publisher(path.join(www, installer));
  if (useBuilt && !signer)
    throw Error(
      "Установщик " +
        version +
        " в папке release не подписан, или Windows не доверяет его подписи. Соберите архив для подписи, пункт 9, подпишите и верните файл в папку release.",
    );
  log(signer ? "Подпись: " + signer : "Установщик без цифровой подписи.");
  writeFileSync(
    path.join(www, "SHA256.txt"),
    release.sha256 + "  " + setupName + "\n",
  );
  const size = Math.round(release.size / 1048576);
  const data = {
    domain,
    installer,
    size,
    version,
    sha256: release.sha256,
    publisher: signer
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;"),
  };
  for (const name of readdirSync(www).filter((n) => n.endsWith(".html"))) {
    const page = path.join(www, name);
    writeFileSync(page, fill(readFileSync(page, "utf8"), data));
  }
  mkdirSync(path.join(site, "scripts"));
  for (const name of [
    "server.bat",
    "Как установить.txt",
    "scripts/server-setup.ps1",
  ])
    saveForWindows(
      path.join(root, "deploy/server", name),
      path.join(site, name),
    );

  const file = path.join(root, "release", "HLS-Site-server.zip");
  zip(site, file);
  log("Архив готов: " + file);

  const light = path.join(root, "release", "server-update");
  rmSync(light, { recursive: true, force: true });
  const downloads = path.join(www, "download");
  cpSync(site, light, {
    recursive: true,
    filter: (from) => from !== downloads,
  });
  const update = path.join(root, "release", "HLS-Site-update.zip");
  zip(light, update);
  rmSync(light, { recursive: true });
  log("Малый архив готов: " + update);
  return { file, update, version };
}

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
/** @type {Tools} */
export const tools = {
  git: (args) =>
    run("git", args, "Не сработал git " + args[0] + ".", { cwd: project }),
  // The installer inside is already compressed.
  zip: (from, to) => zip(from, to, "NoCompression"),
  publisher: (file) =>
    powershell(
      "$s = Get-AuthenticodeSignature -LiteralPath $env:HLS_FILE;" +
        "if ($s.Status -eq 'Valid') { $s.SignerCertificate.GetNameInfo('SimpleName', $false) }",
      { HLS_FILE: file },
      "Не удалось проверить подпись установщика.",
    )
      .toString()
      .trim(),
};

/** The menu item: builds, keeps a log and answers in words. */
export async function build(root = project, given = tools) {
  const log = logger(root, "server-package");
  try {
    const { file, update, version } = await pack(root, { ...given, log });
    return (
      "Архив сайта с установщиком " +
      version +
      " собран:\n" +
      file +
      "\nСкопируйте его на сервер, распакуйте и запустите server.bat, пункт 2." +
      "\nЕсли на сервере уже стоит этот же установщик, хватит малого архива:\n" +
      update
    );
  } catch (error) {
    log(error.stack, "ERROR");
    throw error;
  }
}
