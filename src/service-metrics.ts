import { adapters } from "./services";
import type {
  Session,
  WebContents,
  OnCompletedListenerDetails,
  OnErrorOccurredListenerDetails,
} from "electron";
import { category, serviceFor, type Service } from "./connect";

// Runs in an isolated Chromium world on YouTube only. Use capture so a video
// replaced during a same-document navigation doesn't need a MutationObserver.
export function observePlayback(turbo = false) {
  const scope = globalThis as typeof globalThis & {
    hlsPlayback?: () => object;
    hlsStop?: () => void;
  };
  scope.hlsStop?.();
  const controller = new AbortController();
  let latestMbps: number | undefined;
  let video: HTMLVideoElement | undefined;
  let start: number | undefined,
    first: number | undefined,
    stall: number | undefined;
  let stops = 0,
    buffered = 0,
    bytes = 0,
    duration = 0;
  let playing: number | undefined,
    playTime = 0;
  const pausePlayback = (now: number) => {
    if (playing !== undefined) playTime += now - playing;
    playing = undefined;
  };
  const reset = (target: HTMLVideoElement) => {
    video = target;
    start = first = stall = playing = undefined;
    playTime = 0;
    latestMbps = undefined;
    stops = buffered = bytes = duration = 0;
  };
  const finish = (time: number) => {
    if (stall !== undefined) buffered += time - stall;
    stall = undefined;
  };
  const handle = (e: Event) => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    const now = performance.now();
    if (e.type === "emptied" && video === v) reset(v);
    if (e.type === "play" || e.type === "playing") {
      if (v !== video) reset(v);
      if (e.type === "play") start ??= now;
      else {
        if (first === undefined && start !== undefined) first = now - start;
        finish(now);
        playing ??= now;
      }
    }
    if (v !== video) return;
    if (
      e.type === "waiting" &&
      !v.seeking &&
      !v.paused &&
      first !== undefined &&
      stall === undefined
    ) {
      pausePlayback(now);
      stall = now;
      stops++;
    }
    if (["pause", "ended", "seeking", "error"].includes(e.type)) {
      finish(now);
      pausePlayback(now);
    }
  };
  for (const event of [
    "play",
    "playing",
    "waiting",
    "seeking",
    "pause",
    "ended",
    "emptied",
    "error",
  ])
    document.addEventListener(event, handle, {
      capture: true,
      signal: controller.signal,
    });
  // Chromium masks cross-origin sizes unless Timing-Allow-Origin permits them.
  const observer = turbo
    ? undefined
    : new PerformanceObserver((entries) => {
        for (const entry of entries.getEntries() as PerformanceResourceTiming[]) {
          if (
            !entry.transferSize ||
            !entry.encodedBodySize ||
            entry.responseEnd <= entry.responseStart
          )
            continue;
          const host = URL.parse(entry.name)?.hostname;
          if (host?.endsWith(".googlevideo.com")) {
            if (
              entry.encodedBodySize >= 65536 &&
              entry.responseEnd - entry.responseStart >= 100
            )
              latestMbps =
                Math.round(
                  (entry.encodedBodySize * 0.08) /
                    (entry.responseEnd - entry.responseStart),
                ) / 10;
            bytes += entry.encodedBodySize;
            duration += entry.responseEnd - entry.responseStart;
          }
        }
      });
  observer?.observe({ type: "resource" });
  scope.hlsStop = () => {
    controller.abort();
    observer?.disconnect();
    delete scope.hlsPlayback;
    delete scope.hlsStop;
  };
  const current = document.querySelector("video");
  if (current && !current.paused && !current.ended) {
    video = current;
    if (current.readyState >= 3) playing = performance.now();
  }
  scope.hlsPlayback = () => {
    const v = video?.isConnected ? video : document.querySelector("video");
    if (!v) return {};
    const quality = v.getVideoPlaybackQuality?.();
    const activeMs =
      playTime + (playing === undefined ? 0 : performance.now() - playing);
    const waitingMs = stall === undefined ? 0 : performance.now() - stall;
    const startupMs =
      start === undefined || first !== undefined
        ? 0
        : performance.now() - start;
    let ahead = 0;
    const ranges = v.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= v.currentTime && ranges.end(i) >= v.currentTime) {
        ahead = Math.round((ranges.end(i) - v.currentTime) * 10) / 10;
        break;
      }
    }
    const source = Array.from(v.querySelectorAll("source")).find(
      (x) => x.src === v.currentSrc,
    );
    const codec = source?.type.match(
      /codecs=["']?(av01|avc1|vp09|vp9|hvc1|hev1)\b/i,
    )?.[1];
    return {
      player: true,
      waitingMs: Math.round(Math.max(waitingMs, startupMs)),
      latestMbps,
      codec,
      ready: v.readyState,
      ahead,
      paused: v.paused,
      stalling: stall !== undefined,
      activeMs: Math.round(activeMs),
      playing: playing !== undefined && !v.paused && !v.ended,
      width: v.videoWidth,
      height: v.videoHeight,
      firstMs: first === undefined ? undefined : Math.round(first),
      stops,
      stallsPerMinute:
        activeMs >= 10000
          ? Math.round((stops * 600000) / activeMs) / 10
          : undefined,
      stallMs: Math.round(
        buffered + (stall === undefined ? 0 : performance.now() - stall),
      ),
      dropped: quality?.droppedVideoFrames,
      frames: quality?.totalVideoFrames,
      mediaError: v.error?.code,
      mbps:
        duration >= 100 && bytes >= 65536
          ? Math.round((bytes * 8) / duration / 100) / 10
          : undefined,
    };
  };
}

const world = 1208;
const playbackCode = (turbo: boolean) =>
  "if (" +
  JSON.stringify(adapters.youtube.pages) +
  '.includes(location.hostname) && !location.port && location.protocol==="https:") (' +
  observePlayback.toString() +
  ")(" +
  turbo +
  ")";
const timingCode = String.raw`(()=>{
 const n=performance.getEntriesByType("navigation")[0];
 const ms=value=>value>0?Math.round(value):undefined;
 return {
   protocol:/^(http\/1\.[01]|h2|h3(-[0-9]+)?)$/.test(n?.nextHopProtocol)?n.nextHopProtocol:undefined,
   connectionMs:n&&ms(n.connectEnd-n.connectStart),
   tlsMs:n?.secureConnectionStart?ms(n.connectEnd-n.secureConnectionStart):undefined,
   headersMs:n&&ms(n.responseStart-n.requestStart),loadMs:n&&ms(n.loadEventEnd),
   ...globalThis.hlsPlayback?.()
 };
})()`;

type Sample = ReturnType<typeof sample>;
function sample(service: Service) {
  return {
    service,
    since: Date.now(),
    errors: 0,
    httpErrors: 0,
    documentStatus: undefined as number | undefined,
    mediaFailed: 0,
    mediaBlocked: 0,
    mediaDelivered: 0,
    wsOpened: 0,
    wsErrors: 0,
    issue: undefined as ReturnType<typeof category> | undefined,
    lastStatus: undefined as number | undefined,
    interruptedAt: undefined as number | undefined,
    recoveredMs: undefined as number | undefined,
    wsRecoveryMs: undefined as number | undefined,
    socketInterruptedAt: undefined as number | undefined,
  };
}
export class ServiceMetrics {
  private samples = new Map<number, Sample>();
  private pages = new Map<number, WebContents>();
  private enabled = true;
  private video = false;
  private turbo = false;
  private revision = 0;
  private observe(page: WebContents) {
    if (page.isDestroyed() || serviceFor(page.getURL()) !== "youtube") return;
    void page
      .executeJavaScriptInIsolatedWorld(world, [
        {
          code:
            this.enabled && this.video
              ? playbackCode(this.turbo)
              : "globalThis.hlsStop?.()",
        },
      ])
      .catch(() => {});
  }
  configure(enabled: boolean, video: boolean, turbo: boolean) {
    if (
      this.enabled === enabled &&
      this.video === video &&
      this.turbo === turbo
    )
      return;
    const previous = this.video && this.enabled;
    this.revision++;
    this.enabled = enabled;
    this.video = video;
    this.turbo = turbo;
    for (const [id, page] of this.pages) {
      if (page.isDestroyed()) continue;
      const service = serviceFor(page.getURL());
      if (enabled && service) {
        if (
          !this.samples.has(id) ||
          (service === "youtube" && previous !== (enabled && video))
        )
          this.samples.set(id, sample(service));
      } else this.samples.delete(id);
      if (previous || (enabled && video)) this.observe(page);
    }
  }
  blocked(id: number | undefined) {
    const item = id && this.samples.get(id);
    if (item && this.video && item.service === "youtube") item.mediaBlocked++;
  }
  constructor(
    private session: Session,
    private failure: (error: ReturnType<typeof category>) => void = () => {},
    finished?: (id: number) => void,
  ) {
    // Never replace the AdBlock onBeforeRequest handler.
    const urls = Object.values(adapters).flatMap((a) => [...a.requests]);
    const filter = { urls: finished ? ["<all_urls>"] : urls };
    const rules = urls.map((pattern) => pattern.split("://*."));
    const record = (
      d: OnCompletedListenerDetails | OnErrorOccurredListenerDetails,
    ) => {
      finished?.(d.id);
      if (!d.webContentsId || !this.samples.has(d.webContentsId)) return;
      const url = URL.parse(d.url);
      if (
        url &&
        rules.some(([scheme, tail]) => {
          const host = tail.slice(0, -2);
          return (
            url.protocol === scheme + ":" &&
            (url.hostname === host || url.hostname.endsWith("." + host))
          );
        })
      )
        this.record(d);
    };
    session.webRequest.onErrorOccurred(filter, record);
    session.webRequest.onCompleted(filter, record);
  }
  private record(
    d: OnCompletedListenerDetails | OnErrorOccurredListenerDetails,
  ) {
    const item = d.webContentsId && this.samples.get(d.webContentsId);
    if (!item) return;
    const media =
      item.service === "youtube" &&
      (d.resourceType === "media" ||
        /^https:\/\/(?:[\w-]+\.)*googlevideo\.com\//i.test(d.url));
    if (media && !this.video) return;
    const socket = d.resourceType === "webSocket";
    const status = "statusCode" in d ? d.statusCode : undefined;
    if (d.resourceType === "mainFrame") item.documentStatus = status;
    if (status === undefined || status >= 400) {
      if (status === undefined) {
        if (
          d.error === "net::ERR_ABORTED" ||
          d.error === "net::ERR_BLOCKED_BY_CLIENT"
        )
          return;
        item.errors++;
        item.issue = category(d.error);
        if (socket || media || d.resourceType === "mainFrame")
          this.failure(item.issue);
        item.interruptedAt ??= Date.now();
      } else {
        item.httpErrors++;
        item.lastStatus = status;
      }
      if (media) item.mediaFailed++;
      if (socket) {
        item.wsErrors++;
        item.socketInterruptedAt ??= Date.now();
      }
    } else if (!d.fromCache) {
      const now = Date.now();
      if (media && status >= 200 && status < 300) item.mediaDelivered++;
      if (socket && status === 101) {
        item.wsOpened++;
        if (item.socketInterruptedAt) {
          item.wsRecoveryMs = now - item.socketInterruptedAt;
          item.socketInterruptedAt = undefined;
        }
      }
      if (item.interruptedAt) {
        item.recoveredMs = now - item.interruptedAt;
        item.interruptedAt = undefined;
      }
    }
  }
  interrupt() {
    for (const item of this.samples.values()) {
      item.interruptedAt ??= Date.now();
      if (item.wsOpened) item.socketInterruptedAt ??= Date.now();
    }
  }
  bind(page: WebContents) {
    const id = page.id;
    this.pages.set(id, page);
    const reset = (url: string) => {
      const service = serviceFor(url);
      if (this.enabled && service) this.samples.set(id, sample(service));
      else this.samples.delete(id);
    };
    page.on("did-start-navigation", (e) => {
      if (e.isMainFrame && !e.isSameDocument) reset(e.url);
    });
    page.on("did-navigate", (_, url) => {
      if (this.samples.get(id)?.service !== serviceFor(url)) reset(url);
    });
    page.on("dom-ready", () => {
      if (this.enabled && this.video) this.observe(page);
    });
    page.once("destroyed", () => {
      this.pages.delete(id);
      this.samples.delete(id);
    });
  }
  async read(page: WebContents) {
    if (!this.enabled || page.isDestroyed?.()) return;
    const revision = this.revision;
    const id = page.id,
      s = this.samples.get(id);
    if (
      !s ||
      serviceFor(page.getURL()) !== s.service ||
      page.isCrashed() ||
      page.isLoadingMainFrame()
    )
      return;
    // A hung or frozen renderer must not delay another tab indefinitely.
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), 1500);
    });
    const metrics = await Promise.race([
      deadline,
      page
        .executeJavaScriptInIsolatedWorld(world, [{ code: timingCode }])
        .catch(() => undefined),
    ]);
    clearTimeout(timer);
    if (revision !== this.revision || !metrics || this.samples.get(id) !== s)
      return;
    if (
      this.video &&
      s.service === "youtube" &&
      metrics.waitingMs >= 8000 &&
      metrics.ahead < 1 &&
      !metrics.paused &&
      !metrics.mediaError
    ) {
      this.failure("timeout");
    }
    const {
      service,
      since,
      errors,
      httpErrors,
      lastStatus,
      issue,
      wsOpened,
      wsErrors,
      wsRecoveryMs,
      recoveredMs,
      interruptedAt,
    } = s;
    return {
      service,
      measuredAt: Date.now(),
      documentStatus: s.documentStatus,
      mediaFailed: s.mediaFailed,
      mediaBlocked: s.mediaBlocked,
      mediaDelivered: s.mediaDelivered,
      seconds: Math.round((Date.now() - since) / 1000),
      errors,
      httpErrors,
      lastStatus,
      issue,
      wsOpened,
      wsErrors,
      wsRecoveryMs,
      recoveredMs,
      waiting: !!interruptedAt,
      ...metrics,
    };
  }
  dispose() {
    this.configure(false, false, false);
    this.pages.clear();
    this.samples.clear();
    this.session.webRequest.onErrorOccurred(null);
    this.session.webRequest.onCompleted(null);
  }
}
