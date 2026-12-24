// The icon of GitHub is a dark cat on nothing. On a dark tab it cannot be seen,
// and the page of the site does not know the colours of the browser.
function iconTone(data) {
  let solid = 0,
    dark = 0,
    light = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    solid++;
    const shade =
      data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    if (shade < 75) dark++;
    if (shade > 200) light++;
  }
  // Nothing to show, or the icon has a background of its own.
  if (!solid || solid > (data.length / 4) * 0.9) return "";
  if (dark > solid * 0.85) return "dark";
  return light > solid * 0.85 ? "light" : "";
}
const iconTones = new Map();
function markTone(picture) {
  const { src } = picture;
  let tone = iconTones.get(src);
  if (tone === undefined) {
    const side = 16;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const paper = canvas.getContext("2d", { willReadFrequently: true });
    paper.drawImage(picture, 0, 0, side, side);
    tone = iconTone(paper.getImageData(0, 0, side, side).data);
    if (iconTones.size >= 300) iconTones.clear();
    iconTones.set(src, tone);
  }
  if (tone) picture.dataset.tone = tone;
}
