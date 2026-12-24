// Shared by the archives for other Windows computers.
import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

/** 0.1.7-alpha becomes 0.1.7 Alpha. */
export const shown = (version) =>
  version.replace(/-(.)/, (_, c) => " " + c.toUpperCase());

/** Fills in {{fields}}. An unknown field is a mistake, not an empty place. */
export const fields = (text, data) =>
  text.replace(/{{(\w+)}}/g, (_, name) => {
    if (!Object.hasOwn(data, name)) throw Error("Неизвестное поле " + name);
    return data[name];
  });

/** Windows PowerShell reads Russian text only with a mark, cmd.exe only without. */
export function saveForWindows(from, to, data = {}) {
  const text = fields(readFileSync(from, "utf8"), data)
    .replace(/^\uFEFF/, "")
    .replace(/\r?\n/g, "\r\n");
  writeFileSync(to, (to.endsWith(".bat") ? "" : "\uFEFF") + text);
}

/** Runs a program and returns what it printed. */
export function run(program, args, explain, options = {}) {
  const result = spawnSync(program, args, { maxBuffer: 2 ** 28, ...options });
  if (result.status !== 0)
    throw Error(explain + " " + (result.error?.message ?? result.stderr));
  return result.stdout;
}
/** Runs a fixed PowerShell text. Values go in as environment variables. */
export const powershell = (script, env, explain) =>
  run(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " +
        script,
    ],
    explain,
    { env: { ...process.env, ...env } },
  );

/** Packs the contents of a folder. @param {"NoCompression"|"Fastest"} level */
export function zip(from, to, level) {
  rmSync(to, { force: true });
  powershell(
    "Add-Type -AssemblyName System.IO.Compression.FileSystem;" +
      "[IO.Compression.ZipFile]::CreateFromDirectory($env:HLS_FROM, $env:HLS_ZIP, $env:HLS_LEVEL, $false, [Text.Encoding]::UTF8)",
    { HLS_FROM: from, HLS_ZIP: to, HLS_LEVEL: level },
    "Архив не создан.",
  );
}

/** A log file per day in release/logs. */
export function logger(root, name) {
  const folder = path.join(root, "release", "logs");
  mkdirSync(folder, { recursive: true });
  return (line, level = "INFO") => {
    const now = new Date();
    const local = new Date(now - now.getTimezoneOffset() * 60000).toISOString();
    appendFileSync(
      path.join(folder, name + "-" + local.slice(0, 10) + ".log"),
      `${local.slice(0, 10)} ${local.slice(11, 23)} ${level} ${line}\n`,
    );
  };
}
