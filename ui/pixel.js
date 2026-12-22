// The workspace owns its tabs in the main process. One View Transition holds
// the outgoing shell until the incoming workspace and its data have arrived.
class PixelTransition {
  root = document.documentElement;
  constructor() {
    window.addEventListener("resize", () => this.end());
    effects.addEventListener("change", () => {
      if (effects.instant) this.end();
    });
    window.addEventListener("click", (e) => {
      if (!this.flight || e.target !== this.root) return;
      for (const b of document.querySelectorAll(
        "header .logo,header .window,header #turbo,footer #turboMode",
      )) {
        const r = b.getBoundingClientRect();
        if (
          e.clientX >= r.left &&
          e.clientX < r.right &&
          e.clientY >= r.top &&
          e.clientY < r.bottom
        ) {
          b.click();
          return;
        }
      }
    });
  }
  toggle() {
    if (!state || state.welcomeStep !== null || $("dialog[open]")) return;
    if (this.pending) {
      this.again = !this.again;
      return;
    }
    this.end();
    themeTransition.finish();
    if (state.pixel) this.root.dataset.theme = "pixel";
    this.pending = true;
    if (effects.instant || !document.startViewTransition) {
      send("switchSpace", false);
      return;
    }
    const entering = !state.pixel;
    const canvas = el("canvas");
    canvas.id = "pixel-flight";
    canvas.ariaHidden = "true";
    const W = innerWidth,
      H = innerHeight;
    const reduced = state.settings.pixelReduced;
    const scale = Math.min(
      devicePixelRatio,
      state.softwareGraphics ? 0.66 : 1.75,
      Math.sqrt(2400000 / W / H),
    );
    canvas.width = Math.ceil(W * scale);
    canvas.height = Math.ceil(H * scale);
    const c = canvas.getContext("2d");
    c.scale(scale, scale);
    const f = (this.flight = { canvas, frame: 0 });
    document.querySelectorAll(".running-edge").forEach((node) => node.remove());
    this.root.dataset.shifting = entering ? "enter" : "leave";
    pixels.sync();
    ambient.sync();
    document.body.append(canvas);
    const random = randomSource(354);
    const dots = Array.from(
      {
        length: reduced
          ? 620
          : state.softwareGraphics
            ? 2100
            : Math.min(5200, Math.max(2600, Math.floor((W * H) / 340))),
      },
      () => ({
        x: random() * W,
        y: random() * H,
        s: 2 + random() * 5,
        seed: random(),
        speed: 0.6 + random(),
        dx: random() * 2 - 1,
      }),
    );
    // On CPU compositors avoid scaling two full-window alpha masks. Cover
    // cells directly on the particle layer and swap surfaces at full coverage.
    const cells = state.softwareGraphics
      ? Float32Array.from(
          { length: 104 * 60 },
          (_, i) => 0.52 * random() + (0.48 * Math.floor(i / 104)) / 60,
        )
      : null;
    f.vt = document.startViewTransition(
      () =>
        new Promise((resolve) => {
          this.resolve = resolve;
          send("switchSpace", this.flight === f);
        }),
    );
    f.vt.finished.then(() => {
      if (this.flight === f) this.end();
    });
    let start;
    const tick = (now) => {
      if (this.flight !== f) return;
      start ??= now;
      const t = clamp01((now - start) / (reduced ? 950 : 2140));
      f.progress = t;
      const fall = smooth(0.01, 0.37, t),
        form = smooth(0.51, 0.96, t);
      const out = Math.round(32 * (1 - fall)),
        incoming = Math.round(32 * form);
      c.clearRect(0, 0, W, H);
      if (cells) {
        const old = t < 0.44;
        if (old !== f.old) {
          this.root.style.setProperty("--hold", old ? "1" : "0");
          f.old = old;
        }
        c.globalAlpha = 1;
        c.fillStyle = "black";
        const dw = canvas.width / 104,
          dh = canvas.height / 60;
        c.resetTransform();
        if (fall === 1 && form === 0)
          c.fillRect(0, 0, canvas.width, canvas.height);
        else
          for (let i = 0; i < cells.length; i++) {
            if (old ? cells[i] >= fall : cells[i] < form) continue;
            c.fillRect(
              Math.floor((i % 104) * dw),
              Math.floor(Math.floor(i / 104) * dh),
              Math.ceil(dw),
              Math.ceil(dh),
            );
          }
        c.scale(scale, scale);
      } else if (out !== f.out) {
        this.root.style.setProperty("--outgoing", (out * 100) / 32 + "%");
        f.out = out;
      }
      if (!cells && incoming !== f.incoming) {
        this.root.style.setProperty("--incoming", (incoming * 100) / 32 + "%");
        f.incoming = incoming;
      }
      const change = smooth(entering ? 0.09 : 0.34, entering ? 0.34 : 0.67, t);
      const stars = entering ? 0 : change;
      const green = entering ? change : 1 - change;
      const color =
        "rgb(" +
        Math.round(85 - green * 40) +
        "," +
        Math.round(185 + green * 69) +
        "," +
        Math.round(255 - green * 152) +
        ")";
      c.fillStyle = color;
      const alpha = smooth(0, 0.14, t) * (1 - smooth(0.79, 1, t));
      for (const d of dots) {
        const launch = smooth(0.01 + (d.y / H) * 0.15, 0.38, t);
        const arrival = smooth(0.48 + d.seed * 0.19, 0.93 + d.seed * 0.07, t);
        const drift = launch * (1 - arrival);
        const x = Math.round(d.x + d.dx * drift * W * 0.074);
        const rain = ((d.y + H * t * d.speed * 1.5) % (H + 96)) - 48;
        const y = Math.round(d.y * (1 - drift) + rain * drift);
        const size = Math.round(d.s * (0.65 + 0.35 * drift));
        c.globalAlpha = alpha * (0.2 + 0.8 * d.seed);
        c.fillRect(x, y, size, size);
        if (d.seed < (state.softwareGraphics ? 0.79 : 0.68)) continue;
        if (stars > 0.01) {
          c.globalAlpha = alpha * stars * d.seed;
          const r = size * stars * 1.7;
          c.fillRect(x - r, y + size * 0.38, r * 2 + size, 1.3);
          c.fillRect(x + size * 0.38, y - r, 1.3, r * 2 + size);
        }
        if (d.seed > 0.9 && drift > 0.1) {
          for (let j = 1; j <= 6; j++) {
            c.globalAlpha = (alpha * drift * (1 - stars) * (7 - j)) / 10;
            c.fillRect(x, y - j * 9, size, size);
          }
        }
        c.globalAlpha = alpha * 0.12;
        c.fillRect(x - size, y - size, size * 3, size * 3);
      }
      if (t >= 1) this.end();
      else f.frame = requestAnimationFrame(tick);
    };
    f.vt.ready.then(
      () => {
        if (this.flight === f) f.frame = requestAnimationFrame(tick);
      },
      () => {
        if (this.flight === f) this.end();
      },
    );
  }
  committed() {
    this.pending = false;
    this.resolve?.();
    this.resolve = null;
    if (this.again) {
      this.again = false;
      this.toggle();
    }
  }
  end() {
    const f = this.flight;
    if (!f) return;
    this.flight = null;
    cancelAnimationFrame(f.frame);
    f.vt?.skipTransition();
    f.canvas.remove();
    f.canvas.width = f.canvas.height = 0;
    delete this.root.dataset.shifting;
    for (const name of ["--outgoing", "--incoming", "--hold"])
      this.root.style.removeProperty(name);
    send("spaceReady");
    pixels.sync();
    ambient.sync();
  }
}

function pixelOptions() {
  return [
    ["pixelDensity", "Плотность матрицы"],
    ["pixelIntensity", "Интенсивность свечения"],
    ["pixelReduced", "Уменьшить движение"],
  ].map(([key, title]) => {
    const input = el("input");
    input.type = key === "pixelReduced" ? "checkbox" : "range";
    input.ariaLabel = tr(title);
    input.dataset.option = key;
    if (input.type === "checkbox") input.checked = state.settings[key];
    else {
      input.min = 0;
      input.max = 100;
      input.value = state.settings[key];
    }
    input.onchange = () =>
      send(
        "setting",
        key,
        input.type === "checkbox" ? input.checked : Number(input.value),
      );
    return row(el("span", tr(title)), input);
  });
}
function editGroup(tab) {
  const d = el("dialog"),
    form = el("form"),
    input = el("input");
  input.value = tab.group;
  input.maxLength = 24;
  input.placeholder = tr("Без группы");

  const label = el("label", tr("Группа"));
  label.append(input);
  const cancel = button(tr("Отмена"), () => d.close());
  cancel.type = "button";
  const ok = button(tr("Сохранить"), null, "primary");
  nameOptions(input, [
    ...new Set(state.tabs.map((t) => t.group).filter(Boolean)),
  ]);
  form.append(label, cancel, ok);
  d.append(form);
  form.onsubmit = (e) => {
    e.preventDefault();
    send("group", tab.id, input.value);
    d.close();
  };
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
  input.select();
}

// Matrix, orbit and button particles have independent lifetimes but share
// one frame callback. No animation loop survives a hidden window or Turbo.
class PixelEffects {
  drops = [];
  sparks = [];
  pointer = { x: -500, y: -500 };
  constructor() {
    effects.addEventListener("change", () => this.sync());
    window.addEventListener("resize", () => this.resize());
    document.addEventListener("pointerover", (e) => {
      if (!this.live || state.settings.pixelReduced) return;
      const node = e.target.closest("button,.tab,.engine,.search");
      if (node && node !== this.hover?.parentNode) this.trace(node);
    });
    document.addEventListener("pointermove", (e) => {
      if (!this.sky) return;
      this.pointer = { x: e.clientX, y: e.clientY - this.top };
    });
    document.addEventListener("pointerout", (e) => {
      if (!e.relatedTarget) this.pointer = { x: -500, y: -500 };
      if (this.hover && !this.hover.parentNode?.contains(e.relatedTarget))
        this.untrace();
    });
    document.addEventListener("pointerdown", (e) => {
      if (!this.live || !e.target.closest("button,.tab")) return;
      this.burst(e.clientX, e.clientY, 16);
    });
    new MutationObserver(() => this.sync()).observe($("main"), {
      childList: true,
    });
  }
  untrace() {
    const rim = this.hover;
    this.hover = null;
    if (!rim) return;
    if (!this.live || effects.instant) {
      rim.remove();
      return;
    }
    effects
      .play(rim, [{ opacity: 1 }, { opacity: 0 }], 135)
      .finished.catch(() => {})
      .finally(() => rim.remove());
  }
  trace(node) {
    this.untrace();
    const w = node.clientWidth - 2,
      h = node.clientHeight - 2;
    if (w < 22 || h < 22) return;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg"),
      path = document.createElementNS(ns, "path");
    svg.classList.add("running-edge");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute(
      "d",
      `M11 1 H${w - 9}v3h5v3h3v5h3 V${h - 9}h-3v5h-3v3h-5v3 H11v-3H6v-3H3v-5H1 V11h2V6h3V3h5Z`,
    );
    path.setAttribute("pathLength", "120");
    svg.append(path);
    node.append(svg);
    this.hover = svg;
  }
  sync() {
    const live =
      state?.pixel &&
      !effects.instant &&
      !pixelSwitch.flight &&
      !current?.error;
    const parent = live && $(".landing .start");
    const opts = state?.settings;
    const key = live
      ? [opts.pixelDensity, opts.pixelIntensity, opts.pixelReduced].join("/")
      : "";
    if (live === this.live && parent === this.parent && key === this.key)
      return;
    this.stop();
    this.live = live;
    this.parent = parent;
    this.key = key;
    document.documentElement.toggleAttribute(
      "data-pixel-calm",
      !!opts?.pixelReduced,
    );
    if (!parent || !opts.pixelIntensity) return;
    this.sky = el("canvas", null, "pixel-sky");
    this.sky.ariaHidden = "true";
    parent.prepend(this.sky);
    const logo = parent.querySelector("h1:not(.hero-value)");
    if (logo) {
      this.orbit = el("canvas", null, "orbit");
      this.orbit.width = 520;
      this.orbit.height = 240;
      this.orbit.ariaHidden = "true";
      logo.append(this.orbit);
    }
    if (!this.lamp) {
      this.lamp = new OffscreenCanvas(48, 48);
      const l = this.lamp.getContext("2d"),
        halo = l.createRadialGradient(24, 24, 1, 24, 24, 24);
      halo.addColorStop(0, "#96ffb7");
      halo.addColorStop(0.19, "#19ff7735");
      halo.addColorStop(1, "#00ff5700");
      l.fillStyle = halo;
      l.fillRect(0, 0, 48, 48);
    }
    this.resize();
    if (opts.pixelIntensity && (opts.pixelDensity || this.orbit)) this.wake();
  }
  resize() {
    if (this.fx) {
      this.fx.width = innerWidth;
      this.fx.height = innerHeight;
    }
    if (!this.sky) return;
    const r = this.parent.getBoundingClientRect();
    this.top = r.top;
    const w = (this.sky.width = Math.max(
      1,
      Math.min(
        1600,
        Math.round(r.width * (state.softwareGraphics ? 0.6 : 1)),
        Math.floor(Math.sqrt((1500000 * r.width) / Math.max(r.height, 1))),
      ),
    ));
    const h = (this.sky.height = Math.round((r.height * w) / r.width));
    const random = randomSource(885);
    const count = Math.floor(state.settings.pixelDensity * 1.14);
    this.drops = Array.from({ length: count }, (_, i) => ({
      x: ((i + 0.3 + random() * 0.5) * w) / count,
      offset: random(),
      speed: 0.065 + random() * 0.107,
      light: 0.52 + random() * 0.7,
      length: 10 + Math.round(random() * 28),
      size: Math.max(3, Math.round(w * (0.003 + random() * 0.0024))),
    }));
    // Render each trail once, then move one bitmap per column.
    const sprites = new Map();
    for (const drop of this.drops) {
      const n = drop.size,
        step = n + Math.max(1, Math.round(w / 800));
      const key = n + "-" + drop.length;
      if (!sprites.has(key)) {
        const sprite = new OffscreenCanvas(n * 7, drop.length * step + n * 7);
        const brush = sprite.getContext("2d");
        brush.fillStyle = "#04ff52";
        for (let i = 0; i < drop.length; i++) {
          brush.globalAlpha = i === 0 ? 1 : 0.49 * (1 - i / drop.length);
          brush.fillRect(n * 3, sprite.height - 4 * n - i * step, n, n);
        }
        brush.globalAlpha = 1;
        brush.drawImage(this.lamp, 0, sprite.height - n * 7, n * 7, n * 7);
        brush.fillStyle = "#32ff80";
        brush.fillRect(n * 3, sprite.height - 4 * n, n, n);
        brush.fillStyle = "#baffcc";
        brush.fillRect(n * 3 + 1, sprite.height - 4 * n + 1, n - 2, 1);
        sprites.set(key, sprite);
      }
      drop.sprite = sprites.get(key);
    }
  }
  wake() {
    if (!this.frame && this.live) this.frame = requestAnimationFrame(this.tick);
  }
  drawSky(t) {
    const { pixelIntensity, pixelReduced } = state.settings;
    const a = pixelIntensity / 100;
    if (!a) return;
    if (pixelReduced) t *= 0.38;
    if (state.softwareGraphics && !pixelReduced)
      document.documentElement.style.setProperty(
        "--edge-light",
        String(0.76 + 0.22 * Math.sin(t * 1.1)),
      );
    const c = this.sky.getContext("2d"),
      w = this.sky.width,
      h = this.sky.height;
    const k = w / this.parent.clientWidth;
    c.clearRect(0, 0, w, h);
    c.fillStyle = "#04ff52";
    for (const d of this.drops) {
      const y = ((d.offset + t * d.speed) % 1) * h * 0.88;
      const size = d.size;
      const center = Math.abs(d.x / w - 0.5);
      const opacity =
        a *
        d.light *
        (0.05 + 0.95 * smooth(0.115, 0.22, center)) *
        (1 - smooth(0.6, 0.9, y / h));
      const dist = Math.hypot(d.x - this.pointer.x * k, y - this.pointer.y * k);
      const shift =
        Math.sign(d.x - this.pointer.x * k) * 14 * (1 - smooth(0, 142, dist));
      c.globalAlpha = Math.min(1, opacity * 1.16);
      c.drawImage(
        d.sprite,
        Math.round(d.x + shift - size * 3),
        Math.round(y + size * 4 - d.sprite.height),
      );
    }
    if (!this.orbit) return;
    const o = this.orbit.getContext("2d");
    o.clearRect(0, 0, 520, 240);
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 25; i++) {
        const angle = t * 1.34 + j * Math.PI - i * 0.021;
        const x = 260 + 224 * Math.cos(angle) + 49 * Math.sin(angle);
        const y = 122 - 70 * Math.cos(angle) + 50 * Math.sin(angle);
        const s = 1 - i / 25;
        o.globalAlpha = s * a;
        o.fillStyle = "#ddffdf";
        o.fillRect(
          Math.floor(x / 4) * 4,
          Math.floor(y / 4) * 4,
          3 + s * 4,
          3 + s * 4,
        );
        o.fillStyle = "#2bff65";
        o.globalAlpha = s * a * 0.14;
        o.fillRect(x - 6, y - 6, 17, 17);
      }
  }
  tick = (now) => {
    this.frame = 0;
    if (!this.live) return;
    if (this.sky) this.drawSky(now * 0.001);
    if (this.fx) {
      const c = this.fx.getContext("2d");
      c.clearRect(0, 0, this.fx.width, this.fx.height);
      this.sparks = this.sparks.filter((p) => {
        const u = (now - p.time) / 390;
        if (u >= 1) return false;
        c.globalAlpha = clamp01(1 - u);
        c.fillStyle = p.color;
        c.fillRect(p.x + u * p.dx, p.y + p.dy * u + 56 * u * u, 3, 3);
        return true;
      });
      if (!this.sparks.length) this.release("fx");
    }
    if (this.fx) this.wake();
    else if (
      this.sky &&
      state.settings.pixelIntensity &&
      (this.drops.length || this.orbit)
    ) {
      const ms = state.settings.pixelReduced
        ? 80
        : state.softwareGraphics
          ? 115
          : 0;
      if (ms) this.timer = setTimeout(() => this.wake(), ms);
      else this.wake();
    }
  };
  burst(x, y, n, width = 0) {
    if (!this.live) return;
    if (!this.fx) {
      this.fx = el("canvas", null, "pixel-burst");
      this.fx.ariaHidden = "true";
      this.fx.width = innerWidth;
      this.fx.height = innerHeight;
      document.body.append(this.fx);
    }
    if (state.settings.pixelReduced) n = Math.ceil(n * 0.3);
    const time = performance.now();
    for (let i = 0; i < n; i++)
      this.sparks.push({
        time,
        x: x + width * Math.random(),
        y,
        dx: Math.random() * 106 - 53,
        dy: Math.random() * 106 - 97,
        color: i % 4 ? "#46ff84" : "#dbffe4",
      });
    if (this.sparks.length > 320)
      this.sparks.splice(0, this.sparks.length - 320);
    clearTimeout(this.timer);
    this.wake();
  }
  assemble(node) {
    if (!this.live) return;
    node.classList.add("assemble");
    const finish = (e) => {
      if (e.target !== node) return;
      node.classList.remove("assemble");
      node.removeEventListener("animationend", finish);
      node.removeEventListener("animationcancel", finish);
    };
    node.addEventListener("animationend", finish);
    node.addEventListener("animationcancel", finish);
  }
  shatter(ghost, r) {
    if (!this.live) {
      ghost.remove();
      return;
    }
    this.burst(r.x, r.top + r.height * 0.66, 85, r.width);
    ghost.classList.add("disperse");
    Promise.allSettled(ghost.getAnimations().map((a) => a.finished)).then(() =>
      ghost.remove(),
    );
  }
  release(key) {
    const node = this[key];
    if (node) {
      node.remove();
      node.width = node.height = 0;
      this[key] = null;
    }
  }
  stop() {
    this.live = false;
    this.untrace();
    this.lamp = null;
    clearTimeout(this.timer);
    this.timer = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    document.documentElement.style.removeProperty("--edge-light");
    for (const name of ["sky", "orbit", "fx"]) this.release(name);
    this.drops = [];
    this.sparks = [];
  }
}
