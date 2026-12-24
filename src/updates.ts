import { createHash, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { updateKey } from "./update-key";

const base = "https://hhhlogs.github.io/HLS-Browser/";
export const changesUrl = base + "changelog.html";
const chunkSize = 32 * 1024 ** 2;
const maximum = 512 * 1024 ** 2;
// Describes the downloaded installer for the next start of the browser.
const pendingName = "pending.json";
type Pending = {
  /** The signed description, checked again before it is trusted. */
  manifest: string;
  /** False when the person downloaded it by hand and installs it by hand. */
  automatic: boolean;
  /** The next start has already tried to install it. */
  tried: boolean;
};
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
  /** Settles when the choice made by schedule() is on disk. */
  saved: Promise<void> = Promise.resolve();
  private release?: Release;
  private manifest = "";
  private automatic = false;
  private tried = false;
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
  /** Finds an update downloaded earlier and removes everything else. */
  async restore() {
    const kept = await this.findPending().catch(() => undefined);
    // A previous installer can still be finishing when it restarts HLS.
    const files = await readdir(this.dir).catch(() => []);
    for (const file of files) {
      if (kept && (file === kept || file === pendingName)) continue;
      if (file === pendingName || /^hls-[a-f0-9]{64}\.(exe|part)$/.test(file))
        await rm(join(this.dir, file), { force: true }).catch(() => {});
    }
  }
  private async findPending() {
    const file = join(this.dir, pendingName);
    const saved: Pending = JSON.parse(await readFile(file, "utf8"));
    const release = readManifest(Buffer.from(saved.manifest), this.key);
    const installer = this.path(release) + ".exe";
    if (
      !newer(release.version, this.installed) ||
      (await stat(installer)).size !== release.size
    )
      return;
    this.release = release;
    this.manifest = saved.manifest;
    this.automatic = saved.automatic === true;
    this.tried = saved.tried !== false;
    this.publish("ready");
    return basename(installer);
  }
  private savePending() {
    const { manifest, automatic, tried } = this;
    const pending: Pending = { manifest, automatic, tried };
    return writeFile(join(this.dir, pendingName), JSON.stringify(pending));
  }
  schedule(enabled: boolean) {
    clearInterval(this.timer);
    this.automatic = enabled;
    if (this.ready) this.saved = this.savePending().catch(() => {});
    if (!enabled) return;
    const tick = async () => {
      await this.check();
      if (this.automatic && this.state.phase === "available")
        await this.download();
    };
    void tick();
    this.timer = setInterval(() => void tick(), 6 * 60 * 60 * 1000);
    this.timer.unref();
  }
  stop() {
    clearInterval(this.timer);
    this.lifetime.abort();
    this.cancel();
  }
  private async latest() {
    const parts: Uint8Array[] = [];
    const signal = AbortSignal.any([
      this.lifetime.signal,
      AbortSignal.timeout(20000),
    ]);
    for await (const bytes of request("update.json", 8192, signal))
      parts.push(bytes);
    const manifest = Buffer.concat(parts);
    return { release: readManifest(manifest, this.key), manifest };
  }
  /** A newer release takes the place of the one that waits, quietly. */
  private async replace() {
    const found = await this.latest().catch(() => undefined);
    const waiting = this.release;
    if (
      !found ||
      !waiting ||
      !this.ready ||
      !newer(found.release.version, waiting.version)
    )
      return;
    for (const file of [
      join(this.dir, pendingName),
      this.path(waiting) + ".exe",
    ])
      await rm(file, { force: true }).catch(() => {});
    this.release = found.release;
    this.manifest = found.manifest.toString("utf8");
    this.publish("available");
  }
  async check() {
    if (this.ready && !this.lifetime.signal.aborted) return this.replace();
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
      const { release, manifest } = await this.latest();
      if (!newer(release.version, this.installed))
        return this.publish("current");
      this.release = release;
      this.manifest = manifest.toString("utf8");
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
      this.tried = false;
      // Without the description only this session can install the file.
      await this.savePending().catch(() => {});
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
  /**
   * Installs what was downloaded before, once: after a failure the browser
   * must open as usual.
   * @returns true when the installer is running and the browser has to close
   */
  async installAtStart(launch: (file: string) => Promise<boolean>) {
    if (!this.ready || !this.automatic || this.tried) return false;
    this.tried = true;
    await this.savePending();
    let launched = false;
    await this.install(async (file) => (launched = await launch(file)));
    return launched;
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
