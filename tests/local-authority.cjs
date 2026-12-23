// A throwaway certificate authority for tests. Nothing is installed anywhere.
const { join } = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { existsSync } = require("node:fs");
const { readFile, writeFile } = require("node:fs/promises");

const git = join(
  process.env.ProgramFiles || "C:\\Program Files",
  "Git/mingw64/bin/openssl.exe",
);
const openssl =
  process.env.HLS_OPENSSL ||
  (process.platform === "win32" && existsSync(git) ? git : "openssl");

module.exports = async function localAuthority(dir, hosts = ["bank.test"]) {
  const run = (...args) =>
    promisify(execFile)(openssl, args, {
      cwd: dir,
      windowsHide: true,
      timeout: 20000,
    });
  const alt = hosts
    .map((h) => (/^[\d.]+$/.test(h) ? "IP:" : "DNS:") + h)
    .join(",");
  await writeFile(
    join(dir, "ca.cnf"),
    `[req]\ndistinguished_name=dn\n[dn]\n
[root]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash
[sub]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid
[site]\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=${alt}\nauthorityKeyIdentifier=keyid\n`,
  );
  const stamp = (offset) =>
    new Date(Date.now() + offset * 86400000)
      .toISOString()
      .replace(/[-:T]/g, "")
      .slice(0, 14) + "Z";
  let serial = 1000;
  const issue = async (name, subject, section, issuer, days = [-1, 60]) => {
    await run("genrsa", "-out", name + ".key", "2048");
    await run(
      ...["req", "-new", "-config", "ca.cnf", "-key", name + ".key"],
      ...["-subj", "/O=HLS Test/CN=" + subject, "-out", name + ".csr"],
    );
    await run(
      ...["x509", "-req", "-sha256", "-in", name + ".csr"],
      ...["-set_serial", String(++serial)],
      ...(issuer
        ? ["-CA", issuer + ".pem", "-CAkey", issuer + ".key"]
        : ["-signkey", name + ".key"]),
      ...["-extfile", "ca.cnf", "-extensions", section],
      ...["-not_before", stamp(days[0]), "-not_after", stamp(days[1])],
      ...["-out", name + ".pem"],
    );
    return {
      name,
      pem: await readFile(join(dir, name + ".pem"), "utf8"),
      key: await readFile(join(dir, name + ".key"), "utf8"),
    };
  };
  const [root, otherRoot, twinRoot] = await Promise.all([
    issue("root", "Test Root CA", "root", undefined, [-400, 4000]),
    issue("otherRoot", "Other Root CA", "root", undefined, [-400, 4000]),
    issue("twinRoot", "Test Root CA", "root", undefined, [-400, 4000]),
  ]);
  // Two intermediates with one name, as after a planned renewal.
  const [sub, oldSub] = await Promise.all([
    issue("sub", "Test Sub CA", "sub", "root", [-30, 900]),
    issue("oldSub", "Test Sub CA", "sub", "root", [-390, -5]),
  ]);
  const [site, expired, forged] = await Promise.all([
    issue("site", hosts[0], "site", "sub", [-10, 200]),
    issue("expired", hosts[0], "site", "sub", [-29, -1]),
    // The same site and the same authority name, but another key.
    issue("forged", hosts[0], "site", "twinRoot", [-10, 200]),
  ]);
  return {
    root,
    otherRoot,
    twinRoot,
    sub,
    oldSub,
    site,
    expired,
    forged,
    openssl,
    issue,
  };
};
