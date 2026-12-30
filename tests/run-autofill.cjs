// Linux fixture. Trust the one-day localhost certificate in a disposable NSS
// database used only by this Electron child, with normal Chromium verification.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const root = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "hls-vault-"),
);
async function run() {
  const tls = await require("./local-tls.cjs")(root);
  tls.server.close();
  const db = path.join(root, ".pki/nssdb");
  fs.mkdirSync(db, { recursive: true });
  execFileSync("certutil", ["-N", "--empty-password", "-d", "sql:" + db]);
  execFileSync("certutil", [
    "-A",
    "-d",
    "sql:" + db,
    "-n",
    "local HLS fixture",
    "-t",
    "P,,",
    "-i",
    path.join(root, "test.pem"),
  ]);
  const { HOME: parentHome, ...base } = process.env;
  if (root === parentHome) throw Error("invalid test directory");
  for (const phase of ["create", "reopen"])
    execFileSync(
      require("electron"),
      [
        path.join(__dirname, "autofill-ui.cjs"),
        root,
        phase,
        "--disable-background-networking",
      ],
      {
        env: {
          ...base,
          HOME: root,
          XDG_CONFIG_HOME: path.join(root, ".config"),
        },
        stdio: "inherit",
        timeout: 80000,
      },
    );
}
run().finally(() =>
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
);
