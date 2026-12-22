import { X509Certificate } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { web } from "./navigation";
import { category } from "./connect";

export function connectionLabel(
  url: string,
  error: string,
  loading: boolean,
  committed: boolean,
) {
  if (!url) return "";
  if (error) {
    if (error === "-200") return "Имя не совпадает";
    if (error === "-201") return "Ошибка срока действия";
    if (error === "-202") return "Недоверенный издатель";
    if (error === "-206") return "Сертификат отозван";
    if (/^-2\d\d$/.test(error)) return "Ошибка TLS";
    if (error.includes("ERR_CERT_DATE_INVALID")) return "Ошибка срока действия";
    if (error.includes("ERR_CERT_COMMON_NAME_INVALID"))
      return "Имя не совпадает";
    if (error.includes("ERR_CERT_AUTHORITY_INVALID"))
      return "Недоверенный издатель";
    if (error.includes("ERR_CERT_REVOKED")) return "Сертификат отозван";
    return category(error) === "tls" ? "Ошибка TLS" : "Нет соединения";
  }
  if (loading || !committed) return "Соединение…";
  return web(url).startsWith("https:") ? "HTTPS" : "Не защищено";
}

// Only named public CAs are read. No private key stores, downloads or changes to trust.
const readPublicCAs = String.raw`
$ErrorActionPreference='Stop'
foreach($store in 'Root','CA'){
  foreach($location in 'LocalMachine','CurrentUser'){
    $certs=[System.Security.Cryptography.X509Certificates.X509Store]::new($store,[System.Security.Cryptography.X509Certificates.StoreLocation]$location)
    $certs.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
    try {
    $certs.Certificates |
      Where-Object { $_.Subject -match '^CN=Russian Trusted (Root|Sub) CA(,|$)' } |
      ForEach-Object { $store+' '+[Convert]::ToBase64String($_.RawData) }
    } finally { $certs.Close() }
  }
}
`;
export function inspectAuthorities(text: string, now = Date.now()) {
  const roots: X509Certificate[] = [],
    subs: X509Certificate[] = [];
  for (const line of text.trim().split(/\r?\n/)) {
    if (!line) continue;
    const [store, der] = line.split(" ");
    const cert = new X509Certificate(Buffer.from(der, "base64"));
    if (!cert.ca) continue;
    const set = store === "Root" ? roots : subs;
    if (!set.some((c) => c.fingerprint256 === cert.fingerprint256))
      set.push(cert);
  }
  const current = (c: X509Certificate) =>
    Date.parse(c.validFrom) <= now && now < Date.parse(c.validTo);
  return [...roots, ...subs].map((c) => ({
    name:
      c.subject
        .split("\n")
        .find((s) => s.startsWith("CN="))
        ?.slice(3) ?? "",
    fingerprint: c.fingerprint256,
    expires: c.validTo,
    soon: current(c) && Date.parse(c.validTo) - now <= 90 * 86400000,
    valid:
      current(c) &&
      roots.some(
        (root) =>
          current(root) && c.checkIssued(root) && c.verify(root.publicKey),
      ),
  }));
}
export async function authorities() {
  if (process.platform !== "win32") return;
  const exe = path.join(
    process.env.SystemRoot || "C:\\Windows",
    "System32",
    "WindowsPowerShell",
    "v1.0",
    "powershell.exe",
  );
  const { stdout } = await promisify(execFile)(
    exe,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", readPublicCAs],
    {
      windowsHide: true,
      timeout: 8000,
      maxBuffer: 128 * 1024,
      encoding: "utf8",
    },
  );
  return inspectAuthorities(stdout);
}
