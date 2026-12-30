import type { SavedSpace } from "./tabs";
import { web } from "./navigation";

// Names that carry a key, a login or a one-time code, compared without case and
// punctuation: access_token, accessToken and Access-Token are the same name.
const secret =
  /^(auth|code|sid|sig|otp|totp|jwt|hmac|ticket|assertion|credential|samlrequest|samlresponse|oobcode|authcode|authkey|authorization|codeverifier|xamzcredential|xgoogcredential|awsaccesskeyid)$|(token|secret|password|passwd|pwd|passphrase|signature|apikey|accesskey|secretkey|privatekey|session|sessionid|sessid)$/;
const paging = /^(next|prev|previous)?(page|sync|continuation|cursor)token$/;
function carriesSecret(url: URL, depth = 0): boolean {
  if (/;(jsessionid|phpsessid|sid)=/i.test(url.pathname)) return true;
  const hash = url.hash.slice(1);
  return [
    url.searchParams,
    new URLSearchParams(hash),
    new URLSearchParams(hash.split("?")[1] || ""),
  ].some((params) =>
    [...params].some(([key, value]) => {
      const name = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (secret.test(name) && !paging.test(name)) return true;
      // A return address may carry the key of the page that sent us here.
      return (
        depth < 2 && !!web(value) && carriesSecret(new URL(value), depth + 1)
      );
    }),
  );
}
// Exclude callback URLs rather than replaying a URL with altered semantics.
export function restorable(value: string, history: boolean) {
  if (!value) return true;
  if (!web(value) || value.length > 8192) return false;
  const url = new URL(value);
  if (!history && (url.search || url.hash)) return false;
  return !carriesSecret(url);
}
export function sessionSnapshot(windows: SavedSpace[], history: boolean) {
  return windows.map(({ urls, index, options, folders }) => {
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
      // Names given by the user. They tell nothing about the sites.
      ...(folders ? { folders } : {}),
    };
  });
}
