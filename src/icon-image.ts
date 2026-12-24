// What kind of picture a site has really sent. The bytes tell it: servers
// often name a wrong type, and a site must not choose how it is read.
export type Picture = {
  // A type that <img> of the shell may show at once.
  type: "png" | "x-icon" | "webp" | "jpeg" | "gif" | "svg+xml";
  width: number;
  height: number;
  bytes: Uint8Array;
};

// A side that takes no more than 16 MB of memory when drawn.
const longest = 2048;
// The size of an icon on the strip, for a screen with a double scale.
const wanted = 32;
const text = (view: DataView, at: number, length: number) =>
  String.fromCharCode(
    ...Array.from({ length }, (_, i) => view.getUint8(at + i)),
  );
type Size = [width: number, height: number] | undefined;

function jpegSize(view: DataView): Size {
  for (let at = 2; ;) {
    if (view.getUint8(at) !== 0xff) return;
    const marker = view.getUint8(++at);
    if (marker === 0xff) continue;
    const size = view.getUint16(++at);
    // The picture itself begins, or the block has no sense.
    if (marker === 0xda || marker === 0xd9 || size < 2) return;
    if (marker >> 4 === 0xc && ![0xc4, 0xc8, 0xcc].includes(marker))
      return [view.getUint16(at + 5), view.getUint16(at + 3)];
    at += size;
  }
}
function webpSize(view: DataView): Size {
  const kind = text(view, 12, 4);
  const three = (at: number) =>
    view.getUint16(at, true) + (view.getUint8(at + 2) << 16) + 1;
  if (kind === "VP8X") return [three(24), three(27)];
  if (kind === "VP8L" && view.getUint8(20) === 0x2f) {
    const packed = view.getUint32(21, true);
    return [(packed & 0x3fff) + 1, ((packed >> 14) & 0x3fff) + 1];
  }
  if (kind === "VP8 " && text(view, 23, 3) === "\x9d\x01\x2a")
    return [
      view.getUint16(26, true) & 0x3fff,
      view.getUint16(28, true) & 0x3fff,
    ];
  return;
}
// Icon files hold several pictures, up to hundreds of kilobytes. One is enough.
function fromIconFile(bytes: Uint8Array, view: DataView): Picture | undefined {
  const entries = Array.from({ length: view.getUint16(4, true) }, (_, i) => {
    const at = 6 + i * 16;
    return {
      at,
      side: view.getUint8(at) || 256,
      size: view.getUint32(at + 8, true),
      offset: view.getUint32(at + 12, true),
    };
  }).sort(
    (a, b) =>
      Number(a.side < wanted) - Number(b.side < wanted) ||
      (a.side < wanted ? b.side - a.side : a.side - b.side),
  );
  for (const { at, size, offset } of entries) {
    const data = bytes.slice(offset, offset + size);
    if (data.length !== size || size < 40) continue;
    const inner = new DataView(data.buffer);
    if (text(inner, 1, 3) === "PNG") return recognise(data);
    if (inner.getUint32(0, true) !== 40) continue;
    const file = new Uint8Array(22 + size);
    file.set([0, 0, 1, 0, 1, 0]);
    file.set(bytes.subarray(at, at + 12), 6);
    file[18] = 22;
    file.set(data, 22);
    // The height counts the picture and its mask.
    return sized("x-icon", file, [
      inner.getInt32(4, true),
      inner.getInt32(8, true) / 2,
    ]);
  }
  return;
}
// A drawing is a small program. This accepts what icons are made of and
// refuses everything that calls other addresses, moves, or can multiply.
function plainDrawing(source: string) {
  const start =
    /^\ufeff?\s*(?:<\?xml[^>]*>|<!--[^]*?-->|<!doctype\s[^>[]*>|\s+)*<svg[\s/>]/i;
  const count = (pattern: RegExp) => source.match(pattern)?.length ?? 0;
  return (
    source.length <= 200000 &&
    start.test(source) &&
    !/<!entity/i.test(source) &&
    !/<(?:[\w.-]+:)?(?:script|foreignobject|image|fe\w+|filter|animate\w*|set|marker|pattern|iframe|video|audio)\b/i.test(
      source,
    ) &&
    !/@import|animation|url\(\s*(?!["']?#)/i.test(source) &&
    count(/<(?:[\w.-]+:)?use\b|\b(?:mask|clip-path)\s*=/gi) <= 16 &&
    count(/\b(?:mask|clip-path)\s*:/gi) <= 1
  );
}
function sized(
  type: Picture["type"],
  bytes: Uint8Array,
  size: Size,
): Picture | undefined {
  if (!size) return;
  const [width, height] = size;
  if (Math.min(width, height) < 1 || Math.max(width, height) > longest) return;
  return { type, width, height, bytes };
}
function read(bytes: Uint8Array): Picture | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = text(view, 0, 4);
  if (magic === "\x89PNG")
    return sized("png", bytes, [view.getUint32(16), view.getUint32(20)]);
  if (magic === "GIF8")
    return sized("gif", bytes, [
      view.getUint16(6, true),
      view.getUint16(8, true),
    ]);
  if (magic.startsWith("\xff\xd8")) return sized("jpeg", bytes, jpegSize(view));
  if (magic === "RIFF") return sized("webp", bytes, webpSize(view));
  if (magic === "\0\0\x01\0") return fromIconFile(bytes, view);
  // A drawing has no size in pixels.
  return plainDrawing(Buffer.from(bytes).toString())
    ? sized("svg+xml", bytes, [64, 64])
    : undefined;
}
export function recognise(bytes: Uint8Array) {
  try {
    return read(bytes);
  } catch {
    // The file ends before its picture does.
    return undefined;
  }
}
