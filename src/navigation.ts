export const engines = {
  Google: "https://www.google.com/search?q=",
  DuckDuckGo: "https://duckduckgo.com/?q=",
  Bing: "https://www.bing.com/search?q=",
  Яндекс: "https://yandex.ru/search/?text=",
};
export function web(value: string) {
  const url = typeof value === "string" && URL.parse(value);
  return url &&
    ["http:", "https:"].includes(url.protocol) &&
    !url.username &&
    !url.password
    ? url.href
    : "";
}

// null means a query. An empty string means an invalid URL, which must not
// fall back to a search (e.g. a pasted URL containing credentials).
export function directAddress(value: string): string | null {
  const s = value.trim();
  if (!s || s.length > 8192 || /[\x00-\x1f]/.test(s)) return "";
  if (/^https?:\/\//i.test(s)) return web(s);
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])([:/?#]|$)/i.test(s);
  const host = s.split(/[/?#]/, 1)[0];
  const dotted = /^[^\s:/]+\.[^\s:/]+(?::\d+)?$/.test(host);
  if (!local && !dotted && /^[a-z][\w+.-]*:/i.test(s)) return "";
  if (local || dotted || /^\[[a-f\d:]+\](?::\d+)?$/i.test(host))
    return web((local ? "http://" : "https://") + s);
  return null;
}
export function address(value: string, engine: keyof typeof engines) {
  return (
    directAddress(value) ??
    engines[engine] + encodeURIComponent(value.trim().toWellFormed())
  );
}
