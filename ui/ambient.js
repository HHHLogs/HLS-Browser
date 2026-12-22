class NightAmbientEngine {
  constructor() {
    const random = randomSource(550);
    this.stars = Array.from({ length: 28 }, () => [
      random(),
      random(),
      random() * 6,
    ]);
  }
  draw(c, t, w, h) {
    c.fillStyle = "white";
    for (const [x, y, p] of this.stars) {
      c.globalAlpha = 0.1 + 0.08 * Math.sin(t * 0.7 + p);
      c.fillRect(x * w, y * h + 5 * Math.sin(t * 0.16 + p), 1.4, 1.4);
    }
    for (let i = 0; i < 3; i++) {
      const wave = (x) =>
        h *
        (0.64 +
          0.15 * Math.sin((x / w) * 5 + t * 0.14 + i * 0.52) +
          0.05 * Math.cos((x / w) * 8 - t * 0.2 + i));
      c.beginPath();
      for (let x = 0; x <= w + 15; x += 15) c.lineTo(x, wave(x));
      c.globalAlpha = 0.032 + 0.012 * Math.sin(t * 0.43 + i);
      c.strokeStyle = "#fff";
      c.lineWidth = 1;
      c.stroke();
      c.lineTo(w, h);
      c.lineTo(0, h);
      c.closePath();
      const fill = c.createLinearGradient(0, h * 0.4, 0, h);
      fill.addColorStop(0, "#eee");
      fill.addColorStop(1, "#eee0");
      c.fillStyle = fill;
      c.fill();
    }
    c.globalAlpha = 1;
    glow(
      c,
      w * (0.5 + 0.2 * Math.sin(t * 0.11)),
      h * 0.6,
      w * 0.42,
      0.037 + 0.015 * Math.sin(t * 0.5),
    );
  }
}
class AmbientController {
  constructor() {
    this.root = document.documentElement;
    const update = () => this.sync();
    const observer = new MutationObserver(update);
    observer.observe(this.root, {
      attributes: true,
      attributeFilter: ["data-theme", "data-transition"],
    });
    observer.observe(document.querySelector("main"), { childList: true });
    observer.observe(document.querySelector("#welcome"), {
      attributes: true,
      attributeFilter: ["open"],
    });
    effects.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    window.addEventListener("resize", () => this.resize());
  }
  sync() {
    const home = document.querySelector(".landing .start");
    const theme = this.root.dataset.theme;
    const prefs = state?.settings;
    const live =
      home &&
      !document.hidden &&
      !effects.instant &&
      !this.root.dataset.transition &&
      !this.root.hasAttribute("data-shifting") &&
      !document.querySelector("#welcome").open &&
      prefs;
    const ambient =
      live &&
      prefs.ambient !== false &&
      (theme === "night" || theme === "dark");
    const trail = live && prefs.trail !== false && theme === "dark";
    const key = [ambient ? theme : "", !!trail].join("/");
    if (this.parent === home && this.key === key) return;
    this.stop();
    this.parent = home;
    this.key = key;
    if (!ambient && !trail) return;
    this.canvas = el("canvas", null, "ambient");
    this.canvas.ariaHidden = "true";
    home.prepend(this.canvas);
    this.ctx = this.canvas.getContext("2d");
    this.resize();
    this.engine = ambient
      ? theme === "night"
        ? new NightAmbientEngine()
        : new StandardAmbientEngine()
      : null;
    if (ambient) home.dataset.ambient = theme;
    this.trail = trail ? new CursorStarTrail() : null;
    home.onpointermove = (e) => {
      if (theme !== "dark" || (!this.engine && !this.trail)) return;
      const x = e.clientX,
        y = e.clientY - this.top;
      if (this.engine) {
        home.style.setProperty("--px", (x / innerWidth - 0.5) * 10 + "px");
        home.style.setProperty(
          "--py",
          (y / home.clientHeight - 0.5) * 7 + "px",
        );
      }
      this.trail?.add(x, y, performance.now());
      if (!this.frame) {
        clearTimeout(this.timer);
        this.frame = requestAnimationFrame(this.tick);
      }
    };
    if (ambient) this.frame = requestAnimationFrame(this.tick);
  }
  resize() {
    if (!this.canvas) return;
    const r = this.parent.getBoundingClientRect();
    this.top = r.top;
    const scale = Math.min(
      1,
      Math.sqrt(
        (state?.softwareGraphics ? 520000 : 1000000) / (r.width * r.height),
      ),
    );
    this.canvas.width = Math.ceil(r.width * scale);
    this.canvas.height = Math.ceil(r.height * scale);
    this.ctx.scale(scale, scale);
    this.logo = this.parent.querySelector("h1 img");
    this.w = r.width;
    this.h = r.height;
  }
  tick = (now) => {
    this.frame = 0;
    const c = this.ctx;
    c.clearRect(0, 0, this.w, this.h);
    this.engine?.draw(c, now * 0.001, this.w, this.h);
    if (
      state.softwareGraphics &&
      this.logo &&
      this.engine instanceof StandardAmbientEngine
    )
      this.logo.style.opacity = String(0.94 + 0.06 * Math.sin(now * 0.0006));
    if (this.trail?.draw(c, now)) this.frame = requestAnimationFrame(this.tick);
    else if (this.engine)
      this.timer = setTimeout(
        () => (this.frame = requestAnimationFrame(this.tick)),
        state.softwareGraphics ? 215 : 72,
      );
  };
  stop() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.timer);
    this.timer = undefined;
    this.frame = 0;
    if (this.parent) {
      this.parent.onpointermove = null;
      delete this.parent.dataset.ambient;
      for (const key of ["--px", "--py"]) this.parent.style.removeProperty(key);
    }
    if (this.canvas) {
      this.canvas.remove();
      this.canvas.width = this.canvas.height = 0;
    }
    if (this.logo) this.logo.style.opacity = "";
    this.logo = this.canvas = this.engine = this.ctx = this.trail = null;
  }
}
class StandardAmbientEngine {
  constructor() {
    const random = randomSource(219);
    this.stars = Array.from({ length: 60 }, () => [
      random(),
      random() * 0.62,
      random() * 6,
      random() * 1.3 + 0.45,
    ]);
  }
  draw(c, t, w, h) {
    c.fillStyle = "#d6f4ff";
    for (const [x, y, p, r] of this.stars) {
      c.globalAlpha = 0.22 + 0.2 * Math.sin(t * (0.7 + r * 0.22) + p);
      c.fillRect(w * x, h * y, r, r);
    }
    c.globalAlpha = 0.7;
    glow(c, w * (0.5 + 0.29 * Math.sin(t * 0.18)), h * 0.28, w * 0.29, 0.05);
    c.globalAlpha = 1;
  }
}
class CursorStarTrail {
  points = [];
  add(x, y, now) {
    const a = this.points.at(-1);
    const distance = a ? Math.hypot(x - a.x, y - a.y) : 0;
    if (a && distance < 6) return;
    const steps =
      !a || now - a.time > 100 ? 1 : Math.min(28, Math.ceil(distance / 9));
    for (let j = 1; j <= steps; j++) {
      const k = 1 - j / steps;
      this.points.push({
        x: x + (a ? a.x - x : 0) * k,
        y: y + (a ? a.y - y : 0) * k,
        time: now - (a ? now - a.time : 0) * k,
        r: 1.4 + Math.random() * 2.8,
        join: j > 1 || (!!a && now - a.time < 100),
      });
    }
    if (this.points.length > 100)
      this.points.splice(0, this.points.length - 100);
  }
  draw(c, now) {
    while (this.points.length && now - this.points[0].time > 520)
      this.points.shift();
    c.save();
    c.strokeStyle = "#86dfff";
    c.lineWidth = 0.85;
    let last;
    for (const p of this.points) {
      const t = clamp01((now - p.time) / 520);
      const a = (1 - t) ** 1.6 * smooth(0, 0.07, t);
      if (last && p.join) {
        c.globalAlpha = a * 0.6;
        c.beginPath();
        c.moveTo(last.x, last.y);
        c.lineTo(p.x, p.y);
        c.stroke();
      }
      last = p;
      c.globalAlpha = a;
      const r = p.r * (1 - t) * (0.9 + 0.16 * Math.sin(t * 18 + p.r));
      glow(c, p.x, p.y, r * 2.6, 0.42);
      c.fillStyle = p.r < 2.7 ? "#76cfff" : "white";
      c.beginPath();
      for (let j = 0; j < 8; j++) {
        const size = j % 2 ? r * 0.25 : r;
        c.lineTo(
          p.x + size * Math.cos((j * Math.PI) / 4),
          p.y + size * Math.sin((j * Math.PI) / 4),
        );
      }
      c.fill();
    }
    c.restore();
    return this.points.length;
  }
}
