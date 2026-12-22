import type { Session } from "electron";

// Only these HTTPS templates can be contacted. Keep the stable names used by
// existing profiles. Source lists and testing limitations are in README.md.
const catalog = {
  Общие: {
    Cloudflare: "https://cloudflare-dns.com/dns-query",
    Google: "https://dns.google/dns-query",
    "CZ.NIC": "https://odvr.nic.cz/doh",
    "DNS.SB": "https://doh.dns.sb/dns-query{?dns}",
    FDN: "https://ns1.fdn.fr/dns-query",
    IIJ: "https://public.dns.iij.jp/dns-query",
    LibreDNS: "https://doh.libredns.gr/dns-query",
    Wikimedia: "https://wikimedia-dns.org/dns-query",
    "Digitale Gesellschaft": "https://dns.digitale-gesellschaft.ch/dns-query",
  },
  "Защита от угроз": {
    Quad9: "https://dns.quad9.net/dns-query",
    "Cloudflare Security": "https://security.cloudflare-dns.com/dns-query",
    "CleanBrowsing Security":
      "https://doh.cleanbrowsing.org/doh/security-filter{?dns}",
    "DNS4EU Protective": "https://protective.joindns4.eu/dns-query{?dns}",
    "Cisco OpenDNS": "https://doh.opendns.com/dns-query{?dns}",
    "CIRA Protected": "https://protected.canadianshield.cira.ca/dns-query",
    "Control D Malware": "https://freedns.controld.com/p1",
  },
  "Блокировка рекламы": {
    "AdGuard DNS": "https://dns.adguard-dns.com/dns-query",
    DNSforge: "https://dnsforge.de/dns-query",
    "Control D Ads": "https://freedns.controld.com/p2",
    "LibreDNS No Ads": "https://doh.libredns.gr/noads",
  },
  Семейные: {
    "AdGuard Family": "https://family.adguard-dns.com/dns-query",
    "Cloudflare Family": "https://family.cloudflare-dns.com/dns-query",
    "CleanBrowsing Family":
      "https://doh.cleanbrowsing.org/doh/family-filter{?dns}",
    "OpenDNS FamilyShield":
      "https://doh.familyshield.opendns.com/dns-query{?dns}",
    "CIRA Family": "https://family.canadianshield.cira.ca/dns-query",
    "Control D Family": "https://freedns.controld.com/family",
    "DNS for Family": "https://dns-doh.dnsforfamily.com/dns-query",
  },
};
export const providers = {
  ...catalog["Общие"],
  ...catalog["Защита от угроз"],
  ...catalog["Блокировка рекламы"],
  ...catalog["Семейные"],
};
export type Provider = keyof typeof providers;
export const providerGroups = Object.entries(catalog).map(([label, items]) => ({
  label,
  names: Object.keys(items),
}));

// RFC 8484. Fixed example.com IN A question, ID 0. No actual browsing
// destinations are sent. The answer is never used to route traffic.
const query = Buffer.from(
  "000001000001000000000000076578616d706c6503636f6d0000010001",
  "hex",
);
const mime = "application/dns-message";
function validAnswer(data: Buffer) {
  if (
    data.length < query.length ||
    data.readUInt16BE(0) !== 0 ||
    (data.readUInt16BE(2) & 0xfa0f) !== 0x8000 ||
    data.readUInt16BE(4) !== 1 ||
    !data.subarray(12, query.length).equals(query.subarray(12))
  )
    return false;
  let offset = query.length;
  for (let i = 0; i < data.readUInt16BE(6); i++) {
    // Accept only an A record for the exact requested name.
    const same = data[offset] === 0xc0 && data[offset + 1] === 12;
    const full = data
      .subarray(offset, offset + 13)
      .equals(query.subarray(12, 25));
    if (!same && !full) return false;
    offset += same ? 2 : 13;
    if (offset + 10 > data.length) return false;
    const size = data.readUInt16BE(offset + 8);
    if (offset + 10 + size > data.length) return false;
    if (
      data.readUInt16BE(offset) === 1 &&
      data.readUInt16BE(offset + 2) === 1 &&
      size === 4
    ) {
      const first = data[offset + 10];
      return first !== 0 && first !== 127 && first < 224;
    }
    offset += 10 + size;
  }
  return false;
}
export async function checkEndpoint(
  session: Pick<Session, "fetch">,
  template: string,
  signal: AbortSignal,
) {
  const get = template.endsWith("{?dns}");
  const url = template.replace("{?dns}", "?dns=" + query.toString("base64url"));
  const response = await session.fetch(url, {
    method: get ? "GET" : "POST",
    headers: get ? { Accept: mime } : { Accept: mime, "Content-Type": mime },
    body: get ? undefined : new Uint8Array(query),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.body) return false;
  const reader = response.body.getReader();
  try {
    if (
      response.status !== 200 ||
      response.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase() !== mime
    )
      return false;
    const chunks: Buffer[] = [];
    let bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) return false;
      chunks.push(Buffer.from(value));
    }
    return validAnswer(Buffer.concat(chunks));
  } finally {
    void reader.cancel().catch(() => {});
  }
}

export class ResolverChecks {
  private active?: AbortController;
  private timings: Partial<Record<Provider, number | null>> = {};
  constructor(
    private session: Pick<Session, "fetch">,
    private notify: () => void,
  ) {}
  state() {
    return { running: !!this.active, timings: { ...this.timings } };
  }
  stop(reset = false) {
    this.active?.abort();
    this.active = undefined;
    if (reset) this.timings = {};
  }
  async run() {
    if (this.active) return;
    const job = (this.active = new AbortController());
    this.timings = {};
    this.notify();
    const queue = Object.keys(providers) as Provider[];
    const worker = async () => {
      while (queue.length && !job.signal.aborted) {
        const name = queue.shift()!;
        const start = performance.now();
        const limit = AbortSignal.any([job.signal, AbortSignal.timeout(5000)]);
        const ok = await checkEndpoint(
          this.session,
          providers[name],
          limit,
        ).catch(() => false);
        if (job.signal.aborted) return;
        this.timings[name] = ok ? Math.round(performance.now() - start) : null;
        this.notify();
      }
    };
    try {
      await Promise.all(Array.from({ length: 4 }, worker));
    } finally {
      if (this.active === job) {
        this.active = undefined;
        this.notify();
      }
    }
  }
}
