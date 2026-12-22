// Package the two pinned Mozilla models with the app. No page text or model
// request leaves the device. Models are loaded by a short-lived worker only.
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const dest = "dist/lingua",
  engine = "node_modules/@browsermt/bergamot-translator/worker";
await mkdir(dest, { recursive: true });
for (const pair of ["en-ru", "ru-en"]) {
  const dir = "node_modules/@langle/mt-" + pair;
  const manifest = JSON.parse(await readFile(dir + "/manifest.json", "utf8"));
  for (const key of ["model", "vocab", "lex"]) {
    const info = manifest.files[key];
    const bytes = Buffer.concat(
      await Promise.all(
        info.parts.map((part) => readFile(dir + "/" + part.path)),
      ),
    );
    if (
      bytes.length !== info.size ||
      createHash("sha256").update(bytes).digest("hex") !== info.sha256
    )
      throw Error("Model integrity: " + pair);
    await writeFile(dest + "/" + pair + "." + key, bytes);
  }
  for (const file of ["manifest.json", "LICENSE", "README.md"])
    await copyFile(dir + "/" + file, dest + "/" + pair + "-" + file);
}
for (const file of [
  "bergamot-translator-worker.js",
  "bergamot-translator-worker.wasm",
])
  await copyFile(engine + "/" + file, dest + "/" + file);
// Use file URLs correctly on Windows, also with spaces and non-ASCII paths.
let source = await readFile(engine + "/translator-worker.js", "utf8");
source = source
  .replace("readFile(url.pathname)", "readFile(url)")
  .replace(
    "new URL(`file://${__filename}`)",
    'require("node:url").pathToFileURL(__filename)',
  );
await writeFile(
  dest + "/worker.cjs",
  "global.require=require;global.__dirname=__dirname;\n" + source,
);
await writeFile(
  dest + "/NOTICE.txt",
  "Bergamot Translator 0.4.9 · MPL-2.0 · https://github.com/browsermt/bergamot-translator · npm @browsermt/bergamot-translator. Worker file URL adaptation in scripts/models.mjs. Models from Mozilla via @langle/mt-en-ru and @langle/mt-ru-en, see adjacent licenses and manifests.",
);
