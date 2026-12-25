// The native candidates' cross-brand scan (woowtech/tools/native-bundle-scan.mjs), which
// native-parity.mjs verify-mobile runs on the exported iOS and Android bundles and verify-android
// on the APK's assets/index.android.bundle. It uses check-export.mjs's list of the other brands'
// marks, so the web export and the native bundles are held to the same names and hosts.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { deflateRawSync } from "node:zlib";

import {
  assertBrandOnly,
  markEncodings,
  readZipEntry,
  scanBundles,
} from "./tools/native-bundle-scan.mjs";
import { brandChecks, otherBrandMarks } from "./web/check-export.mjs";

const require = createRequire(import.meta.url);
const { loadBrand } = require("./brands/index.cjs");
const woowtech = loadBrand("woowtech");
const apporo = loadBrand("apporo");

// What a brand's bundle holds of its generated BRAND object (packages/protocol/src/brand-values.ts).
const ownStrings = (brand) =>
  `var BRAND={name:"${brand.name}",relayHost:"${brand.services.relayHost}",` +
  `web:{host:"${brand.web.host}"}};\n`;
const bundle = (label, text) => ({ label, bytes: Buffer.from(text, "utf8") });

test("the native scan forbids exactly the other brands' marks the web export check forbids", () => {
  for (const id of ["woowtech", "apporo"]) {
    const marks = otherBrandMarks(id);
    assert.ok(marks.length > 0);
    const { forbidden } = brandChecks(id);
    for (const mark of marks)
      assert.ok(forbidden.includes(mark), `${mark} is forbidden on the web`);
  }
  assert.ok(otherBrandMarks("apporo").includes("relay.woowtech.io"));
  assert.ok(otherBrandMarks("apporo").includes("woowtech smart"));
  assert.ok(otherBrandMarks("apporo").includes("渥屋智能"));
  assert.ok(otherBrandMarks("woowtech").includes("relay.apporo.ai"));
  assert.ok(otherBrandMarks("woowtech").includes("Apporo smart"));
});

test("a bundle with only its own brand's strings passes", () => {
  for (const brand of [woowtech, apporo]) {
    const { failures } = scanBundles(brand, [
      bundle("ios bundle index.hbc", ownStrings(brand)),
      bundle("android bundle index.hbc", ownStrings(brand)),
    ]);
    assert.deepEqual(failures, [], brand.id);
    assert.doesNotThrow(() => assertBrandOnly(brand, [bundle("ios", ownStrings(brand))]));
  }
});

test("an Apporo bundle naming woowtech smart's relay fails and says where and what", () => {
  const leaked = bundle(
    "android bundle _expo/static/js/android/index-1.hbc",
    `${ownStrings(apporo)}fetch("https://relay.woowtech.io/ws");\n`,
  );
  const { failures } = scanBundles(apporo, [bundle("ios bundle", ownStrings(apporo)), leaked]);
  assert.deepEqual(failures, [
    'android bundle _expo/static/js/android/index-1.hbc contains another brand\'s "relay.woowtech.io" ' +
      "(UTF-8): shared code still names it, and it would ship in Apporo smart",
  ]);
  assert.throws(
    () => assertBrandOnly(apporo, [leaked]),
    (error) =>
      error.message.startsWith("Cross-brand scan of apporo's native bundles failed:") &&
      error.message.includes('another brand\'s "relay.woowtech.io"'),
  );
});

test("a woowtech smart bundle naming Apporo's host fails", () => {
  const { failures } = scanBundles(woowtech, [
    bundle("ios bundle", `${ownStrings(woowtech)}const u="https://smart.apporo.ai";`),
  ]);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /another brand's "smart\.apporo\.ai"/);
});

test("a non-ASCII mark is found as Hermes stores it (UTF-16LE) and as a minifier escapes it", () => {
  assert.deepEqual(
    markEncodings("渥屋智能").map(({ form }) => form),
    ["UTF-8", "UTF-16LE", "\\u escapes", "\\u escapes"],
  );
  const hermes = Buffer.concat([
    Buffer.from(ownStrings(apporo), "ascii"),
    Buffer.from("渥屋智能桌面版", "utf16le"),
  ]);
  const hermesFailures = scanBundles(apporo, [{ label: "ios bundle", bytes: hermes }]).failures;
  assert.equal(hermesFailures.length, 1);
  assert.match(hermesFailures[0], /"渥屋智能" \(UTF-16LE\)/);
  for (const escaped of ["\\u6e25\\u5c4b\\u667a\\u80fd", "\\u6E25\\u5C4B\\u667A\\u80FD"]) {
    const failures = scanBundles(apporo, [
      bundle("android bundle", `${ownStrings(apporo)}t="${escaped}";`),
    ]).failures;
    assert.equal(failures.length, 1, escaped);
    assert.match(failures[0], /"渥屋智能" \(\\u escapes\)/);
  }
});

test("a bundle without its own brand's strings fails, so an unreadable bundle cannot pass", () => {
  const { failures } = scanBundles(apporo, [bundle("android bundle", "Æ\u0000compressed")]);
  assert.equal(failures.length, 3);
  assert.match(failures[0], /does not contain Apporo smart's "relay\.apporo\.ai"/);
  assert.deepEqual(scanBundles(apporo, []).failures, ["there are no bundles to scan"]);
});

/** A zip file (no CRCs: readZipEntry does not check them) with `entries` stored or deflated. */
function writeZip(file, entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, deflate } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const body = deflate ? deflateRawSync(data) : data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    // An extra field, as zipalign leaves one, so the data does not start right after the name.
    local.writeUInt16LE(4, 28);
    const extra = Buffer.alloc(4);
    locals.push(local, nameBytes, extra, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + extra.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  writeFileSync(file, Buffer.concat([...locals, directory, end]));
}

test("verify-android's APK reader finds assets/index.android.bundle, stored or deflated", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "woowtech-native-scan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = "assets/index.android.bundle";
  for (const deflate of [false, true]) {
    const apk = path.join(dir, `candidate-${deflate}.apk`);
    const clean = Buffer.from(ownStrings(apporo), "utf8");
    writeZip(apk, [
      { name: "AndroidManifest.xml", data: Buffer.from("<manifest/>"), deflate },
      { name: entry, data: clean, deflate },
    ]);
    assert.deepEqual(readZipEntry(apk, entry), clean);
    assert.equal(readZipEntry(apk, "assets/missing.bundle"), null);
    assert.deepEqual(
      scanBundles(apporo, [{ label: `APK ${entry}`, bytes: readZipEntry(apk, entry) }]).failures,
      [],
    );

    const leakedApk = path.join(dir, `leaked-${deflate}.apk`);
    writeZip(leakedApk, [
      {
        name: entry,
        data: Buffer.from(`${ownStrings(apporo)}"push.woowtech.io"`, "utf8"),
        deflate,
      },
    ]);
    assert.throws(
      () =>
        assertBrandOnly(apporo, [{ label: `APK ${entry}`, bytes: readZipEntry(leakedApk, entry) }]),
      /APK assets\/index\.android\.bundle contains another brand's "push\.woowtech\.io"/,
    );
  }
  const notZip = path.join(dir, "not.apk");
  writeFileSync(notZip, "plain text");
  assert.throws(() => readZipEntry(notZip, entry), /is not a zip file/);
});
