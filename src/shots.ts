import type { BrowserWindow } from "electron";
import type { Tabs } from "./tabs";
import type { Shot } from "./tool-desk";

// Pictures stay in memory while a tool or the sleep screen covers the page. A
// page that does not answer in time is simply left without a picture.
async function within<T>(work: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } catch {
    return;
  } finally {
    clearTimeout(timer);
  }
}
const jpeg = (image: Electron.NativeImage, quality: number) =>
  "data:image/jpeg;base64," + image.toJPEG(quality).toString("base64");

export async function pageShot(
  win: BrowserWindow,
  tabs: Tabs,
): Promise<Shot | undefined> {
  const view = tabs.active.view;
  if (!view || tabs.active.error || !view.getVisible()) return;
  const frame = await within(view.webContents.capturePage(), 600);
  if (
    !frame ||
    frame.isEmpty() ||
    view !== tabs.active.view ||
    win.isDestroyed()
  )
    return;
  const [w, h] = win.getContentSize(),
    b = view.getBounds();
  const image = frame.resize({
    width: Math.min(frame.getSize().width, 1200),
    quality: "good",
  });
  return {
    image: jpeg(image, 78),
    x: b.x / w,
    y: b.y / h,
    width: b.width / w,
    height: b.height / h,
  };
}
export async function windowShot(win: BrowserWindow) {
  const frame = await within(win.capturePage(), 800);
  if (!frame || frame.isEmpty()) return;
  return jpeg(
    frame.resize({ width: Math.min(1600, frame.getSize().width) }),
    83,
  );
}
