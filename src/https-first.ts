import { localHost } from "./local-network";

export type Step = { redirect?: string; stop?: boolean };
// One navigation of one page, with every redirect inside it.
export interface EncryptedFirst {
  begin(page: number): void;
  // The user typed a name only, and the browser chose encryption itself.
  typed(url: string): void;
  step(page: number | undefined, url: string): Step;
  // The plain address, if this navigation failed because of encryption.
  refused(page: number, error: string): string;
  allow(url: string): void;
}
type Attempt = { tried: Set<string>; host: string; plain: string };
// Not among them: no network, no such name, a broken proxy, a stopped page.
const lacking =
  /^ERR_(CONNECTION_(REFUSED|RESET|CLOSED|FAILED|TIMED_OUT)|TIMED_OUT|ADDRESS_UNREACHABLE|EMPTY_RESPONSE|INVALID_RESPONSE|TOO_MANY_REDIRECTS|BLOCKED_BY_CLIENT|SSL_|CERT_|HTTP2_|QUIC_)/;
const scheme = (url: URL, protocol: string) => {
  const other = new URL(url);
  other.protocol = protocol;
  return other.href;
};

// Every site is opened with encryption. Without it anyone on the way reads and
// changes the page, so a plain address needs the user's consent.
export class HttpsFirst implements EncryptedFirst {
  private attempts = new Map<number, Attempt>();
  private names = new Set<string>();
  // Until the browser is closed.
  private allowed = new Set<string>();
  constructor(private enabled: () => boolean) {}
  begin(page: number) {
    this.attempts.delete(page);
  }
  typed(url: string) {
    const target = URL.parse(url);
    if (target) this.names.add(target.host);
  }
  step(page: number | undefined, url: string): Step {
    const target = URL.parse(url);
    if (page === undefined || !target || !this.enabled()) return {};
    const attempt = this.attempts.get(page) ?? {
      tried: new Set<string>(),
      host: "",
      plain: "",
    };
    if (target.protocol === "https:") {
      const named = this.names.delete(target.host);
      if (target.host !== attempt.host)
        Object.assign(attempt, {
          host: target.host,
          plain: named ? scheme(target, "http:") : "",
        });
      this.attempts.set(page, attempt);
      return {};
    }
    if (
      target.protocol !== "http:" ||
      localHost(target.hostname) ||
      this.allowed.has(target.hostname)
    )
      return {};
    // The encrypted address has just sent us back here.
    const stop = attempt.tried.has(target.host);
    attempt.tried.add(target.host);
    attempt.host = target.host;
    attempt.plain = url;
    this.attempts.set(page, attempt);
    return stop ? { stop } : { redirect: scheme(target, "https:") };
  }
  refused(page: number, error: string) {
    return lacking.test(error) ? (this.attempts.get(page)?.plain ?? "") : "";
  }
  allow(url: string) {
    const target = URL.parse(url);
    if (target) this.allowed.add(target.hostname);
  }
}
