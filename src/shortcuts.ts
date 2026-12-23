import type { Input } from "electron";
type Key = Pick<
  Input,
  "key" | "code" | "control" | "meta" | "alt" | "shift" | "isComposing"
>;
const control: Record<string, string> = {
  t: "new",
  n: "window",
  w: "close",
  f4: "close",
  pageup: "prev",
  pagedown: "next",
  f5: "hard",
  l: "focus",
  r: "reload",
  p: "print",
  s: "savePage",
  h: "history",
  j: "downloads",
  d: "bookmark",
  f: "find",
  "+": "in",
  "=": "in",
  "-": "out",
  "0": "reset",
  tab: "next",
  ",": "settings",
};
const shifted: Record<string, string> = {
  a: "tabSearch",
  t: "reopen",
  n: "private",
  o: "bookmarks",
  b: "bookmarkBar",
  d: "bookmarkAll",
  delete: "privacy",
  p: "pdf",
  w: "quit",
  pageup: "moveLeft",
  pagedown: "moveRight",
  tab: "prev",
  "+": "in",
  r: "hard",
};
const alt: Record<string, string> = {
  arrowleft: "back",
  arrowright: "forward",
  home: "home",
  d: "focus",
};

// Use physical keys for accelerators across keyboard layouts, preserving IME
// composition and AltGr. Numpad operators retain their normal key values.
export function shortcut(input: Key, finding: boolean) {
  if (input.isComposing || (input.alt && input.control)) return "";
  const modifier = input.control || input.meta;
  const key =
    (modifier || input.alt) && /^Key[A-Z]$/.test(input.code)
      ? input.code.slice(3).toLowerCase()
      : modifier && input.code === "Comma"
        ? ","
        : input.key.toLowerCase();
  if (key === "f11") return "fullscreen";
  if (modifier) {
    if (/^[1-9]$/.test(key) && !input.shift) return Number(key);
    const map = input.shift ? shifted : control;
    return Object.hasOwn(map, key) ? map[key] : "";
  }
  if (input.alt) return Object.hasOwn(alt, key) ? alt[key] : "";
  switch (key) {
    case "f6":
      return "focus";
    case "f5":
      return input.shift ? "hard" : "reload";
    case "escape":
      return "escape";
    case "f3":
      return !finding ? "find" : input.shift ? "findPrevious" : "findNext";
    default:
      return "";
  }
}
