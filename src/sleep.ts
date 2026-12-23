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
const probe = `(async()=>{
 if(document.pictureInPictureElement||document.querySelector('iframe,frame,object,embed,[contenteditable]:not([contenteditable=false]),[aria-busy=true]'))return true;
 if([...document.querySelectorAll("video,audio")].some(m=>!m.paused&&!m.ended||m.srcObject?.active))return true;
 if([...document.querySelectorAll("input,textarea,select")].some(e=>e instanceof HTMLSelectElement?([ ...e.options ].some(o=>o.defaultSelected)||e.multiple?[...e.options].some(o=>o.selected!==o.defaultSelected):e.selectedIndex>0):e.type!=="hidden"&&(e.value!==e.defaultValue||e.checked!==e.defaultChecked||e.files?.length)))return true;
 if(navigator.locks&&(await navigator.locks.query()).held.length)return true;
 return false;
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
export class TabSleep {
  frozen = false;
  deep = false;
  since = Date.now();
  private owned = false;
  private flight?: Promise<boolean>;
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
      this.playing ||
      ctx.downloads.summary.count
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
    for (const id of ctx.busyRequests.values()) if (id === w.id) return true;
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
  freeze(deep: boolean, eligible: () => boolean, all = false) {
    const force = deep && all;
    if (this.flight) return this.flight;
    if (this.frozen) return Promise.resolve(true);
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
        this.frozen = true;
        this.deep = deep;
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
        this.since = Date.now();
      }
    })().finally(() => {
      this.flight = undefined;
    });
    return this.flight;
  }
  async wake() {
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
    this.frozen = false;
    this.deep = false;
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
