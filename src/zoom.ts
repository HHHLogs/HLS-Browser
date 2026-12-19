import { web } from "./navigation";
import type { Profile } from "./settings";

export function zoomFor(profile: Profile, url: string) {
  return (
    (web(url) && profile.siteZoom[new URL(url).origin]) || profile.settings.zoom
  );
}
export function changeZoom(
  profile: Profile,
  url: string,
  action: "in" | "out" | "reset",
) {
  if (!web(url)) return;
  const origin = new URL(url).origin;
  const percent = Math.max(
    50,
    Math.min(300, zoomFor(profile, url) + (action === "in" ? 10 : -10)),
  );
  delete profile.siteZoom[origin];
  if (action !== "reset" && percent !== profile.settings.zoom)
    profile.siteZoom[origin] = percent;
  const origins = Object.keys(profile.siteZoom);
  if (origins.length > 300) delete profile.siteZoom[origins[0]];
}
