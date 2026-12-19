// Treat document titles and server-supplied names as a single path component.
export function safeFilename(raw: string) {
  const name = raw
    .replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, "_")
    .trim()
    .replace(/[. ]+$/, "");
  if (!name) return "download";
  const safe = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i.test(name)
    ? "_" + name
    : name;
  let text = safe;
  const ext = safe.match(/\.[a-z0-9]{1,12}$/i)?.[0] ?? "";
  if (Buffer.byteLength(safe) > 210) {
    text = "";
    for (const ch of safe) {
      if (Buffer.byteLength(text + ch) > 190) break;
      text += ch;
    }
    text += ext;
  }
  return text;
}
