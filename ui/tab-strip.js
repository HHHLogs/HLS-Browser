// The strip shows one folder at a time. An empty name means no folder.
function shownTabs(tabs, folder) {
  return tabs.filter((tab) => tab.group === folder);
}
function folderChips(tabs, folders, folder) {
  if (!folders.length) return [];
  return ["", ...folders].map((name) => {
    const own = shownTabs(tabs, name);
    return {
      name,
      count: own.length,
      active: name === folder,
      sound: own.some((tab) => tab.audible && !tab.muted),
    };
  });
}
// Where a scrolled strip can still go. Sizes are rounded, the place is not.
function stripEdges(left, width, total) {
  return { back: left > 1, on: left < total - width - 1 };
}
function stripStep(width) {
  return Math.max(120, Math.round(width * 0.8));
}
