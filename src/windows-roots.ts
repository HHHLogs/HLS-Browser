import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import type { X509Certificate } from "node:crypto";
import {
  certInfo,
  readCertificate,
  russianRoot,
  type CertInfo,
} from "./cert-info";

// Reads public certificates only: no private keys, no changes, no downloads.
// AuthRoot is what Windows itself fetches from Microsoft's list on demand, so
// it is left out: otherwise ordinary browsing would look like a new root.
// The answer leaves in one piece. Line by line PowerShell did not finish 549
// roots in 75 seconds on a busy computer, in one piece it took 17.
const script = String.raw`
$ErrorActionPreference='Stop'
function Read-Store($name,$location){
  $s=[System.Security.Cryptography.X509Certificates.X509Store]::new([string]$name,[System.Security.Cryptography.X509Certificates.StoreLocation]$location)
  try { $s.Open([System.Security.Cryptography.X509Certificates.OpenFlags]'ReadOnly,OpenExistingOnly'); ,@($s.Certificates) } catch { ,@() } finally { $s.Close() }
}
$auto=@{}
foreach($c in (Read-Store 'AuthRoot' 'LocalMachine')){ $auto[$c.Thumbprint]=1 }
$found=foreach($location in 'LocalMachine','CurrentUser'){
  foreach($c in (Read-Store 'Root' $location)){ if(-not $auto[$c.Thumbprint]){ 'Root '+[Convert]::ToBase64String($c.RawData) } }
  foreach($c in (Read-Store 'CA' $location)){ if($c.Subject -match '^CN=Russian Trusted Sub CA(,|$)'){ 'CA '+[Convert]::ToBase64String($c.RawData) } }
}
[Console]::Out.Write($found -join [char]10)
`;
export type StoreItem = CertInfo & {
  store: "Root" | "CA";
  // Only for certificates that call themselves Russian Trusted: whether they
  // really belong to the ministry. A name proves nothing.
  genuine?: boolean;
};
export function parseRoots(text: string, now = Date.now()): StoreItem[] {
  const found = new Map<string, StoreItem>(),
    certs = new Map<string, X509Certificate>();
  for (const line of text.split(/\r?\n/)) {
    const [store, der] = line.split(" ");
    if ((store !== "Root" && store !== "CA") || !der) continue;
    const cert = readCertificate(Buffer.from(der, "base64"));
    if (!cert) continue;
    certs.set(cert.fingerprint256, cert);
    found.set(cert.fingerprint256, {
      ...certInfo(cert, store === "Root" ? "root" : "intermediate", now),
      store,
    });
  }
  const root = certs.get(russianRoot);
  for (const item of found.values()) {
    if (!item.name.startsWith("Russian Trusted ")) continue;
    const cert = certs.get(item.sha256)!;
    item.genuine =
      item.sha256 === russianRoot ||
      (!!root && cert.checkIssued(root) && cert.verify(root.publicKey));
  }
  return [...found.values()];
}
// The first look only remembers what is there: there is nothing to compare to.
export function compareRoots(known: string[] | undefined, list: StoreItem[]) {
  const roots = list.filter((c) => c.store === "Root");
  return {
    known: roots.map((c) => c.sha256),
    added: known ? roots.filter((c) => !known.includes(c.sha256)) : [],
  };
}
export async function powershell(script: string) {
  const { stdout } = await promisify(execFile)(
    path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
    // Only the start of PowerShell takes up to 11 seconds on a busy computer.
    { windowsHide: true, timeout: 60000, maxBuffer: 4 * 1024 * 1024 },
  );
  return stdout;
}
export async function readRoots(run = powershell) {
  return process.platform === "win32" ? parseRoots(await run(script)) : [];
}
