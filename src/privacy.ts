import type { SavedSpace } from "./tabs";
import { web } from "./navigation";

// Exclude callback URLs rather than replaying a URL with altered semantics.
export function restorable(value: string, history: boolean) {
  if (!value) return true;
  if (!web(value) || value.length > 8192) return false;
  const url = new URL(value);
  if (!history && (url.search || url.hash)) return false;
  return ![
    ...url.searchParams.keys(),
    ...new URLSearchParams(url.hash.slice(1)).keys(),
    ...new URLSearchParams(url.hash.split("?")[1] || "").keys(),
  ].some((k) =>
    /^(code|session(_?id)?|token|access_token|refresh_token|id_token|password|api_key|signature|sig|auth|ticket)$/i.test(
      k,
    ),
  );
}
export function sessionSnapshot(windows: SavedSpace[], history: boolean) {
  return windows.map(({ urls, index, options }) => {
    const safe = urls.map((url) => (restorable(url, history) ? url : ""));
    return {
      urls: safe,
      index,
      ...(options
        ? {
            options: options.map((option, i) =>
              safe[i] || !urls[i]
                ? option
                : {
                    page: "home" as const,
                    muted: false,
                    pinned: false,
                    group: "",
                  },
            ),
          }
        : {}),
    };
  });
}
