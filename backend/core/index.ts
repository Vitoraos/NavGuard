import type { Output, AirOutput, WeatherOutput } from "../contracts";
import { check, descriptor, feature, label, time } from "../validation/domain";
import { assertInput, assertOutput } from "../validation/schema";

// One complete input becomes one complete snapshot. No adapter callbacks or I/O.
export function build(input: unknown): Output {
  assertInput(input);
  const manifest: AirOutput["manifest"] = [];
  const names = new Set<string>();
  const areas: AirOutput["features"] = [];
  const points: WeatherOutput["features"] = [];
  for (const dataset of input.datasets) {
    const { source, count, records } = dataset;
    check(!names.has(source), "duplicate source " + source);
    names.add(source);
    check(records.length === count, "source count " + source);
    manifest.push(descriptor(source, dataset, count));
    const ids = new Set<string>();
    for (const [index, r] of records.entries()) {
      try {
        const id = label(r.id, "id");
        check(!ids.has(id), "duplicate id " + id);
        ids.add(id);
        if (input.layer === "weather" && "forecastAt" in r) {
          const { geometry, ...fields } = r;
          const [x, y] = geometry.coordinates;
          points.push({
            type: "Feature",
            id: JSON.stringify([source, id]),
            geometry: { type: "Point", coordinates: [x, y] },
            properties: {
              ...fields,
              source,
              level: label(r.level, "level"),
              forecastAt: time(r.forecastAt)!,
            },
          });
        } else {
          check("kind" in r, "area record");
          areas.push(feature(source, r));
        }
      } catch (error) {
        throw new TypeError(source + " record " + index + ": " + String(error), { cause: error });
      }
    }
  }
  const result: Output =
    input.layer === "airspace"
      ? { type: "FeatureCollection", navguard: "airspace/v2", manifest, features: areas }
      : { type: "FeatureCollection", navguard: "weather/v1", manifest, features: points };
  assertOutput(result);
  return result;
}

// Reconstruct through the same checks, including counts, identity, dates and topology.
export function readSnapshot(value: unknown): Output {
  assertOutput(value);
  const datasets = value.manifest.map((m) => ({ ...m, records: [] as unknown[] }));
  const byName = new Map(datasets.map((d) => [d.source, d]));
  for (const f of value.features) {
    const { source, ...fields } = f.properties;
    check(f.id === JSON.stringify([source, fields.id]), "feature identity");
    const dataset = byName.get(source);
    check(dataset, "undeclared source");
    dataset.records.push({ ...fields, geometry: f.geometry });
  }
  return build({
    navguard: "navguard/input-v1",
    layer: value.navguard === "airspace/v2" ? "airspace" : "weather",
    datasets,
  });
}
