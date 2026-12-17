function nightModeSettings(group, settings, send, section) {
  function control(label, key, type = "checkbox") {
    const input = el("input");
    input.id = "setting-" + key;
    input.type = type;
    input.setAttribute("aria-label", tr(label));
    input.addEventListener("input", () => input.setCustomValidity(""));
    input.onchange = () => {
      let value = input.checked;
      if (type === "time") {
        const other = key === "nightStart" ? "nightEnd" : "nightStart";
        if (
          !input.value ||
          input.value === section.querySelector("#setting-" + other).value
        ) {
          input.setCustomValidity(
            tr("Укажите разное время включения и выключения."),
          );
          input.reportValidity();
          input.value = input.defaultValue;
          return;
        }
        value = input.value;
      } else if (key === "nightModeActivation")
        value = input.checked ? "scheduled" : "manual";
      send("setting", key, value);
    };
    const text = el("label", tr(label));
    text.htmlFor = input.id;
    return row(text, input);
  }
  group(
    "Night Mode",
    control("Включить Night Mode", "nightModeEnabled"),
    control("Включать по расписанию", "nightModeActivation"),
    control("Время включения", "nightStart", "time"),
    control("Время выключения", "nightEnd", "time"),
    control("Анимация луны и волн", "nightAnimations"),
    row(
      el(
        "small",
        tr("Расписание использует местное время.") +
          " " +
          tr(
            "Режим действует во всех окнах. При ручном переключении расписание возобновится на ближайшей границе интервала.",
          ),
      ),
    ),
  );
  syncNightSettings(settings, section);
}
function syncNightSettings(s, parent = document) {
  if (!parent) return;
  for (const key of [
    "nightStart",
    "nightEnd",
    "nightModeEnabled",
    "nightModeActivation",
    "nightAnimations",
  ]) {
    const input = parent.querySelector("#setting-" + key);
    if (!input) continue;
    if (input.type === "time") {
      if (input.defaultValue !== s[key])
        input.defaultValue = input.value = s[key];
    } else
      input.checked =
        key === "nightModeActivation" ? s[key] === "scheduled" : s[key];
  }
}

// Software compositors avoid a changing full-window blur. Sample the local
// wallpaper once at reduced resolution, then blend it along the advancing rim.
function softBackdrop(theme, width) {
  if (!document.body.classList.contains("landing")) return null;
  const main = document.querySelector("main").getBoundingClientRect();
  const image = new Image();
  const wallpaper =
    document.documentElement.style.getPropertyValue("--custom-wallpaper") ||
    getComputedStyle(document.documentElement).getPropertyValue(
      "--landscape-" + theme,
    );
  image.src = wallpaper.trim().slice(4, -1).replaceAll('"', "");
  const surface = new OffscreenCanvas(
    Math.ceil(width / 5),
    Math.ceil(main.height / 5),
  );
  const brush = surface.getContext("2d");
  image.onload = () => {
    const ratio = Math.max(
      surface.width / image.width,
      surface.height / image.height,
    );
    const w = ratio * image.width,
      h = ratio * image.height;
    brush.filter = "blur(1px) saturate(12%)";
    brush.drawImage(image, (surface.width - w) / 2, surface.height - h, w, h);
  };
  return (c, amount) => {
    c.save();
    c.globalAlpha = amount * 0.52;
    c.drawImage(surface, 0, main.top, width, main.height);
    c.restore();
  };
}
class ThemeTransitionController {
  root = document.documentElement;
  reduce = matchMedia("(prefers-reduced-motion: reduce)");
  transitionState = "idle";
  constructor(button) {
    this.button = button;
    // Chromium retargets pointer events to <html> during a root view transition.
    // Only forward clicks inside the actual, visible title-bar controls.
    window.addEventListener("click", (e) => {
      if (!this.flight || e.target !== this.root || e.button !== 0) return;
      for (const control of document.querySelectorAll(
        "header #night, header .window, #turbo",
      )) {
        const r = control.getBoundingClientRect();
        if (
          e.clientX >= r.left &&
          e.clientX < r.right &&
          e.clientY >= r.top &&
          e.clientY < r.bottom
        ) {
          control.click();
          return;
        }
      }
    });
    this.reduce.addEventListener("change", () => this.finish());
    window.addEventListener("resize", () => this.finish());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.finish();
    });
  }
  update(s, welcome, external, software) {
    this.software = software;
    this.external = external;
    const enabled = !welcome && s.nightModeEnabled;
    const immediate =
      this.enabled === undefined ||
      welcome ||
      this.welcome ||
      !s.nightAnimations ||
      effects.instant ||
      document.hidden ||
      !document.startViewTransition;
    const baseChanged = this.baseTheme !== s.theme;
    const changed = this.enabled !== enabled;
    this.welcome = welcome;
    this.enabled = enabled;
    this.baseTheme = s.theme;
    this.button.setAttribute(
      "aria-label",
      tr(enabled ? "Выключить Night Mode" : "Включить Night Mode"),
    );
    this.button.setAttribute("aria-pressed", String(enabled));
    if (immediate || baseChanged) {
      this.finish();
      return;
    }
    if (!changed) return;
    this.transitionState = enabled ? "entering" : "exiting";
    if (!this.flight) this.start(enabled);
  }
  apply(enabled) {
    this.root.dataset.theme = this.root.hasAttribute("data-pixel")
      ? "pixel"
      : enabled
        ? "night"
        : this.baseTheme;
  }
  finish() {
    const f = this.flight;
    if (f) {
      this.flight = null;
      cancelAnimationFrame(f.frame);
      f.transition?.skipTransition();
      f.canvas.remove();
      f.canvas.width = f.canvas.height = 0;
      delete this.root.dataset.transition;
      this.root.style.removeProperty("--reveal");
      this.root.style.removeProperty("--haze");
    }
    this.transitionState = "idle";
    this.apply(this.enabled);
  }
  start(entering) {
    const started = performance.now();
    const canvas = document.createElement("canvas");
    canvas.id = "night-fx";
    canvas.setAttribute("aria-hidden", "true");
    const width = innerWidth,
      height = innerHeight;
    const simple =
      navigator.hardwareConcurrency <= 2 || navigator.deviceMemory <= 2;
    const software = simple || this.software;
    const frost = software ? softBackdrop(this.baseTheme, width) : null;
    const scale = Math.min(
      devicePixelRatio,
      software ? 0.82 : 1.75,
      Math.sqrt(3300000 / (width * height)),
    );
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const c = canvas.getContext("2d");
    if (!c) return this.finish();
    c.scale(scale, scale);
    const rect = this.button.getBoundingClientRect();
    const origin = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    // External pages occupy a native child view. Keep the flight on the visible shell.
    const external = this.external;
    const center = { x: width / 2, y: external ? 48 : height / 2 };
    const moon = new MoonAnimation(
      origin,
      center,
      external ? 24 : Math.min(82, height * 0.094),
    );
    const stars = new StarParticleSystem(simple);
    const waves = new WaveTransition(center, width, height, simple);
    const f = (this.flight = { canvas, progress: 0, frame: 0 });
    this.root.dataset.transition = this.transitionState;
    this.root.style.setProperty("--reveal", "circle(0px)");
    document.body.append(canvas);
    const transition = (f.transition = document.startViewTransition(() => {
      if (this.flight === f) this.apply(entering);
    }));
    transition.finished.then(() => {
      if (this.flight === f) this.finish();
    });
    const tick = (now) => {
      if (this.flight !== f) return;
      const forward = entering === this.enabled;
      // Count preparation time towards the target length, without dropping the opening flash.
      if (f.last === undefined)
        f.duration = Math.max(1800, 2320 - Math.max(0, now - started));
      const dt = f.last === undefined ? 0 : now - f.last;
      f.last = now;
      f.progress = clamp01(f.progress + (forward ? dt : -dt) / f.duration);
      const t = entering ? f.progress : 1 - f.progress;
      const haze = smooth(0.04, 0.45, t) * (1 - smooth(0.65, 0.89, t));
      if (!software)
        this.root.style.setProperty(
          "--haze",
          "blur(" +
            (haze * 3.5).toFixed(2) +
            "px) saturate(" +
            (1 - haze * 0.83).toFixed(3) +
            ")",
        );
      c.clearRect(0, 0, width, height);
      const mask = waves.draw(
        c,
        f.progress,
        entering,
        frost && (() => frost(c, haze)),
      );
      this.root.style.setProperty("--reveal", mask);
      stars.draw(c, moon, t, this.enabled, width, height);
      moon.draw(c, t);
      if (forward ? f.progress === 1 : f.progress === 0) this.finish();
      else f.frame = requestAnimationFrame(tick);
    };
    transition.ready.then(
      () => {
        if (this.flight === f) f.frame = requestAnimationFrame(tick);
      },
      () => {
        if (this.flight === f) this.finish();
      },
    );
  }
}
