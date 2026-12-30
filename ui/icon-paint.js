// A small still copy of a site icon that is too heavy to keep or is a drawing.
async function smallIcon(source) {
  const side = 64;
  const picture = new Image();
  picture.src = source;
  try {
    await picture.decode();
  } catch {
    return;
  }
  const canvas = el("canvas");
  canvas.width = canvas.height = side;
  const width = picture.naturalWidth || side,
    height = picture.naturalHeight || side,
    scale = side / Math.max(width, height);
  const paper = canvas.getContext("2d");
  paper.drawImage(
    picture,
    (side - width * scale) / 2,
    (side - height * scale) / 2,
    width * scale,
    height * scale,
  );
  const { data } = paper.getImageData(0, 0, side, side);
  // An empty picture is worse than the usual globe.
  if (data.some((value, i) => i % 4 === 3 && value > 16))
    return canvas.toDataURL("image/png");
}
