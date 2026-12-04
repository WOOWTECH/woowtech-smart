import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("./stamp-desktop-build-version.mjs", import.meta.url));
const names = {
  desktop: "io.woowtech.smart.desktop",
  server: "@getpaseo/server",
  cli: "@getpaseo/cli",
  app: "@getpaseo/app",
};

function fixture() {
  const dir = mkdtempSync(path.join(tmpdir(), "desktop-version-"));
  for (const [pkg, name] of Object.entries(names)) {
    const folder = path.join(dir, "packages", pkg);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "package.json"),
      JSON.stringify({ name, version: "0.18.1", other: true }),
    );
  }
  return dir;
}
const read = (dir, pkg) =>
  JSON.parse(readFileSync(path.join(dir, "packages", pkg, "package.json"), "utf8"));

test("desktop-only release stamps desktop, server and CLI without changing the app", () => {
  const dir = fixture();
  try {
    execFileSync(process.execPath, [script, "0.18.2", dir]);
    for (const pkg of ["desktop", "server", "cli"])
      assert.deepEqual(read(dir, pkg), {
        name: names[pkg],
        version: "0.18.2",
        other: true,
      });
    assert.equal(read(dir, "app").version, "0.18.1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("supports beta versions and rejects invalid input without partial changes", () => {
  const dir = fixture();
  try {
    const bad = spawnSync(process.execPath, [script, "not-a-version", dir]);
    assert.notEqual(bad.status, 0);
    for (const pkg of ["desktop", "server", "cli"]) assert.equal(read(dir, pkg).version, "0.18.1");
    execFileSync(process.execPath, [script, "0.18.2-beta.1", dir]);
    for (const pkg of ["desktop", "server", "cli"])
      assert.equal(read(dir, pkg).version, "0.18.2-beta.1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
