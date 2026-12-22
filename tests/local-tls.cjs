const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { createServer } = require("node:https");
const { existsSync, writeFileSync, readFileSync } = require("node:fs");
module.exports = async function localTLS(root) {
  const native = join(
    process.env.ProgramFiles || "C:\\Program Files",
    "Git",
    "mingw64",
    "bin",
    "openssl.exe",
  );
  const exe =
    process.env.HLS_OPENSSL ||
    (process.platform === "win32" && existsSync(native) ? native : "openssl");
  const config = join(root, "test.cnf");
  writeFileSync(config, "[req]\ndistinguished_name=dn\n[dn]\n");
  execFileSync(
    exe,
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-config",
      config,
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      "test.key",
      "-out",
      "test.pem",
    ],
    { cwd: root, windowsHide: true, timeout: 8000, stdio: "pipe" },
  );
  const cert = readFileSync(join(root, "test.pem"));
  let count = 0;
  const server = createServer(
    { cert, key: readFileSync(join(root, "test.key")) },
    (_, res) => {
      count++;
      res.end("OK");
    },
  );
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  return {
    url: "https://127.0.0.1:" + server.address().port + "/",
    cert,
    server,
    requests: () => count,
  };
};
