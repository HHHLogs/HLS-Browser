import { recognise, type Picture } from "./icon-image";
import { localHost } from "./local-network";

// Finds the icon a page names for itself.
export interface SiteIcons {
  // A data URL that is small enough to keep, or nothing.
  find(page: string, icons: string[]): Promise<string | undefined>;
}
// The network. Returns nothing when an address or a step on the way to it is
// not allowed, or when there is too much data.
export interface IconSource {
  download(url: string, page: string): Promise<Uint8Array | undefined>;
}
// Turns any picture into a small PNG.
export interface IconPainter {
  paint(image: string): Promise<string | undefined>;
}

// The rule for the icon itself and for every address it leads to. The page
// chooses it, so it must not reach this computer or the home network.
export function allowedIcon(icon: string, page: string) {
  const to = URL.parse(icon),
    from = URL.parse(page);
  if (!to || !from || to.username || to.password) return false;
  if (to.origin === from.origin) return /^https?:$/.test(to.protocol);
  return to.protocol === "https:" && !localHost(to.hostname);
}
// What a page says about itself: it may be anything.
export function iconList(found: unknown): string[] {
  return Array.isArray(found)
    ? found.filter((icon) => typeof icon === "string").slice(0, 20)
    : [];
}
// At most as many as a page needs in practice.
export function iconChoices(page: string, icons: string[]) {
  return [...new Set(icons)]
    .filter((icon) =>
      /^data:/i.test(icon)
        ? /^data:image\//i.test(icon) && icon.length <= 700000
        : allowedIcon(icon, page),
    )
    .slice(0, 6);
}
function fromAddress(icon: string) {
  const [, encoded, body] = /^data:[^,]*?(;base64)?,(.*)$/is.exec(icon) ?? [];
  if (body === undefined) return;
  return new Uint8Array(
    Buffer.from(
      encoded ? body : decodeURIComponent(body),
      encoded ? "base64" : "utf8",
    ),
  );
}
// May be shown and kept as it is.
const light = ({ type, width, height, bytes }: Picture) =>
  !["gif", "svg+xml"].includes(type) &&
  bytes.length <= 32768 &&
  Math.max(width, height) <= 512;

// Never asks a favicon service: it would learn every site the user opens.
export class IconFinder implements SiteIcons {
  private known = new Map<string, string>();
  constructor(
    private readonly source: IconSource,
    private readonly painter: IconPainter,
  ) {}
  async find(page: string, icons: string[]) {
    const choices = iconChoices(page, icons),
      key = choices.join("\n");
    const image = this.known.get(key) ?? (await this.search(page, choices));
    if (!image) return;
    this.known.set(key, image);
    if (this.known.size > 100)
      this.known.delete(this.known.keys().next().value!);
    return image;
  }
  private async search(page: string, choices: string[]) {
    let heavy = "",
      small = "",
      side = 0;
    for (const icon of choices) {
      const picture = await this.read(icon, page);
      if (!picture) continue;
      const image =
        "data:image/" +
        picture.type +
        ";base64," +
        Buffer.from(picture.bytes).toString("base64");
      if (!light(picture)) heavy ||= image;
      else if (picture.width >= 32) return image;
      else if (picture.width > side) [small, side] = [image, picture.width];
    }
    // Sixteen points look blurred on the strip, but are better than nothing.
    return (heavy && (await this.painter.paint(heavy))) || small || undefined;
  }
  private async read(icon: string, page: string) {
    try {
      const bytes = /^data:/i.test(icon)
        ? fromAddress(icon)
        : await this.source.download(icon, page);
      return bytes && recognise(bytes);
    } catch {
      return undefined;
    }
  }
}
