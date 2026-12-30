// Sends the generated site with the update to GitHub Pages and waits until
// users can really download it. Works through Git objects only: the branch and
// the files the owner is working on are never switched or changed.
import { readdirSync } from "node:fs";
import path from "node:path";
import { shown } from "./package-tools.mjs";

/**
 * @typedef {(args: string[], options?: {input?: string, stdio?: any}) => Buffer} Git
 *
 * @typedef {object} Release
 * @property {string} version
 * @property {number} size bytes
 * @property {string} sha256
 */

/** The same address as in src/updates.ts, a test compares them. */
export const address = "https://hhhlogs.github.io/HLS-Browser/";
export const partSize = 32 * 1024 ** 2;
const branch = "refs/heads/gh-pages";
const known = "refs/remotes/origin/gh-pages";
const prefix = (release) => "build-" + release.sha256.slice(0, 12) + ".part";

/** What users get now, null before the first release. @param {Git} git @returns {Release|null} */
export function published(git) {
  try {
    git(["fetch", "--quiet", "origin", "+" + branch + ":" + known]);
  } catch {
    // Offline or no such branch yet: use what is known on this computer.
  }
  try {
    const feed = git(["cat-file", "blob", known + ":update.json"]).toString();
    return JSON.parse(JSON.parse(feed).payload);
  } catch {
    return null;
  }
}

/** A commit that GitHub has, for the links to the source. @param {Git} git */
export function revision(git) {
  return git(["branch", "-r", "--contains", "HEAD"]).toString().trim()
    ? git(["rev-parse", "HEAD"]).toString().trim()
    : "main";
}

/**
 * @param {{folder: string, release: Release, git: Git}} what
 * @returns {boolean} false when this very release is already there
 */
export function publish({ folder, release, git }) {
  const before = published(git);
  if (before?.sha256 === release.sha256 && before.version === release.version)
    return false;
  const names = readdirSync(folder);
  // All files in one call: starting Git is slow on Windows.
  const ids = git(["hash-object", "-w", "--no-filters", "--stdin-paths"], {
    input: names.map((name) => path.resolve(folder, name) + "\n").join(""),
  })
    .toString()
    .trim()
    .split("\n");
  const entries = names.map((name, i) => `100644 blob ${ids[i]}\t${name}`);
  const parent = [];
  if (before) {
    parent.push("-p", known);
    // Someone may be downloading the previous version at this moment.
    const kept = git(["ls-tree", known]).toString().split("\n");
    entries.push(
      ...kept.filter((l) => l.split("\t")[1]?.startsWith(prefix(before))),
    );
  }
  const tree = git(["mktree"], { input: entries.join("\n") + "\n" });
  const commit = git([
    "commit-tree",
    tree.toString().trim(),
    ...parent,
    "-m",
    "Publish HLS Browser " + shown(release.version),
  ]);
  try {
    git(
      ["push", "--progress", "origin", commit.toString().trim() + ":" + branch],
      {
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
  } catch (error) {
    throw Error(
      "GitHub не принял обновление, у пользователей ничего не изменилось. Проверьте интернет и вход в GitHub, затем выберите этот пункт ещё раз. " +
        error.message,
    );
  }
  return true;
}

async function live(release, fetch) {
  const feed = await fetch(address + "update.json", {
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  const { payload } = JSON.parse(await feed.text());
  if (JSON.parse(payload).sha256 !== release.sha256) return false;
  for (let i = 0; i * partSize < release.size; i++) {
    const url = address + prefix(release) + String(i).padStart(2, "0");
    const answer = await fetch(url, {
      method: "HEAD",
      // Otherwise the length is that of the compressed copy.
      headers: { "accept-encoding": "identity" },
      signal: AbortSignal.timeout(30000),
    });
    const size = Math.min(partSize, release.size - i * partSize);
    if (!answer.ok || Number(answer.headers.get("content-length")) !== size)
      return false;
  }
  return true;
}
/**
 * GitHub shows a new version in a few minutes, its cache lives for ten.
 * @param {Release} release
 * @param {{fetch: typeof fetch, sleep: (ms: number) => Promise<void>, tries?: number}} tools
 */
export async function waitLive(release, { fetch, sleep, tries = 80 }) {
  for (let i = 0; i < tries; i++) {
    if (await live(release, fetch).catch(() => false)) return true;
    await sleep(15000);
  }
  return false;
}
