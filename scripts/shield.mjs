// Updates are reviewed at build time, then shipped via the signed HLS updater.
// A mutable upstream URL without a matching pin cannot replace a local list.
import { createHash } from "node:crypto";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
const pins = {
  phishing: "fe48504cad11b592353e4f4412826967e109e28a4de1266202543481e4c7e967",
  ransomware:
    "6de3fb46da3bba95f8d7eb4149ea7ceeeb06891b7b7035fe74fc24e716aa2a48",
  tracking: "09249af65f6ead4bfa04987b23fafaa0ebdbb922eec9eeba8f043074674fe011",
};
await mkdir("dist/shield", { recursive: true });
const updates = [];
for (const [name, pin] of Object.entries(pins)) {
  const file = "assets/shield/" + name + ".gz",
    raw = name + "-nl.txt";
  let data;
  if (process.argv[2] === "--update") {
    const r = await fetch(
      "https://raw.githubusercontent.com/blocklistproject/Lists/master/alt-version/" +
        raw,
      { redirect: "error", signal: AbortSignal.timeout(30000) },
    );
    if (!r.ok) throw Error("Cannot fetch " + raw);
    data = Buffer.from(await r.arrayBuffer());
  } else data = gunzipSync(await readFile(file), { maxOutputLength: 10000000 });
  if (createHash("sha256").update(data).digest("hex") !== pin)
    throw Error("Review source and digest for " + raw);
  const hosts = data
    .toString()
    .split(/\r?\n/)
    .filter((x) => x.length <= 253 && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(x))
    .sort();
  if (hosts.length < 1000) throw Error("Incomplete list");
  if (process.argv[2] === "--update") updates.push([file, gzipSync(data)]);
  await writeFile("dist/shield/" + name + ".txt", hosts.join("\n"));
}
for (const [file, gz] of updates) {
  await writeFile(file + ".tmp", gz);
  await rename(file + ".tmp", file);
}
await writeFile(
  "dist/shield/NOTICE.txt",
  "The Block List Project · https://github.com/blocklistproject/Lists · phishing, ransomware, tracking · domain lists filtered and sorted by HLS Browser.\n" +
    (await readFile("assets/shield/LICENSE", "utf8")),
);
