const path = require("path");
const asar = require("@electron/asar");

function assertBundledVersions(archive) {
  // @electron/asar splits in-archive paths on the platform separator: "a/b" is not found on Windows.
  const read = (...segments) =>
    JSON.parse(asar.extractFile(archive, path.join(...segments)).toString("utf8"));
  const desktop = read("package.json");
  if (typeof desktop.version !== "string" || !desktop.version) {
    throw new Error("Packaged desktop version is missing");
  }
  for (const name of ["server", "cli"]) {
    const pkg = read("node_modules", "@getpaseo", name, "package.json");
    if (pkg.name !== `@getpaseo/${name}` || pkg.version !== desktop.version) {
      throw new Error(
        `Packaged ${name} version ${pkg.version} does not match desktop version ${desktop.version}`,
      );
    }
  }
}

module.exports = { assertBundledVersions };
