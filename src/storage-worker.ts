import { rename } from "node:fs/promises";
import { parentPort } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { loadSnapshot, saveSnapshot } from "./profile-data";
import { restorable, sessionSnapshot } from "./privacy";
import type { StorageJob, StorageReply, Snapshot } from "./storage";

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
// Extended SQLite codes keep the primary one in the low byte: 779 is still 11.
function damaged(e: unknown) {
  return [11, 26].includes(Number((e as { errcode?: number }).errcode) & 0xff);
}
// Keep the damaged copy for analysis. Its journal must go too, or SQLite would
// replay the old pages into the new database.
async function setAside(file: string) {
  const suffix = ".damaged-" + Date.now();
  for (const part of ["", "-journal"])
    await rename(
      file + ".sqlite" + part,
      file + ".sqlite" + suffix + part,
    ).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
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
      const [check] = db.prepare("PRAGMA quick_check(1)").all();
      if (check?.quick_check !== "ok") throw new SyntaxError("Damaged records");
      const rows = db.prepare("SELECT kind,id,value FROM records").all();
      // Every saved profile has these rows. An emptied file has none.
      if (!rows.some((row) => row.kind === "history"))
        throw new SyntaxError("Missing records");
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
    if (!(e instanceof SyntaxError) && !damaged(e)) throw e;
    await setAside(file);
    result.recovered = true;
    data.grants = {};
    data.addons = [];
    data.history = [];
    data.icons = {};
    data.transfers = [];
  }
  return result;
}

function saveRecords(file: string, s: Snapshot) {
  const { icons, history, transfers } = s;
  if (!icons && !history && !transfers) return;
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
// Returns "damaged" after moving a broken database away. The caller then sends
// a complete snapshot, which only the main process has.
async function save(file: string, s: Snapshot) {
  const { icons, history, transfers, windows, ...compact } = s;
  try {
    saveRecords(file, s);
  } catch (e) {
    if (!damaged(e)) throw e;
    await setAside(file);
    if (!icons?.reset || !history || !transfers) return "damaged";
    saveRecords(file, s);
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
    parentPort!.postMessage({ value } satisfies StorageReply);
  } catch (error) {
    parentPort!.postMessage({
      error: error instanceof Error ? error.message : "Storage failure",
    } satisfies StorageReply);
  }
});
