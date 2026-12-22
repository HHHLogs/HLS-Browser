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

// Sites keep a login not only in cookies. The HTTP cache has its own button.
export async function clearSitesData(
  session: Pick<Session, "clearData" | "clearStorageData" | "clearAuthCache">,
) {
  await session.clearData({
    dataTypes: [
      "backgroundFetch",
      "cookies",
      "fileSystems",
      "indexedDB",
      "localStorage",
      "serviceWorkers",
      "webSQL",
    ],
  });
  await session.clearStorageData({ storages: ["cachestorage"] });
  await session.clearAuthCache();
}
