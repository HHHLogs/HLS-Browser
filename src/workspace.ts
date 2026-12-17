export class Workspace<T extends { id: number; url: string }> {
  items: T[] = [];
  active!: T;
  move(id: number, target: number) {
    const i = this.items.findIndex((t) => t.id === id),
      j = this.items.findIndex((t) => t.id === target);
    if (i >= 0 && j >= 0) this.items.splice(j, 0, ...this.items.splice(i, 1));
  }
  snapshot() {
    return {
      urls: this.items.map((t) => t.url),
      index: this.items.indexOf(this.active),
    };
  }
}
