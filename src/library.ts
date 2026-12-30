export type Link = {
  url: string;
  title: string;
  time?: number;
  folder?: string;
};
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

export function pageTitle(url: string, title = "") {
  const domain = new URL(url).hostname.replace(/^www\./, "");
  const text = typeof title === "string" ? title.trim() : "";
  return !text ||
    /^https?(?::|%3a)/i.test(text) ||
    text === url ||
    /^\S+\.\w+[/#?]\S+/.test(text)
    ? domain
    : text.slice(0, 300);
}
