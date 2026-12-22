import { web } from "./navigation";

// Electron has no popup blocker and does not pass the user's activation to
// setWindowOpenHandler. Remember the last real input the way Chromium does.
export interface GestureLog {
  input(type: string, now?: number): void;
  recent(now?: number): boolean;
  take(now?: number): boolean;
}
const activation = 5000;
const starts = new Set([
  "mouseDown",
  "keyDown",
  "rawKeyDown",
  "gestureTap",
  "touchStart",
]);
export class UserGesture implements GestureLog {
  private at = -Infinity;
  private spent = true;
  input(type: string, now = Date.now()) {
    if (starts.has(type)) this.spent = false;
    // A long press counts from its release.
    else if (type !== "mouseUp" || this.spent) return;
    this.at = now;
  }
  recent(now = Date.now()) {
    return now - this.at <= activation;
  }
  // One new page per gesture, so one click cannot open twenty tabs.
  take(now = Date.now()) {
    if (this.spent || !this.recent(now)) return false;
    this.spent = true;
    return true;
  }
}

type Page = Pick<Electron.WebContents, "setWindowOpenHandler"> & {
  on(event: string, listener: (event: any, input: any) => void): unknown;
};
export function guardPopups(
  page: Page,
  open: (url: string, background: boolean) => void,
  blocked: (url: string) => void,
) {
  const gesture = new UserGesture();
  // input-event misses cross-site frames; the other two cover them.
  for (const name of [
    "input-event",
    "before-mouse-event",
    "before-input-event",
  ])
    page.on(name, (_, input) => gesture.input(input.type));
  let reported = false;
  page.on("did-start-navigation", (e) => {
    if (e.isMainFrame && !e.isSameDocument) reported = false;
  });
  page.setWindowOpenHandler(({ url, disposition }) => {
    if (web(url)) {
      if (gesture.take()) open(url, disposition === "background-tab");
      else if (!reported) {
        reported = true;
        blocked(url);
      }
    }
    return { action: "deny" };
  });
  return gesture;
}
