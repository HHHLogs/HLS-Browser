import { web } from "./navigation";
export const permissions = ["notifications", "media", "geolocation"];
// Our own switches, kept with the site's permissions and reset with them.
export const exemptions = ["localPrograms", "unshielded", "undisguised"];
// These two change what the site is shown, not what it may do.
export const harmlessKeys = ["unshielded", "undisguised"];
export function allowed(
  grants: Record<string, string[]>,
  url: string,
  permission: string,
  top?: string,
) {
  if (!web(url) || !url.startsWith("https:") || !top || !web(top)) return false;
  const origin = new URL(url).origin;
  return (
    new URL(top).origin === origin &&
    permissions.includes(permission) &&
    !!grants[origin]?.includes(permission)
  );
}

// A one-shot prompt is only offered to the active, top-level secure document.
// Plain local loopback is a Chromium trustworthy origin used by offline apps.
export function fullscreenOrigin(request: string, top: string, main: boolean) {
  if (!main || !web(request) || !web(top)) return "";
  const url = new URL(request);
  if (url.origin !== new URL(top).origin) return "";
  return url.protocol === "https:" ||
    ["127.0.0.1", "[::1]", "localhost"].includes(url.hostname)
    ? url.origin
    : "";
}

// "Copy" buttons. Writing plain content is allowed to the focused page right
// after a click, as in other browsers. Reading the clipboard never is.
export function sanitizedClipboard(
  permission: string,
  request: string,
  main: boolean,
  page:
    | Pick<Electron.WebContents, "getURL" | "isFocused" | "isDestroyed">
    | null
    | undefined,
  gesture: { recent(): boolean } | null | undefined,
) {
  if (permission !== "clipboard-sanitized-write" || !main) return false;
  if (!page || page.isDestroyed() || !page.isFocused()) return false;
  const top = page.getURL();
  return (
    !!web(request) &&
    !!web(top) &&
    new URL(request).origin === new URL(top).origin &&
    !!gesture?.recent()
  );
}
