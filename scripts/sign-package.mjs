// Builds release/HLS-Sign.zip: everything the computer with the signing
// certificate needs. The program must be signed before it goes into the
// installer, so the installer itself is built there as well.
// Started from run.bat, the menu item about signing.
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger, saveForWindows, shown, zip } from "./package-tools.mjs";
import { uninstallList } from "./uninstall-list.mjs";

/**
 * What the build needs from outside. Tests pass their own.
 * @typedef {object} Tools
 * @property {(from: string, to: string) => void} zip packs the contents of a folder
 * @property {string[]} nsisFolders where NSIS may be
 * @property {(line: string, level?: string) => void} [log]
 */

const program = "release/HLS Browser-win32-x64";
const help = "Как подписать.txt";

/**
 * The mark of the built program. The installer carries it, so that a release
 * never gets an installer of an earlier build. The signature does not change it.
 * @param {string} root @returns {string|null} null when nothing is built
 */
export function buildId(root) {
  const code = path.join(root, program, "resources", "app.asar");
  if (!existsSync(code)) return null;
  const hash = createHash("sha256").update(readFileSync(code));
  return hash.digest("hex").slice(0, 12);
}

/** @param {string} root @param {Tools} tools @returns {Promise<{file: string, version: string}>} */
export async function pack(root, { zip, nsisFolders, log = () => {} }) {
  if (!existsSync(path.join(root, program, "HLS Browser.exe")))
    throw Error("Готовой программы ещё нет. Сначала выберите пункт 4.");
  const nsis = nsisFolders.find((dir) =>
    existsSync(path.join(dir, "makensis.exe")),
  );
  if (!nsis)
    throw Error(
      "Нет программы NSIS, которая собирает установщик. Она нужна в папке D:\\tools\\nsis. Попросите разработчика её положить.",
    );
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json")));
  const kit = path.join(root, "release", "sign");
  const file = path.join(root, "release", "HLS-Sign.zip");
  const returnTo = path.join(root, "release");
  rmSync(kit, { recursive: true, force: true });
  try {
    // The same folders as in the project: installer.nsi works unchanged.
    for (const dir of ["scripts", "ui/generated", "release"])
      mkdirSync(path.join(kit, dir), { recursive: true });
    cpSync(path.join(root, program), path.join(kit, program), {
      recursive: true,
    });
    cpSync(nsis, path.join(kit, "nsis"), { recursive: true });
    cpSync(
      path.join(root, "ui/generated/app.ico"),
      path.join(kit, "ui/generated/app.ico"),
    );
    writeFileSync(
      path.join(kit, "release/uninstall-files.nsh"),
      await uninstallList(path.join(root, program)),
    );
    writeFileSync(
      path.join(kit, "kit.json"),
      JSON.stringify({ version, build: buildId(root), returnTo }),
    );
    for (const [from, to] of [
      ["deploy/sign/sign.bat", "sign.bat"],
      ["deploy/sign/scripts/sign.ps1", "scripts/sign.ps1"],
      ["scripts/installer.nsi", "scripts/installer.nsi"],
      ["deploy/sign/" + help, help],
    ])
      saveForWindows(path.join(root, from), path.join(kit, to), {
        version: shown(version),
        returnTo,
      });
    zip(kit, file);
  } finally {
    rmSync(kit, { recursive: true, force: true });
  }
  log("Архив для подписи готов: " + file);
  return { file, version: shown(version) };
}

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
/** @type {Tools} */
export const tools = {
  zip: (from, to) => zip(from, to, "Fastest"),
  nsisFolders: [
    "D:/tools/nsis",
    "C:/Program Files (x86)/NSIS",
    "C:/Program Files/NSIS",
  ],
};

/** The menu item: builds, keeps a log and answers in words. */
export async function build(root = project, given = tools) {
  const log = logger(root, "sign-package");
  try {
    const { file, version } = await pack(root, { ...given, log });
    return (
      "Архив для подписи, версия " +
      version +
      ":\n" +
      file +
      "\nСкопируйте его на компьютер с сертификатом, распакуйте и запустите sign.bat, пункт 1."
    );
  } catch (error) {
    log(error.stack, "ERROR");
    throw error;
  }
}
