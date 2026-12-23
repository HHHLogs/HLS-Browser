// Switches that silently remove a protection. A changed shortcut is enough to
// pass them, so a released build restarts without them.
const unsafe = new Set([
  "allow-insecure-localhost",
  "allow-running-insecure-content",
  "disable-gpu-sandbox",
  "disable-site-isolation-trials",
  "disable-web-security",
  "gpu-launcher",
  "host-resolver-rules",
  "host-rules",
  "ignore-certificate-errors",
  "ignore-certificate-errors-spki-list",
  "ignore-urlfetcher-cert-requests",
  "in-process-gpu",
  "js-flags",
  "no-sandbox",
  "remote-allow-origins",
  "remote-debugging-pipe",
  "remote-debugging-port",
  "renderer-cmd-prefix",
  "single-process",
  "ssl-key-log-file",
  "unsafely-treat-insecure-origin-as-secure",
  "utility-cmd-prefix",
]);
// Chromium on Windows accepts --name, -name and /name in any letter case.
function name(arg: string) {
  return /^(?:--?|\/)([\w-]+)(?:=|$)/.exec(arg)?.[1].toLowerCase() ?? "";
}
export function unsafeSwitches(args: string[]) {
  return args.map(name).filter((key) => unsafe.has(key));
}
export function withoutUnsafe(args: string[]) {
  return args.filter((arg) => !unsafe.has(name(arg)));
}

export function mergeFeatures(existing: string, added: string) {
  return [...new Set([...existing.split(","), added].map((s) => s.trim()))]
    .filter(Boolean)
    .join(",");
}
type CommandLine = Pick<
  Electron.CommandLine,
  "getSwitchValue" | "appendSwitch"
>;
// Chromium hides local addresses from WebRTC behind *.local names and, to
// answer them, listens on UDP 5353 on every interface. That is what makes the
// Windows firewall ask for permission. The responder is turned off, and the
// policy below keeps local addresses out of WebRTC altogether. Never use one
// without the other: without the policy sites would see local addresses.
export function applyNetworkPolicy(commandLine: CommandLine) {
  commandLine.appendSwitch(
    "disable-features",
    mergeFeatures(
      commandLine.getSwitchValue("disable-features"),
      "WebRtcHideLocalIpsWithMdns",
    ),
  );
}
export const webRtcPolicy = "default_public_interface_only";

// Chromium gives a page without a visible window the lowest priority of
// Windows. While other programs keep every core busy, such a page waits for
// seconds, and the background worker of an extension never starts. The owner
// chose working extensions, although hidden pages now share the processor with
// other programs on equal terms. Timers of hidden pages stay slowed down.
export function applyPagePriority(commandLine: CommandLine) {
  commandLine.appendSwitch("disable-renderer-backgrounding");
}
