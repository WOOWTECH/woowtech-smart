const asar = require("@electron/asar");

function assertBundledVersions(archive) {
  const read = (file) => JSON.parse(asar.extractFile(archive, file).toString("utf8"));
  const desktop = read("package.json");
  if (typeof desktop.version !== "string" || !desktop.version) {
    throw new Error("Packaged desktop version is missing");
  }
  for (const name of ["server", "cli"]) {
    const pkg = read(`node_modules/@getpaseo/${name}/package.json`);
    if (pkg.name !== `@getpaseo/${name}` || pkg.version !== desktop.version) {
      throw new Error(
        `Packaged ${name} version ${pkg.version} does not match desktop version ${desktop.version}`,
      );
    }
  }
}

module.exports = { assertBundledVersions };
