import { web } from "./navigation";

export const wallpapers = [
  "auto",
  "morning",
  "landscape",
  "jade",
  "iris",
  "rose",
  "amber",
];
export const modules = [
  "logo",
  "search",
  "links",
  "bookmarks",
  "recent",
  "clock",
  "calendar",
  "notes",
  "tasks",
];
export function defaultHome() {
  return {
    layout: modules.slice(0, 3),
    hidden: [] as string[],
    wide: modules.slice(0, 3),
    pins: [] as string[],
    positions: {} as Record<string, [number, number]>,
    heading: "logo",
    format24: true,
    blur: 0,
    dim: 0,
    opacity: 78,
    wallpaper: "auto",
    notes: "",
    tasks: [] as { label: string; done: boolean }[],
  };
}
type Home = ReturnType<typeof defaultHome>;
export function changeHome(config: Home, key: string, value: unknown) {
  if (
    (key === "layout" || key === "hidden" || key === "wide") &&
    Array.isArray(value)
  )
    config[key] = [...new Set(value.filter((i) => modules.includes(i)))];
  if (
    key === "heading" &&
    typeof value === "string" &&
    ["logo", "time", "date"].includes(value)
  )
    config.heading = value;
  if (key === "positions" && value && typeof value === "object") {
    const result: Home["positions"] = {};
    for (const [id, xy] of Object.entries(value)) {
      if (
        modules.includes(id) &&
        Array.isArray(xy) &&
        xy.length === 2 &&
        xy.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
      )
        result[id] = [xy[0], xy[1]];
    }
    config.positions = result;
  }
  if (key === "pins" && Array.isArray(value))
    config.pins = value
      .filter((v) => typeof v === "string" && web(v))
      .slice(0, 100);
  if (key === "notes" && typeof value === "string")
    config.notes = value.slice(0, 16000);
  if (key === "format24" && typeof value === "boolean") config.format24 = value;
  if (
    key === "wallpaper" &&
    typeof value === "string" &&
    (wallpapers.includes(value) || value === "custom")
  )
    config.wallpaper = value;
  if (
    (key === "blur" || key === "dim" || key === "opacity") &&
    typeof value === "number" &&
    Number.isFinite(value)
  )
    config[key] = Math.max(
      0,
      Math.min(key === "blur" ? 20 : key === "dim" ? 85 : 100, value),
    );
  if (key === "tasks" && Array.isArray(value))
    config.tasks = value
      .filter((t) => typeof t?.label === "string" && t.label.trim())
      .slice(0, 200)
      .map((t) => ({ label: t.label.slice(0, 240), done: t.done === true }));
}
