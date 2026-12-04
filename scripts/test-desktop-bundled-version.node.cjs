const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const asar = require("@electron/asar");
const { assertBundledVersions } = require("../packages/desktop/scripts/bundled-version");

async function fixture(versions) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-asar-versions-"));
  const src = path.join(root, "src");
  for (const [name, version] of Object.entries(versions)) {
    const file = path.join(src, name, "package.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const packageName = name.startsWith("node_modules/")
      ? name.slice("node_modules/".length)
      : name;
    fs.writeFileSync(file, JSON.stringify({ name: packageName, version }));
  }
  const archive = path.join(root, "app.asar");
  await asar.createPackage(src, archive);
  return { root, archive };
}

test("checks the packaged daemon and CLI against the actual desktop version", async () => {
  const names = {
    ".": "0.18.2",
    "node_modules/@getpaseo/server": "0.18.1",
    "node_modules/@getpaseo/cli": "0.18.1",
  };
  const { root, archive } = await fixture(names);
  try {
    assert.throws(() => assertBundledVersions(archive), /server.*0\.18\.1.*0\.18\.2/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("accepts matching versions and rejects a mismatched CLI", async () => {
  const base = {
    ".": "0.18.2",
    "node_modules/@getpaseo/server": "0.18.2",
    "node_modules/@getpaseo/cli": "0.18.2",
  };
  const good = await fixture(base);
  const bad = await fixture({
    ...base,
    "node_modules/@getpaseo/cli": "0.18.1",
  });
  try {
    assert.doesNotThrow(() => assertBundledVersions(good.archive));
    assert.throws(() => assertBundledVersions(bad.archive), /cli.*0\.18\.1.*0\.18\.2/);
  } finally {
    fs.rmSync(good.root, { recursive: true, force: true });
    fs.rmSync(bad.root, { recursive: true, force: true });
  }
});
