import type { IconPainter } from "./site-icons";

// The page of the shell draws the picture on a canvas. Decoding a picture from
// the internet in the main process would give a site too much.
export class ShellPainter implements IconPainter {
  private sequence = 0;
  private waiting = new Map<number, (image?: string) => void>();
  constructor(
    private readonly send: (id: number, image: string) => void,
    private readonly later: (run: () => void) => void,
  ) {}
  paint(image: string) {
    const id = ++this.sequence;
    return new Promise<string | undefined>((resolve) => {
      this.waiting.set(id, resolve);
      this.later(() => this.answer(id, undefined));
      this.send(id, image);
    });
  }
  answer(id: unknown, image: unknown) {
    const resolve = this.waiting.get(id as number);
    this.waiting.delete(id as number);
    resolve?.(
      typeof image === "string" &&
        image.length <= 44000 &&
        /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(image)
        ? image
        : undefined,
    );
  }
}
