import type { Session } from "electron";
import { web } from "./navigation";

export async function clearSiteData(session: Session, origin: string) {
  if (!web(origin) || new URL(origin).origin !== origin)
    throw Error("Invalid site");
  // Chromium scopes cookies to the registrable domain. Keep other storage
  // scoped to this origin, including its embedded instances on other pages.
  await session.clearData({
    origins: [origin],
    originMatchingMode: "origin-in-all-contexts",
    dataTypes: [
      "backgroundFetch",
      "cache",
      "cookies",
      "fileSystems",
      "indexedDB",
      "localStorage",
      "serviceWorkers",
      "webSQL",
    ],
  });
}
