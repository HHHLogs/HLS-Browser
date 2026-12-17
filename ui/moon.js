// Geometry and particles are functions of a single, reversible timeline.
const clamp01 = (n) => Math.max(0, Math.min(1, n));
function smooth(start, end, t) {
  const u = clamp01((t - start) / (end - start));
  return u * u * (3 - 2 * u);
}
function randomSource(seed) {
  return () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}
const tau = Math.PI * 2;
function glow(c, x, y, r, alpha) {
  if (alpha <= 0 || r <= 0) return;
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, "rgba(255,255,255," + alpha + ")");
  g.addColorStop(0.35, "rgba(250,250,250," + alpha * 0.34 + ")");
  g.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

// A lit sphere with multi-scale albedo and crater rims, rasterized once per flight.
function lunarSurface() {
  const size = 224,
    half = size / 2;
  const surface = new OffscreenCanvas(size, size);
  const c = surface.getContext("2d");
  const random = randomSource(778);
  const noise = Float32Array.from({ length: 65536 }, () => random() - 0.5);
  const at = (x, y) => noise[(x & 255) + ((y & 255) << 8)];
  function field(x, y, scale) {
    x /= scale;
    y /= scale;
    const i = Math.floor(x),
      j = Math.floor(y),
      u = smooth(0, 1, x - i),
      v = smooth(0, 1, y - j);
    return (
      (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) +
      (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v
    );
  }
  const texture = c.createImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5 - half) / half,
        ny = (y + 0.5 - half) / half;
      const r2 = nx * nx + ny * ny;
      if (r2 >= 1) continue;
      const z = Math.sqrt(1 - r2);
      const sun = Math.max(0, 0.88 * z - 0.35 * nx - 0.26 * ny);
      const sea =
        field(x, y, 39) +
        0.58 * field(x, y, 15) +
        0.35 * field(x, y, 6) +
        0.17 * field(x, y, 2);
      const luminance =
        (235 - 54 * smooth(0.07, 0.46, sea) + noise[x + y * size] * 19) *
          (0.45 + 0.65 * Math.sqrt(sun)) +
        52 * (1 - z) ** 4;
      const p = (x + y * size) * 4;
      texture.data[p] = luminance;
      texture.data[p + 1] = luminance;
      texture.data[p + 2] = luminance + 2;
      texture.data[p + 3] = 255;
    }
  c.putImageData(texture, 0, 0);
  c.globalCompositeOperation = "source-atop";
  for (let i = 0; i < 460; i++) {
    const x = random() * size,
      y = random() * size,
      r = 0.5 + random() ** 5 * 7;
    c.fillStyle = "#ffffff40";
    c.beginPath();
    c.arc(x + 0.5, y + 0.6, r, 0, tau);
    c.fill();
    c.fillStyle = "#1414181a";
    c.beginPath();
    c.arc(x, y, r, 0, tau);
    c.fill();
  }
  return surface;
}

class MoonAnimation {
  surface = lunarSurface();
  constructor(origin, center, scale) {
    this.origin = origin;
    this.center = center;
    this.scale = scale;
  }
  position(t) {
    const u = smooth(0.055, 0.465, t),
      v = 1 - u;
    const { origin: a, center: b } = this;
    return {
      x: a.x * v + b.x * u - 4 * u * v * (a.x - b.x) * 0.24,
      y: a.y * v + b.y * u - 4 * u * v * (b.y - a.y) * 0.2,
    };
  }
  draw(c, t) {
    const { origin: a } = this;
    const flash = smooth(0, 0.075, t) * (1 - smooth(0.08, 0.245, t));
    glow(c, a.x, a.y, 124, flash * 0.62);
    const { x, y } = this.position(t);
    const alpha = smooth(0.03, 0.14, t) * (1 - smooth(0.79, 0.99, t));
    if (!alpha) return;
    const r =
      this.scale *
      (0.09 + 0.91 * smooth(0.045, 0.48, t)) *
      (1 + 0.08 * smooth(0.75, 1, t));
    c.save();
    c.globalAlpha = alpha;
    glow(c, x, y, r * 3.8, 0.38);
    glow(c, x, y, r * 1.65, 0.84);
    c.translate(x, y);
    c.rotate((t - 0.48) * 0.24);
    c.drawImage(this.surface, -r, -r, 2 * r, 2 * r);
    c.strokeStyle = "#ffffffab";
    c.lineWidth = 1;
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.stroke();
    c.restore();
  }
}
class StarParticleSystem {
  constructor(simple) {
    const rand = randomSource(372);
    this.stars = Array.from({ length: simple ? 32 : 115 }, (_, i) => ({
      birth: 0.06 + rand() * 0.39,
      life: 0.13 + rand() * 0.19,
      x: rand(),
      y: rand(),
      size: i % 6 === 0 ? 2.5 + rand() * 3 : 0.55 + rand() * 1.1,
      phase: rand() * tau,
    }));
  }
  draw(c, moon, t, entering, width, height) {
    c.fillStyle = "white";
    const sparkle = (x, y, size, alpha) => {
      c.globalAlpha = clamp01(alpha);
      c.beginPath();
      if (size < 1.65) c.arc(x, y, size, 0, tau);
      else {
        for (let j = 0; j < 8; j++) {
          const r = j % 2 === 0 ? size : size * 0.24;
          c.lineTo(
            x + Math.cos((j * tau) / 8) * r,
            y + Math.sin((j * tau) / 8) * r * 1.3,
          );
        }
        c.closePath();
      }
      c.fill();
    };
    for (const s of this.stars) {
      const age = ((t - s.birth) * (entering ? 1 : -1)) / s.life;
      if (age > 0 && age < 1) {
        const p = moon.position(s.birth);
        const scatter = 9 + age * 64;
        sparkle(
          p.x + (s.x - 0.5) * scatter,
          p.y + (s.y - 0.5) * scatter + age * 26,
          s.size * (1 - age * 0.7),
          1 - age * age,
        );
      }
      const blink = 0.63 + 0.37 * Math.cos(t * 27 + s.phase);
      const alpha = smooth(0.23, 0.52, t) * (1 - smooth(0.77, 1, t)) * blink;
      if (alpha > 0.02)
        sparkle(s.x * width, s.y * height, s.size * 0.72, alpha);
    }
    c.globalAlpha = 1;
  }
}

class WaveTransition {
  constructor(center, w, h, simple) {
    this.center = center;
    this.extent = Math.hypot(w / 2, Math.max(center.y, h - center.y)) * 1.1;
    this.count = simple ? 44 : 100;
    this.simple = simple;
  }
  contour(progress, phase) {
    const points = [];
    for (let i = 0; i < this.count; i++) {
      const a = (tau * i) / this.count;
      const r =
        progress *
        this.extent *
        (1 + 0.027 * Math.sin(4 * a + phase) + 0.014 * Math.cos(7 * a - phase));
      points.push([
        this.center.x + r * Math.cos(a),
        this.center.y + r * Math.sin(a),
      ]);
    }
    return points;
  }
  draw(c, t, entering, frost) {
    const wave = entering ? (t - 0.445) / 0.43 : (t - 0.115) / 0.435;
    if (wave <= 0) {
      if (entering) frost?.();
      return "circle(0px)";
    }
    if (wave >= 1 && !entering) frost?.();
    if (wave >= 1.18) return "none";
    let mask = "none";
    for (let i = 0; i < (this.simple ? 1 : 3); i++) {
      const u = wave - i * 0.085;
      if (u <= 0 || u >= 1) continue;
      const points = this.contour(u * (1.32 - 0.32 * u), u * 5 - i * 0.5);
      if (i === 0)
        mask =
          "polygon(" +
          points
            .map(([x, y]) => x.toFixed(1) + "px " + y.toFixed(1) + "px")
            .join(",") +
          ")";
      c.beginPath();
      for (const [x, y] of points) c.lineTo(x, y);
      c.closePath();
      if (!i && frost) {
        c.save();
        if (entering)
          c.rect(
            -1,
            -1,
            c.canvas.width / c.getTransform().a + 2,
            c.canvas.height / c.getTransform().d + 2,
          );
        c.clip("evenodd");
        frost();
        c.restore();
        c.beginPath();
        for (const [x, y] of points) c.lineTo(x, y);
        c.closePath();
      }
      c.strokeStyle = "white";
      const alpha = ((1 - smooth(0.62, 1, u)) * smooth(0, 0.12, u)) / (1 + i);
      for (const [width, intensity] of [
        [36, 0.055],
        [14, 0.09],
        [4, 0.15],
        [1.2, 0.66],
      ]) {
        c.lineWidth = width;
        c.globalAlpha = alpha * intensity;
        c.stroke();
      }
    }
    c.globalAlpha = 1;
    return mask;
  }
}
