import { readFile } from "node:fs/promises";
import { parseFeed } from "../../validation/strictJson";
import { aero, archive } from "./aero";
import { fromGeoJSON, snapshot } from "./airspace";

async function run(paths: string[]) {
  if (!paths.length) throw new Error("Provide one or more JSON feed paths");
  const feeds = [];
  for (const path of paths) {
    const { format, source, data, metadata } = parseFeed(
      new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)),
    );
    if (format === "snapshot") {
      if (source !== undefined || metadata !== undefined)
        throw new Error("Cannot override snapshot provenance");
      feeds.push(fromGeoJSON(data));
      continue;
    }
    if (typeof source !== "string") throw new Error("Missing source in " + path);
    if (format === "geojson") feeds.push(fromGeoJSON(data, source, metadata));
    else if (format === "aero" && Array.isArray(data?.tfrs))
      feeds.push(aero(() => archive(data), source, metadata));
    else throw new Error("Unsupported feed in " + path);
  }
  process.stdout.write(JSON.stringify(await snapshot(...feeds)) + "\n");
}
run(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
