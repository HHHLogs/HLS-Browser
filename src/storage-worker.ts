import { rename } from "node:fs/promises";
import { parentPort } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { loadSnapshot, saveSnapshot } from "./profile-data";
import { restorable, sessionSnapshot } from "./privacy";
import type { StorageJob, Snapshot } from "./storage";

function database(file: string, task: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(file + ".sqlite");
  try {
    db.exec(
      "PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,id)) WITHOUT ROWID",
    );
    task(db);
  } finally {
    db.close();
  }
}
async function load(file: string) {
  const result = await loadSnapshot(file);
  const data = result.data;
  if (!data) return result;
  if (data.storage !== undefined && data.storage !== 1)
    throw Error("Unsupported profile schema");
  if (data.storage !== 1) return result;
  try {
    database(file, (db) => {
      const rows = db.prepare("SELECT kind,id,value FROM records").all();
      const icons: Record<string, string> = {};
      for (const { kind, id, value } of rows) {
        if (typeof value !== "string") continue;
        if (kind === "icon" && typeof id === "string") icons[id] = value;
        if (kind === "history" || kind === "transfers")
          data[kind] = JSON.parse(value);
      }
      data.icons = icons;
    });
  } catch (e) {
    if (
      !(e instanceof SyntaxError) &&
      ![11, 26].includes((e as { errcode: number }).errcode)
    )
      throw e;
    await rename(file + ".sqlite", file + ".sqlite.damaged-" + Date.now());
    result.recovered = true;
    data.grants = {};
    data.addons = [];
    data.history = [];
    data.icons = {};
    data.transfers = [];
  }
  return result;
}

async function save(file: string, s: Snapshot) {
  const { icons, history, transfers, windows, ...compact } = s;
  if (icons || history || transfers) {
    database(file, (db) => {
      db.exec("BEGIN IMMEDIATE");
      const put = db.prepare(
        "INSERT INTO records(kind,id,value) VALUES(?,?,?) ON CONFLICT(kind,id) DO UPDATE SET value=excluded.value WHERE value<>excluded.value",
      );
      if (history)
        put.run(
          "history",
          "",
          JSON.stringify(
            history.filter((item) => restorable(item.url, true)).slice(0, 2000),
          ),
        );
      if (transfers) put.run("transfers", "", JSON.stringify(transfers));
      if (icons) {
        if (icons.reset) db.exec("DELETE FROM records WHERE kind='icon'");
        const remove = db.prepare(
          "DELETE FROM records WHERE kind='icon' AND id=?",
        );
        for (const key of icons.remove) remove.run(key);
        for (const [key, value] of Object.entries(icons.set))
          put.run("icon", key, value);
      }
      db.exec("COMMIT");
    });
  }
  await saveSnapshot(file, {
    ...compact,
    storage: 1,
    windows: s.settings.restore
      ? sessionSnapshot(windows, s.settings.saveHistory)
      : [],
  });
}

parentPort!.on("message", async (job: StorageJob) => {
  try {
    const value = job.snapshot
      ? await save(job.file, job.snapshot)
      : await load(job.file);
    parentPort!.postMessage({ value });
  } catch (error) {
    parentPort!.postMessage({
      error: error instanceof Error ? error.message : "Storage failure",
    });
  }
});
