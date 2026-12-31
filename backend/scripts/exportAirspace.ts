import { readFile } from "node:fs/promises";
import { aero } from "./aero";
import { fromGeoJSON, snapshot } from "./airspace";

async function run(paths: string[]) {
  if (!paths.length) throw new Error("Provide one or more JSON feed paths");
  const feeds = [];
  for (const path of paths) {
    const {format,source,data} = JSON.parse(await readFile(path,"utf8"));
    if (typeof source !== "string") throw new Error("Missing source in "+path);
    if (format === "geojson") feeds.push(fromGeoJSON(data,source));
    else if (format === "aero" && Array.isArray(data?.tfrs)) feeds.push(aero(() => data.tfrs,source));
    else throw new Error("Unsupported feed in "+path);
  }
  process.stdout.write(JSON.stringify(await snapshot(...feeds))+"\n");
}
run(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
