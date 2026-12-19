import { createHash, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, rm, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { updateKey } from "./update-key";

const base = "https://hhhlogs.github.io/HLS-Browser/";
export const changesUrl = base + "changelog.html";
const chunkSize = 32 * 1024 ** 2;
const maximum = 512 * 1024 ** 2;
type Release = {
  version: string;
  size: number;
  sha256: string;
  target: "win32-x64";
};
type Phase =
  | "idle"
  | "checking"
  | "current"
  | "checkFailed"
  | "available"
  | "downloading"
  | "downloadFailed"
  | "ready"
  | "verifying"
  | "installFailed";
export type UpdateState = {
  phase: Phase;
  version?: string;
  size?: number;
  percent?: number;
};

function parseVersion(v: string) {
  const match =
    /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-(alpha|beta|rc)(?:\.(0|[1-9]\d{0,5}))?)?$/.exec(
      v,
    );
  if (!match) throw Error("Unsupported release version");
  const [, major, minor, patch, channel, sequence] = match;
  return [
    Number(major),
    Number(minor),
    Number(patch),
    ["alpha", "beta", "rc", undefined].indexOf(channel),
    Number(sequence ?? -1),
  ];
}
export function newer(version: string, installed: string) {
  const a = parseVersion(version),
    b = parseVersion(installed);
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
export function readManifest(bytes: Buffer, key = updateKey): Release {
  const { payload, signature } = JSON.parse(bytes.toString("utf8"));
  if (
    typeof payload !== "string" ||
    typeof signature !== "string" ||
    !verify(null, Buffer.from(payload), key, Buffer.from(signature, "base64"))
  )
    throw Error("Invalid update signature");
  const r = JSON.parse(payload);
  if (
    r?.target !== "win32-x64" ||
    typeof r.version !== "string" ||
    !Number.isInteger(r.size) ||
    r.size < 1 ||
    r.size > maximum ||
    typeof r.sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(r.sha256)
  )
    throw Error("Invalid Windows release");
  parseVersion(r.version);
  return r;
}

// Requests originate in the main process, outside browsing sessions.
// No cookies, redirects or remote-provided URLs, paths or launch arguments.
async function* request(name: string, limit: number, signal: AbortSignal) {
  const response = await fetch(base + name, {
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal,
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel();
    throw Error("Unavailable update");
  }
  let count = 0;
  for await (const data of response.body) {
    count += data.length;
    if (count > limit) throw Error("Unexpected response size");
    yield data;
  }
}
export class Updates {
  state: UpdateState = { phase: "idle" };
  private release?: Release;
  private timer?: NodeJS.Timeout;
  private transfer?: AbortController;
  private lifetime = new AbortController();
  constructor(
    private installed: string,
    private dir: string,
    private notify: (state: UpdateState) => void,
    private key = updateKey,
  ) {}
  private publish(phase: Phase, percent?: number) {
    const { version, size } = this.release ?? {};
    this.state = { phase, version, size, percent };
    if (!this.lifetime.signal.aborted) this.notify(this.state);
  }
  async clean() {
    // A previous installer can still be finishing when it restarts HLS.
    const files = await readdir(this.dir).catch(() => []);
    for (const file of files) {
      if (/^hls-[a-f0-9]{64}\.(exe|part)$/.test(file))
        await rm(join(this.dir, file), { force: true }).catch(() => {});
    }
  }
  schedule(enabled: boolean) {
    clearInterval(this.timer);
    if (!enabled) return;
    const tick = () => {
      void this.check();
    };
    tick();
    this.timer = setInterval(tick, 6 * 60 * 60 * 1000);
    this.timer.unref();
  }
  stop() {
    clearInterval(this.timer);
    this.lifetime.abort();
    this.cancel();
  }
  async check() {
    if (
      ![
        "idle",
        "current",
        "checkFailed",
        "available",
        "downloadFailed",
      ].includes(this.state.phase) ||
      this.lifetime.signal.aborted
    )
      return;
    this.release = undefined;
    this.publish("checking");
    try {
      const parts: Uint8Array[] = [];
      const signal = AbortSignal.any([
        this.lifetime.signal,
        AbortSignal.timeout(20000),
      ]);
      for await (const bytes of request("update.json", 8192, signal))
        parts.push(bytes);
      const info = readManifest(Buffer.concat(parts), this.key);
      if (!newer(info.version, this.installed)) return this.publish("current");
      this.release = info;
      this.publish("available");
    } catch {
      this.publish("checkFailed");
    }
  }
  cancel() {
    this.transfer?.abort();
  }
  private path(r: Release) {
    return join(this.dir, "hls-" + r.sha256);
  }
  private async *chunks(r: Release, abort: AbortSignal) {
    const hash = createHash("sha256");
    let written = 0;
    for (let i = 0; written < r.size; i++) {
      const expected = Math.min(r.size - written, chunkSize);
      const filename =
        "build-" + r.sha256.slice(0, 12) + ".part" + String(i).padStart(2, "0");
      const signal = AbortSignal.any([abort, AbortSignal.timeout(300000)]);
      let received = 0;
      for await (const bytes of request(filename, expected, signal)) {
        received += bytes.length;
        hash.update(bytes);
        written += bytes.length;
        const percent = Math.floor((written * 100) / r.size);
        if (percent !== this.state.percent)
          this.publish("downloading", percent);
        yield bytes;
      }
      if (received !== expected) throw Error("Incomplete update chunk");
    }
    if (hash.digest("hex") !== r.sha256)
      throw Error("Installer checksum mismatch");
  }
  async download() {
    // Pages may have rotated to another release since the last attempt.
    if (this.state.phase === "downloadFailed") {
      const previous = this.release?.sha256;
      await this.check();
      if (this.release?.sha256 !== previous) return;
    }
    const r = this.release;
    if (!r || !["available", "downloadFailed"].includes(this.state.phase))
      return;
    const controller = (this.transfer = new AbortController());
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const name = this.path(r);
    this.publish("downloading", 0);
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await rm(name + ".part", { force: true });
      // writeFile consumes the async iterable incrementally and closes the
      // handle before rejection, even when the first chunk is invalid.
      await writeFile(name + ".part", this.chunks(r, signal), {
        flag: "wx",
        mode: 0o600,
        signal,
      });
      signal.throwIfAborted();
      await rename(name + ".part", name + ".exe");
      this.publish("ready");
    } catch {
      await rm(name + ".part", { force: true }).catch(() => {});
      this.publish(signal.aborted ? "available" : "downloadFailed");
    } finally {
      this.transfer = undefined;
    }
  }
  get ready() {
    return ["ready", "installFailed"].includes(this.state.phase);
  }
  async install(launch: (file: string) => Promise<boolean>) {
    const r = this.release;
    if (!r || !this.ready || this.lifetime.signal.aborted) return;
    this.publish("verifying");
    const file = this.path(r) + ".exe";
    try {
      const hash = createHash("sha256");
      for await (const data of createReadStream(file, {
        signal: this.lifetime.signal,
      }))
        hash.update(data);
      if (hash.digest("hex") !== r.sha256) throw Error("Changed installer");
    } catch {
      await rm(file, { force: true }).catch(() => {});
      return this.publish("downloadFailed");
    }
    try {
      if (!(await launch(file))) this.publish("ready");
    } catch {
      this.publish("installFailed");
    }
  }
}
