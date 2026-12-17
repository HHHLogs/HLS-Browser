import sharp from "sharp";
import { copyFile } from "node:fs/promises";
const source = "assets/file_0000000044e881f994686f762067b333.png";
const output = "ui/generated/";
const family = "node_modules/@fontsource/pixelify-sans/";
for (const subset of ["cyrillic", "latin"])
  await copyFile(
    family + "files/pixelify-sans-" + subset + "-400-normal.woff2",
    output + subset + ".woff2",
  );
await copyFile(family + "LICENSE", output + "pixelify-license.txt");

// Extract only the noninteractive artwork. Exclude the reference frame,
// matrix, shortcuts, search box and status widgets from the landscape.
const crop = (left, top, width, height) =>
  sharp(source).extract({ left, top, width, height });
await crop(24, 12, 66, 50)
  .png()
  .toFile(output + "pixel-brand.png");
// Key out the dark backing around the wordmark so the moving sky can
// show through the gaps between the letters and orbit.
const lettering = await crop(590, 190, 520, 240).ensureAlpha().raw().toBuffer();
for (let p = 0; p < lettering.length; p += 4)
  lettering[p + 3] = Math.min(255, Math.max(0, (lettering[p + 1] - 35) * 3));
await sharp(lettering, { raw: { width: 520, height: 240, channels: 4 } })
  .png()
  .toFile(output + "pixel-hls.png");
const width = 1652,
  height = 390;
const raw = { width, height, channels: 4 };
const scene = await crop(10, 538, width, height).ensureAlpha().raw().toBuffer();
// The crest slopes down to the valley beneath the row of shortcuts.
const ridge = [
  [0, 561],
  [175, 566],
  [245, 534],
  [382, 590],
  [535, 600],
  [568, 610],
  [569, 620],
  [1098, 620],
  [1100, 603],
  [1180, 590],
  [1290, 596],
  [1410, 564],
  [1490, 564],
  [1555, 534],
  [1651, 540],
];
for (let x = 0; x < width; x++) {
  const i = ridge.findIndex(([u]) => u >= x);
  const [a, b] = ridge[Math.max(0, i - 1)],
    [u, v] = ridge[i];
  const edge = b + ((v - b) * (x - a)) / Math.max(1, u - a) - 538;
  for (let y = 0; y < height; y++) {
    const p = (y * width + x) * 4;
    const alpha = Math.max(0, Math.min(1, (y - edge) / 42));
    scene[p + 3] = Math.round(255 * alpha);
    if (y >= 278 && (x < 330 || x > 1220)) {
      // Extend only the unoccluded water underneath the two footer controls.
      const sx = x < 330 ? 672 - x : 1210 - ((x - 1220) % 216);
      const q = (y * width + sx) * 4;
      for (let k = 0; k < 3; k++)
        scene[p + k] = Math.round(scene[q + k] * 0.57);
    }
  }
}
await sharp(scene, { raw })
  .png()
  .toFile(output + "pixel-ridge.png");

// A tiny alpha atlas used as a stepped dissolve mask. Each frame has the
// same random thresholds so a cell changes state just once per transition.
const frames = 33,
  cols = 104,
  rows = 60;
const mask = Buffer.alloc(cols * rows * frames * 4);
let seed = 17;
for (let y = 0; y < rows; y++)
  for (let x = 0; x < cols; x++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const level =
      1 +
      Math.floor(
        (frames - 1) * ((0.52 * seed) / 4294967296 + (0.48 * y) / rows),
      );
    for (let i = level; i < frames; i++)
      mask[(y * cols * frames + i * cols + x) * 4 + 3] = 255;
  }
await sharp(mask, { raw: { width: cols * frames, height: rows, channels: 4 } })
  .png()
  .toFile(output + "pixel-mask.png");
