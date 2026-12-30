import { readdir } from "node:fs/promises";

/**
 * NSIS commands that delete only the files of the shipped program.
 * @param {string} dir the packaged program
 * @returns {Promise<string>} one command per line, folders last
 */
export async function uninstallList(dir) {
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  const entries = files.map((f) => {
    const relative = (f.parentPath + "/" + f.name)
      .slice(dir.length + 1)
      .replaceAll("/", "\\");
    return (
      (f.isDirectory() ? "RMDir" : "Delete") + ' "$INSTDIR\\' + relative + '"'
    );
  });
  return entries
    .sort()
    .reverse()
    .sort(
      (a, b) => Number(a.startsWith("RMDir")) - Number(b.startsWith("RMDir")),
    )
    .join("\n");
}
