import { BlockList, isIP } from "node:net";

// Everything that is this computer or its home or office network.
const ranges = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
] as const)
  ranges.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 127], // :: and ::1
  ["fc00::", 7],
  ["fe80::", 10],
] as const)
  ranges.addSubnet(address, prefix, "ipv6");

// 192.168.1.1 can be written inside an IPv6 address in two standard ways.
function embedded(address: string) {
  const match = /^(?:::ffff:|64:ff9b::)([\da-f]{1,4}):([\da-f]{1,4})$/i.exec(
    address,
  );
  if (!match) return "";
  const [high, low] = [parseInt(match[1], 16), parseInt(match[2], 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}
function localAddress(value: string) {
  if (isIP(value) === 4) return ranges.check(value, "ipv4");
  const inner = embedded(
    new URL("http://[" + value + "]").hostname.slice(1, -1),
  );
  return inner ? ranges.check(inner, "ipv4") : ranges.check(value, "ipv6");
}
export function localHost(hostname: string) {
  const host = hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^\[|\]$/g, "");
  if (!host) return false;
  if (isIP(host)) return localAddress(host);
  // Names without a dot, and suffixes that never exist on the internet.
  return (
    !host.includes(".") ||
    /\.(localhost|local|lan|internal|home\.arpa)$/.test(host)
  );
}

export type RequestDetails = {
  url: string;
  method: string;
  resourceType: string;
  initiatorOrigin?: string;
  // The address of the page in the tab. Empty for service workers.
  top: string;
};
export interface NetworkGuard {
  blocks(details: RequestDetails): Promise<boolean> | boolean;
}

// Electron does not enforce Chromium's local network permission: without this
// any page could read programs listening on this computer.
export class LocalGuard implements NetworkGuard {
  // Returns the addresses of a name, or nothing when a proxy resolves it.
  constructor(private resolve: (host: string) => Promise<string[]>) {}
  blocks({ url, method, resourceType, initiatorOrigin }: RequestDetails) {
    // The browser itself, for example an address typed by the user.
    if (initiatorOrigin === undefined) return false;
    const from = URL.parse(initiatorOrigin),
      to = URL.parse(url);
    if (!to || from?.protocol === "chrome-extension:") return false;
    if (from && localHost(from.hostname)) return false;
    const opening = resourceType === "mainFrame";
    if (localHost(to.hostname)) return !opening || method !== "GET";
    // DNS rebinding: a public name that starts pointing at this computer.
    // HTTPS is immune, the local program has no certificate for that name.
    if (
      opening ||
      !["http:", "ws:"].includes(to.protocol) ||
      isIP(to.hostname.replace(/^\[|\]$/g, ""))
    )
      return false;
    return this.resolve(to.hostname).then(
      (list) => list.some((address) => localHost(address)),
      () => false,
    );
  }
}
