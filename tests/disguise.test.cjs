const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// The script of the page asks the browser once, before the page itself.
const asked = [],
  placed = [];
let answer;
const load = Module._load;
Module._load = (name, ...rest) =>
  name === "electron"
    ? {
        ipcRenderer: {
          sendSync: (...args) => (asked.push(args), answer),
        },
        contextBridge: { executeInMainWorld: (job) => placed.push(job) },
      }
    : load(name, ...rest);
const file = require.resolve("../dist/disguise-preload");
function open(protocol, origin, parents = []) {
  delete require.cache[file];
  globalThis.location = { protocol, origin, ancestorOrigins: parents };
  return require(file);
}
answer = undefined;
const { disguise } = open("https:", "https://a.example");
const { SiteDisguise } = require("../dist/disguise");

// A page with only the parts that name a computer.
function makePage({ taint = false, width = 64 } = {}) {
  const given = {
    hardwareConcurrency: 6,
    deviceMemory: 16,
  };
  const getters = (type, values) => {
    for (const [name, value] of Object.entries(values))
      Object.defineProperty(type.prototype, name, {
        configurable: true,
        enumerable: true,
        get() {
          if (!(this instanceof type)) throw TypeError("Illegal invocation");
          return typeof value === "function" ? value.call(this) : value;
        },
      });
  };
  class Navigator {}
  getters(Navigator, given);
  class Screen {}
  getters(Screen, {
    width: 3440,
    height: 1440,
    availWidth: 3440,
    availHeight: 1400,
    availLeft: 5,
    availTop: 7,
    isExtended: true,
  });
  class BatteryManager {}
  getters(BatteryManager, {
    charging: false,
    chargingTime: Infinity,
    dischargingTime: 4000,
    level: 0.37,
  });
  class GPUAdapterInfo {}
  getters(GPUAdapterInfo, {
    vendor: "nvidia",
    architecture: "turing",
    device: "0x1f",
    description: "RTX",
  });
  class WebGLRenderingContext {
    constructor(bound = null) {
      this.bound = bound;
    }
    getParameter(name) {
      return (
        {
          37445: "Google Inc. (NVIDIA)",
          37446: "RTX 2060",
          36006: this.bound,
          1: "one",
        }[name] ?? null
      );
    }
    readPixels(x, y, w, h, format, type, data) {
      data?.fill?.(255);
    }
  }
  class WebGL2RenderingContext extends WebGLRenderingContext {
    getParameter(name) {
      return super.getParameter(name);
    }
    readPixels(...args) {
      return super.readPixels(...args);
    }
  }
  class Context {
    constructor(canvas) {
      this.canvas = canvas;
    }
    drawImage(from) {
      this.canvas.pixels = from.pixels.slice();
    }
    getImageData(x, y, w, h) {
      if (this.canvas.taint) throw Error("SecurityError");
      return { data: this.canvas.pixels.slice(0, w * h * 4) };
    }
    putImageData({ data }) {
      this.canvas.pixels = data.slice();
    }
  }
  class CanvasRenderingContext2D extends Context {
    getImageData(...args) {
      return super.getImageData(...args);
    }
  }
  class OffscreenCanvasRenderingContext2D extends Context {
    getImageData(...args) {
      return super.getImageData(...args);
    }
  }
  class HTMLCanvasElement {
    constructor(w = 0, h = 0) {
      this.width = w;
      this.height = h;
      this.taint = taint;
      this.pixels = new Uint8ClampedArray(w * h * 4).fill(255);
      this.ownerDocument = document;
    }
    getContext() {
      return new CanvasRenderingContext2D(this);
    }
    toDataURL(type) {
      if (this.taint) throw Error("SecurityError");
      return (type ?? "png") + ":" + this.pixels.join();
    }
    toBlob(done) {
      done(this.pixels.join());
    }
  }
  class OffscreenCanvas extends HTMLCanvasElement {
    getContext() {
      return new OffscreenCanvasRenderingContext2D(this);
    }
    async convertToBlob() {
      return this.pixels.join();
    }
  }
  class HTMLIFrameElement {
    constructor(inner) {
      this.inner = inner;
    }
  }
  getters(HTMLIFrameElement, {
    contentWindow() {
      return this.inner;
    },
    contentDocument() {
      return this.inner && { defaultView: this.inner };
    },
  });
  const document = { createElement: () => new HTMLCanvasElement() };
  return {
    Navigator,
    Screen,
    BatteryManager,
    GPUAdapterInfo,
    WebGLRenderingContext,
    WebGL2RenderingContext,
    CanvasRenderingContext2D,
    OffscreenCanvasRenderingContext2D,
    HTMLCanvasElement,
    OffscreenCanvas,
    HTMLIFrameElement,
    navigator: new Navigator(),
    screen: new Screen(),
    outerWidth: 1200,
    outerHeight: 800,
    canvas: () => new HTMLCanvasElement(width, width),
  };
}
const dressed = (plan = {}, options) => {
  const page = makePage(options);
  disguise({ seed: 12345, privacy: true, ...plan }, page);
  return page;
};

test("every site gets its own disguise, new after a restart", () => {
  const off = new Set(["https://off.example"]);
  const make = () =>
    new SiteDisguise(
      (o) => !off.has(o),
      () => true,
    );
  const one = make();
  const seed = (from, site) => from.plan(site).seed;
  assert.equal(seed(one, "https://a.example"), seed(one, "https://a.example"));
  assert.notEqual(
    seed(one, "https://a.example"),
    seed(one, "https://b.example"),
  );
  assert.notEqual(
    seed(one, "https://a.example"),
    seed(make(), "https://a.example"),
  );
  assert.equal(one.plan("https://a.example").privacy, true);
  // The owner switched it off for one site: only the wish of privacy remains.
  assert.deepEqual(one.plan("https://off.example"), { seed: 0, privacy: true });
  // Nothing to do at all.
  assert.equal(
    new SiteDisguise(
      () => false,
      () => false,
    ).plan("https://a.example"),
    undefined,
  );
  for (const strange of [undefined, 5, "", "null", "file:///C:/a"])
    assert.equal(one.plan(strange), undefined, String(strange));
});

test("the script asks for the site in the address bar, before the page", () => {
  asked.length = placed.length = 0;
  answer = undefined;
  open("https:", "https://a.example");
  assert.deepEqual(asked, [["disguise", "https://a.example"]]);
  assert.equal(placed.length, 0, "nothing is changed without a plan");
  answer = { seed: 5, privacy: true };
  open("about:", "null", ["https://frame.example", "https://top.example"]);
  assert.deepEqual(asked[1], ["disguise", "https://top.example"]);
  assert.deepEqual(placed[0].args, [answer]);
  // Pages of the browser are not touched.
  open("chrome-extension:", "chrome-extension://abc");
  open("file:", "null");
  assert.equal(asked.length, 2);
  // The code travels to the page as text and may use nothing from this file.
  const page = makePage();
  const run = new Function("return (" + placed[0].func + ")")();
  run(answer, page);
  assert.equal(page.navigator.hardwareConcurrency, 8);
});

test("the computer looks ordinary", () => {
  const page = dressed();
  const { navigator, screen } = page;
  assert.deepEqual(
    [navigator.hardwareConcurrency, navigator.deviceMemory],
    [8, 8],
  );
  assert.equal(navigator.globalPrivacyControl, true);
  // The window is the screen, therefore full screen keeps its real size.
  assert.deepEqual(
    [screen.width, screen.height, screen.availWidth, screen.availHeight],
    [1200, 800, 1200, 800],
  );
  assert.deepEqual(
    [screen.availLeft, screen.availTop, screen.isExtended],
    [0, 0, false],
  );
  page.outerWidth = 3440;
  assert.equal(screen.width, 3440);
  // An unknown size stays real.
  page.outerWidth = 0;
  assert.equal(screen.width, 3440);
  const battery = new page.BatteryManager();
  assert.deepEqual(
    [
      battery.charging,
      battery.chargingTime,
      battery.dischargingTime,
      battery.level,
    ],
    [true, 0, Infinity, 1],
  );
  const gpu = new page.GPUAdapterInfo();
  assert.equal(
    gpu.vendor + gpu.architecture + gpu.device + gpu.description,
    "",
  );
  // A wrong call fails the same way as in the original.
  assert.throws(() => page.Navigator.prototype.deviceMemory, TypeError);
  assert.match(
    Function.prototype.toString.call(
      Object.getOwnPropertyDescriptor(page.Navigator.prototype, "deviceMemory")
        .get,
    ),
    /native code/,
  );
});

test("the video card is named by a common one", () => {
  const page = dressed();
  for (const type of [
    page.WebGLRenderingContext,
    page.WebGL2RenderingContext,
  ]) {
    const gl = new type();
    assert.equal(gl.getParameter(37445), "Google Inc. (Intel)");
    assert.match(gl.getParameter(37446), /^ANGLE \(Intel, .*D3D11\)$/);
    assert.equal(gl.getParameter(1), "one");
  }
});

test("a drawing differs a little between sites and stays the same on one", () => {
  const read = (page) => page.canvas().toDataURL("x");
  const clean = read(makePage());
  const page = dressed();
  const first = read(page);
  assert.notEqual(first, clean);
  assert.equal(read(page), first);
  assert.notEqual(read(dressed({ seed: 777 })), first);
  const values = (text) => text.split(":").at(-1).split(",").map(Number);
  const before = values(clean),
    changed = values(first).filter((v, i) => v !== before[i]);
  assert(changed.length > 0 && changed.length <= 12);
  assert(
    changed.every((v) => v === 254),
    "the eye cannot see it",
  );
  // The page keeps its own drawing.
  const canvas = page.canvas();
  canvas.toDataURL();
  assert(canvas.pixels.every((v) => v === 255));
});

test("every way of reading a drawing is covered", async () => {
  const page = dressed();
  const plain = "255,".repeat(64 * 64 * 4).slice(0, -1);
  page.canvas().toBlob((data) => assert.notEqual(data, plain));
  const off = new page.OffscreenCanvas(64, 64);
  assert.notEqual(await off.convertToBlob(), plain);
  for (const canvas of [page.canvas(), off]) {
    const { data } = canvas.getContext("2d").getImageData(0, 0, 64, 64);
    assert.notEqual(data.join(), plain);
  }
  const pixels = new Uint8Array(64 * 64 * 4);
  new page.WebGLRenderingContext().readPixels(0, 0, 64, 64, 6408, 5121, pixels);
  assert.notEqual(pixels.join(), plain);
});

test("exact colours of small and hidden pictures are kept", () => {
  const page = dressed();
  // Charts find the object under the pointer by the colour of one point.
  const { data } = page.canvas().getContext("2d").getImageData(0, 0, 1, 1);
  assert.equal(data.join(), "255,255,255,255");
  const pixels = new Uint8Array(64 * 64 * 4);
  new page.WebGLRenderingContext({}).readPixels(
    0,
    0,
    64,
    64,
    6408,
    5121,
    pixels,
  );
  assert(
    pixels.every((v) => v === 255),
    "a hidden buffer",
  );
  new page.WebGLRenderingContext().readPixels(
    0,
    0,
    64,
    64,
    6408,
    5126,
    new Float32Array(4),
  );
  new page.WebGLRenderingContext().readPixels(0, 0, 64, 64, 6408, 5121, 0);
  const small = dressed({}, { width: 8 });
  assert.equal(
    small.canvas().toDataURL("x"),
    makePage({ width: 8 }).canvas().toDataURL("x"),
  );
  // Transparent points have no colour to change.
  const empty = page.canvas();
  empty.pixels.fill(0);
  assert(
    empty
      .toDataURL("x")
      .split(":")[1]
      .split(",")
      .every((v) => v === "0"),
  );
  // A closed drawing answers with the original error.
  assert.throws(
    () => dressed({}, { taint: true }).canvas().toDataURL(),
    /SecurityError/,
  );
});

test("an empty frame does not give the computer away", () => {
  const page = dressed(),
    inner = makePage();
  const frame = new page.HTMLIFrameElement(inner);
  assert.equal(frame.contentWindow.navigator.deviceMemory, 8);
  assert.equal(frame.contentWindow, inner);
  const other = makePage();
  new page.HTMLIFrameElement(other).contentDocument;
  assert.equal(other.navigator.deviceMemory, 8);
  assert.equal(new page.HTMLIFrameElement(null).contentWindow, null);
  assert.equal(new page.HTMLIFrameElement(null).contentDocument, null);
  // A frame of another site forbids any access.
  const strange = new Proxy(
    {},
    {
      get() {
        throw Error("SecurityError");
      },
    },
  );
  assert.equal(new page.HTMLIFrameElement(strange).contentWindow, strange);
});

test("missing parts are not a problem, and privacy works alone", () => {
  disguise({ seed: 1, privacy: true }, {});
  const page = dressed({ seed: 0 });
  assert.equal(page.navigator.globalPrivacyControl, true);
  assert.equal(page.navigator.deviceMemory, 16);
  assert.equal(
    dressed({ privacy: false }).navigator.globalPrivacyControl,
    undefined,
  );
});
