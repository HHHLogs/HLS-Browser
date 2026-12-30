// Threads start from real files, not from the archive of the package. This
// finds everything they load, so a new module is never forgotten.
import { readFileSync } from "node:fs";
import path from "node:path";

/** Files that src starts as threads. */
export const threads = ["storage-worker", "list-worker"];

/**
 * @param {string} dist the folder with the built code
 * @param {string[]} entries names without .js
 * @returns {string[]} the entries and all their local modules; "vendor" is
 * unpacked as a whole and is not listed
 */
export function workerFiles(dist, entries = threads) {
  const names = new Set(entries);
  // A set also walks what is added on the way.
  for (const name of names)
    for (const [, next] of readFileSync(
      path.join(dist, name + ".js"),
      "utf8",
    ).matchAll(/require\("\.\/([\w-]+)(?:\.js)?"\)/g))
      names.add(next);
  return [...names];
}
