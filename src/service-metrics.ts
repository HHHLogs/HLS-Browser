import type {
  Session,
  WebContents,
  OnCompletedListenerDetails,
  OnErrorOccurredListenerDetails,
} from "electron";
import { category, serviceFor, type Service } from "./connect";

// Runs in an isolated Chromium world on YouTube only. Use capture so a video
// replaced during a same-document navigation doesn't need a MutationObserver.
export function observePlayback() {
  const scope = globalThis as typeof globalThis & {
    hlsPlayback?: () => object;
  };
  if (scope.hlsPlayback) return;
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
    document.addEventListener(event, handle, true);
  // Chromium masks cross-origin sizes unless Timing-Allow-Origin permits them.
  new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries() as PerformanceResourceTiming[]) {
      if (
        !entry.transferSize ||
        !entry.encodedBodySize ||
        entry.responseEnd <= entry.responseStart
      )
        continue;
      const host = URL.parse(entry.name)?.hostname;
      if (host?.endsWith(".googlevideo.com")) {
        bytes += entry.encodedBodySize;
        duration += entry.responseEnd - entry.responseStart;
      }
    }
  }).observe({ type: "resource", buffered: true });
  scope.hlsPlayback = () => {
    const v = video?.isConnected ? video : document.querySelector("video");
    if (!v) return {};
    const quality = v.getVideoPlaybackQuality?.();
    const activeMs =
      playTime + (playing === undefined ? 0 : performance.now() - playing);
    return {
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
const playbackCode =
  'if (["www.youtube.com","youtube.com","m.youtube.com"].includes(location.hostname) && location.protocol==="https:") (' +
  observePlayback.toString() +
  ")()";
const timingCode = `(()=>{
 const n=performance.getEntriesByType("navigation")[0];
 const ms=value=>value>0?Math.round(value):undefined;
 return {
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
  constructor(private session: Session) {
    // Never replace the AdBlock onBeforeRequest handler.
    const filter = {
      urls: [
        "https://*.youtube.com/*",
        "https://*.googlevideo.com/*",
        "https://*.telegram.org/*",
        "wss://*.telegram.org/*",
      ],
    };
    session.webRequest.onErrorOccurred(filter, (d) => this.record(d));
    session.webRequest.onCompleted(filter, (d) => this.record(d));
  }
  private record(
    d: OnCompletedListenerDetails | OnErrorOccurredListenerDetails,
  ) {
    const item = d.webContentsId && this.samples.get(d.webContentsId);
    if (!item) return;
    const socket = d.resourceType === "webSocket";
    const status = "statusCode" in d ? d.statusCode : undefined;
    if (status === undefined || status >= 400) {
      if (status === undefined) {
        if (
          d.error === "net::ERR_ABORTED" ||
          d.error === "net::ERR_BLOCKED_BY_CLIENT"
        )
          return;
        item.errors++;
        item.issue = category(d.error);
        item.interruptedAt ??= Date.now();
      } else {
        item.httpErrors++;
        item.lastStatus = status;
      }
      if (socket) {
        item.wsErrors++;
        item.socketInterruptedAt ??= Date.now();
      }
    } else if (!d.fromCache) {
      const now = Date.now();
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
    const reset = (url: string) => {
      const service = serviceFor(url);
      if (service) this.samples.set(id, sample(service));
      else this.samples.delete(id);
    };
    page.on("did-start-navigation", (e) => {
      if (e.isMainFrame && !e.isSameDocument) reset(e.url);
    });
    page.on("did-navigate", (_, url) => {
      if (this.samples.get(id)?.service !== serviceFor(url)) reset(url);
    });
    page.on("dom-ready", () => {
      if (serviceFor(page.getURL()) === "youtube")
        void page
          .executeJavaScriptInIsolatedWorld(world, [{ code: playbackCode }])
          .catch(() => {});
    });
    page.once("destroyed", () => this.samples.delete(id));
  }
  async read(page: WebContents) {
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
    if (!metrics || this.samples.get(id) !== s) return;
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
    this.samples.clear();
    this.session.webRequest.onErrorOccurred(null);
    this.session.webRequest.onCompleted(null);
  }
}
