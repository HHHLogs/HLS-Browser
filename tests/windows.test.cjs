const { EventEmitter } = require("node:events"),
  fs = require("node:fs/promises"),
  path = require("node:path");
const nothing = () => {},
  electron = require.resolve("electron"),
  dir = require("node:fs").mkdtempSync(
    path.join(require("node:os").tmpdir(), "hls-window-test-"),
  );
class Page extends EventEmitter {
  setWindowOpenHandler() {}
  isDestroyed() {
    return false;
  }
  isCrashed() {
    return false;
  }
  loadFile() {
    return Promise.resolve();
  }
  focus() {}
  send() {}
  close() {}
}
class Win extends EventEmitter {
  webContents = new Page();
  isDestroyed() {
    return false;
  }
  getContentSize() {
    return [1200, 800];
  }
  isMaximized() {
    return false;
  }
  setProgressBar() {}
  isFocused() {
    return true;
  }
  isMinimized() {
    return false;
  }
  focus() {}
}
const app = new EventEmitter();
Object.assign(app, {
  getPath: () => dir,
  getPreferredSystemLanguages: () => ["ru"],
  configureHostResolver: nothing,
  getGPUFeatureStatus: () => ({}),
  getVersion: () => "test",
  commandLine: { hasSwitch: () => true },
});
function partition() {
  return Object.assign(new EventEmitter(), {
    setPermissionRequestHandler: nothing,
    setCertificateVerifyProc: nothing,
    setPermissionCheckHandler: nothing,
    setDevicePermissionHandler: nothing,
    setDownloadPath: nothing,
    webRequest: {
      onBeforeRequest: nothing,
      onBeforeSendHeaders: nothing,
      onHeadersReceived: nothing,
      onErrorOccurred: nothing,
      onCompleted: nothing,
    },
    registerPreloadScript: nothing,
    clearData: nothing,
    clearCache: nothing,
    clearAuthCache: nothing,
    clearHostResolverCache: nothing,
    closeAllConnections: nothing,
  });
}
require.cache[electron] = {
  exports: {
    app,
    BrowserWindow: Win,
    powerMonitor: new EventEmitter(),
    ipcMain: new EventEmitter(),
    net: { isOnline: () => true },
    Menu: { setApplicationMenu: nothing },
    session: { fromPartition: partition },
    safeStorage: {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (text) => Buffer.from(text),
      decryptStringAsync: async (bytes) => ({ result: bytes.toString() }),
    },
  },
};
const { Profile } = require("../dist/settings"),
  { launch, Browser } = require("../dist/windows");
const captured = new Set(),
  render = Browser.prototype.render;
Browser.prototype.render = function () {
  captured.add(this);
  return render.call(this);
};
const assert = require("node:assert/strict");
const test = require("node:test");
test("privacy across Pixel and standard windows", async (t) => {
  const key = Buffer.alloc(32, 1);
  await fs.writeFile(path.join(dir, "profile.key"), key.toString("base64"));
  const p = new Profile(path.join(dir, "profile.json"), key);
  p.welcomeStep = null;
  await p.flush();
  await launch();
  await new Promise((r) => setImmediate(r));
  const [b1] = captured;
  const b2 = await b1.command("window");
  const regular = b2.tabs;
  const url = "https://example.org/old";
  const tab = regular.add(url, "home", false);
  regular.close(tab);
  assert.equal(regular.recentlyClosed().length, 1);
  await b2.command("switchSpace", false);
  b1.ask = async () => true;
  await b1.command("clear", "history");
  await b2.command("switchSpace", false);
  assert.equal(b2.tabs.recentlyClosed().length, 0);
  const test = b1.tabs.add("https://example.org/old", "home", false);
  b1.tabs.close(test);
  await b1.command("clear", "history");
  assert.equal(b1.tabs.recentlyClosed().length, 0);
  assert.equal(b2.tabs.recentlyClosed().length, 0);
  await b1.ctx.profile.flush();
  await fs.rm(dir, { recursive: true, force: true });
});
test("client certificate disclosure requires confirmation from the active window", async () => {
  const api = require("electron");
  const { installCertificatePolicy } = require("../dist/certificates");
  const win = new Win(),
    page = { getURL: () => "https://example.org/" };
  const cert = {
    subjectName: "Test",
    issuerName: "Issuer",
    fingerprint: "abc",
    validExpiry: 2000000000,
  };
  const emit = (wc) =>
    new Promise((resolve) =>
      app.emit(
        "select-client-certificate",
        { preventDefault() {} },
        wc,
        new URL(page.getURL()),
        [cert],
        resolve,
      ),
    );
  app.removeAllListeners("select-client-certificate");
  installCertificatePolicy((p) =>
    p === page ? { win, tr: (s) => s } : undefined,
  );
  api.dialog = { showMessageBox: async () => ({ response: 0 }) };
  assert.equal(await emit(null), undefined);
  assert.equal(await emit(page), undefined);
  api.dialog.showMessageBox = async () => ({ response: 1 });
  assert.equal(await emit(page), cert);
  api.dialog.showMessageBox = async () => {
    page.getURL = () => "https://different.example/";
    return { response: 1 };
  };
  assert.equal(await emit(page), undefined);
});

test("a modified or legacy extension is rejected before Chromium sees it", async (t) => {
  const root = await fs.mkdtemp(
    path.join(require("node:os").tmpdir(), "hls-integrity-"),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const { ExtensionManager } = require("../dist/extensions");
  const { extensionDigest } = require("../dist/extension-integrity");
  const folder = "12345678-1234-1234-1234-123456789012",
    id = "a".repeat(32);
  const sub = path.join(root, folder);
  await fs.mkdir(sub);
  const file = path.join(sub, "manifest.json");
  await fs.writeFile(file, "{}");
  const digest = await extensionDigest(sub);
  let calls = 0;
  const manager = new ExtensionManager(
    {
      extensions: {
        loadExtension: async () => {
          calls++;
          return { id };
        },
      },
    },
    new Profile(),
  );
  manager.root = root;
  await assert.rejects(manager.load(folder, id));
  await fs.writeFile(file, "{ }");
  await assert.rejects(manager.load(folder, id, digest));
  assert.equal(calls, 0);
  await fs.writeFile(file, "{}");
  await manager.load(folder, id, digest);
  assert.equal(calls, 1);
});

test("a renderer that recovers during a prompt is not restarted", async () => {
  const api = require("electron");
  const { watchRenderer } = require("../dist/responsiveness");
  const w = new Page();
  let restarts = 0;
  api.dialog.showMessageBox = async () => {
    w.emit("responsive");
    return { response: 1 };
  };
  watchRenderer(
    new Win(),
    w,
    (s) => s,
    () => true,
    () => restarts++,
    () => assert.fail(),
  );
  w.emit("unresponsive");
  await new Promise((r) => setImmediate(r));
  assert.equal(restarts, 0);
  api.dialog.showMessageBox = async () => ({ response: 1 });
  w.emit("unresponsive");
  await new Promise((r) => setImmediate(r));
  assert.equal(restarts, 1);
});
