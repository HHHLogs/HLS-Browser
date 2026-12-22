import type { WebContents } from "electron";
export const inactiveMs = 30 * 60 * 1000;

export function eligiblePage(page: WebContents, url: string) {
  return (
    !page.isDestroyed() &&
    !page.isCrashed() &&
    !page.isLoading() &&
    !page.isCurrentlyAudible() &&
    !page.isBeingCaptured() &&
    !page.isDevToolsOpened() &&
    page.getURL() === url &&
    page.navigationHistory.length() === 1
  );
}

// Conservative and opt-in. Never extract field contents or execute page scripts.
export async function idleDocument(page: WebContents) {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), 1000);
    });
    return (
      (await Promise.race([
        timeout,
        page.executeJavaScriptInIsolatedWorld(1211, [
          {
            code: `document.readyState==="complete" && !navigator.userActivation.hasBeenActive &&
       !document.querySelector("form,textarea,[contenteditable],input:not([type=hidden]),audio,video,iframe,object,embed,canvas")`,
          },
        ]),
      ])) === true
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
