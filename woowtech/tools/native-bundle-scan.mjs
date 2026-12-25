// The native candidates' cross-brand check (native-parity.mjs verify-mobile and verify-android):
// a brand's iOS and Android JavaScript bundles must not hold another brand's names or addresses,
// the same marks the web export is checked for (woowtech/web/check-export.mjs otherBrandMarks).
// For Apporo smart that would be woowtech smart's hosts or name left in shared code.
//
// Release bundles are Hermes bytecode, not JavaScript text. Hermes keeps an ASCII string as one
// byte a character and any other string as UTF-16LE; a minified JavaScript bundle writes a
// non-ASCII character as a \uXXXX escape. Each mark is looked for in all of those forms.
import { closeSync, openSync, readSync, fstatSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

import { otherBrandMarks } from "../web/check-export.mjs";

const NON_ASCII = /[\u0080-\uffff]/;

/** The byte sequences a bundle can hold `mark` as, with what each one is. */
export function markEncodings(mark) {
  const forms = [{ form: "UTF-8", bytes: Buffer.from(mark, "utf8") }];
  if (NON_ASCII.test(mark)) {
    forms.push({ form: "UTF-16LE", bytes: Buffer.from(mark, "utf16le") });
    // Without the u flag the pattern matches UTF-16 code units, as JavaScript escapes them.
    for (const upper of [false, true]) {
      const escaped = mark.replace(/[\u0080-\uffff]/g, (unit) => {
        const hex = unit.charCodeAt(0).toString(16).padStart(4, "0");
        return `\\u${upper ? hex.toUpperCase() : hex}`;
      });
      forms.push({ form: "\\u escapes", bytes: Buffer.from(escaped, "ascii") });
    }
  }
  return forms;
}

function findMark(bytes, mark) {
  return markEncodings(mark).find(({ bytes: needle }) => bytes.includes(needle))?.form ?? null;
}

/**
 * Checks `bundles` ({ label, bytes }) of `brand` (its woowtech/brands JSON): each must hold the
 * brand's own relay host, site and name (so the scan reads its strings at all), and none may hold
 * another brand's mark. Returns the problems, empty when the bundles pass, and what was checked.
 */
export function scanBundles(brand, bundles) {
  const required = [brand.services.relayHost, brand.web.host, brand.name];
  const forbidden = otherBrandMarks(brand.id);
  const failures = [];
  if (bundles.length === 0) failures.push("there are no bundles to scan");
  for (const { label, bytes } of bundles) {
    for (const mark of required) {
      if (!findMark(bytes, mark)) {
        failures.push(
          `${label} does not contain ${brand.name}'s "${mark}": it is not this brand's build, ` +
            "or the scan cannot read its strings",
        );
      }
    }
    for (const mark of forbidden) {
      const form = findMark(bytes, mark);
      if (form) {
        failures.push(
          `${label} contains another brand's "${mark}" (${form}): shared code still names it, ` +
            `and it would ship in ${brand.name}`,
        );
      }
    }
  }
  return { failures, required, forbidden };
}

/** Throws one error listing every problem scanBundles finds; returns what it checked. */
export function assertBrandOnly(brand, bundles) {
  const { failures, required, forbidden } = scanBundles(brand, bundles);
  if (failures.length > 0) {
    throw new Error(
      `Cross-brand scan of ${brand.id}'s native bundles failed:\n- ${failures.join("\n- ")}`,
    );
  }
  return {
    bundles: bundles.map(({ label }) => label),
    required,
    forbidden,
  };
}

function readAt(fd, position, length) {
  const buffer = Buffer.alloc(length);
  let read = 0;
  while (read < length) {
    const count = readSync(fd, buffer, read, length - read, position + read);
    if (count === 0) break;
    read += count;
  }
  return buffer.subarray(0, read);
}

/**
 * The uncompressed bytes of the entry `name` in the zip file (an APK) at `file`, or null when it
 * has none. Reads only the central directory and that entry. No zip64: an APK is far below 4 GiB.
 */
export function readZipEntry(file, name) {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    // The end of central directory record is 22 bytes plus a comment of up to 65,535.
    const tailStart = Math.max(0, size - 22 - 0xffff);
    const tail = readAt(fd, tailStart, size - tailStart);
    let end = -1;
    for (let at = tail.length - 22; at >= 0; at -= 1) {
      if (tail.readUInt32LE(at) === 0x06054b50) {
        end = at;
        break;
      }
    }
    if (end === -1) throw new Error(`${file} is not a zip file: no end of central directory`);
    const entries = tail.readUInt16LE(end + 10);
    const directorySize = tail.readUInt32LE(end + 12);
    const directoryOffset = tail.readUInt32LE(end + 16);
    if (entries === 0xffff || directoryOffset === 0xffffffff) {
      throw new Error(`${file} is a zip64 file, which this reader does not read`);
    }
    const directory = readAt(fd, directoryOffset, directorySize);
    let at = 0;
    for (let index = 0; index < entries; index += 1) {
      if (directory.readUInt32LE(at) !== 0x02014b50) {
        throw new Error(`${file} has a damaged central directory`);
      }
      const method = directory.readUInt16LE(at + 10);
      const compressedSize = directory.readUInt32LE(at + 20);
      const uncompressedSize = directory.readUInt32LE(at + 24);
      const nameLength = directory.readUInt16LE(at + 28);
      const extraLength = directory.readUInt16LE(at + 30);
      const commentLength = directory.readUInt16LE(at + 32);
      const localOffset = directory.readUInt32LE(at + 42);
      const entryName = directory.toString("utf8", at + 46, at + 46 + nameLength);
      at += 46 + nameLength + extraLength + commentLength;
      if (entryName !== name) continue;
      const local = readAt(fd, localOffset, 30);
      if (local.readUInt32LE(0) !== 0x04034b50) {
        throw new Error(`${file} has no local header for ${name}`);
      }
      const dataStart = localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      const data = readAt(fd, dataStart, compressedSize);
      let bytes;
      if (method === 0) bytes = data;
      else if (method === 8) bytes = inflateRawSync(data);
      else throw new Error(`${file} stores ${name} with compression method ${method}`);
      if (bytes.length !== uncompressedSize) {
        throw new Error(`${file}: ${name} is ${bytes.length} bytes, not ${uncompressedSize}`);
      }
      return bytes;
    }
    return null;
  } finally {
    closeSync(fd);
  }
}
