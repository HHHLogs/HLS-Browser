export type Link = { url: string; title: string; time?: number };
export function remember(list: Link[], entry: Link, limit = 2000) {
  const index = list.findIndex((item) => item.url === entry.url);
  if (index >= 0) list.splice(index, 1);
  list.unshift(entry);
  if (list.length > limit) list.length = limit;
}
export function toggle(list: Link[], entry: Link) {
  const index = list.findIndex((item) => item.url === entry.url);
  if (index < 0) list.push(entry);
  else list.splice(index, 1);
}
