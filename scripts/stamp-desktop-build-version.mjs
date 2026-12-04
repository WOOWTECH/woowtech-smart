import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Desktop-only tags may differ from the monorepo version. The managed daemon
// compares its server version with the installed desktop version, and the
// bundled CLI reports its own package version. Stamp all three after npm ci.
const [version, root = process.cwd()] = process.argv.slice(2);
const semver =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
if (!version || !semver.test(version))
  throw new Error("A valid desktop release version is required");

const packages = [
  { dir: "desktop" },
  { dir: "server", name: "@getpaseo/server" },
  { dir: "cli", name: "@getpaseo/cli" },
].map(({ dir, name }) => {
  const file = path.join(root, "packages", dir, "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  if (name && pkg.name !== name) throw new Error(`Unexpected package at ${file}: ${pkg.name}`);
  return { file, pkg };
});

for (const { file, pkg } of packages) {
  pkg.version = version;
  writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
}
