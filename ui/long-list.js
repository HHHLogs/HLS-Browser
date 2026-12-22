// Thousands of rows are built in portions: the next one is added when the end
// of the list comes near. `shown` keeps the place of a list that is redrawn.
const listStep = 100;
const listWatchers = new WeakMap();
function longList(card, items, build, shown = 0) {
  listWatchers.get(card)?.disconnect();
  card.replaceChildren();
  const end = document.createElement("div");
  let next = 0;
  const more = (count) => {
    const last = Math.min(items.length, next + count);
    const rows = [];
    for (; next < last; next++) rows.push(build(items[next]));
    end.remove();
    card.append(...rows);
    if (next < items.length) card.append(end);
    else watcher.disconnect();
  };
  const watcher = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      more(listStep);
      // Asks again: a tall window may still see the end.
      watcher.unobserve(end);
      if (next < items.length) watcher.observe(end);
    },
    { scrollMargin: "800px" },
  );
  listWatchers.set(card, watcher);
  card.append(end);
  more(Math.max(1, Math.ceil(shown / listStep)) * listStep);
  if (next < items.length) watcher.observe(end);
}
