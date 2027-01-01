// Emit a standalone local package from the same definitions used at runtime.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../dist/portable");
const definitions = require(path.join(root, "sdk"));
const { dependencies, license } = require("../package.json");
const deps = ["ajv", "@sinclair/typebox", "jsts", "decimal.js", "jsonc-parser"];
function write(name, value) {
  fs.writeFileSync(path.join(root, name), JSON.stringify(value, null, 2) + "\n");
}
fs.mkdirSync(path.join(root, "schemas"), { recursive: true });
for (const name of [
  "airInput",
  "weatherInput",
  "airOutput",
  "weatherOutput",
  "analysisQuery",
  "analysisResult",
]) {
  write("schemas/" + name + ".json", {
    $schema: "http://json-schema.org/draft-07/schema#",
    ...definitions[name],
  });
}
write("package.json", {
  name: "navguard-portable",
  version: "0.2.0",
  private: true,
  license,
  main: "sdk/index.js",
  types: "sdk/index.d.ts",
  files: ["core", "contracts", "validation", "sdk", "schemas"],
  engines: { node: ">=20" },
  dependencies: Object.fromEntries(deps.map((key) => [key, dependencies[key]])),
});
fs.copyFileSync(path.resolve(__dirname, "../../LICENSE"), path.join(root, "LICENSE"));
fs.copyFileSync(path.resolve(__dirname, "../core/engine/README.md"), path.join(root, "README.md"));
