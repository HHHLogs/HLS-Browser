export const engines = {
  Google: "https://www.google.com/search?q=",
  DuckDuckGo: "https://duckduckgo.com/?q=",
  Bing: "https://www.bing.com/search?q=",
  Яндекс: "https://yandex.ru/search/?text=",
};
export function web(value: string) {
  try {
    const url = new URL(value);
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {}
  return "";
}
export function address(value: string, engine: keyof typeof engines) {
  const s = value.trim();
  if (!s || s.length > 8192) return "";
  if (/^https?:\/\//i.test(s)) return web(s);
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])([:/?#]|$)/i.test(s);
  if (/^[a-z][\w+.-]*:/i.test(s) && !/^[\w.-]+:\d+(?:[/?#]|$)/.test(s))
    return "";
  if (!/\s/.test(s) && (local || /^[^/?#]+\.[^/?#]+|^\[.+\]/.test(s))) {
    const url = web((local ? "http://" : "https://") + s);
    if (url) return url;
  }
  return engines[engine] + encodeURIComponent(s.toWellFormed());
}
