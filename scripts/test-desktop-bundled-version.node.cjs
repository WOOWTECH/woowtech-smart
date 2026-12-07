const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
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

// @electron/asar splits in-archive paths on the platform separator, so a path written with "/" is
// not found on Windows. Load it and the guard with Windows path rules to catch that on any host.
function withWindowsPathRules(run) {
  const windowsPath = {
    ...path,
    sep: path.win32.sep,
    dirname: path.win32.dirname,
    basename: path.win32.basename,
    join: path.win32.join,
  };
  const asarLib = path.dirname(require.resolve("@electron/asar"));
  const guard = require.resolve("../packages/desktop/scripts/bundled-version");
  const owned = (id) => id === guard || id.startsWith(asarLib + path.sep);
  const saved = Object.keys(require.cache)
    .filter(owned)
    .map((id) => [id, require.cache[id]]);
  for (const [id] of saved) delete require.cache[id];
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return request === "path" || request === "node:path"
      ? windowsPath
      : load.call(this, request, ...rest);
  };
  try {
    return run(require(guard));
  } finally {
    Module._load = load;
    for (const id of Object.keys(require.cache)) if (owned(id)) delete require.cache[id];
    for (const [id, cached] of saved) require.cache[id] = cached;
  }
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

test("finds the packaged daemon and CLI when paths use the Windows separator", async () => {
  const base = {
    ".": "0.18.2",
    "node_modules/@getpaseo/server": "0.18.2",
    "node_modules/@getpaseo/cli": "0.18.2",
  };
  const good = await fixture(base);
  const bad = await fixture({ ...base, "node_modules/@getpaseo/cli": "0.18.1" });
  try {
    withWindowsPathRules(({ assertBundledVersions: assertWithWindowsPaths }) => {
      assert.doesNotThrow(() => assertWithWindowsPaths(good.archive));
      assert.throws(() => assertWithWindowsPaths(bad.archive), /cli.*0\.18\.1.*0\.18\.2/);
    });
  } finally {
    fs.rmSync(good.root, { recursive: true, force: true });
    fs.rmSync(bad.root, { recursive: true, force: true });
  }
});
