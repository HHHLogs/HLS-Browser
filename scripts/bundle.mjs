// Joins a library with everything it needs into one file. The program carries
// no node_modules, so a forgotten part would stop it from starting.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, isAbsolute } from "node:path";

const call = /\brequire\((["'])([^"']+)\1\)/g;
// A name known only while the program runs, or an import that comes later.
const hidden = /\brequire\(\s*[^"')\s]|\bimport\(/;

// Returns the text of the file and the files it consists of, the entry first.
export async function bundle(entry) {
  const files = [createRequire(entry).resolve(entry)],
    parts = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i],
      text = await readFile(file, "utf8"),
      near = createRequire(file),
      links = {};
    if (hidden.test(text)) throw Error("A hidden import in " + file);
    for (const [, , name] of text.matchAll(call)) {
      const target = near.resolve(name);
      if (!isAbsolute(target) || ![".js", ".cjs"].includes(extname(target)))
        throw Error(file + " needs " + name);
      if (!files.includes(target)) files.push(target);
      links[name] = files.indexOf(target);
    }
    parts.push(
      `[function (module, exports, require) {\n${text}\n}, ${JSON.stringify(links)}]`,
    );
  }
  return {
    files,
    text: `const parts = [\n${parts.join(",\n")}\n];
const ready = [];
const load = (id) => {
  if (ready[id]) return ready[id].exports;
  const module = (ready[id] = { exports: {} }),
    [run, links] = parts[id];
  run.call(module.exports, module, module.exports, (name) => load(links[name]));
  return module.exports;
};
module.exports = load(0);
`,
  };
}
