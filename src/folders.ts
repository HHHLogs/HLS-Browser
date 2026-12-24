// A folder is a named set of tabs. The tab strip shows one set at a time, and
// the empty name stands for the tabs outside of folders. A folder without tabs
// stays until the user removes it.
export interface FolderList {
  readonly names: readonly string[];
  has(name: string): boolean;
  // Makes sure that the folder exists and returns its name.
  add(name: unknown): string;
  // A new folder. A taken name gets a number.
  create(name: unknown): string;
  // Returns the name the folder has afterwards.
  rename(from: string, to: unknown): string;
  remove(name: string): void;
  // Puts a folder in the place of another one.
  move(name: string, target: string): void;
  // The tab to return to when the folder is opened again.
  keep(name: string, tab: number): void;
  last(name: string): number | undefined;
}

const longest = 24;
const most = 200;

// One line without extra spaces. Counted in characters, not in halves of emoji.
export function folderName(value: unknown) {
  if (typeof value !== "string") return "";
  const line = value.slice(0, 1000).replace(/\s+/g, " ").trim();
  return [...line].slice(0, longest).join("").trim();
}

export class Folders implements FolderList {
  private list: string[] = [];
  private kept = new Map<string, number>();
  constructor(saved?: unknown) {
    if (Array.isArray(saved))
      for (const name of saved.slice(0, most)) this.add(name);
  }
  get names(): readonly string[] {
    return this.list;
  }
  has(name: string) {
    return this.list.includes(name);
  }
  add(value: unknown) {
    const name = folderName(value);
    if (name && !this.has(name)) this.list.push(name);
    return name;
  }
  create(value: unknown) {
    return this.add(this.free(folderName(value)));
  }
  rename(from: string, to: unknown) {
    const index = this.list.indexOf(from),
      wanted = folderName(to);
    if (index < 0 || !wanted || wanted === from) return from;
    const name = this.free(wanted);
    this.list[index] = name;
    const tab = this.kept.get(from);
    this.kept.delete(from);
    if (tab !== undefined) this.kept.set(name, tab);
    return name;
  }
  remove(name: string) {
    this.list = this.list.filter((other) => other !== name);
    this.kept.delete(name);
  }
  move(name: string, target: string) {
    const from = this.list.indexOf(name),
      to = this.list.indexOf(target);
    if (from >= 0 && to >= 0)
      this.list.splice(to, 0, ...this.list.splice(from, 1));
  }
  keep(name: string, tab: number) {
    this.kept.set(name, tab);
  }
  last(name: string) {
    return this.kept.get(name);
  }
  private free(name: string) {
    let result = name;
    for (let n = 2; this.has(result); n++) {
      const end = " " + n;
      result =
        [...name]
          .slice(0, longest - end.length)
          .join("")
          .trim() + end;
    }
    return result;
  }
}
