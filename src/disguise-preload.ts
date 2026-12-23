import { contextBridge, ipcRenderer } from "electron";

// A seed of 0 leaves the marks of the computer as they are.
export type Disguise = { seed: number; privacy: boolean };

// Background scripts of a page (workers) are out of reach and still see the
// number of cores and the memory. Runs inside the page before its own scripts. It travels there as text, so
// it may use nothing from this file.
export function disguise(plan: Disguise, page: any = globalThis) {
  const covered = new WeakSet<object>();
  type Call = (original: () => any, self: any, args: any[]) => any;
  // A proxy still calls itself native code and has the original name.
  const wrap = (
    owner: any,
    name: string,
    kind: "value" | "get",
    call: Call,
  ) => {
    const found = owner && Object.getOwnPropertyDescriptor(owner, name);
    if (typeof found?.[kind] !== "function") return;
    const native = found[kind];
    found[kind] = new Proxy(native, {
      apply: (target, self, args) =>
        call(() => Reflect.apply(target, self, args), self, args),
    });
    Object.defineProperty(owner, name, found);
  };
  // The original goes first: a wrong call must fail as usual.
  const fixed = (owner: any, values: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(values))
      wrap(owner, name, "get", (original) => (original(), value));
  };
  // Twelve points become one shade darker or lighter. Which ones depends on
  // the site, so two sites cannot recognise one computer by a drawing.
  const least = 1024 * 4;
  const touch = (data: Uint8Array | Uint8ClampedArray) => {
    if (data.length < least) return;
    let state = plan.seed;
    const next = () =>
      (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 4;
    for (let left = 12, tries = 0; left && tries < 4000; tries++) {
      const point = (next() % (data.length >> 2)) * 4;
      if (data[point + 3] !== 255) continue;
      data[point + (next() % 3)] ^= 1;
      left--;
    }
  };
  const cover = (scope: any) => {
    if (covered.has(scope)) return;
    covered.add(scope);
    const type = (name: string) => scope[name]?.prototype;
    if (plan.privacy && type("Navigator"))
      Object.defineProperty(type("Navigator"), "globalPrivacyControl", {
        configurable: true,
        enumerable: true,
        get: () => true,
      });
    // A page can take an untouched copy of everything from an empty frame.
    const inside = (window: any) => {
      try {
        if (window?.navigator) cover(window);
      } catch {
        // A frame of another site. It has a disguise of its own.
      }
    };
    const frame = type("HTMLIFrameElement");
    wrap(frame, "contentWindow", "get", (original) => {
      const window = original();
      inside(window);
      return window;
    });
    wrap(frame, "contentDocument", "get", (original) => {
      const document = original();
      inside(document?.defaultView);
      return document;
    });
    if (!plan.seed) return;
    fixed(type("Navigator"), { hardwareConcurrency: 8, deviceMemory: 8 });
    fixed(type("Screen"), { availLeft: 0, availTop: 0, isExtended: false });
    // The window is the screen. In full screen that is the real size.
    for (const [name, side] of [
      ["width", "outerWidth"],
      ["availWidth", "outerWidth"],
      ["height", "outerHeight"],
      ["availHeight", "outerHeight"],
    ])
      wrap(type("Screen"), name, "get", (original) => {
        const real = original();
        return scope[side] || real;
      });
    fixed(type("BatteryManager"), {
      charging: true,
      chargingTime: 0,
      dischargingTime: Infinity,
      level: 1,
    });
    fixed(type("GPUAdapterInfo"), {
      vendor: "",
      architecture: "",
      device: "",
      description: "",
    });
    const cards: Record<number, string> = {
      37445: "Google Inc. (Intel)",
      37446:
        "ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E92) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    };
    for (const name of ["WebGLRenderingContext", "WebGL2RenderingContext"]) {
      wrap(type(name), "getParameter", "value", (original, _, [key]) => {
        const real = original();
        return real && cards[key] ? cards[key] : real;
      });
      wrap(type(name), "readPixels", "value", (original, self, args) => {
        original();
        // Only what is shown: programs keep exact numbers in hidden buffers.
        if (args[6] instanceof Uint8Array && !self.getParameter(36006))
          touch(args[6]);
      });
    }
    for (const name of [
      "CanvasRenderingContext2D",
      "OffscreenCanvasRenderingContext2D",
    ])
      wrap(type(name), "getImageData", "value", (original) => {
        const image = original();
        touch(image.data);
        return image;
      });
    const altered = (canvas: any) => {
      const { width, height } = canvas;
      if (width * height * 4 < least) return canvas;
      const copy = canvas.ownerDocument
        ? canvas.ownerDocument.createElement("canvas")
        : new scope.OffscreenCanvas(width, height);
      copy.width = width;
      copy.height = height;
      const pen = copy.getContext("2d");
      pen.drawImage(canvas, 0, 0);
      // Reading is where the points change.
      pen.putImageData(pen.getImageData(0, 0, width, height), 0, 0);
      return copy;
    };
    const written = (owner: any, name: string) => {
      const native = owner?.[name];
      wrap(owner, name, "value", (original, self, args) => {
        let copy;
        try {
          copy = altered(self);
        } catch {
          // The original explains what is wrong with the drawing.
          return original();
        }
        return Reflect.apply(native, copy, args);
      });
    };
    written(type("HTMLCanvasElement"), "toDataURL");
    written(type("HTMLCanvasElement"), "toBlob");
    written(type("OffscreenCanvas"), "convertToBlob");
  };
  cover(page);
}

// Frames without an address of their own belong to the page around them.
if (/^(https?|about|blob|data):$/.test(location.protocol)) {
  const site = location.ancestorOrigins[location.ancestorOrigins.length - 1];
  const plan: Disguise | undefined = ipcRenderer.sendSync(
    "disguise",
    site ?? location.origin,
  );
  if (plan) contextBridge.executeInMainWorld({ func: disguise, args: [plan] });
}
