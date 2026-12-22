import { X509Certificate } from "node:crypto";

const day = 86400000;
export type Life = "valid" | "soon" | "expired" | "future";
export type CertInfo = {
  role: "site" | "intermediate" | "root";
  name: string;
  issuer: string;
  from: number;
  to: number;
  state: Life;
  sha256: string;
  signature: string;
  key: string;
};

// Warn in the last 90 days, but no earlier than the last quarter of a short life:
// site certificates now live for 90 days and less.
export function lifetime(from: number, to: number, now: number): Life {
  if (now < from) return "future";
  if (now >= to) return "expired";
  return to - now <= Math.min(90 * day, (to - from) / 4) ? "soon" : "valid";
}
export function dateRu(time: number, language: "ru" | "en" = "ru") {
  return new Intl.DateTimeFormat(language === "ru" ? "ru-RU" : "en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  })
    .format(time)
    .replace(/\s*г\.$/, "");
}
function field(text: string, key: string) {
  return text
    .split("\n")
    .find((line) => line.startsWith(key + "="))
    ?.slice(key.length + 1);
}
export function commonName(text: string) {
  return field(text, "CN") || field(text, "O") || field(text, "OU") || "";
}
export function readCertificate(data: string | Buffer) {
  try {
    return new X509Certificate(data);
  } catch {
    return undefined;
  }
}
function keyName(c: X509Certificate) {
  const { asymmetricKeyType: type, asymmetricKeyDetails: size } = c.publicKey;
  return size?.modulusLength
    ? (type ?? "").toUpperCase() + " " + size.modulusLength
    : ((type ?? "").toUpperCase() + " " + (size?.namedCurve ?? "")).trim();
}
export function certInfo(
  c: X509Certificate,
  role: CertInfo["role"],
  now = Date.now(),
): CertInfo {
  const from = Date.parse(c.validFrom),
    to = Date.parse(c.validTo);
  return {
    role,
    name: commonName(c.subject),
    issuer: commonName(c.issuer),
    from,
    to,
    state: lifetime(from, to, now),
    sha256: c.fingerprint256,
    signature: c.signatureAlgorithm ?? "",
    key: keyName(c),
  };
}
// The first certificate belongs to the site. Every next one is chosen by a
// verified signature, never by name: two authorities may share a name.
export function describeChain(list: (string | Buffer)[], now = Date.now()) {
  const [site, ...rest] = list.flatMap((data) => readCertificate(data) ?? []);
  if (!site) return [];
  const chain = [site];
  for (;;) {
    const last = chain[chain.length - 1];
    if (last.checkIssued(last)) break;
    const issuers = rest.filter(
      (c) =>
        !chain.some((used) => used.fingerprint256 === c.fingerprint256) &&
        last.checkIssued(c) &&
        last.verify(c.publicKey),
    );
    // A renewed authority may keep its key: prefer the one still in force.
    const next = issuers.find((c) => Date.parse(c.validTo) > now) ?? issuers[0];
    if (!next) break;
    chain.push(next);
  }
  return chain.map((c, i) =>
    certInfo(
      c,
      i === 0 ? "site" : c.checkIssued(c) ? "root" : "intermediate",
      now,
    ),
  );
}

export type Verdict =
  "plain" | "error" | "unknown" | "public" | "russian" | "local";
// "known" is Chromium's statement that the root belongs to its public list.
export function verdict(page: {
  secure: boolean;
  error?: string;
  known?: boolean;
  russian?: boolean;
}): Verdict {
  if (page.error) return "error";
  if (!page.secure) return "plain";
  if (page.known === undefined) return "unknown";
  if (page.known) return "public";
  return page.russian ? "russian" : "local";
}
// Root of the Ministry of Digital Development. Compared by its whole
// fingerprint: anyone can create a certificate with the same name.
export const russianRoot =
  "D2:6D:2D:02:31:B7:C3:9F:92:CC:73:85:12:BA:54:10:35:19:E4:40:5D:68:B5:BD:70:3E:97:88:CA:8E:CF:31";
