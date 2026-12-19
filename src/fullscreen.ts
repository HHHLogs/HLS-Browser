import type { BrowserWindow, WebContents } from "electron";
import type { Tabs } from "./tabs";
import { web } from "./navigation";

// F11 is a browser command. HTML fullscreen is a request from a particular
// document. Leaving the OS window mode alone does not exit the latter.
export class Fullscreen {
  private stage?: { space: Tabs; page: WebContents; html: boolean };
  private timer?: NodeJS.Timeout;
  constructor(
    private win: BrowserWindow,
    private hint: (origin: string) => void,
  ) {
    win.on("leave-full-screen", () => this.stop(false));
    win.on("closed", () => clearTimeout(this.timer));
  }
  get active() {
    return !!this.stage;
  }
  bind(page: WebContents, current: () => Tabs) {
    page.on("enter-html-full-screen", () => {
      const space = current();
      if (space.current === page && !space.covered && web(page.getURL())) {
        this.start(space, page, true);
      } else {
        this.exitDocument(page);
        if (!this.win.isDestroyed()) this.win.setFullScreen(false);
      }
    });
    page.on("leave-html-full-screen", () => {
      if (this.stage?.page === page) this.stop(false);
    });
    page.on("did-start-navigation", (e) => {
      if (e.isMainFrame && !e.isSameDocument && this.stage?.page === page)
        this.stop();
    });
    const removed = () => {
      if (this.stage?.page === page) this.stop();
    };
    page.on("render-process-gone", removed);
    page.on("destroyed", removed);
  }
  toggle(space: Tabs) {
    if (this.stage) return this.stop();
    if (this.win.isFullScreen()) return this.win.setFullScreen(false);
    const page = space.current;
    this.win.setFullScreen(true);
    if (page && !space.active.error && !space.covered && web(page.getURL()))
      this.start(space, page, false);
  }
  check(space: Tabs) {
    if (
      this.stage &&
      (this.stage.page !== space.current || space.covered || space.active.error)
    )
      this.stop();
  }
  private start(space: Tabs, page: WebContents, html: boolean) {
    clearTimeout(this.timer);
    this.stage = { space, page, html };
    space.fullscreenInset = 36;
    space.layout();
    this.hint(new URL(page.getURL()).origin);
    page.focus();
    this.timer = setTimeout(() => {
      if (!this.stage || this.win.isDestroyed()) return;
      space.fullscreenInset = 0;
      space.layout();
    }, 2600);
  }
  private exitDocument(page: WebContents) {
    if (page.isDestroyed() || page.isCrashed()) return;
    // Fixed script in an isolated DOM world. No web data is passed to the shell.
    void page
      .executeJavaScriptInIsolatedWorld(1002, [
        {
          code: "if(document.fullscreenElement) void document.exitFullscreen().catch(()=>{});",
        },
      ])
      .catch(() => {});
  }
  stop(exitWindow = true) {
    const stage = this.stage;
    if (!stage) return;
    this.stage = undefined;
    clearTimeout(this.timer);
    stage.space.fullscreenInset = undefined;
    if (this.win.isDestroyed()) return;
    if (stage.html) this.exitDocument(stage.page);
    if (exitWindow && this.win.isFullScreen()) this.win.setFullScreen(false);
    stage.space.layout();
    this.hint("");
  }
}
