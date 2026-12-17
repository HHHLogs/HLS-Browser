import { web } from "./navigation";
export const permissions = ["notifications", "media", "geolocation"];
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
