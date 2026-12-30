import "./shield.mjs";
import "./models.mjs";
import "./vendor.mjs";
import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";

import sharp from "sharp";
import pngToIco from "png-to-ico";
import { fresh } from "./fresh.mjs";
const output = "ui/generated";
await mkdir(output, { recursive: true });
const names =
  "bed-double moon lock-keyhole key-round languages panels-top-left shield-alert shield moon-star sparkle toolbox wifi palette play pause folder folder-plus folder-minus bookmark-plus pin volume-2 volume-x house arrow-left arrow-right rotate-cw search ellipsis-vertical chevron-down chevron-right chevron-left layout-grid clock bookmark download puzzle settings cpu shield-check zap gamepad-2 plus x minus square copy globe check arrow-up-right sliders-horizontal pencil trash-2 grip-vertical eye eye-off arrow-up arrow-down maximize-2 minimize-2".split(
    " ",
  );
const symbols = await Promise.all(
  names.map(async (name) => {
    const svg = await readFile(
      "node_modules/lucide-static/icons/" + name + ".svg",
      "utf8",
    );
    return (
      '<symbol id="' +
      name +
      '" viewBox="0 0 24 24">' +
      svg.slice(
        svg.indexOf(">", svg.indexOf("<svg")) + 1,
        svg.indexOf("</svg>"),
      ) +
      "</symbol>"
    );
  }),
);
await writeFile(
  output + "/icons.svg",
  '<svg xmlns="http://www.w3.org/2000/svg">' + symbols.join("") + "</svg>",
);
await copyFile(
  "node_modules/lucide-static/LICENSE",
  output + "/lucide-license.txt",
);
// Local brand artwork from SVG Logos (CC0). No requests to providers during setup.
const logos = JSON.parse(
  await readFile("node_modules/@iconify-json/logos/icons.json", "utf8"),
);
for (const name of ["bing", "google-icon", "duckduckgo", "yandex-ru"]) {
  const brand = logos.icons[name];
  const box =
    name === "yandex-ru"
      ? "0 0 86 178"
      : `0 0 ${brand.width ?? logos.width} ${brand.height ?? logos.height}`;
  const body =
    name === "yandex-ru" ? brand.body.split("/>")[0] + "/>" : brand.body;
  await writeFile(
    output + "/" + name + ".svg",
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${body}</svg>`,
  );
}
const dictionary = await readFile("ui/en.json", "utf8");
await writeFile(output + "/locale.js", "const english=" + dictionary + ";");

// Reuse the real rail markup and animation in the transparent native overlay.
const island = (await readFile("ui/index.html", "utf8")).match(
  /<aside id="island"[\s\S]+?<\/aside>/,
)[0];
await writeFile(
  output + "/island.html",
  `<!doctype html>
<html class="native-island"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; base-uri 'none'">
${["style", "light", "night", "shell", "personal"].map((name) => '<link rel="stylesheet" href="../' + name + '.css">').join("")}
</head><body><svg width="0" height="0" aria-hidden="true">${symbols.join("")}</svg>${island}
<script src="locale.js"></script><script src="../island.js"></script><script src="../island-view.js"></script></body></html>`,
);

// Drawing the pictures takes most of the build, and they rarely change.
const wallpapers = ["jade", "iris", "rose", "amber", "morning", "landscape"];
const bundled = (name) => ["landscape", "morning"].includes(name);
const wallpaper = (name) =>
  bundled(name) ? "ui/" + name + ".png" : "assets/wallpapers/" + name + ".png";
const drawn = await fresh(
  "node_modules/.hls-pictures",
  [
    "scripts/assets.mjs",
    "scripts/pixel-assets.mjs",
    "package-lock.json",
    "assets/file_00000000da8c81f9a1852b1aeb688aaf.png",
    "assets/file_00000000170881f992f110f8a772cd3d.webp",
    "assets/file_0000000044e881f994686f762067b333.png",
    ...wallpapers.map(wallpaper),
  ],
  [
    ...["app.ico", "app.png", "wordmark.png", "cyrillic.woff2", "latin.woff2"],
    ...["pixelify-license.txt", "pixel-brand.png", "pixel-hls.png"],
    ...["pixel-ridge.png", "pixel-mask.png"],
    ...wallpapers.map((name) => name + "-small.webp"),
    ...wallpapers.filter((name) => !bundled(name)).map((n) => n + ".webp"),
  ].map((file) => output + "/" + file),
  draw,
);
console.log(drawn ? "Pictures drawn" : "Pictures are up to date");

async function draw() {
  // Only remove transparent padding. All output sizes use the same square canvas.
  const image = sharp(
    "assets/file_00000000da8c81f9a1852b1aeb688aaf.png",
  ).extract({ left: 155, top: 158, width: 920, height: 920 });
  // The wordmark is the only non-interactive crop from the reference.
  await sharp("assets/file_00000000170881f992f110f8a772cd3d.webp")
    .extract({ left: 515, top: 226, width: 530, height: 198 })
    .png()
    .toFile(output + "/wordmark.png");
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
  const images = await Promise.all(
    sizes.map((size) =>
      image
        .clone()
        .resize(size, size, { fit: "contain", background: "#0000" })
        .png()
        .toBuffer(),
    ),
  );
  await writeFile(output + "/app.ico", await pngToIco(images));
  await writeFile(output + "/app.png", images.at(-1));

  await import("./pixel-assets.mjs");

  // Ship compressed backgrounds and separate thumbnails so opening Themes
  // doesn't decode four full-resolution landscapes.
  for (const name of wallpapers) {
    const source = sharp(wallpaper(name));
    await source
      .clone()
      .resize(320, 170)
      .webp({ quality: 80 })
      .toFile(output + "/" + name + "-small.webp");
    if (!bundled(name))
      await source.webp({ quality: 91 }).toFile(output + "/" + name + ".webp");
  }
}
