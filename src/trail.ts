import { web } from "./navigation";

export type Trail = { entries: Electron.NavigationEntry[]; index: number };

// Retain only nearby web URLs and titles in memory. Do not copy form data,
// POST bodies or Chromium's serialized pageState to closed-tab history.
export function trail(history: Electron.NavigationHistory): Trail | undefined {
  const current = history.getActiveIndex();
  if (current < 0) return;
  const entries: Electron.NavigationEntry[] = [];
  let index = -1;
  const end = Math.min(history.length(), current + 26);
  for (let i = Math.max(0, current - 25); i < end; i++) {
    const entry = history.getEntryAtIndex(i);
    const url = entry && web(entry.url);
    if (!url || url.length > 8192) continue;
    if (i === current) index = entries.length;
    entries.push({ url, title: entry.title.slice(0, 300) });
  }
  if (index >= 0) return { entries, index };
}
