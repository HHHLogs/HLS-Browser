import { getPriority, setPriority } from "node:os";

// What is needed from the operating system. Zero is the normal priority of a
// process, a larger number is a lower priority.
export interface ProcessPriority {
  get(pid: number): number;
  set(pid: number, value: number): void;
}
export interface PageProcess {
  // Zero when the page has no process any more.
  pid(): number;
  // Whether the person looks at a page of this process.
  shown(pid: number): boolean;
}
export interface Attention {
  during<T>(page: PageProcess, work: () => Promise<T>): Promise<T>;
}

// Windows gives a hidden page the lowest priority. While other programs keep
// the processor busy, its answer may take many seconds, and a quiet page looks
// busy. The page is raised for one short question and notices nothing.
export class PageAttention implements Attention {
  private raised = new Map<number, { users: number; before: number }>();
  constructor(
    private system: ProcessPriority = { get: getPriority, set: setPriority },
  ) {}
  async during<T>(page: PageProcess, work: () => Promise<T>) {
    const pid = page.pid(),
      held = this.raise(pid);
    try {
      return await work();
    } finally {
      if (held) this.release(pid, page);
    }
  }
  private raise(pid: number) {
    const known = this.raised.get(pid);
    if (known) {
      known.users++;
      return true;
    }
    // Zero would mean the browser itself.
    if (!pid) return false;
    try {
      const before = this.system.get(pid);
      if (before <= 0) return false;
      this.system.set(pid, 0);
      this.raised.set(pid, { users: 1, before });
      return true;
    } catch {
      // The process has just ended or Windows refused. Ask at any priority.
      return false;
    }
  }
  private release(pid: number, page: PageProcess) {
    const known = this.raised.get(pid)!;
    if (--known.users) return;
    this.raised.delete(pid);
    try {
      // Windows may already have given this number to another program.
      if (page.pid() !== pid || page.shown(pid)) return;
      this.system.set(pid, known.before);
    } catch {
      // Chromium sets the priority again when the page is shown or hidden.
    }
  }
}
