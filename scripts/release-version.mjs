// Chooses the version of the next release and writes it into the project.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { shown } from "./package-tools.mjs";
import { newer } from "./server-package.mjs";

/**
 * @typedef {object} Plan
 * @property {string} version for example 0.1.9-alpha
 * @property {string[]} notes what the changelog already says about it
 * @property {boolean} ready true when the project already carries this version
 */

const draft = /^## В разработке[^\S\n]*\r?\n[^]*?(?=^## |(?![^]))/m;
const notes = (text = "") =>
  [...text.matchAll(/^- (.+?)\r?$/gm)].map((match) => match[1]);
const section = (changelog, version) =>
  changelog
    .split(/^(?=## )/m)
    .find((part) => part.startsWith("## " + shown(version) + " · "));
const bump = (version) =>
  version.replace(/^(\d+\.\d+\.)(\d+)/, (_, head, last) => head + (+last + 1));

/**
 * @param {string} current the version in the project
 * @param {string} published the version users already get, "" when there is none
 * @param {string} changelog
 * @returns {Plan}
 */
export function plan(current, published, changelog) {
  const drafts = notes(changelog.match(draft)?.[0]);
  let version = current;
  if (published && !newer(current, published))
    version = bump(newer(published, current) ? published : current);
  // This version is already described: later work belongs to the next one.
  if (drafts.length && section(changelog, version)) version = bump(version);
  const described = section(changelog, version);
  return {
    version,
    notes: described ? notes(described) : drafts,
    ready: version === current && Boolean(described),
  };
}

/** Turns the draft into a dated release, or adds one with the given words. */
export function roll(changelog, version, date, note) {
  const end = changelog.includes("\r\n") ? "\r\n" : "\n";
  const text = changelog.replaceAll("\r\n", "\n");
  const written = text.match(draft)?.[0] ?? "";
  const body = notes(written).length
    ? written.replace(/^.*\n+/, "").trimEnd()
    : "### Изменения\n\n- " + note;
  const release = `## ${shown(version)} · ${date}\n\n${body}\n`;
  const rest = text.replace(written, "");
  const first = rest.search(/^## /m);
  const result =
    first < 0
      ? rest.trimEnd() + "\n\n" + release
      : rest.slice(0, first) + release + "\n" + rest.slice(first);
  return result.replaceAll("\n", end);
}

/** Changes only the version of the project itself, not of its dependencies. */
export function saveVersion(root, version) {
  for (const [name, places] of [
    ["package.json", [/^(\s*"version": ")[^"]+/m]],
    [
      "package-lock.json",
      [
        /^(\s*"version": ")[^"]+/m,
        /("packages": \{\s*"": \{[^}]*?"version": ")[^"]+/,
      ],
    ],
  ]) {
    const file = path.join(root, name);
    let text = readFileSync(file, "utf8");
    for (const place of places) {
      if (!place.test(text))
        throw Error("Не нашёл номер версии в файле " + name);
      text = text.replace(place, (_, head) => head + version);
    }
    writeFileSync(file, text);
  }
}
