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

// Never ask a favicon service for a user's browsing history.
export async function favicon(
  session: Electron.Session,
  page: string,
  icons: string[],
) {
  const origin = new URL(page).origin;
  const url = icons.find((icon) => {
    try {
      return new URL(icon).origin === origin && /^https?:/.test(icon);
    } catch {
      return false;
    }
  });
  if (!url) return;
  const response = await session.fetch(url, {
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  const mime = response.headers.get("content-type")?.split(";")[0];
  if (
    !response.ok ||
    !mime ||
    !/^image\/(png|x-icon|vnd.microsoft.icon|webp|jpeg)$/.test(mime) ||
    !response.body
  )
    return;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 32768) {
      await reader.cancel();
      return;
    }
    chunks.push(value);
  }
  return "data:" + mime + ";base64," + Buffer.concat(chunks).toString("base64");
}
