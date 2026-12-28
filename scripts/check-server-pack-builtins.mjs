#!/usr/bin/env node
// woowtech smart: the built-in plugins must survive `npm pack` of @getpaseo/server.
//
// build:lib copies ../../plugins into dist/server/builtin-plugins after Better Paseo's
// build-builtin step writes its prepared entries (index.client.ts, server/builtin.js). npm pack
// applies every .gitignore/.npmignore it finds under the package's "files", and Better Paseo's
// .gitignore lists exactly those generated entries, so a copied ignore file drops them from the
// tarball. The daemon then falls back to compiling index.client.tsx from source, which needs
// remend and @shikijs/* that only Better Paseo's own node_modules hold, and logs
// "Failed to start built-in plugin ... Could not resolve "remend"" (review host, Docker image).
//
// This check packs the built server (scripts are skipped; run it after build:server), unpacks
// the tarball into an empty temp directory with no node_modules above it, and compiles every
// built-in plugin there with the daemon's own compiler, the way an installed daemon does.
//
//   node scripts/check-server-pack-builtins.mjs
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const serverRoot = path.join(repo, "packages", "server");
const serverDist = path.join(serverRoot, "dist", "server", "server", "plugins");
const version = JSON.parse(readFileSync(path.join(serverRoot, "package.json"), "utf8")).version;

const requiredFiles = [
  "better-paseo/index.client.ts",
  "better-paseo/index.server.ts",
  "better-paseo/server/builtin.js",
  "better-paseo/server/tasks-chunk.ts",
];

function findIgnoreFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...findIgnoreFiles(full));
    else if (entry.name === ".gitignore" || entry.name === ".npmignore") found.push(full);
  }
  return found;
}

const work = mkdtempSync(path.join(tmpdir(), "paseo-server-pack-"));
const failures = [];
try {
  execFileSync(
    "npm",
    ["pack", "--ignore-scripts", "--workspace=@getpaseo/server", "--pack-destination", work],
    { cwd: repo, stdio: ["ignore", "ignore", "inherit"] },
  );
  const tarball = readdirSync(work).find((name) => name.endsWith(".tgz"));
  if (!tarball) throw new Error(`npm pack wrote no tarball into ${work}`);
  execFileSync("tar", ["-xzf", path.join(work, tarball), "-C", work]);
  const builtinRoot = path.join(work, "package", "dist", "server", "builtin-plugins");

  const sourceIgnores = findIgnoreFiles(path.join(serverRoot, "dist", "server", "builtin-plugins"));
  for (const file of sourceIgnores) {
    failures.push(`ignore file copied into the packed tree: ${path.relative(serverRoot, file)}`);
  }
  for (const relative of requiredFiles) {
    if (!existsSync(path.join(builtinRoot, relative))) {
      failures.push(`missing from the tarball: dist/server/builtin-plugins/${relative}`);
    }
  }

  const { builtinPlugins } = await import(
    pathToFileURL(path.join(serverDist, "builtin", "index.js")).href
  );
  const { compileDirectoryPlugin } = await import(
    pathToFileURL(path.join(serverDist, "compiler-build.js")).href
  );
  for (const id of builtinPlugins) {
    try {
      await compileDirectoryPlugin(path.join(builtinRoot, id), version, id);
      console.log(`ok   ${id}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log(`FAIL ${id}`);
      failures.push(`${id}: ${message.split("\n").slice(0, 6).join("\n  ")}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\nPacked @getpaseo/server ${version}: ${failures.length} problem(s)`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}
console.log(
  `\nPacked @getpaseo/server ${version}: every built-in plugin compiles from the tarball`,
);
