// Tabs that contain every word. Better matches go first, equal ones keep the
// order of the window.
function findTabs(tabs, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return tabs
    .map((tab) => {
      const title = tab.title.toLowerCase(),
        address = tab.url.toLowerCase().replace(/^https?:\/\/(www\.)?/, "");
      const missing = words.some(
        (word) => !title.includes(word) && !address.includes(word),
      );
      const rank = missing
        ? -1
        : words.length && title.startsWith(words[0])
          ? 2
          : words.every((word) => title.includes(word))
            ? 1
            : 0;
      return { tab, rank };
    })
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => b.rank - a.rank)
    .map(({ tab }) => tab);
}
