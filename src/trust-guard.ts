import type { Certificate } from "electron";
import { commonName, readCertificate, russianRoot } from "./cert-info";

export type Guarded = Record<
  string,
  // "local" pins the exact root when it is one installed on this computer.
  { root: string; since: number; local?: string }
>;
export type Seen = {
  root: string;
  sha256: string;
  known: boolean;
  // The path Chromium has validated, starting with the site.
  chain: string[];
};
export type TrustEvent =
  | { kind: "local" | "blocked"; host: string; root: string }
  | { kind: "changed"; host: string; root: string; before: string };
type Request = {
  hostname: string;
  errorCode: number;
  isIssuedByKnownRoot: boolean;
  validatedCertificate?: Certificate;
};
export interface CertificateGuard {
  check(request: Request): number;
}
// Electron's answers: -3 keeps Chromium's decision, -2 refuses. The answer 0
// (accept) is never used: it would switch off Chromium's own checks.
const keep = -3,
  refuse = -2;

function remember<T>(
  map: Map<string, T>,
  key: string,
  value: T,
  limit: number,
) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}

export class TrustGuard implements CertificateGuard {
  private hosts = new Map<string, Seen>();
  private refused = new Map<string, string[]>();
  private reported = new Set<string>();
  constructor(
    private guarded: Guarded,
    private report: (event: TrustEvent) => void,
  ) {}
  check(request: Request) {
    try {
      return this.decide(request);
    } catch {
      return keep;
    }
  }
  private decide(request: Request) {
    const { hostname: host, errorCode, isIssuedByKnownRoot: known } = request;
    const chain: string[] = [];
    for (
      let item = request.validatedCertificate;
      item && chain.length < 10;
      item = item.issuerCert
    )
      chain.push(item.data);
    if (errorCode !== 0) {
      remember(this.refused, host, chain, 50);
      return keep;
    }
    const cert = readCertificate(chain.at(-1) ?? "");
    if (!cert) return keep;
    const sha256 = cert.fingerprint256,
      root = commonName(cert.subject);
    remember(this.hosts, host, { root, sha256, known, chain }, 500);
    const key = this.owner(host);
    const entry = key ? this.guarded[key] : undefined;
    if (entry) {
      if (!known && entry.local !== sha256) {
        remember(this.refused, host, chain, 50);
        this.report({ kind: "blocked", host, root });
        return refuse;
      }
      if (entry.root !== root) {
        this.report({ kind: "changed", host, root, before: entry.root });
        entry.root = root;
      }
    } else if (!known && sha256 !== russianRoot && !this.reported.has(sha256)) {
      this.reported.add(sha256);
      this.report({ kind: "local", host, root });
    }
    return keep;
  }
  private owner(host: string) {
    return Object.keys(this.guarded).find(
      (name) => host === name || host.endsWith("." + name),
    );
  }
  seen(host: string) {
    return this.hosts.get(host);
  }
  // The chain of a site that was not let in, to explain why.
  rejected(host: string) {
    return this.refused.get(host);
  }
  protects(host: string) {
    return !!this.owner(host);
  }
  // Remembers how the site is verified now, so a later replacement is visible.
  protect(host: string, on: boolean, now = Date.now()) {
    if (!on) {
      const name = this.owner(host);
      if (name) delete this.guarded[name];
      return !!name;
    }
    const seen = this.hosts.get(host);
    if (!seen) return false;
    this.guarded[host] = {
      root: seen.root,
      since: now,
      ...(seen.known ? {} : { local: seen.sha256 }),
    };
    return true;
  }
  // The encrypted address of a protected site, or nothing when it is fine.
  httpsOnly(url: string) {
    const target = URL.parse(url);
    if (target?.protocol !== "http:" || !this.protects(target.hostname))
      return "";
    target.protocol = "https:";
    return target.href;
  }
  forget() {
    this.hosts.clear();
    this.refused.clear();
    this.reported.clear();
  }
}
