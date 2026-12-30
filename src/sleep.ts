import type { WebContents } from "electron";
import { harmlessKeys } from "./permissions";
import type { Context } from "./sessions";

export function excluded(host: string, list: string) {
  return list
    .split(",")
    .some((item) => item && (host === item || host.endsWith("." + item)));
}
export function due(since: number, minutes: number, now = Date.now()) {
  return now - since >= minutes * 60000;
}
// Inspect flags only. No form contents or media URLs cross this boundary.
// Unknown embedded documents, editors and active locks are protected.
// A quiet same-origin frame (for instance a blank widget) need not keep
// a whole page awake. Stop on opaque or cross-origin frames, deep nesting,
// live documents and edits. Inspect inside the isolated world only.
const probe = `(async () => {
  const documents=[document];
  for (const doc of documents) {
    if (doc.readyState!=="complete" || doc.designMode==="on" ||
        doc.pictureInPictureElement ||
        doc.querySelector('object,embed,[contenteditable]:not([contenteditable=false]),[aria-busy=true]')) return true;
    for (const frame of doc.querySelectorAll("iframe,frame")) {
      const child=frame.contentDocument;
      if (!child || documents.length>=16) return true;
      documents.push(child);
    }
    for (const media of doc.querySelectorAll("video,audio"))
      if ((!media.paused&&!media.ended) || media.srcObject?.active) return true;
    for (const field of doc.querySelectorAll("input,textarea,select")) {
      if (field.localName==="select") {
        if (field.multiple || field.querySelector("option[selected]")) {
          for(const option of field.options)
            if (option.selected!==option.defaultSelected) return true;
        } else if (field.selectedIndex>0) return true;
      } else if (field.type!=="hidden" &&
        (field.value!==field.defaultValue || field.checked!==field.defaultChecked ||
         field.files?.length)) return true;
    }
  }
  return !!(navigator.locks && (await navigator.locks.query()).held.length);
})()`;
async function bounded<T>(work: Promise<T>, ms = 1600) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error("timeout")), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
// Limit outstanding Chromium operations during a large window transition.
// Take a snapshot: a tab may be closed or reordered while an IPC is pending.
export async function visitPages<T>(
  items: readonly T[],
  visit: (page: T) => Promise<void>,
) {
  const queue = items.slice().values();
  async function worker() {
    for (const item of queue) await visit(item);
  }
  await Promise.all(Array.from({ length: Math.min(items.length, 4) }, worker));
}
type AutoSleep = "smart" | "background";
export class TabSleep {
  // Exactly one controller owns a confirmed Chromium freeze. Reassigning
  // an automatic freeze never resumes the document or resets its timers.
  private reason?: "deep" | "manual" | AutoSleep;
  get frozen() {
    return this.reason !== undefined;
  }
  get background() {
    return this.reason === "background";
  }
  get smart() {
    return this.reason === "smart";
  }
  get deep() {
    return this.reason === "deep";
  }
  transferTo(next: AutoSleep) {
    if (this.smart || this.background) this.reason = next;
  }
  since = Date.now();
  private owned = false;
  private flight?: Promise<boolean>;
  private thaw?: Promise<void>;
  waitingForIO = false;
  private ticket = 0;
  private playing = false;
  constructor(
    private w: WebContents,
    private ctx: Context,
    private notify: () => void,
  ) {
    w.on("media-started-playing", () => {
      this.playing = true;
      void this.wake();
    });
    w.on("media-paused", () => {
      this.playing = false;
      this.since = Date.now();
    });
    w.on("did-start-navigation", (d) => {
      if (d.isMainFrame && !d.isSameDocument) {
        this.playing = false;
        void this.wake();
      }
    });
    w.debugger.on("detach", () => {
      if (!this.owned) return;
      this.owned = false;
      if (this.frozen && !w.isDestroyed() && !w.isCrashed()) void this.wake();
    });
  }
  private blocked() {
    const { w, ctx } = this;
    if (
      w.isDestroyed() ||
      w.isCrashed() ||
      w.isLoading() ||
      w.isCurrentlyAudible() ||
      w.isBeingCaptured() ||
      this.playing
    )
      return true;
    const url = URL.parse(w.getURL());
    if (
      !url ||
      !["http:", "https:"].includes(url.protocol) ||
      excluded(url.hostname, ctx.profile.settings.sleepExcept) ||
      // A frozen page shows no notifications and loses its link with the
      // signing program. The owner allowed these, so the page stays awake.
      ctx.profile.grants[url.origin]?.some((key) => !harmlessKeys.includes(key))
    )
      return true;
    if (ctx.downloads.protects(w.id)) {
      this.waitingForIO = true;
      return true;
    }
    for (const id of ctx.busyRequests.values())
      if (id === w.id) {
        this.waitingForIO = true;
        return true;
      }
    return w.debugger.isAttached() && !this.owned;
  }
  async protected() {
    if (this.frozen) return false;
    try {
      return (
        this.blocked() ||
        !!(await bounded(
          this.w.executeJavaScriptInIsolatedWorld(1016, [{ code: probe }]),
        ))
      );
    } catch {
      return true;
    }
  }
  private async state(state: "active" | "frozen") {
    const d = this.w.debugger;
    if (!this.owned) {
      if (d.isAttached()) throw Error("debugger busy");
      d.attach();
      this.owned = true;
    }
    await bounded(d.sendCommand("Page.setWebLifecycleState", { state }));
  }
  private detach() {
    if (!this.owned) return;
    this.owned = false;
    if (!this.w.isDestroyed() && this.w.debugger.isAttached())
      this.w.debugger.detach();
  }
  private pausedMedia = false;
  private async media(pause: boolean) {
    if (!pause && !this.pausedMedia) return;
    this.pausedMedia = pause;
    const code = pause
      ? `(()=>{
      const media=[...document.querySelectorAll("video,audio")].filter(m=>!m.paused&&!m.ended);
      globalThis.sleepMedia=media;
      for(const m of media)m.pause();
    })()`
      : `(()=>{
      const media=globalThis.sleepMedia||[];
      delete globalThis.sleepMedia;
      for(const m of media)if(m.isConnected&&m.paused&&!m.ended)m.play().catch(()=>{});
    })()`;
    await bounded(this.w.executeJavaScriptInIsolatedWorld(1016, [{ code }]));
  }
  freeze(
    deep: boolean,
    eligible: () => boolean,
    all = false,
    origin: "manual" | AutoSleep = "manual",
  ): Promise<boolean> {
    const force = deep && all;
    if (this.thaw)
      return this.thaw.then(() => this.freeze(deep, eligible, all, origin));
    if (this.flight) {
      // Deep Sleep may take over while a background probe is finishing.
      if (deep)
        return this.flight.then((): Promise<boolean> =>
          this.freeze(deep, eligible, all),
        );
      return this.flight;
    }
    if (this.frozen) return Promise.resolve(true);
    this.waitingForIO = false;
    const ticket = ++this.ticket;
    this.flight = (async () => {
      try {
        if (
          !eligible() ||
          (!force && (await this.protected())) ||
          ticket !== this.ticket ||
          !eligible() ||
          (!force && this.blocked())
        )
          return false;
        if (force) {
          if (
            this.w.isDestroyed() ||
            this.w.isCrashed() ||
            this.w.debugger.isAttached()
          )
            return false;
          await this.media(true);
          if (ticket !== this.ticket || !eligible()) return false;
        }
        await this.state("frozen");
        if (
          ticket !== this.ticket ||
          !eligible() ||
          (!force && this.blocked())
        ) {
          await this.state("active");
          this.detach();
          return false;
        }
        this.reason = deep ? "deep" : origin;
        this.notify();
        return true;
      } catch {
        if (this.owned) {
          await this.state("active").catch(() => {});
          this.detach();
        }
        return false;
      } finally {
        if (force && !this.frozen) await this.media(false).catch(() => {});
        if (deep || origin !== "background") this.since = Date.now();
      }
    })().finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }
  wake(): Promise<void> {
    if (this.thaw) return this.thaw;
    if (!this.frozen && !this.flight) {
      this.since = Date.now();
      return Promise.resolve();
    }
    this.thaw = this.resume().finally(() => {
      this.thaw = undefined;
    });
    return this.thaw;
  }
  private async resume() {
    this.since = Date.now();
    this.ticket++;
    if (this.flight) await this.flight;
    if (!this.frozen) return;
    try {
      await this.state("active");
    } catch {
      // A debugger can be detached by DevTools. Never reload the page to recover.
      this.detach();
      if (!this.w.isDestroyed() && !this.w.isCrashed())
        try {
          await this.state("active");
        } catch {
          return;
        }
    }
    this.reason = undefined;
    this.detach();
    await this.media(false).catch(() => {});
    this.notify();
  }
}

export type Phase = "Awake" | "FallingAsleep" | "Sleeping" | "WakingUp";
export interface SleepWindow {
  blocked(): boolean;
  protected(): Promise<boolean>;
  prepare(all: boolean): Promise<void>;
  fullyFrozen(): boolean;
  sleepPhase(phase: Phase): void;
  resume(): Promise<void>;
  instant(): boolean;
}
// All windows enter and leave together. A renderer acknowledges the end of
// its own timeline; the watchdog also works for minimized or crashed shells.
export class DeepSleepController {
  phase: Phase = "Awake";
  private checking = false;
  private watchdog?: NodeJS.Timeout;
  private pending = new Set<SleepWindow>();
  constructor(
    private windows: () => SleepWindow[],
    private suspend: (value: boolean) => void,
  ) {}
  get active() {
    return this.phase !== "Awake";
  }
  async enter(confirm: () => Promise<boolean>, full = false) {
    if (this.active || this.checking) return;
    this.checking = true;
    try {
      const all = this.windows();
      if (all.some((w) => w.blocked())) return;
      const risks = await Promise.all(all.map((w) => w.protected()));
      if (risks.some(Boolean) && !(await confirm())) return;
      if (
        this.active ||
        this.windows().some((w) => w.blocked() || !all.includes(w))
      )
        return;
      if (all.some((w) => !this.windows().includes(w))) return;
      this.phase = "FallingAsleep";
      this.suspend(true);
      const results = await Promise.allSettled(all.map((w) => w.prepare(full)));
      if (
        results.some((r) => r.status === "rejected") ||
        (full && all.some((w) => !w.fullyFrozen()))
      ) {
        await this.finish();
        return false;
      }
      if (this.phase === "FallingAsleep") this.broadcast("FallingAsleep", 1100);
    } catch {
      if (this.active) await this.finish();
    } finally {
      this.checking = false;
    }
  }
  private broadcast(phase: Phase, ms: number) {
    clearTimeout(this.watchdog);
    this.phase = phase;
    const windows = this.windows();
    this.pending = new Set(windows.filter((w) => !w.instant()));
    for (const w of windows) w.sleepPhase(phase);
    if (!this.pending.size) this.complete();
    else this.watchdog = setTimeout(() => this.complete(), ms);
  }
  ack(w: SleepWindow, phase: unknown) {
    if (phase === this.phase && this.pending.delete(w) && !this.pending.size)
      this.complete();
  }
  private complete() {
    clearTimeout(this.watchdog);
    this.pending.clear();
    if (this.phase === "FallingAsleep") {
      this.phase = "Sleeping";
      for (const w of this.windows()) w.sleepPhase(this.phase);
    } else if (this.phase === "WakingUp") void this.finish();
  }
  wake() {
    if (this.phase === "Sleeping") this.broadcast("WakingUp", 3400);
  }
  private async finish() {
    clearTimeout(this.watchdog);
    this.pending.clear();
    await Promise.allSettled(this.windows().map((w) => w.resume()));
    this.phase = "Awake";
    this.suspend(false);
    for (const w of this.windows()) w.sleepPhase("Awake");
  }
}
