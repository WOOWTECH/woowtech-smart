import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const tool = fileURLToPath(new URL("tools/mobile-licenses.mjs", import.meta.url));
const license = { name: "BSD-3-Clause", url: "https://example.test/bsd" };
const uniqueLicense = { name: "Known", url: "https://example.test/known" };
const entry = (name, version, documentId) => ({
  id: `maven:${name}:${version}`,
  name,
  version,
  platforms: ["android"],
  licenses: [license],
  documentIds: [documentId],
});

function assemble(component) {
  const dir = mkdtempSync(path.join(tmpdir(), "mobile-licenses-"));
  try {
    const files = {
      current: {
        entries: [
          { ...entry("other:module", "1", "apache"), licenses: [license, uniqueLicense] },
          entry("reviewed:module", "1", "bsd"),
        ],
        documents: { apache: "Apache notice", bsd: "Reviewed BSD notice" },
      },
      js: { packages: [] },
      maven: { components: [component] },
      pods: { pods: [] },
    };
    for (const [name, value] of Object.entries(files)) {
      writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(value));
    }
    const output = path.join(dir, "output.json");
    execFileSync(
      process.execPath,
      [
        tool,
        "assemble",
        ...["current", "js", "maven", "pods"].map((name) => path.join(dir, `${name}.json`)),
        output,
        path.join(dir, "report.md"),
      ],
      { cwd: dir },
    );
    return {
      ...JSON.parse(readFileSync(output, "utf8")),
      report: readFileSync(path.join(dir, "report.md"), "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("preserves the reviewed notice for an unchanged Maven component", () => {
  const result = assemble({
    name: "reviewed:module",
    version: "1",
    licenses: [license],
    licenseSource: "pom",
  });
  assert.deepEqual(result.entries[0].documentIds, ["bsd"]);
  assert.equal(result.documents.bsd, "Reviewed BSD notice");
});

test("uses a package's new notice even for the same component and version", () => {
  const result = assemble({
    name: "reviewed:module",
    version: "1",
    licenses: [license],
    licenseSource: "pom",
    notices: ["New package notice"],
  });
  assert.deepEqual(
    result.entries[0].documentIds.map((id) => result.documents[id]),
    ["New package notice"],
  );
});

test("does not choose an ambiguous notice for a different component version", () => {
  const result = assemble({
    name: "reviewed:module",
    version: "2",
    licenses: [license],
    licenseSource: "pom",
  });
  assert.deepEqual(result.entries[0].documentIds, []);
  assert.match(result.report, /reviewed:module:2: no known license text/);
});

test("uses an unambiguous known notice for a new component", () => {
  const result = assemble({
    name: "new:module",
    version: "1",
    licenses: [uniqueLicense],
    licenseSource: "pom",
  });
  assert.deepEqual(result.entries[0].documentIds, ["apache"]);
});

test("reports a missing notice even when another declared license has a known text", () => {
  const result = assemble({
    name: "new:module",
    version: "1",
    licenses: [uniqueLicense, license],
    licenseSource: "pom",
  });
  assert.deepEqual(result.entries[0].documentIds, ["apache"]);
  assert.match(result.report, /new:module:1: some declared licenses have no unambiguous text/);
});

test("does not reuse the reviewed notice when the declared license changed", () => {
  const result = assemble({
    name: "reviewed:module",
    version: "1",
    licenses: [{ name: "Apache-2.0", url: license.url }],
    licenseSource: "pom",
  });
  assert.deepEqual(result.entries[0].documentIds, []);
  assert.match(result.report, /reviewed:module:1: no known license text/);
});

test("leaves the notice unresolved when a changed license has no known text", () => {
  const result = assemble({
    name: "reviewed:module",
    version: "1",
    licenses: [{ name: "New license", url: "https://example.test/new" }],
    licenseSource: "pom",
  });
  assert.deepEqual(result.entries[0].documentIds, []);
  assert.match(result.report, /reviewed:module:1: no known license text/);
});
