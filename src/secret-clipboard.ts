import { createHash } from "node:crypto";
import type { Clipboard, ClipboardItem } from "electron";

type Board = Pick<Clipboard, "write" | "readText" | "clear">;
type Item = new (
  parts: ConstructorParameters<typeof ClipboardItem>[0],
) => ClipboardItem;
const raw = (name: string) =>
  `electron application/osclipboard;format="${name}"`;
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// Windows keeps every copied text in its history (Win+V) and may send it to the
// user's other devices. These marks, defined by Microsoft for password
// managers, keep a secret out of both.
export function secretParts(text: string) {
  const no = () => new Blob([new Uint8Array(4)]);
  return {
    "text/plain": text,
    [raw("ExcludeClipboardContentFromMonitorProcessing")]: no(),
    [raw("CanIncludeInClipboardHistory")]: no(),
    [raw("CanUploadToCloudClipboard")]: no(),
  };
}

// Holds a digest instead of the secret, and never erases what was copied later.
export class SecretClipboard {
  private timer?: NodeJS.Timeout;
  private expected = "";
  constructor(
    private readonly board: Board,
    private readonly Item: Item,
    private readonly lifetime = 30000,
  ) {}
  async copy(secret: string) {
    await this.board.write([new this.Item(secretParts(secret))]);
    this.expected = digest(secret);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.clear(), this.lifetime);
    this.timer.unref();
  }
  // Also on exit: a closed browser can no longer clean up after itself.
  async clear() {
    clearTimeout(this.timer);
    const expected = this.expected;
    this.expected = "";
    if (!expected) return;
    try {
      if (digest(await this.board.readText()) === expected) this.board.clear();
    } catch {
      // Another program holds the clipboard.
    }
  }
}
