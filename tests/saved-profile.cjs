// Reads the encrypted profile of a running test browser. Require this file
// before dist/main: the key is caught when the browser obtains it.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { ProfileKey } = require("../dist/profile-key");
const { Sealed } = require("../dist/sealed");
let key;
let found;
const ready = new Promise((resolve) => (found = resolve));
const { obtain } = ProfileKey.prototype;
ProfileKey.prototype.obtain = async function () {
  key = await obtain.call(this);
  found();
  return key;
};
const savedKey = () => key;
function savedText(root) {
  const { sealed } = JSON.parse(
    readFileSync(join(root, "profile.json"), "utf8"),
  );
  if (!sealed) throw Error("The profile is not encrypted");
  return new Sealed(key).open(sealed, "profile");
}
const savedProfile = (root) => JSON.parse(savedText(root));
module.exports = { ready, savedKey, savedText, savedProfile };
