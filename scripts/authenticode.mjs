import { spawnSync } from "node:child_process";

export function signWindows(file, env = process.env, run = spawnSync) {
  const thumbprint = env.HLS_SIGN_SHA1;
  if (!thumbprint) {
    if (env.HLS_UPDATE_KEY || env.HLS_SIGN_REQUIRED === "1")
      throw Error("HLS_SIGN_SHA1 is required for a signed release");
    console.warn("Unsigned local preview:", file);
    return;
  }
  if (!/^[0-9a-f]{40}$/i.test(thumbprint))
    throw Error("Invalid signing certificate thumbprint");
  const tool = env.HLS_SIGNTOOL || "signtool.exe";
  const server = new URL(
    env.HLS_TIMESTAMP_URL || "https://timestamp.digicert.com",
  );
  if (server.protocol !== "https:")
    throw Error("HTTPS timestamp service required");
  for (const args of [
    [
      "sign",
      "/sha1",
      thumbprint,
      "/fd",
      "SHA256",
      "/tr",
      server.href,
      "/td",
      "SHA256",
      file,
    ],
    ["verify", "/pa", "/all", "/tw", file],
  ]) {
    const result = run(tool, args, {
      stdio: "inherit",
      shell: false,
      windowsHide: true,
      timeout: 180000,
    });
    if (result.error || result.status !== 0)
      throw result.error || Error("Authenticode " + args[0] + " failed");
  }
}
export function verifyRelease(file) {
  if (!process.env.HLS_UPDATE_KEY) return;
  const result = spawnSync(
    process.env.HLS_SIGNTOOL || "signtool.exe",
    ["verify", "/pa", "/all", "/tw", file],
    { stdio: "inherit", shell: false, windowsHide: true, timeout: 60000 },
  );
  if (result.error || result.status !== 0)
    throw (
      result.error ||
      Error("Signed release requires a verified Windows installer")
    );
}
